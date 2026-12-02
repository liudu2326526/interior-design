import assert from 'node:assert/strict';
import test from 'node:test';
import '../js/ceiling-model.js';
import '../js/mep-catalog.js';
import '../js/mep-placement.js';
import '../js/mep-model.js';
import '../js/mep-network.js';
import '../js/mep-rules.js';

const {check,readiness} = globalThis.MepRules;
const room = (type='living') => ({
  id:'room',name:'样例',type,poly:[[0,0],[1000,0],[1000,1000],[0,1000]],at:[500,500],
});
const plan = (type='living',changes={}) => ({
  name:'验收样例',bounds:{x:0,y:0,w:1000,h:1000},walls:[],doors:[],wins:[],slides:[],
  rooms:[room(type)], ...changes,
});
const site = {
  panelConfirmed:true,riserConfirmed:true,supplyConfirmed:true,structureConfirmed:true,
};
const data = (changes={}) => ({
  version:1,devices:[],circuits:[],runs:[],nodes:[],pending:[],settings:{site},...changes,
});
const fixture = (id,kind,system,changes={}) => ({
  id,kind,system,name:id,mount:'surface',elevation:300,x:200,y:200,source:'user',...changes,
});
const panel = fixture('board','panel','power');
const socket = fixture('s','socket','power',{x:800,loadW:800,circuitId:'c'});
const powerCircuit = {
  id:'c',no:'WL1',name:'插座',kind:'socketGeneral',routeMode:'wall',origin:'user',
  breaker:{amp:16,rcd:true,rcdMa:30,poles:1,curve:'C'},
  cable:{model:'BV',section:2.5,cores:3,pe:true,ampacity:20,basis:'确认的产品与敷设资料'},
  conduit:{material:'PVC',diameter:20,innerDiameter:17},deviceIds:[socket.id],
};
const nodes = (...points) => points.map(([x,y,z])=>({x,y,z}));
const electric = {
  id:'electric',system:'power',kind:'conduit',source:'user',routeMode:'wall',diameter:20,outerDiameter:20,
  innerDiameter:17,circuitId:powerCircuit.id,from:{deviceId:panel.id,portId:'L'},
  to:{deviceId:socket.id,portId:'L'},nodes:nodes([200,200,300],[800,200,300]),
  conductors:['L','N','PE'].map(role=>({role,circuitId:powerCircuit.id,outerDiameter:3.9,section:2.5})),
};
const expectCode = (findings,code,objectId,severity='error') => {
  const result = findings.find(row=>row.code===code && row.severity===severity &&
    (!objectId || row.objectIds.includes(objectId)));
  assert.ok(result,`缺少 ${severity} ${code}${objectId ? ' · '+objectId : ''} · ${findings.map(row=>row.code).join(', ')}`);
  return result;
};
const expectClear = (findings,...codes) => {
  assert.deepEqual(findings.filter(row=>codes.includes(row.code)).map(row=>row.code),[],
    `合规样例应清除：${codes.join(', ')}`);
};

test('正式出图重新校核现场事实和实体端口，不采信状态中的既有校核结果',()=>{
  const valid = data({devices:[panel,socket],circuits:[powerCircuit],runs:[electric]});
  const verified=readiness(valid,plan());
  assert.equal(verified.ok,true);
  expectClear(verified.findings,'E-ROUTE-DISCONNECTED','E-OFFICIAL-PENDING');
  let unsafe = {...valid,findings:[],settings:{site:{...site,structureConfirmed:false}}};
  expectCode(readiness(unsafe,plan()).blocking,'E-OFFICIAL-PENDING');
  unsafe = {...valid,runs:[{...electric,nodes:nodes([200,200,300],[700,200,300])}]};
  const result = readiness(unsafe,plan());
  assert.equal(result.ok,false);
  expectCode(result.blocking,'E-ROUTE-DISCONNECTED','electric');
  const unresolved = {...valid,pending:[{id:'supply',kind:'panel',message:'配电箱待核实',
    deviceIds:[panel.id],at:[panel.x,panel.y],resolved:false}]};
  expectCode(readiness(unresolved,plan()).blocking,'E-OFFICIAL-PENDING',panel.id);
  assert.equal(readiness({...unresolved,pending:[{...unresolved.pending[0],resolved:true}]},plan()).ok,true);
});

