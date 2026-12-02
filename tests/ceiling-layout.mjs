import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../js/ceiling-model.js';

const model = globalThis.CeilingModel;
const room = {id:'master',poly:[[6600,0],[10270,0],[10270,3370],[6600,3370]]};
const edit = (design, patch) => model.apply(design, room, patch, {checkGeometry:true});
const line = {id:'linear',type:'linear',x:6690,y:1983,length:1200,width:45};
const zone = (id, x0, x1, drop=180) => ({
  id, name:id, drop, poly:[[x0,400],[x1,400],[x1,2800],[x0,2800]],
});

test('uses the full rotated fixture outline and snaps its edge inside the room', () => {
  assert.throws(() => edit(null,{fixtures:[line]}), /完整轮廓超出房间边界/);
  const [x,y] = model.snapFixture(null,room,line,180);
  assert.deepEqual([x,y],[7200,line.y]);
  assert.equal(edit(null,{fixtures:[{...line,x,y}]}).rooms.master.fixtures[0].x,7200);
  const vertical = {...line,rotation:90};
  assert.doesNotThrow(() => edit(null,{fixtures:[vertical]}));
  const snapped = model.snapFixture(null,room,vertical,180);
  assert.ok(Math.abs(snapped[0]-6622.5)<.00001);
  assert.doesNotThrow(() => edit(null,{fixtures:[{...vertical,x:snapped[0],y:snapped[1]}]}));
});

test('keeps automatic and explicit placement on one installation surface', () => {
  const base = zone('layer',7500,10000);
  const opening = [[8500,1500],[9000,1500],[9000,2300],[8500,2300]];
  const existing = edit(null,{zones:[{...base,holes:[opening]}]});
  const overHole = {...line,x:8250,zoneId:base.id};
  assert.throws(() => edit(existing,{fixtures:[overHole]}), /同一安装面.*镂空/);
  assert.throws(() => edit(existing,{fixtures:[{...line,x:7300}]}), /不同标高/);
  assert.doesNotThrow(() => edit(existing,{fixtures:[{...line,x:8000,length:550,zoneId:base.id}]}));
});

test('keeps imported fixture dimensions and validates the complete mount', () => {
  const drop = zone('drop',7200,10000,400);
  const light = {id:'chandelier',type:'pendant',modelId:'poly-haven-chandelier-01',bodyHeight:798,
    x:8100,y:1600,length:746,width:816,hang:100,zoneId:drop.id};
  const design = edit(null,{zones:[drop],fixtures:[light]});
  const fixture = model.validate(design,[room]).rooms.master.fixtures[0];
  assert.equal(fixture.modelId,light.modelId);
  assert.equal(fixture.bodyHeight,798);
  assert.equal(model.fixtureHeight(design,room,fixture),2400);
  assert.throws(() => edit(design,{fixtures:[{...light,bodyHeight:2350}]}), /超过安装标高/);
  assert.throws(() => edit(design,{fixtures:[{...light,x:7550}]}), /同一安装面/);
});

test('allows touching edges and different heights while preventing same-height overlap', () => {
  const left = zone('left',6800,8200);
  const right = zone('right',8200,9600);
  const crossing = zone('crossing',8100,9800);
  const design = edit(null,{zones:[left,right]});
  assert.throws(() => edit(design,{zones:[left,right,crossing]}), /同标高重叠/);
  assert.throws(() => edit(design,{zones:[left,{...left,id:'same'}]}), /同标高重叠/);
  assert.doesNotThrow(() => edit(design,{zones:[left,right,{...crossing,drop:250}]}));
  assert.doesNotThrow(() => edit(design,{zones:[left,right,{...crossing,poly:[[6850,500],[8000,500],[8000,700],[6850,700]],drop:250}]}));
  const inset={id:'inset',poly:[[7300,700],[9300,700],[9300,2400],[7300,2400]],drop:180};
  assert.doesNotThrow(() => edit(null,{zones:[{...zone('ring',6800,9800),holes:[inset.poly]},inset]}));
});

test('preserves legacy geometry on load and supports unrelated edits or corrections', () => {
  const left = zone('left',7000,8400);
  const crossing = zone('crossing',8000,10000);
  const legacy = {rooms:{master:{zones:[left,crossing],fixtures:[line]}}};
  const design = model.normalize(legacy,[room]);
  assert.equal(design.rooms.master.zones.length,2);
  assert.equal(design.rooms.master.fixtures[0].x,line.x);
  assert.doesNotThrow(() => edit(design,{fixtures:[{...line,kelvin:4100}]}));
  assert.doesNotThrow(() => edit(design,{zones:[{...left,name:'主卧边吊'},crossing]}));
  assert.throws(() => edit(design,{fixtures:[{...line,width:70}]}), /完整轮廓超出房间边界/);
  assert.doesNotThrow(() => edit(design,{fixtures:[{...line,x:7600}]}));
});

test('checks unified furniture placement and update while retaining legacy mounts', async () => {
  const ceiling = model.normalize();
  const item = {id:'line',type:'linear',cx:6690,cy:1980,w:1200,d:45,rot:0,color:'#ffffff',ceiling:{roomId:room.id}};
  const previous = {...item};
  const store = {
    state:{ceiling,furniture:[previous]}, ROOMS:[room], view:{s:.05},
    ui:{layers:{wallSnap:true}}, getF:id=>id===item.id?previous:null, mutate:fn=>fn(),
  };
  globalThis.App = {ceilingModel:model,store,plan:{roomDef:()=>room},core:{tr:zh=>zh}};
  await import('../js/ceiling-furniture.js');
  const furniture = globalThis.App.ceilingFurniture;
  assert.equal(furniture.place(item).cx,item.cx);
  assert.equal(furniture.current().rooms.master.fixtures.length,1);
  assert.equal(furniture.placeEdited(item),null);
  const snapped=furniture.placeEdited(item,{snap:true});
  assert.equal(snapped.cx,7200);
  assert.equal(furniture.placeEdited({...item,rot:90}).cx,item.cx);
  assert.doesNotThrow(() => furniture.update({...item,color:'#f1e8d8'}));
  assert.throws(() => furniture.update({...item,w:1500}), /完整轮廓超出房间边界/);
  assert.doesNotThrow(() => furniture.update(snapped));
  assert.equal(previous.cx,7200);
  const air={...item,type:'ceilingac',w:840,d:840};
  assert.equal(furniture.placeEdited(air),null);
  assert.equal(furniture.placeEdited(air,{snap:true}).cx,7020);
});
