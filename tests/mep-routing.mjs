import assert from 'node:assert/strict';
import '../js/ceiling-model.js';
import '../js/mep-catalog.js';
import '../js/mep-placement.js';
import '../js/mep-model.js';
import '../js/mep-network.js';
import '../js/mep-rules.js';

const {MepNetwork:n,MepModel:model}=globalThis;
const room=(id,rect,name='客厅')=>{
  const [x0,y0,x1,y1]=rect;
  return {id,name,poly:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]};
};
const p=(x,y,z)=>({x,y,z});
const simple={rooms:[room('living',[0,0,4000,3000])],walls:[],doors:[],wins:[],slides:[]};
const defaultMep={settings:{floorScreed:120},devices:[],runs:[]};

{
  const plan={...simple,rooms:[room('bath',[200,200,4800,3200],'卫生间')],wallMountIds:{w0:'wall-north'},
    walls:[[0,0,5000,200,'b'],[0,3200,5000,3400,'b'],[0,0,200,3400,'b'],[4800,0,5000,3400,'b']]};
  const state={furniture:[
    {type:'vanity',id:'bath-vanity',name:'台盆',cx:3200,cy:550,w:650,d:400},
    {type:'toilet',id:'bath-wc',name:'马桶',cx:3950,cy:500,w:440,d:700},
  ],mepMeta:{source:'drawing',evidence:[{objectId:'valve'},{objectId:'heater'},{objectId:'riser'}]}};
  const atWall=(id,kind,x,elevation)=>globalThis.MepPlacement.place(plan,state,{id,kind,x,y:220,elevation,
    placement:{kind:'wall',hostId:'wall-north',side:1},ports:[],pending:true,source:'ai'});
  const drain={id:'riser',kind:'stack',system:'drain',mount:'floor',x:4500,y:600,elevation:0,
    placement:{kind:'floor',roomId:'bath',x:4500,y:600},ports:[],pending:true,source:'ai'};
  const recognized=model.normalize({...defaultMep,version:1,devices:[atWall('valve','mainValve',500,1100),
    atWall('heater','heaterElec',1500,1800),drain]},plan,state);
  const before=JSON.stringify([recognized,plan]);
  const estimate=n.estimateDrawingSupply(recognized,plan,state);
  assert.deepEqual(estimate.devices.slice(3).map(device=>device.kind),['tapCold','tapHot','toiletInlet']);
  assert.ok(estimate.devices.filter(device=>estimate.estimatedIds.has(device.id)).every(device=>
    device.pending&&device.ports.every(port=>port.confirmed===false)),'estimated plumbing is not confirmed');
  const candidate=n.generateRoutes({...recognized,devices:estimate.devices},estimate.plan,state);
  assert.deepEqual([...new Set(candidate.runs.map(run=>run.system))],['supplyCold','supplyHot']);
  assert.ok(candidate.runs.every(run=>run.pending));
  assert.ok(candidate.findings.some(item=>item.message.includes('接入口标高')));
  assert.equal(JSON.stringify([recognized,plan]),before,'previewing the drawing does not persist terminal or wall changes');
  assert.equal(n.estimateDrawingSupply(recognized,plan,{...state,mepMeta:{source:'drawing',evidence:[{objectId:'riser'}]}}),null);
}

{
  const args={plan:simple,state:{},mep:defaultMep,mode:'floor',system:'power'};
  const a=p(520,550,1300),b=p(2830,1240,300);
  const first=n.routeBetween(a,b,args);
  assert.ok(first);
  assert.deepEqual(first,n.routeBetween(a,b,args),'same route on repeated inputs');
  assert.deepEqual(first.nodes[0],a);
  assert.deepEqual(first.nodes.at(-1),b);
  assert.ok(first.nodes.slice(1).every((node,i)=>
    ['x','y','z'].filter(key=>node[key]!==first.nodes[i][key]).length===1));
  assert.equal(n.runLength(first),4720,'horizontal lengths and both vertical drops');
}

