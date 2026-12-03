import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDrawingMep } from '../lib/drawing-mep.mjs';
import { DRAWING_MEP_ROLES, combineDrawingMepRecognition } from '../lib/drawing-mep-recognition.mjs';

const evidence = objectId => ({file:'设备标注.pdf', location:'第 1 页', description:'图上标注可见', objectId});
const found = (collections, evidenceRows = []) => ({
  status:'found', alignment:'沿北墙与房间轴线对齐', evidence:evidenceRows,
  mep:{version:1, ...collections},
});
const absent = {status:'absent'};

test('recognition results must include separate, completed discipline statuses', () => {
  assert.deepEqual(DRAWING_MEP_ROLES,['electrical_recognition', 'plumbing_recognition']);
  assert.equal(combineDrawingMepRecognition({status:'found'}),null);
  assert.equal(combineDrawingMepRecognition({electrical:absent}),null);
  assert.equal(combineDrawingMepRecognition({electrical:absent, plumbing:{status:'invented'}}),null);
  assert.deepEqual(combineDrawingMepRecognition({electrical:absent, plumbing:absent}),
    {status:'absent', evidence:[], warnings:[]});
});

test('aligned branch data retains source IDs and local object relationships', () => {
  const lightingSwitch = {id:'S1', kind:'switch', controls:['L1']};
  const lamp = {id:'L1', kind:'downlight', furnitureId:'ceiling-L1'};
  const hotWater = {id:'H1', kind:'heaterElec'};
  const drain = {id:'d-1', system:'drain', kind:'pipeDrain', from:{nodeId:'n-1'}};
  const elbow = {id:'n-1', system:'drain', kind:'elbow', runIds:['d-1']};
  const recognition = combineDrawingMepRecognition({
    electrical:found({devices:[lightingSwitch,lamp]},[evidence('S1'),evidence('L1')]),
    plumbing:found({devices:[hotWater],runs:[drain],nodes:[elbow]},[evidence('H1'),evidence('d-1'),evidence('n-1')]),
  });
  assert.equal(recognition.status,'found');
  assert.match(recognition.alignment,/电气.*给排水/u);
  assert.deepEqual(recognition.mep,{version:1,devices:[lightingSwitch,lamp,hotWater],runs:[drain],circuits:[],nodes:[elbow]});
  assert.deepEqual(recognition.evidence.map(item => item.objectId),['S1','L1','H1','d-1','n-1']);
});

test('unaligned recognition retains evidence and an aligned other branch', () => {
  const outlet = {id:'W1', kind:'tapCold'};
  const recognition = combineDrawingMepRecognition({
    electrical:{status:'unaligned', evidence:[evidence('E1')], warnings:['轴线只能核对一侧。'],
      mep:{version:1,devices:[{id:'E1',kind:'socket'}]}},
    plumbing:found({devices:[outlet]},[evidence('W1')]),
  });
  assert.equal(recognition.status,'found');
  assert.deepEqual(recognition.mep.devices,[outlet]);
  assert.deepEqual(recognition.evidence.map(item => item.objectId),['E1','W1']);
  assert.ok(recognition.warnings.includes('电气：轴线只能核对一侧。'));
  assert.match(recognition.alignment,/^给排水/u);
});

test('a found branch without alignment or readable geometry remains evidence-only', () => {
  const recognition = combineDrawingMepRecognition({
    electrical:{status:'found', mep:{version:1}, evidence:[evidence('E1')]},
    plumbing:absent,
  });
  assert.equal(recognition.status,'uncertain');
  assert.equal(recognition.mep,undefined);
  assert.deepEqual(recognition.evidence,[evidence('E1')]);
  assert.ok(recognition.warnings.some(warning => warning.startsWith('电气：')));
});