test('按 220 V 校核负荷、额定值、现场载流量和电器类型',()=>{
  const heavy = {...socket,loadW:3200};
  const overload = check(data({devices:[heavy],circuits:[powerCircuit]}),plan());
  expectCode(overload,'E-LOAD-OVER','s');
  const wrong = {...powerCircuit,cable:{...powerCircuit.cable,section:1.5,ampacity:14}};
  const problems = check(data({devices:[socket],circuits:[wrong]}),plan());
  expectCode(problems,'E-CABLE-UNDERSIZE','c');
  expectCode(problems,'E-BREAKER-MISMATCH','c');
  expectCode(check(data({devices:[socket]}),plan()),'E-DEVICE-NO-CIRCUIT','s');
  expectCode(check(data({circuits:[powerCircuit]}),plan()),'E-CIRCUIT-EMPTY','c','warn');
  expectClear(check(data({devices:[socket],circuits:[powerCircuit]}),plan()),
    'E-LOAD-OVER','E-CABLE-UNDERSIZE','E-BREAKER-MISMATCH','E-DEVICE-NO-CIRCUIT','E-CIRCUIT-EMPTY');
});

test('照明、厨房、空调、热水器检查回路用途和插座保护',()=>{
  const kinds = [
    ['mirrorLight','lighting','lighting','E-LIGHT-SOCKET-SHARED'],
    ['socketKitchen','power','kitchen','E-KITCHEN-SEPARATE'],
    ['socketWater','power','bathroom','E-BATH-SEPARATE'],
    ['acWall','power','ac','E-AC-SEPARATE'],
    ['heaterSocket','power','waterHeater','E-HEATER-SEPARATE'],
  ];
  for (const [kind,system,circuitKind,code] of kinds) {
    const d=fixture('target',kind,system);
    const circuit={...powerCircuit,deviceIds:[socket.id,d.id]};
    expectCode(check(data({devices:[socket,d],circuits:[circuit]}),plan()),code,d.id);
    const dedicated={...powerCircuit,id:'dedicated',kind:circuitKind,deviceIds:[d.id],
      cable:{...powerCircuit.cable,section:4}};
    expectClear(check(data({devices:[socket,d],circuits:[powerCircuit,dedicated]}),plan()),code);
  }
  const noRcd = {...powerCircuit,breaker:{...powerCircuit.breaker,rcdMa:100}};
  expectCode(check(data({devices:[socket],circuits:[noRcd]}),plan()),'E-SOCKET-RCD','s');
  expectCode(check(data({devices:[socket],circuits:[noRcd]}),plan('bathroom')),'E-WET-ROOM-RCD','s');
  expectClear(check(data({devices:[socket],circuits:[powerCircuit]}),plan()),'E-SOCKET-RCD');
  const bath={...powerCircuit,kind:'bathroom',cable:{...powerCircuit.cable,section:4}};
  expectClear(check(data({devices:[socket],circuits:[bath]}),plan('bathroom')),'E-WET-ROOM-RCD');
  const second={...socket,id:'s2'};
  expectCode(check(data({devices:[socket,second],circuits:[{...powerCircuit,deviceIds:['s','s2']}],
    settings:{site,socketLimit:1}}),plan()),'E-SOCKET-COUNT','c');
  expectClear(check(data({devices:[socket,second],circuits:[{...powerCircuit,deviceIds:['s','s2']}],
    settings:{site,socketLimit:2}}),plan()),'E-SOCKET-COUNT');
});

