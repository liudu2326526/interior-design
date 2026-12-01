import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validatePlan} from '../lib/codex/plan.mjs';

const source=globalThis.InteriorWindowHeights;
const room={id:'inside',name:'Room',poly:[[0,0],[4000,0],[4000,3000],[0,3000]]};
const example={walls:[[0,-200,4000,0,'e',2600]],wins:[[100,-200,1100,0]],rooms:[room]};
const measured={sill:725,head:2310,sillSource:'drawing',headSource:'ai'};

test('normalizes independent origins and rejects malformed heights on server import',()=>{
  const imported=validatePlan({...example,windowHeights:{win0:measured}});
  assert.equal(imported.ok,true);
  assert.deepEqual(imported.plan.windowHeights.win0,{...measured,origin:measured});
  for (const invalid of [{...measured,head:600},{...measured,origin:{sill:0,head:0}},{...measured,sillSource:'unknown'}]){
    assert.equal(validatePlan({...example,windowHeights:{win0:invalid}}).ok,false);
  }
  const short={...example,walls:[[0,-200,4000,0,'e',1900]],windowHeights:{win0:measured}};
  assert.match(validatePlan(short).error,/墙高 1900/);
  const arc={from:[500,0],to:[1500,0],sweep:60,thickness:80};
  const arcPlan={...short,walls:[{...arc,kind:'e',height:2000}],wins:[arc]};
  assert.match(validatePlan(arcPlan).error,/墙高 2000/);
  assert.equal(validatePlan({...arcPlan,walls:[{...arc,kind:'e',height:2600}]}).ok,true);
  assert.throws(()=>source.normalizeMap({win2:measured},1));
  assert.deepEqual(source.normalizeBay({sillHeight:620}),{sillHeight:620});
});

// Load the same plain scripts used by the browser. There is no canvas or WebGL
// dependency in plan, arc, or elevation calculations.
const App=globalThis.App={geom:{},plan:{},store:{ui:{},state:{demolished:[]}},draw2d:{},
  core:{tr:zh=>zh,deepCopy:structuredClone,numOr:value=>Number(value)||0}};
await import('../js/plan.js');
await import('../js/geom.js');
await import('../js/ceiling-model.js');
await import('../js/window-height.js?browser');
function install(fixture){
  const result=App.plan.sanitizePlan(fixture);
  assert.equal(result.ok,true,result.errors.join(' '));
  App.store.PLAN=result.plan;
  App.store.WALLS=result.plan.walls.map(s=>Array.isArray(s) ? s : [...App.geom.curveBounds(App.geom.curvedSpan(s)),s.kind,s.height,App.geom.curvedSpan(s)]);
  App.store.WINS=result.plan.wins.map(s=>Array.isArray(s) ? s : [...App.geom.curveBounds(App.geom.curvedSpan(s)),App.geom.curvedSpan(s)]);
  App.store.ROOMS=result.plan.rooms.map(r=>r.arcs?.length ? {...r,vertices:r.poly,poly:App.geom.roomOutline(r)} : r);
  App.store.planRev=(App.store.planRev ?? 0)+1;
  App.windowHeight.syncBaySills(result.plan);
}
App.store.installPlan=install;
App.store.mutate=fn=>fn();
App.draw2d.renderOpenings=()=>{};