{
  const plan={...simple,rooms:[room('a',[0,0,1900,3000]),room('b',[2100,0,4000,3000])],
    walls:[[1900,0,2100,3000,'b']]};
  const a=p(1400,1000,1300),b=p(2700,1000,1300);
  const args={plan,state:{},mep:defaultMep,mode:'wall',system:'power'};
  assert.equal(n.routeBetween(a,b,args),null,'a bearing wall without an opening is impassable');
  const opened={...plan,doors:[{rect:[1900,900,2100,1500]}]};
  const result=n.routeBetween(a,b,{...args,plan:opened});
  assert.ok(result,'a door aperture is reachable below its head');
  assert.ok(result.pending.some(x=>x.message.includes('门洞')));
  const manual={id:'door-run',kind:'conduit',system:'power',source:'user',routeMode:'wall',diameter:20,nodes:result.nodes};
  const unchecked=n.validateRoute(manual,opened,{},defaultMep);
  assert.ok(unchecked.some(finding=>finding.blocking&&finding.message.includes('门洞')));
  const pending=result.pending.map(w=>({message:w.message,at:[w.point.x,w.point.y],resolved:true}));
  assert.ok(!n.validateRoute(manual,opened,{},{...defaultMep,pending}).some(finding=>finding.blocking));
  assert.equal(n.routeBetween({...a,z:2400},{...b,z:2400},{...args,plan:opened}),null,
    'a plan opening is not usable above its head');
}

{
  const layers={ceiling:{baseHeight:2800,rooms:{living:{zones:[
    {id:'z1',poly:[[100,100],[1500,100],[1500,1500],[100,1500]],drop:300},
    {id:'z2',poly:[[1900,100],[3900,100],[3900,1500],[1900,1500]],drop:380},
  ]}}}};
  const a=p(500,500,1500),b=p(2200,600,1700);
  const args={plan:simple,state:layers,mep:defaultMep,mode:'ceiling',system:'power'};
  assert.equal(n.routeBetween(a,b,{...args,startModeFallback:false}),null,
    'separate ceiling areas cannot be bridged by using a room-wide drop');
  const result=n.routeBetween(a,b,args);
  assert.ok(result);
  assert.equal(result.mode,'floor');
  assert.equal(result.fallback,true);
}

{
  const plan={...simple,rooms:[room('k',[0,0,4000,3000],'厨房')]};
  const host={id:'md-panel',kind:'panel',name:'配电箱',mount:'surface',system:'power',x:400,y:400,elevation:1300};
  const socket=(id,x,y,loadW)=>({id,kind:'socket',name:'插座',mount:'floor',system:'power',x,y,elevation:0,loadW});
  const a=socket('md-a',2300,1000,1400),b=socket('md-b',600,1000,1000);
  const fixed={id:'mc-user',no:'WL1',name:'手工回路',kind:'socketGeneral',deviceIds:[b.id],origin:'user',routeMode:'floor'};
  const base={...defaultMep,devices:[host,a,b],circuits:[fixed]};
  const suggestion=n.suggestCircuits(base,plan,{});
  assert.deepEqual(suggestion.circuits[0],fixed);
  assert.equal(suggestion.circuits[1].kind,'kitchen');
  assert.equal(suggestion.circuits[1].computed.loadW,1400);
  assert.notEqual(suggestion.circuits[1].no,fixed.no);
}

{
  const floor=(id,kind,system,x,y,z,extra={})=>({id,kind,system,name:kind,x,y,elevation:z,
    mount:'floor',placement:{kind:'floor',roomId:'living',x,y},source:'user',...extra});
  const panel=floor('md-panel','panel','power',500,500,1300);
  const light=floor('md-light','sconce','lighting',2000,500,1600);
  const d1=floor('md-sw1','switch','lighting',900,500,1300,{switchMode:'double',pairedSwitchId:'md-sw2',controls:[light.id]});
  const d2=floor('md-sw2','switch','lighting',1500,500,1300,{switchMode:'double',pairedSwitchId:d1.id,controls:[light.id]});
  const mep=model.normalize({...defaultMep,devices:[panel,light,d1,d2]},simple,{});
  Object.assign(mep,n.suggestCircuits(mep,simple,{}));
  const networks=n.generateRoutes(mep,simple,{});
  assert.ok(networks.runs.length>0);
  assert.deepEqual(networks,n.generateRoutes(mep,simple,{}));
  assert.ok(networks.runs.some(r=>r.conductors.filter(w=>w.role==='control').length===2),'two traveller conductors');
  const audited=model.validate({...mep,...networks,findings:undefined},simple,{});
  assert.ok(audited.runs.every(r=>r.from?.nodeId || r.from?.portId));
  assert.ok(audited.runs.every(r=>r.to?.nodeId || r.to?.portId));
  const quantities=n.takeoff(audited,{plan:simple,state:{}});
  const conduit=quantities.materials.find(m=>m.name==='线管');
  assert.equal(conduit.quantity,quantities.runs.reduce((s,r)=>s+r.lengthM,0));
  assert.ok(quantities.materials.some(m=>m.name==='导线采购预留'));
  const hand={...audited.runs[0],id:'mr-edited',source:'user'};
  const reroute=n.generateRoutes({...audited,runs:[hand]},simple,{});
  assert.deepEqual(reroute.runs[0],hand);
}