test('大功率负荷独立分路，双控互相配对且共享同一组灯',()=>{
  const heavy=fixture('cook','socket16','power',{x:300,loadW:2400});
  const shared={...powerCircuit,deviceIds:[socket.id,heavy.id]};
  const kitchen={...powerCircuit,id:'heavy',deviceIds:[heavy.id]};
  expectCode(check(data({devices:[socket,heavy],circuits:[shared]}),plan()),'E-HIGH-LOAD-SEPARATE',heavy.id);
  expectClear(check(data({devices:[socket,heavy],circuits:[powerCircuit,kitchen]}),plan()),'E-HIGH-LOAD-SEPARATE');
  const sw=fixture('s1','switch','lighting',{switchMode:'double',pairedSwitchId:'s2',controls:['lamp']});
  const second=fixture('s2','switch','lighting',{x:400,switchMode:'double',controls:['lamp']});
  const lamp=fixture('lamp','mirrorLight','lighting',{x:500,loadW:10});
  const lighting={...powerCircuit,kind:'lighting',deviceIds:[sw.id,second.id,lamp.id]};
  expectCode(check(data({devices:[sw,second,lamp],circuits:[lighting]}),plan()),'E-CONTROL-TOPOLOGY',sw.id);
  expectClear(check(data({devices:[sw,{...second,pairedSwitchId:sw.id},lamp],circuits:[lighting]}),plan()),
    'E-CONTROL-TOPOLOGY');
});

test('导管填充按成品外径算，并将未知尺寸保留为待确认',()=>{
  const base = data({devices:[panel,socket],circuits:[powerCircuit]});
  const narrow = {...electric,innerDiameter:10,conductors:electric.conductors.map(w=>({...w,outerDiameter:4}))};
  const failed=check({...base,runs:[narrow]},plan());
  expectCode(failed,'E-CONDUIT-FILL','electric');
  const okay = {...narrow,innerDiameter:12};
  expectClear(check({...base,runs:[okay]},plan()),'E-CONDUIT-FILL','E-CIRCUIT-CONDUIT');
  const mismatched={...okay,conductors:okay.conductors.map(w=>w.role==='L' ? {...w,section:1.5} : w)};
  expectCode(check({...base,runs:[mismatched]},plan()),'E-CIRCUIT-CONDUIT','electric');
  const uncertain = {...okay,conductors:okay.conductors.map(w=>({...w,outerDiameter:undefined}))};
  const result=readiness({...base,runs:[uncertain]},plan());
  assert.equal(result.ok,false);
  assert.ok(result.blocking.some(row=>row.code==='I-PENDING' && row.message.includes('净内径')));
});

test('逐段复核排水方向、坡度、埋深、端口标高和存水弯',()=>{
  const drain = fixture('d','basinDrain','drain',{x:200,spec:{trap:true}});
  const stack = fixture('stack','stack','drain',{x:800,elevation:220,
    ports:[{id:'in',medium:'drain',x:0,y:0,z:0,diameter:110,confirmed:true}]});
  const run = {
    id:'dr',kind:'pipeDrain',system:'drain',diameter:50,source:'user',routeMode:'wall',
    slopePermille:25,nodes:nodes([200,200,300],[500,200,270],[800,200,220]),
    from:{deviceId:'d',portId:'out'},to:{deviceId:'stack',portId:'in'},
  };
  const base = data({devices:[drain,stack],runs:[run]});
  assert.equal(readiness(base,plan()).ok,true);
  expectClear(check(base,plan()),'W-DRAIN-BACKFALL','W-DRAIN-SLOPE','W-TRAP','W-STACK-PENDING','W-DRAIN-LENGTH');
  const broken = {...run,nodes:nodes([200,200,300],[500,200,320],[800,200,220])};
  expectCode(check({...base,runs:[broken]},plan()),'W-DRAIN-BACKFALL','dr');
  expectCode(check({...base,runs:[{...run,nodes:nodes([200,200,300],[500,200,294],[800,200,220])}]},plan()),
    'W-DRAIN-SLOPE','dr');
  expectCode(check({...base,devices:[{...drain,spec:{trap:false}},stack]},plan()),'W-TRAP','d');
  expectCode(check({...base,devices:[drain,{...stack,ports:stack.ports.map(p=>({...p,confirmed:false}))}]},plan()),
    'W-STACK-PENDING','stack','info');
  const tooDeep = {...run,routeMode:'floor',nodes:nodes([200,200,-80],[800,200,-100])};
  expectCode(check({...base,runs:[tooDeep]},plan()),'W-FLOOR-THICKNESS','dr');
  expectClear(check({...base,runs:[tooDeep],settings:{site,floorScreed:125}},plan()),'W-FLOOR-THICKNESS');
  expectCode(check({...base,settings:{site,maxDrainHorizontal:400}},plan()),'W-DRAIN-LENGTH','dr','warn');
});