test('recognition filters objects and references outside a branch without losing evidence', () => {
  const recognition = combineDrawingMepRecognition({
    electrical:found({
      devices:[{id:'S1',kind:'switch',controls:['W1']},{id:'L1',kind:'strip'},{id:'g-in-elec',kind:'gasMeter'}],
      runs:[{id:'d-in-elec',system:'drain',kind:'pipeDrain'}],
      circuits:[{id:'C1',kind:'lighting',deviceIds:['W1']}],
    },[evidence('S1'),evidence('L1'),evidence('C1'),evidence('g-in-elec'),evidence('d-in-elec')]),
    plumbing:found({
      devices:[{id:'W1',kind:'tapCold'}],
      runs:[{id:'R1',system:'supplyCold',kind:'pipeCold',from:{deviceId:'L1'}}],
      nodes:[{id:'N1',system:'lighting',kind:'junction'}],
      circuits:[{id:'C2',kind:'lighting'}],
    },[evidence('W1'),evidence('R1'),evidence('N1'),evidence('C2')]),
  });
  assert.deepEqual(recognition.mep.devices.map(item => item.id),['L1','W1']);
  assert.deepEqual(recognition.mep.runs,[]);
  assert.deepEqual(recognition.mep.circuits,[]);
  assert.deepEqual(recognition.mep.nodes,[]);
  assert.equal(recognition.evidence.length,9);
  for (const id of ['S1','C1','R1','N1','C2','g-in-elec','d-in-elec'])
    assert.ok(recognition.warnings.some(warning=>warning.includes(`「${id}」`)),id);
});

test('same ID in either branch is not selected as a connection target', () => {
  const recognition = combineDrawingMepRecognition({
    electrical:found({devices:[{id:'P1',kind:'panel'},{id:'L1',kind:'strip'}],
      circuits:[{id:'C1',kind:'lighting',panelId:'P1'}]},[evidence('P1'),evidence('L1')]),
    plumbing:found({devices:[{id:'P1',kind:'waterMeter'},{id:'D1',kind:'stack'}]},[evidence('P1'),evidence('D1')]),
  });
  assert.deepEqual(recognition.mep.devices.map(item => item.id),['L1','D1']);
  assert.deepEqual(recognition.mep.circuits,[]);
  assert.equal(recognition.evidence.filter(item=>item.objectId==='P1').length,2);
  assert.equal(recognition.warnings.filter(warning=>warning.includes('对象编号「P1」重复')).length,2);
});

test('compatible merge feeds the existing source and placement validation', () => {
  const plan = {bounds:{x:0,y:0,w:3000,h:3000}, walls:[], doors:[], slides:[], wins:[],
    rooms:[{id:'r',name:'卫生间',poly:[[0,0],[3000,0],[3000,3000],[0,3000]]}]};
  const recognition = combineDrawingMepRecognition({
    electrical:found({devices:[{id:'E1',kind:'floorSocket',x:450,y:1400,elevation:0,roomId:'r'}]},[evidence('E1')]),
    plumbing:found({devices:[{id:'D1',kind:'floorDrain',x:2100,y:1800,elevation:0,roomId:'r'}]},[evidence('D1')]),
  });
  const mapped = buildDrawingMep({plan,recognition,hasExplicitMep:true,sources:['设备标注.pdf']});
  assert.equal(mapped.mepMeta.source,'drawing');
  assert.deepEqual(mapped.mep.devices.map(item => [item.id,item.system]),[['E1','power'],['D1','drain']]);
  assert.deepEqual(mapped.mep.runs,[]);
});

test('one discipline cannot supply the evidence to import another discipline’s point', () => {
  const plan = {bounds:{x:0,y:0,w:3000,h:3000}, walls:[], doors:[], slides:[], wins:[],
    rooms:[{id:'r',name:'卫生间',poly:[[0,0],[3000,0],[3000,3000],[0,3000]]}]};
  const recognition = combineDrawingMepRecognition({
    electrical:found({devices:[{id:'E1',kind:'floorSocket',x:450,y:1400,elevation:0,roomId:'r'}]}),
    plumbing:{status:'uncertain', evidence:[evidence('E1')]},
  });
  const result = buildDrawingMep({plan,recognition,hasExplicitMep:true,sources:['设备标注.pdf']});
  assert.equal(result.mep,undefined);
  assert.match(result.mepMeta.evidence[0].description,/E1.*图上标注可见/u);
  assert.equal(result.mepMeta.evidence[0].objectId,undefined);
  assert.equal(result.mepMeta.unresolved[0].objectId,'E1');
});
