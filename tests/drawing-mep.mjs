import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDrawingMep } from '../lib/drawing-mep.mjs';

const makePlan = () => ({
  bounds:{x:0,y:-100,w:3000,h:2200}, walls:[[0,-100,3000,100,'n',2800]], doors:[], slides:[], wins:[],
  rooms:[{id:'r', name:'房间', poly:[[0,100],[3000,100],[3000,2000],[0,2000]]}],
});

const source = '给排水和照明.png';
const evidence = (objectId, file=source) => ({objectId,file,location:'第 1 页右上',description:'符号及尺寸标注可见'});
const recognized = (mep, objects) => ({
  status:'found', alignment:'沿北墙与房间轴线对齐', mep:{version:1,...mep}, evidence:objects.map(id=>evidence(id)),
});

test('drawing import does not synthesize MEP for floor-only or unaligned sources', () => {
  const plan = makePlan();
  const recognition = {status:'absent',evidence:[{file:source,location:'第 1 页',description:'无水电符号'}]};
  assert.equal(buildDrawingMep({plan,recognition}).mepMeta.source,'absent');
  const explicit = buildDrawingMep({plan,recognition,hasExplicitMep:true});
  assert.equal(explicit.mepMeta.source,'unavailable');
  assert.equal(explicit.mep,undefined);
  assert.equal(plan.wallMountIds,undefined);
});

test('anchored source points and measured pipes reach the editable MEP schema without site approval', () => {
  const plan = makePlan();
  const meter = {id:'water',kind:'waterMeter',hostId:'w0',x:1300,y:122,elevation:1000,roomId:'r',
    ports:[{id:'out',medium:'cold',x:0,y:0,z:0,confirmed:true}]};
  const pipe = {id:'drawn-pipe',kind:'pipeCold',system:'supplyCold',diameter:20,
    nodes:[{x:1300,y:145,z:1000},{x:1600,y:145,z:1000}],from:{deviceId:'water',portId:'out'}};
  const recognition = recognized({devices:[meter],runs:[pipe],settings:{site:{supplyConfirmed:true}}},[meter.id,pipe.id]);
  const result = buildDrawingMep({plan,recognition,sources:[{name:source}]});
  assert.equal(result.mepMeta.source,'drawing');
  assert.deepEqual(result.mepMeta.unresolved,[]);
  assert.equal(result.mep.settings.site,undefined);
  const [device] = result.mep.devices;
  assert.equal(device.source,'ai');
  assert.equal(device.elevation,1000);
  assert.equal(device.ports[0].confirmed,false);
  assert.deepEqual(device.placement,{kind:'wall',hostId:plan.wallMountIds.w0,along:1300,side:1,centerHeight:1000});
  assert.deepEqual(result.mep.runs[0].nodes,pipe.nodes);
  assert.equal(result.mep.runs[0].pending,true);
  assert.equal(result.mep.runs[0].to,undefined);
  assert.equal(result.mepMeta.evidence.length,2);
  const same = buildDrawingMep({plan,recognition,sources:[source]});
  assert.deepEqual(same,result);
});

test('unresolvable evidence stays visible while unsupported points and route height remain unknown', () => {
  const plan = makePlan();
  const recognition = recognized({
    devices:[
      {id:'no-z',kind:'socket',hostId:'w0',x:900,y:130},
      {id:'away-from-wall',kind:'socket',hostId:'w0',x:900,y:1500,elevation:350},
      {id:'wrong-source',kind:'floorDrain',x:800,y:750},
      {id:'good-drain',kind:'floorDrain',x:400,y:1500,roomId:'r'},
    ],
    runs:[{id:'partial-route',kind:'pipeDrain',system:'drain',diameter:50,
      nodes:[{x:400,y:1500},{x:400,y:1800}]}],
  }, ['no-z','away-from-wall','good-drain','partial-route']);
  recognition.evidence.push(evidence('wrong-source','其他文件.png'));
  const {mep, mepMeta} = buildDrawingMep({plan,recognition,sources:[source]});
  assert.deepEqual(mep.devices.map(device=>device.id),['good-drain']);
  assert.equal(mep.devices[0].elevation,0);
  assert.deepEqual(mep.runs,[]);
  assert.equal(mepMeta.evidence.length,4);
  assert.deepEqual(mepMeta.unresolved.map(item=>item.objectId),['no-z','away-from-wall','wrong-source','partial-route']);
  assert.deepEqual(mepMeta.unresolved[0].at,[900,130]);
  assert.deepEqual(mepMeta.unresolved[3].trace,[{x:400,y:1500},{x:400,y:1800}]);
  assert.equal(mepMeta.unresolved[3].diameter,50);
  assert.equal(plan.wallMountIds,undefined);
});

test('the lighting point shares an existing fixture, and generated fixtures cannot supply drawing evidence', () => {
  const plan = makePlan();
  const ceiling = {version:1,baseHeight:2800,rooms:{r:{zones:[],edges:[],fixtures:[
    {id:'rcp-08',type:'downlight',x:1500,y:1200},
    {id:'rcp-09',type:'downlight',x:1600,y:1200},
  ]}}};
  const points = [
    {id:'el-08',kind:'downlight',furnitureId:'rcp-08',x:1500,y:1200,roomId:'r'},
    {id:'duplicate-08',kind:'downlight',x:1500,y:1200,roomId:'r'},
    {id:'wrong-match',kind:'downlight',furnitureId:'rcp-09',x:1800,y:1200,roomId:'r'},
  ];
  const recognition = recognized({devices:points},points.map(item=>item.id));
  const accepted = buildDrawingMep({plan,ceiling,recognition,ceilingMeta:{source:'drawing'}});
  assert.deepEqual(accepted.mep.devices.map(device=>[device.id,device.furnitureId]),[['el-08','rcp-08']]);
  assert.deepEqual(accepted.mepMeta.unresolved.map(item=>item.objectId),['duplicate-08','wrong-match']);
  const generated = buildDrawingMep({plan,ceiling,recognition,ceilingMeta:{source:'generated'}});
  assert.equal(generated.mep,undefined);
  assert.equal(generated.mepMeta.source,'unavailable');
  assert.equal(generated.mepMeta.unresolved.length,3);
});