test('墙、门洞、吊顶和分系统间距按实体管段校核',()=>{
  const base=data({devices:[panel,socket],circuits:[powerCircuit],runs:[electric]});
  const wall=[450,0,550,1000,'b'];
  const withDoor=plan('living',{walls:[wall],doors:[{rect:[450,100,550,300]}]});
  expectCode(check(base,plan('living',{walls:[wall]})),'E-WALL-PENETRATION','electric');
  expectClear(check(base,withDoor),'E-WALL-PENETRATION','E-DOOR-HEAD');
  const high={...electric,nodes:nodes([200,200,2300],[800,200,2300])};
  expectCode(check({...base,runs:[high]},withDoor),'E-DOOR-HEAD','electric');
  const ceilingRun={...high,routeMode:'ceiling'};
  expectCode(check({...base,runs:[ceilingRun]},plan()),'E-CEILING-ZONE','electric');
  const ceiling={version:1,baseHeight:2800,rooms:{room:{zones:[{id:'full',drop:700,poly:room().poly,holes:[]}]}}};
  expectClear(check({...base,runs:[ceilingRun]},plan(),{ceiling}),'E-CEILING-ZONE');
  const weak={...electric,id:'weak',system:'weak',nodes:nodes([200,300,300],[800,300,300])};
  expectCode(check({...base,runs:[electric,weak]},plan()),'E-STRONG-WEAK','electric');
  expectClear(check({...base,runs:[electric,{...weak,nodes:nodes([200,700,300],[800,700,300])}]},plan()),'E-STRONG-WEAK');
  const cold={...electric,id:'cold',kind:'pipeCold',system:'supplyCold',nodes:nodes([200,300,300],[800,300,300])};
  expectCode(check({...base,runs:[electric,cold]},plan()),'E-WATER-POWER','electric');
  expectClear(check({...base,runs:[electric,{...cold,nodes:nodes([200,700,300],[800,700,300])}]},plan()),'E-WATER-POWER');
  const hot={...cold,id:'hot',kind:'pipeHot',system:'supplyHot',nodes:nodes([200,350,300],[800,350,300])};
  expectCode(check({...base,runs:[cold,hot]},plan()),'W-HOT-COLD','cold','warn');
  expectClear(check({...base,runs:[cold,{...hot,nodes:nodes([200,700,300],[800,700,300])}]},plan()),'W-HOT-COLD');
});

test('路径禁止斜走、越界和穿过走地家具包络',()=>{
  const base=data({devices:[panel,socket],circuits:[powerCircuit]});
  const outside={...electric,nodes:nodes([200,200,300],[1200,200,300])};
  const diagonal={...electric,nodes:nodes([200,200,300],[800,500,300])};
  expectCode(check({...base,runs:[outside]},plan()),'E-ROUTE-OUTSIDE','electric');
  expectCode(check({...base,runs:[diagonal]},plan()),'E-ROUTE-NONORTHOGONAL','electric');
  expectClear(check({...base,runs:[electric]},plan()),'E-ROUTE-OUTSIDE','E-ROUTE-NONORTHOGONAL');
  const floorRun={...electric,routeMode:'floor',nodes:nodes([200,200,-25],[800,200,-25])};
  const cabinet={id:'f',type:'cabinet',cx:500,cy:200,w:180,d:180};
  expectCode(check({...base,runs:[floorRun]},plan(),{furniture:[cabinet]}),'E-ROUTE-FURNITURE','electric');
  expectClear(check({...base,runs:[floorRun]},plan(),{furniture:[{...cabinet,cy:700}]}),'E-ROUTE-FURNITURE');
});

