import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../js/ceiling-model.js';
import '../js/mep-catalog.js';
import '../js/mep-placement.js';
import '../js/mep-model.js';

const Mep = globalThis.MepModel, Placement = globalThis.MepPlacement;
const makePlan = () => ({
  walls:[[0,-200,4000,0,'e'],[0,3000,4000,3200,'e'],[-200,0,0,3000,'e'],[4000,0,4200,3000,'e']],
  wins:[],doors:[],slides:[],
  rooms:[{id:'k',name:'厨房',poly:[[0,0],[4000,0],[4000,3000],[0,3000]]}],
});
const makeState = () => ({furniture:[],demolished:[],ceiling:{rooms:{k:{zones:[],edges:[],baseHeight:2800}}}});
const circuit = (id,deviceIds) => ({id,kind:'socketGeneral',deviceIds,breaker:{amp:16,poles:2,curve:'C',rcd:true,rcdMa:30},
  cable:{model:'BV',section:2.5,cores:3,pe:true},conduit:{material:'PVC',diameter:20},routeMode:'wall'});
const run = id => ({id,kind:'conduit',system:'power',diameter:20,source:'user',
  nodes:[{x:1200,y:600,z:300},{x:1200,y:600,z:2300},{x:1700,y:600,z:2300}]});

test('an old project gets empty MEP collections without inventing site confirmation', () => {
  const empty=Mep.normalize(undefined,makePlan(),makeState());
  assert.deepEqual(empty.devices,[]);
  assert.deepEqual(empty.circuits,[]);
  assert.deepEqual(empty.runs,[]);
  assert.deepEqual(empty.pending,[]);
  assert.equal(empty.settings.supply.voltage,220);
  assert.equal(empty.settings.site,undefined);
});

test('reject nonfinite coordinates, invalid wall elevations and duplicate IDs in edits', () => {
  const plan=makePlan(), state=makeState();
  const device=Placement.place(plan,state,{id:'s',kind:'socket',x:1200,y:30});
  assert.throws(()=>Mep.validate({devices:[{...device,x:Infinity}]},plan,state));
  assert.throws(()=>Mep.validate({devices:[{...device,elevation:31000}]},plan,state));
  assert.throws(()=>Mep.validate({devices:[{...device,placement:{...device.placement,centerHeight:-1}}]},plan,state));
  assert.throws(()=>Mep.validate({devices:[device,device]},plan,state),/重复/);
  assert.equal(Mep.normalize({devices:[device,device]},plan,state).devices.length,1);
});

test('persistent anchors resolve following wall reindex, and become pending on demolition', () => {
  const plan=makePlan(), state=makeState();
  const device=Placement.place(plan,state,{id:'s',kind:'socket',x:1200,y:30});
  assert.match(device.placement.hostId,/^wall-/);
  const reindexed={...plan,walls:[plan.walls[1],plan.walls[0],...plan.walls.slice(2)],
    wallMountIds:{w1:device.placement.hostId}};
  const first=Mep.normalize({devices:[device]},reindexed,state).devices[0];
  assert.equal(first.x,device.x);
  assert.equal(first.y,device.y);
  const next=Mep.normalize({devices:[first]},reindexed,{...state,demolished:['w1']}).devices[0];
  assert.equal(next.placementInvalid,true);
  assert.equal(next.pending,true);
  const restored=Mep.normalize({devices:[next]},reindexed,state).devices[0];
  assert.equal(restored.placementInvalid,undefined);
  assert.equal(restored.pending,undefined);
});

test('wall height is resolved from the anchor, including changes made by a patch', () => {
  const plan=makePlan(), state=makeState();
  const device=Placement.place(plan,state,{id:'s',kind:'socket',x:1200,y:20});
  device.placement.centerHeight=900;
  const [saved]=Mep.validate({devices:[device]},plan,state).devices;
  assert.equal(saved.elevation,900);
  assert.equal(saved.placement.centerHeight,900);
});

test('wall points resolve against the saved head of an opening and legacy door defaults', () => {
  const plan=makePlan(), state=makeState();
  const rect=[800,-200,1600,0];
  const socket={id:'s',kind:'socket',x:1200,y:30,hostId:'w0',elevation:2200};

  plan.doors=[{rect,v:false,head:2050}];
  const saved=Placement.place(plan,state,socket);
  assert.equal(saved.elevation,2200);

  plan.doors[0].head=2550;
  assert.equal(Placement.resolveDevice(plan,state,saved),null);
  assert.throws(()=>Placement.place(plan,state,{...socket,elevation:2450}),/可用墙面/);

  plan.doors=[{rect,v:false}];
  assert.equal(Placement.resolveDevice(plan,state,saved).elevation,2200);
  plan.doors=[];
  plan.slides=[{rect,v:true}];
  assert.equal(Placement.resolveDevice(plan,state,saved),null);
});

test('ceiling links are idempotent, projected, and opt-out survives reload', () => {
  const plan=makePlan(), state=makeState();
  state.furniture=[{id:'light1',type:'spot',name:'射灯',cx:1500,cy:1000,rot:0,w:100,d:100,ceiling:{roomId:'k'}}];
  state.ceiling.rooms.k.zones=[{id:'flat',drop:150,poly:plan.rooms[0].poly,holes:[]}];
  const input=Mep.normalize(undefined,plan,state);
  assert.deepEqual(input,Mep.normalize(input,plan,state));
  assert.equal(input.devices[0].x,undefined);
  assert.equal(input.devices[0].kind,'spotlight');
  const [projected]=Mep.projectedDevices(input,plan,state);
  assert.equal(projected.elevation,2650);
  assert.deepEqual(Mep.portPosition(projected,'L'),{x:1500,y:1000,z:2650});
  assert.deepEqual(Mep.normalize({...input,linkOptOut:['light1']},plan,state).devices,[]);
});