{
  const place=(id,kind,x,z,confirmed)=>({id,kind,system:'drain',name:kind,x,y:700,elevation:0,
    mount:'floor',placement:{kind:'floor',roomId:'living',x,y:700},source:'user',
    ports:[{id:kind==='stack'?'in':'out',medium:'drain',x:0,y:0,z,diameter:50,...(confirmed ? {confirmed} : {})}]});
  const port=place('md-drain','floorDrain',600,-35,true);
  const stack=place('md-stack','stack',2200,-120,true);
  const state={};
  const input=model.normalize({...defaultMep,settings:{floorScreed:200},devices:[port,stack]},simple,state);
  const result=n.generateRoutes(input,simple,state);
  assert.ok(result.runs.length>0,'verified drain fixture and stack can be routed');
  for(const run of result.runs){
    assert.equal(run.system,'drain');
    const [a,b]=run.nodes, len=Math.hypot(b.x-a.x,b.y-a.y);
    assert.ok(a.z-b.z + 1e-7 >= len*.025,'every horizontal segment has minimum downward slope');
  }
  const unmeasured=model.normalize({...input,devices:[port,place(stack.id,'stack',2200,-120,false)]},simple,state);
  const provisional=n.generateRoutes(unmeasured,simple,state);
  assert.equal(provisional.runs.length,0,'unknown measured stack level is not treated as known');
  assert.ok(provisional.pending.some(f=>f.kind==='riser'));
}

