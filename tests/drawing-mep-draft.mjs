import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildMepDraft} from '../lib/drawing-mep-draft.mjs';

const frame = (x0,y0,x1,y1) => [[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
const wall = (x0,y0,x1,y1) => [x0,y0,x1,y1,'n',2800];
const room = (id,name,type,poly,extra={}) => ({id,name,type,poly,...extra});
const mainPlan = () => ({
  bounds:{x:0,y:0,w:6500,h:3200},
  walls:[wall(0,0,6400,100),wall(0,3000,6400,3100),wall(0,0,100,3100),wall(6300,0,6400,3100),
    wall(2900,0,3000,3100),wall(4400,0,4500,3100)],
  rooms:[room('living','客厅','living',frame(100,100,2900,3000)),room('bath','卫浴','bathroom',frame(3000,100,4400,3000)),
    room('lobby','电梯前室','hallway',frame(4500,100,6300,3000),{counted:false})],
  doors:[{rect:[2900,1200,3000,2050]}], wins:[], slides:[],
});
const evidence = [{file:'平面原图.png',location:'卫浴东侧',description:'淋浴区可见，接入条件待核'}];
const unavailable = {source:'unavailable',warnings:['管径未标'],evidence};
const ceiling = {version:1,baseHeight:2800,rooms:{
  living:{zones:[],edges:[],fixtures:[{id:'light-1',type:'downlight',x:1000,y:1200}]},
  lobby:{zones:[],edges:[],fixtures:[{id:'public-light',type:'downlight',x:5000,y:1200}]},
}};

test('editable electrical suggestions attach to room geometry and generation never confirms the site or adds unknown routes',()=>{
  const plan = mainPlan();
  const {mep,mepMeta} = buildMepDraft({plan,ceiling,mepMeta:unavailable});
  assert.equal(mepMeta.source,'generated');
  assert.equal(mepMeta.estimated,true);
  assert.equal(mepMeta.recognitionSource,'unavailable');
  assert.deepEqual(mepMeta.evidence,evidence);
  assert.ok(mep.devices.some(device=>device.kind==='socket' && device.roomId==='living' &&
    Object.values(plan.wallMountIds).includes(device.placement.hostId)));
  assert.ok(mep.devices.some(device=>device.kind==='switch' && device.roomId==='living'));
  assert.ok(mep.devices.some(device=>device.furnitureId==='light-1'));
  assert.ok(!mep.devices.some(device=>device.furnitureId==='public-light' || device.roomId==='lobby'));
  assert.ok(mep.devices.every(device=>device.source==='ai' && device.pending===true && !device.placementInvalid));
  assert.ok(mep.circuits.some(circuit=>circuit.kind==='socketGeneral' && circuit.origin==='auto'));
  assert.ok(mep.circuits.some(circuit=>circuit.kind==='lighting' && circuit.deviceIds.some(deviceId=>
    mep.devices.some(device=>device.id===deviceId && device.furnitureId==='light-1'))));
  assert.equal(mep.settings.site,undefined);
  assert.deepEqual(mep.runs,[]);
  assert.deepEqual(mep.pending.slice(0,4).map(item=>item.id),['draft-site-panel','draft-site-inlet','draft-site-riser','draft-site-paths']);
  assert.ok(mep.pending.every(item=>item.blocksExport && !item.resolved));
});

test('recognizable fixture proposals stay in the room and island sink unknowns retain a map location',()=>{
  const plan = mainPlan();
  const furniture=[
    {id:'toilet',type:'toilet',name:'马桶',cx:3350,cy:250,w:360,d:420},
    {id:'shower',type:'shower',name:'淋浴',cx:4080,cy:2550,w:700,d:700},
    {id:'island',type:'ksink',name:'岛台水槽',cx:1400,cy:1500,w:500,d:440},
  ];
  const {mep,mepMeta} = buildMepDraft({plan,furniture,mepMeta:unavailable});
  assert.ok(mep.devices.some(device=>device.kind==='toiletInlet' && device.roomId==='bath'));
  assert.ok(mep.devices.some(device=>device.kind==='toiletTrap' && device.roomId==='bath'));
  assert.ok(mep.devices.some(device=>device.kind==='showerDrain' && device.roomId==='bath'));
  assert.equal(mep.devices.some(device=>device.name.includes('岛台水槽')),false);
  const island = mep.pending.filter(item=>item.message.includes('岛台水槽'));
  assert.equal(island.length,3);
  assert.ok(island.every(item=>item.at[0]===1400 && item.at[1]===1500));
  assert.equal(mepMeta.generatedCount,mep.devices.length);
  assert.deepEqual(mepMeta.evidence,evidence);
});

test('rerunning a generated draft is stable, and removal of usable geometry restores recognition metadata',()=>{
  const plan = mainPlan();
  const a = buildMepDraft({plan,ceiling,mepMeta:unavailable});
  const b = buildMepDraft({plan,ceiling,mepMeta:a.mepMeta});
  assert.equal(JSON.stringify(a),JSON.stringify(b));
  assert.equal(b.mepMeta.warnings.filter(warning=>warning==='管径未标').length,1);
  const next = {...mainPlan(),rooms:[room('lobby','公共走廊','hallway',frame(100,100,2900,3000),{counted:false})]};
  assert.deepEqual(buildMepDraft({plan:next,mepMeta:b.mepMeta}),{mepMeta:unavailable});
  assert.equal(next.wallMountIds,undefined);
  const drawing = {...unavailable,source:'drawing'};
  assert.deepEqual(buildMepDraft({plan,mepMeta:drawing}),{mepMeta:drawing});
});