test('dangling topology is pending and deleting a point cleans stale circuit references', () => {
  const plan=makePlan(), state=makeState();
  const device=Placement.place(plan,state,{id:'s',kind:'socket',x:1200,y:30,circuitId:'removed'});
  const pipe={...run('r'),circuitId:'c',from:{deviceId:'missing',portId:'L'}};
  const normalized=Mep.normalize({devices:[device],circuits:[circuit('c',['s','missing'])],runs:[pipe]},plan,state);
  assert.deepEqual(normalized.circuits[0].deviceIds,['s']);
  assert.equal(normalized.circuits[0].stale,true);
  assert.equal(normalized.devices[0].circuitId,'c');
  assert.equal(normalized.runs[0].pending,true);
  assert.deepEqual(Mep.lengths(pipe),{total:2500,horizontal:500,vertical:2000});
});

test('moving a point invalidates retained pipe routes and circuit assignments as one edit', () => {
  const plan=makePlan(), state=makeState();
  const socket=Placement.place(plan,state,{id:'s',kind:'socket',x:1200,y:30});
  const basis=Mep.normalize({devices:[socket],circuits:[circuit('c',['s'])],
    runs:[{...run('r'),circuitId:'c',from:{deviceId:'s',portId:'L'}}]},plan,state);
  const moved=Placement.place(plan,state,{...socket,x:1400});
  const outcome=Mep.reconcile({plan,state:{...state,mep:basis}},plan,{...state,mep:{...basis,devices:[moved]}});
  assert.equal(outcome.circuits[0].stale,true);
  assert.equal(outcome.runs[0].pending,true);
  assert.equal(outcome.runs[0].source,'user');
  assert.deepEqual(outcome.runs[0].nodes,basis.runs[0].nodes);
});

test('linked linear and track lighting and independently placed MEP strips can coexist', () => {
  const plan=makePlan(), state=makeState();
  state.furniture=['linear','track'].map((type,i)=>({
    id:'light'+i,type,cx:1500+i*800,cy:1000,w:500,d:100,ceiling:{roomId:'k'},
  }));
  const strip=Placement.place(plan,state,{id:'own-strip',kind:'strip',x:1000,y:1200});
  const snapshot=Mep.validate({devices:[strip]},plan,state);
  assert.equal(snapshot.devices.length,3);
  assert.deepEqual(snapshot.devices.map(d=>[d.kind,d.furnitureId]),[
    ['strip',undefined],['strip','light0'],['strip','light1'],
  ]);
  assert.deepEqual(Mep.validate(JSON.parse(JSON.stringify(snapshot)),plan,state),snapshot);
});

test('survey evidence survives JSON roundtrip and is reopened when relevant conditions change', () => {
  const plan=makePlan(), state=makeState();
  const panel=Placement.place(plan,state,{id:'panel',kind:'panel',x:1200,y:35});
  const settings={site:{panelConfirmed:true,riserConfirmed:true,supplyConfirmed:true,structureConfirmed:true,
    reviewedBy:'设计师',reviewedAt:'2026-12-02'},
    waivers:[{code:'W-RISK',key:'w-0',reason:'现场记录'}]};
  const initial=Mep.validate({settings,devices:[panel],
    pending:[{id:'survey-panel',kind:'panel',message:'复核位置',deviceIds:['panel'],resolved:true}]},plan,state);
  assert.deepEqual(Mep.validate(JSON.parse(JSON.stringify(initial)),plan,state),initial);
  const moved=Placement.place(plan,state,{...panel,x:1550});
  const next=Mep.reconcile({plan,state:{...state,mep:initial}},plan,{...state,mep:{...initial,devices:[moved]}});
  assert.equal(next.settings.site.panelConfirmed,false);
  assert.equal(next.settings.site.supplyConfirmed,false);
  assert.equal(next.settings.site.riserConfirmed,true);
  assert.equal(next.pending[0].resolved,false);

  const structure={...plan,walls:plan.walls.map((wall,i)=>i===1 ? [0,2950,4000,3200,'e'] : wall)};
  const changed=Mep.reconcile({plan,state:{...state,mep:initial}},structure,{...state,mep:initial});
  assert.equal(changed.settings.site.structureConfirmed,false);
});

test('surface mounted height is measured from the host top, and explicit offsets survive reload', () => {
  const plan=makePlan(), state=makeState();
  state.furniture=[{id:'counter',type:'counter',cx:1400,cy:1200,w:900,d:600,rot:0,bodyHeight:850,baseElevation:200}];
  const socket=Placement.place(plan,state,{id:'s',kind:'socket',mount:'surface',hostId:'counter',x:1300,y:1240});
  assert.equal(socket.elevation,1050);
  socket.placement.surfaceElevation=40;
  const edited=Mep.validate({devices:[socket]},plan,state);
  assert.equal(edited.devices[0].elevation,1090);
  const next={...state,furniture:state.furniture.map(f=>({...f,bodyHeight:900}))};
  assert.equal(Mep.projectedDevices(edited,plan,next)[0].elevation,1140);
});