test('legacy estimates, partial edits and restore use one height interval and provenance',()=>{
  install(example);
  assert.equal(App.windowHeight.values(0).sill,1400);
  install({...example,windowHeights:{win0:measured}});
  App.windowHeight.setWindow(0,{head:2500});
  const changed=App.windowHeight.values(0);
  assert.deepEqual([changed.sill,changed.head,changed.sillSource,changed.headSource],[725,2500,'drawing','user']);
  assert.equal(changed.limit,2600);
  assert.throws(()=>App.windowHeight.setWindow(0,{head:2601}),/墙高/);
  App.windowHeight.setWindow(0,{sill:800});
  App.windowHeight.setWindow(0,{},'sill');
  assert.deepEqual([App.windowHeight.values(0).sill,App.windowHeight.values(0).head],[725,2500]);
  assert.deepEqual([App.windowHeight.values(0).sillSource,App.windowHeight.values(0).headSource],['drawing','user']);
  App.windowHeight.setWindow(0,{},true);
  assert.deepEqual(App.store.PLAN.windowHeights.win0,{...measured,origin:measured});
  const low={...example,walls:[[0,-200,4000,0,'e',2200]]};
  assert.equal(App.plan.sanitizePlan({...low,windowHeights:{win0:measured}}).ok,false);
  const design={...example,walls:[[0,-200,4000,0,'e']],windowHeights:{win0:measured}};
  install(design);
  assert.throws(()=>App.windowHeight.validateScene(App.store.PLAN,{baseHeight:2800,rooms:{inside:{baseHeight:2000}}}),/墙高/);
  assert.doesNotThrow(()=>App.windowHeight.validateScene(App.store.PLAN,{baseHeight:2800,rooms:{}}));
});

test('curved bay façades take their own platform elevation, preserve measured heads and restore',()=>{
  const bay={id:'bay',poly:[[500,0],[500,-600],[2500,-600],[2500,0]],arcs:[{edge:1,sweep:30}],
    bay:{roomId:'inside',openingEdges:[3],sillHeight:450,sillSource:'drawing'}};
  const arc={from:bay.poly[1],to:bay.poly[2],sweep:30,thickness:100};
  install({rooms:[room,bay],walls:[],wins:[arc],windowHeights:{win0:{...measured,headSource:'drawing'}}});
  let window=App.windowHeight.values(0);
  assert.deepEqual([window.bayId,window.sill,window.sillSource],['bay',450,'drawing']);
  const footprint=structuredClone(App.store.PLAN.rooms[1].poly);
  App.windowHeight.setBay('bay',600);
  window=App.windowHeight.values(0);
  assert.deepEqual([window.sill,window.head,window.sillSource,window.headSource],[600,2310,'user','drawing']);
  assert.deepEqual(App.store.PLAN.rooms[1].poly,footprint);
  assert.equal(App.store.PLAN.windowHeights.win0.sill,600);
  assert.equal(App.store.PLAN.rooms[1].counted,false);
  assert.throws(()=>App.windowHeight.setBay('bay',2310));
  App.windowHeight.setBay('bay',null,true);
  assert.equal(App.windowHeight.values(0).sill,450);
  assert.equal(App.windowHeight.values(0).sillSource,'drawing');
});

test('a shared curved mouth follows the interior room rather than the glazed façade',()=>{
  const a=[500,0],b=[2500,0],inside={id:'inside',poly:[a,b,[2500,2000],[500,2000]],arcs:[{edge:0,sweep:30}]};
  const bay={id:'bay',poly:[a,[500,-600],[2500,-600],b],arcs:[{edge:3,sweep:-30}],bay:{}};
  const facade=[500,-650,2500,-550];
  install({rooms:[inside,bay],walls:[],wins:[facade]});
  const geometry=App.windowHeight.layout();
  assert.deepEqual([geometry.bays[0].roomId,geometry.bays[0].mouths[0].i,geometry.heights[0].bayId],['inside',3,'bay']);
  const reversed={...inside,poly:[...inside.poly].reverse(),arcs:[{edge:2,sweep:-30}]};
  install({rooms:[reversed,bay],walls:[],wins:[facade]});
  assert.deepEqual(App.windowHeight.layout().bays[0].mouths.map(edge=>edge.roomId),['inside']);
});

test('neighboring bays retain independent elevations and the nearest façade wins',()=>{
  const bay=(id,y,height)=>({id,name:id,poly:[[0,y],[2000,y],[2000,y+300],[0,y+300]],
    bay:{openingEdges:[2],sillHeight:height}});
  const bays=[bay('first',25,550),bay('nearest',0,400)];
  install({rooms:[room,...bays],walls:[],wins:[[100,-30,1900,30]]});
  assert.equal(App.windowHeight.values(0).bayId,'nearest');
  assert.equal(App.windowHeight.values(0).sill,400);
  App.windowHeight.setBay('first',620);
  assert.equal(App.windowHeight.values(0).sill,400);
});