{
  const fixture=(id,kind,x)=>({id,kind,name:kind,system:'lighting',x,y:700,elevation:0,
    mount:'floor',placement:{kind:'floor',roomId:'living',x,y:700},source:'user'});
  const control={...fixture('md-control','switch',600),controls:['md-linked']};
  const linked=fixture('md-linked','sconce',1200);
  const unlinked=fixture('md-unlinked','sconce',2100);
  const input=model.normalize({...defaultMep,devices:[control,linked,unlinked]},simple,{});
  Object.assign(input,n.suggestCircuits(input,simple));
  const output=n.generateRoutes(input,simple);
  assert.ok(output.pending.some(row=>row.kind==='panel' && row.blocksExport && !row.resolved));
  assert.ok(output.runs.length>0,'known switch-to-light controls can produce a local routing proposal');
  assert.deepEqual(output.generatedRunIds,output.runs.map(run=>run.id));
  assert.ok(output.runs.every(run=>run.system==='lighting' && run.pending && run.source==='auto'));
  const terminals=output.runs.flatMap(run=>[run.from?.deviceId,run.to?.deviceId]).filter(Boolean);
  assert.deepEqual([...new Set(terminals)].sort(),[control.id,linked.id].sort(),'no inferred link to an unassigned lamp');
  assert.ok(output.runs.some(run=>run.conductors.some(wire=>wire.role==='control')));
  const emptyPanel={...fixture('recognized-panel','panel',1700),system:'power',source:'ai',ports:[],pending:true};
  const blocked=model.normalize({...input,devices:[...input.devices,emptyPanel]},simple,{});
  const blockedResult=n.generateRoutes(blocked,simple);
  assert.ok(blockedResult.findings.some(row=>row.message==='户内配电箱已定位，缺少可用接线端口' &&
    row.objectIds.includes(emptyPanel.id)), 'a recognized panel without terminals is reported at its location');
  assert.deepEqual(blockedResult.generatedRunIds,output.generatedRunIds,'missing panel terminals only block feeder wiring');
  const check=(data,routes)=>globalThis.MepRules.check({...data,runs:routes.runs,nodes:routes.nodes},simple);
  const disconnected=check(blocked,blockedResult).filter(row=>row.code==='I-LIGHTING-UNCONNECTED');
  assert.ok(disconnected.some(row=>row.deviceIds.includes(linked.id) && row.message.includes('局部接线')));
  assert.ok(disconnected.some(row=>row.deviceIds.includes(unlinked.id) && row.message.includes('尚未接线')));

  const boardWithReferencePorts={...emptyPanel,pending:false,ports:globalThis.MepCatalog.devices.panel.ports.map(port=>({...port,confirmed:false}))};
  const withBoard={...blocked,devices:blocked.devices.map(device=>device.id===emptyPanel.id ? boardWithReferencePorts : device)};
  const withReference=n.generateRoutes(withBoard,simple);
  const boardRuns=withReference.runs.filter(run=>[run.from?.deviceId,run.to?.deviceId].includes(emptyPanel.id));
  assert.ok(boardRuns.length>0 && boardRuns.every(run=>run.pending),'reference ports permit a pending feeder route');
  assert.ok(!check(withBoard,withReference).some(row=>row.code==='I-LIGHTING-UNCONNECTED'),'geometry connects all lamps in the circuit');

  const fromDrawing={...withBoard,devices:withBoard.devices.map(device=>{
    if (device.id!==emptyPanel.id) return device;
    const {ports,...drawnBoard}=device;
    return drawnBoard;
  })};
  const drawingState={mepMeta:{source:'drawing',evidence:[{objectId:emptyPanel.id}]}};
  const drawingRoutes=n.generateRoutes(fromDrawing,simple,drawingState);
  const drawingFeeds=drawingRoutes.runs.filter(run=>run.from?.deviceId===emptyPanel.id);
  assert.ok(drawingFeeds.length && drawingFeeds.every(run=>run.pending),'catalog terminals on recognized boards remain pending');
  assert.ok(drawingRoutes.pending.some(row=>row.kind==='panel' && row.deviceIds.includes(emptyPanel.id)));

  const newLamp=fixture('new-light','sconce',2600);
  const saved={...withBoard,devices:[...withBoard.devices,newLamp]};
  const regenerated=n.generateRoutes(saved,simple);
  assert.ok(regenerated.findings.some(row=>row.code==='I-LIGHTING-UNASSIGNED'&&row.objectIds.includes(newLamp.id)),
    'a fixture added after the circuit was saved is reported explicitly');
  assert.ok(regenerated.runs.every(run=>run.from?.deviceId!==newLamp.id&&run.to?.deviceId!==newLamp.id));
  const withoutControls={...input,devices:input.devices.map(device=>device.id===control.id ? {...device,controls:[]} : device)};
  assert.equal(n.generateRoutes(withoutControls,simple).runs.length,0);
}

{
  const recognized={id:'mr-from-drawing',kind:'pipeCold',system:'supplyCold',diameter:20,routeMode:'floor',
    nodes:[p(650,950,-50),p(1650,950,-50)],source:'auto',pending:true};
  const existing={...defaultMep,runs:[recognized]};
  const state={mepMeta:{source:'drawing',evidence:[{objectId:recognized.id,location:'厨房'}]}};
  const result=n.generateRoutes(existing,simple,state);
  assert.deepEqual(result.runs,[recognized],
    'regenerating estimates preserves routes backed by drawing evidence');
  assert.deepEqual(result.generatedRunIds,[], 'existing drawing segments are not a new proposal');
  assert.deepEqual(n.generateRoutes(existing,simple).runs,[], 'obsolete estimates are still recomputed');
}

{
  const floor=(id,kind,x)=>({id,kind,name:kind,system:'weak',x,y:600,elevation:0,
    mount:'floor',placement:{kind:'floor',roomId:'living',x,y:600},source:'user'});
  const here={...defaultMep,devices:[floor('md-data-box','weakPanel',350),
    floor('md-data1','network',750),floor('md-data2','network',1750)]};
  const mep=model.normalize(here,simple,{});
  Object.assign(mep,n.suggestCircuits(mep,simple));
  const {findings,...generated}=n.generateRoutes(mep,simple);
  assert.equal(findings.length,0);
  const audited=model.validate({...mep,...generated},simple,{});
  assert.ok(audited.runs.some(r=>r.signals?.length===2),'weak outlets have separate cables in the shared physical run');
  const bom=n.takeoff(audited).materials;
  assert.ok(bom.find(item=>item.name==='弱电线缆').quantity>bom.find(item=>item.name==='线管').quantity);
}

console.log('MEP routing, circuit suggestions and takeoff passed');
