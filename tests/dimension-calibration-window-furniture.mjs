import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../js/ceiling-model.js';
import '../js/furniture-height.js';
import '../js/window-furniture-review.js';

const noop = () => {};
const App = globalThis.App = {
  core:{tr:zh => zh}, dimensionCalibration:{},
  geom:{buildDefs:noop, roomCurves:() => new Map()},
  plan:{sanitizePlan:plan => ({ok:true, plan, errors:[]})},
  ceilingModel:{validate:noop}, ceilingFurniture:{project:noop, current:noop},
  draw2d:{renderDims:noop, renderOpenings:noop}, store:{},
};
await import('../js/dimension-calibration.js');

const start = [200,1500], end = [4000,1500];
function setup(onCommit = noop){
  const store = App.store;
  store.PLAN = {
    bounds:{x:-600,y:-600,w:5400,h:4200},
    walls:[[0,0,200,3000,'e'],[4000,0,4200,3000,'e'],[200,0,4000,200,'e'],[200,2800,4000,3000,'e']],
    wins:[[0,1100,200,1900],[4000,1100,4200,1900]], doors:[], slides:[],
    rooms:[{id:'bed',poly:[[200,200],[4000,200],[4000,2800],[200,2800]],at:[2100,1500]}],
  };
  store.state = {demolished:[],ceiling:{rooms:{}},measures:[],furniture:[
    {id:'west',cx:500,cy:1500,w:1200,d:600,rot:90},
    {id:'east',cx:3700,cy:1500,w:1200,d:600,rot:90},
    {id:'mounted',cx:3900,cy:1300,w:700,d:100,rot:90},
  ]};
  store.installPlan = plan => {store.PLAN = plan;};
  let commits = 0, checks = 0;
  store.mutate = change => {change(); onCommit(store.state); commits++;};
  App.windowFurnitureReview = {inspect(plan,items){
    assert.equal(plan,store.PLAN);
    assert.equal(items,store.state.furniture);
    assert.equal(commits,1);
    checks++;
    return [{furnitureIndex:0,windowIndex:0},{furnitureIndex:1,windowIndex:1},{furnitureIndex:2,windowIndex:0}];
  }};
  return {commits:() => commits,checks:() => checks};
}

test('reviews post-scale windows with the committed furniture positions and unchanged object dimensions', () => {
  const fixture = setup();
  const result = App.dimensionCalibration.resize('x',start,end,7600);
  assert.equal(result.ok,true);
  assert.equal(App.store.PLAN.wins[1][0],7800);
  assert.equal(App.store.state.furniture[1].cx,7200);
  assert.equal(App.store.state.furniture[1].w,1200);
  assert.equal(result.windowFurnitureIssues.length,3);
  assert.equal(fixture.checks(),1);
  assert.equal(fixture.commits(),1);
});

test('single-wall review excludes unrelated pairs and includes items repositioned by their mount', () => {
  const fixture = setup(state => {state.furniture[2].cx += 150;});
  const result = App.dimensionCalibration.moveWall('x',start,end,3950,1);
  assert.deepEqual(App.store.PLAN.wins,[[0,1100,200,1900],[4150,1100,4350,1900]]);
  assert.deepEqual(result.windowFurnitureIssues,[{furnitureIndex:1,windowIndex:1},{furnitureIndex:2,windowIndex:0}]);
  assert.equal(fixture.commits(),1);
});

test('actual window review considers the new clearance and leaves a remote cabinet out of a wall move', () => {
  setup();
  App.windowFurnitureReview = globalThis.InteriorWindowFurnitureReview;
  const {state,PLAN:plan} = App.store;
  for (const f of state.furniture.slice(0,2)) f.type = 'wardrobe';
  Object.assign(state.furniture[1],{baseElevation:0,baseSource:'drawing',bodyHeight:2200,heightSource:'spec'});
  plan.windowHeights = {win1:{sill:800,head:2250,sillSource:'drawing',headSource:'drawing'}};
  const scale = App.dimensionCalibration.resize('x',start,end,4180);
  assert.deepEqual(scale.windowFurnitureIssues.map(i=>[i.furnitureId,i.certainty]),[['west','estimated'],['east','documented']]);
  const moved = App.dimensionCalibration.moveWall('x',start,[4380,1500],4280,1);
  assert.deepEqual(moved.windowFurnitureIssues.map(i=>i.furnitureId),['east']);
  const clear = App.dimensionCalibration.moveWall('x',start,[4480,1500],4680,1);
  assert.deepEqual(clear,{ok:true});
});

test('a failed or unchanged calibration has no review and a failed review preserves successful geometry', () => {
  const fixture = setup();
  assert.equal(App.dimensionCalibration.moveWall('x',start,end,3950,2).ok,false);
  assert.deepEqual(App.dimensionCalibration.resize('x',start,end,3800),{ok:true});
  assert.deepEqual(App.dimensionCalibration.moveWall('x',start,end,3800,1),{ok:true});
  assert.equal(fixture.checks(),0);
  assert.equal(fixture.commits(),0);
  App.windowFurnitureReview.inspect = () => {throw Error('review unavailable');};
  const result = App.dimensionCalibration.moveWall('x',start,end,3950,1);
  assert.deepEqual(result,{ok:true,windowReviewUnavailable:true});
  assert.equal(App.store.PLAN.walls[1][0],4150);
  assert.equal(fixture.commits(),1);
});