test('同一位置的局部重叠要合并，正常分叉相接可保留',()=>{
  const partial={...electric,id:'partial',nodes:nodes([900,200,300],[700,200,300])};
  const input=data({devices:[panel,socket],circuits:[powerCircuit],runs:[electric,partial]});
  expectCode(check(input,plan()),'E-ROUTE-DUPLICATE','partial');
  const touching={...partial,nodes:nodes([900,200,300],[800,200,300])};
  const good=check({...input,runs:[electric,touching]},plan());
  assert.ok(!good.some(row=>row.code==='E-ROUTE-DUPLICATE'));
});

test('湿区、燃气间距和装配异常具有稳定且可定位的结果',()=>{
  const shower={id:'f',type:'shower',cx:700,cy:350,w:300,d:300,rot:0};
  const bathState={furniture:[shower]};
  const water = fixture('w','washerTap','supplyCold');
  const gas = fixture('gas','gasMeter','gas',{x:790});
  const outside={...socket,id:'outside',x:1200};
  const base=data({devices:[socket,water,gas,outside],circuits:[powerCircuit]});
  const result=check(base,plan('bathroom'),bathState);
  expectCode(result,'E-WET-ZONE-SOCKET','s');
  expectCode(result,'E-GAS-CLEARANCE','gas');
  expectCode(result,'E-OUTSIDE-ROOM','outside');
  expectCode(result,'W-FLOOR-DRAIN','room');
  expectCode(result,'W-MAIN-VALVE','w','warn');
  assert.deepEqual(check(base,plan('bathroom'),bathState),result);
  const goodSocket={...socket,x:50,y:950};
  const goodGas={...gas,x:900,y:30};
  const goodOutside={...outside,x:100,y:900};
  const floorDrain=fixture('floor-drain','floorDrain','drain',{x:300,y:350,elevation:0,spec:{trap:true}});
  const valve=fixture('main-valve','mainValve','supplyCold');
  expectClear(check({...base,devices:[goodSocket,water,goodGas,goodOutside,floorDrain,valve]},plan('bathroom'),bathState),
    'E-WET-ZONE-SOCKET','E-GAS-CLEARANCE','E-OUTSIDE-ROOM','W-FLOOR-DRAIN','W-MAIN-VALVE');
});

test('装配与空腔提醒基于实际房间、开口和吊顶分区',()=>{
  const doorPlan=plan('living',{doors:[{rect:[750,170,900,230]}]});
  const sw=fixture('switch','switch','lighting',{x:200,elevation:3500});
  const highOnWall={...sw,mount:'wall',
    placement:{kind:'wall',hostId:'wall-a',along:200,side:1,centerHeight:3500}};
  const supported=plan('living',{walls:[[0,-180,1000,0,'n',4000]],
    wallMountIds:{w0:'wall-a'},doors:doorPlan.doors});
  expectCode(check(data({devices:[highOnWall]}),supported),'E-HEIGHT','switch','warn');
  expectClear(check(data({devices:[{...highOnWall,placement:{...highOnWall.placement,centerHeight:1300}}]}),supported),'E-HEIGHT');
  const veryFar=plan('living',{doors:[{rect:[900,900,1000,1000]}]});
  expectCode(check(data({devices:[sw]}),veryFar),'E-DOOR-SWITCH','switch','warn');
  assert.ok(!check(data({devices:[{...sw,x:500}]}),doorPlan).some(row=>row.code==='E-DOOR-SWITCH'));
  const cabinet={id:'cab',type:'cabinet',cx:240,cy:250,w:300,d:300};
  expectCode(check(data({devices:[panel]}),plan(),{furniture:[cabinet]}),'E-PANEL-POSITION','board','warn');
  assert.ok(!check(data({devices:[panel]}),plan(),{furniture:[{...cabinet,cx:800,cy:800}]})
    .some(row=>row.code==='E-PANEL-POSITION'));
  const base=data({devices:[panel,socket],circuits:[powerCircuit],runs:[electric]});
  const chase=plan('living',{walls:[[250,160,750,240,'n']]});
  expectCode(check(base,chase),'E-CHASE-DEPTH','electric');
  const shortShallow=plan('living',{walls:[[430,180,520,220,'n']]});
  const shortRun={...electric,nodes:nodes([400,200,300],[550,200,300])};
  expectClear(check({...base,runs:[shortRun]},shortShallow),'E-CHASE-DEPTH');
  const ceiling={version:1,baseHeight:2800,rooms:{room:{zones:[{id:'ceil',drop:150,
    poly:room().poly,holes:[]}]}}};
  const highRun={...electric,routeMode:'ceiling',nodes:nodes([200,200,2500],[800,200,2500])};
  expectCode(check({...base,runs:[highRun]},plan(),{ceiling}),'E-CEILING-VOID','electric');
  const proper={...highRun,nodes:nodes([200,200,2730],[800,200,2730])};
  assert.ok(!check({...base,runs:[proper]},plan(),{ceiling}).some(row=>row.code==='E-CEILING-VOID'));
});

test('末端压力估算包含前级管段，湿区和排烟要求可定位',()=>{
  const floor=plan('living',{rooms:[
    {...room(),poly:[[0,0],[500,0],[500,1000],[0,1000]]},
    {...room('bathroom'),id:'bath',poly:[[500,0],[1000,0],[1000,1000],[500,1000]]},
  ]});
  const valve=fixture('valve','mainValve','supplyCold');
  const tap=fixture('tap','tapCold','supplyCold',{x:800});
  const gas=fixture('heat','heaterGas','supplyHot');
  const branch={id:'joint',kind:'tee',system:'supplyCold',x:400,y:200,z:300,runIds:['pipe-a','pipe-b']};
  const shared={system:'supplyCold',kind:'pipeCold',source:'user',routeMode:'wall',diameter:20};
  const upstream={...shared,id:'pipe-a',nodes:nodes([200,200,300],[400,200,300]),
    from:{deviceId:'valve',portId:'out'},to:{nodeId:'joint'}};
  const downstream={...shared,id:'pipe-b',nodes:nodes([400,200,300],[800,200,300]),
    from:{nodeId:'joint'},to:{deviceId:'tap',portId:'cold'}};
  const input=data({devices:[valve,tap,gas],runs:[upstream,downstream],nodes:[branch],
    settings:{site,inletPressureMPa:.19,minimumPressureMPa:.18995}});
  const result=check(input,floor);
  expectCode(result,'W-SUPPLY-PRESSURE','tap','warn');
  expectCode(result,'W-WET-WALL','pipe-b','info');
  expectCode(result,'W-HEATER-GAS','heat','warn');
  assert.ok(!check({...input,devices:[valve,tap,{...gas,spec:{flueConfirmed:true}}],
    settings:{...input.settings,inletPressureMPa:.2}},floor)
    .some(row=>row.code==='W-SUPPLY-PRESSURE' || row.code==='W-HEATER-GAS'));
});

test('仅普通提醒可附忽略原因',()=>{
  const both = data({devices:[socket],circuits:[powerCircuit,{...powerCircuit,id:'empty',deviceIds:[]}]});
  const initial=check(both,plan('bathroom'));
  const ordinary=expectCode(initial,'E-CIRCUIT-EMPTY','empty','warn');
  const error=expectCode(initial,'E-BATH-SEPARATE','c');
  const result=check({...both,settings:{site,waivers:[ordinary,error].map(row=>
    ({code:row.code,key:row.key,reason:'确认预留回路'}))}},plan('bathroom'));
  assert.equal(result.find(row=>row.key===ordinary.key).waiverReason,'确认预留回路');
  assert.equal(result.find(row=>row.key===error.key).waived,undefined);
});
