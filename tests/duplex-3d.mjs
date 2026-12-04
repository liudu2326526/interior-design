import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShapeUtils, Vector2 } from '../vendor/three-0.160.0-f01d50594f24/build/three.module.min.js';
import '../js/duplex-3d.js';

const {cutBoundarySegments,cutFloorRing,pointInVoid,stairCrossesOpening,stairTreads,wallSeamPatches,walkSurface}=globalThis.InteriorDuplex3d;
const rectangle=(x0,y0,x1,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
const triangulate=ring=>ShapeUtils.triangulateShape(ring.map(([x,y])=>new Vector2(x,y)),[]);
const area=faces=>faces.reduce((sum,[[ax,ay],[bx,by],[cx,cy]])=>sum+((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))/2,0);
const length=edges=>edges.reduce((sum,[[ax,ay],[bx,by]])=>sum+Math.hypot(bx-ax,by-ay),0);

test('recognizes a stair flight through an opening when every stored point is outside',()=>{
  const opening={poly:rectangle(1300,2850,3419,3650)};
  const path=[[575,2286,0],[575,3275,540],[999,3275,900],[3419.214,3275,2880]];
  assert.ok(path.every(([x,y])=>!pointInVoid({voids:[opening]},x,y)));
  assert.equal(stairCrossesOpening(path,opening),true);
  assert.equal(stairCrossesOpening(path,{poly:rectangle(1300,3700,3419,4600)}),false);
});

test('slab and ceiling cutouts subtract internal, overlapping, and cross-room openings',()=>{
  const room=rectangle(0,0,10,10);
  const crossing={poly:rectangle(8,2,13,8)};
  const internal={poly:rectangle(2,2,4,4).reverse()};
  const overlap={poly:rectangle(3,3,5,5)};
  assert.equal(area(cutFloorRing(room,[crossing,internal,overlap],triangulate)),81);
  assert.equal(length(cutBoundarySegments(room,[crossing])),44);
  assert.equal(length(cutBoundarySegments(room,[internal,internal])),48);
  assert.equal(length(cutBoundarySegments(room,[internal,overlap])),52);
  assert.deepEqual(cutFloorRing(room,[room],triangulate),[]);
  assert.deepEqual(cutBoundarySegments(room,[room]),[]);
});

test('cross-room cutout preserves the filled part of a concave room',()=>{
  const room=[[0,0],[10,0],[10,4],[4,4],[4,10],[0,10]];
  assert.ok(Math.abs(area(cutFloorRing(room,[rectangle(2,2,8,8)],triangulate))-44)<1e-8);
});

test('stacked caps fill the shared wall band within the slab depth and preserve an opening',()=>{
  const exterior=rectangle(0,0,1000,200);
  const lower=[{poly:exterior,top:2800},{poly:rectangle(1000,0,1800,200),top:2520}];
  const upper=[
    {poly:rectangle(100,50,1800,250),bottom:0},
    {poly:rectangle(0,400,1100,600),bottom:0},
    {poly:rectangle(0,0,200,200),bottom:2000},
  ];
  const caps=wallSeamPatches(lower,upper,2880,160,triangulate);
  assert.deepEqual(caps.map(({depth})=>depth),[80]);
  assert.equal(area(cutFloorRing(caps[0].poly,[],triangulate)),135000);
  assert.equal(area(cutFloorRing(caps[0].poly,[rectangle(400,0,600,210)],triangulate)),105000);
  assert.equal(wallSeamPatches(lower,upper,3100,160,triangulate).length,0);
});

test('a concave wall band meets the next floor without filling the interior pocket',()=>{
  const band=[[0,0],[10,0],[10,3],[3,3],[3,10],[0,10]];
  const upper=rectangle(1,-2,8,8);
  const caps=wallSeamPatches([{poly:band,top:2800}],[{poly:upper,bottom:0}],2880,160,triangulate);
  const coverage=caps.reduce((sum,cap)=>sum+area(cutFloorRing(cap.poly,[],triangulate)),0);
  assert.ok(Math.abs(coverage-31)<1e-8);
  assert.ok(caps.every(cap=>!pointInVoid({voids:[cap.poly]},7,7)));
});

const landing={
  id:'link', fromFloorId:'lower', toFloorId:'upper', width:900,
  path:[[600,0,0],[2600,0,1500],[2600,1000,1500],[600,1000,3000]],
};
const duplex={floors:[{id:'lower',elevation:0,voids:[]},
  {id:'upper',elevation:3000,voids:[{poly:rectangle(800,-500,3200,1500)}]}], stairs:[landing]};

function advance(position,x,y){
  const next=walkSurface(duplex,position,{x,y});
  assert.ok(next,`Blocked walking from ${JSON.stringify(position)} to [${x},${y}].`);
  return {x,y,...next};
}

test('a walk ascends both flights and the landing, then descends in reverse',()=>{
  let pose={x:550,y:0,floorId:'lower',elevation:0};
  for (let x=600; x<=2600; x+=50) pose=advance(pose,x,0);
  assert.equal(pose.elevation,1500);
  assert.equal(pose.floorId,'lower');
  for (let y=50; y<=1000; y+=50){
    pose=advance(pose,2600,y);
    assert.equal(pose.elevation,1500);
  }
  for (let x=2550; x>=600; x-=50) pose=advance(pose,x,1000);
  assert.deepEqual(pose,{x:600,y:1000,floorId:'upper',elevation:3000,stairId:null,stairProgress:null});

  for (let x=650; x<=2600; x+=50) pose=advance(pose,x,1000);
  assert.equal(pose.elevation,1500);
  for (let y=950; y>=0; y-=50) pose=advance(pose,2600,y);
  for (let x=2550; x>=600; x-=50) pose=advance(pose,x,0);
  assert.deepEqual(pose,{x:600,y:0,floorId:'lower',elevation:0,stairId:null,stairProgress:null});
});

test('a void cannot be crossed off the stairs and a stair cannot be entered midflight',()=>{
  const upper=duplex.floors[1];
  assert.ok(pointInVoid(upper,800,0));
  assert.equal(pointInVoid(upper,799,0),false);
  assert.equal(walkSurface(duplex,{x:790,y:400,floorId:'upper',elevation:3000},{x:810,y:400}),null);
  assert.deepEqual(walkSurface(duplex,{x:1600,y:0,floorId:'lower',elevation:0},{x:1650,y:0}),
    {floorId:'lower',elevation:0,stairId:null,stairProgress:null});
  assert.equal(walkSurface(duplex,{x:1600,y:430,floorId:'lower',elevation:750,stairId:'link',stairProgress:1000},
    {x:1600,y:460}),null);
  assert.equal(walkSurface(duplex,{x:2600,y:0,floorId:'lower',elevation:1500,stairId:'link',stairProgress:2000},
    {x:2700,y:-100}),null);
});

test('treads use absolute heights and retain a horizontal landing',()=>{
  const treads=stairTreads(landing);
  assert.equal(treads.length,19);
  assert.equal(treads[8].elevation,1500);
  assert.deepEqual(treads[9],{x:2600,y:500,heading:Math.PI/2,depth:1000,width:900,elevation:1500,height:120});
  assert.equal(treads.at(-1).heading,Math.PI);
  assert.equal(treads.at(-1).elevation,3000);
  assert.deepEqual(stairTreads({...landing,path:[[0,0,0],[0,0,3000]]}),[]);
});


test('walkers can turn into an adjacent flight before reaching the corner centre line',()=>{
  const stair={
    id:'turn',fromFloorId:'lower',toFloorId:'upper',width:760,
    path:[[0,0,0],[0,900,750],[2700,900,3000]],
  };
  const building={stairs:[stair],floors:[{id:'lower',elevation:0,voids:[]},{id:'upper',elevation:3000,voids:[]}]};
  const move=(point,positions)=>{
    for (const next of positions){
      const surface=walkSurface(building,point,next);
      assert.ok(surface, 'the walker must stay on the shared stair footprint');
      point={...next,...surface};
    }
    return point;
  };
  const towardsUpper=move({x:0,y:826,floorId:'lower',elevation:826*750/900,stairId:'turn',stairProgress:826},
    Array.from({length:24},(_,i)=>({x:(i+1)*20,y:826})));
  assert.ok(towardsUpper.stairProgress>1350);
  assert.ok(towardsUpper.elevation>1100);

  const towardsLower=move({x:72,y:900,floorId:'upper',elevation:810,stairId:'turn',stairProgress:972},
    Array.from({length:24},(_,i)=>({x:72,y:900-(i+1)*20})));
  assert.ok(towardsLower.stairProgress<450);
  assert.ok(towardsLower.elevation<400);
});

test('an intermediate collinear point does not shrink clearance at a stair turn',()=>{
  const stair={id:'turn',fromFloorId:'lower',toFloorId:'upper',width:750,
    path:[[575,2286,0],[575,3275,540],[999,3275,900],[3419.214,3275,2880]]};
  const building={stairs:[stair],floors:[{id:'lower',elevation:0,voids:[]},
    {id:'upper',elevation:2880,voids:[{poly:rectangle(1300,2850,3419,3650)}]}]};
  let pose={x:575,y:3196,floorId:'lower',elevation:910*540/989,stairId:'turn',stairProgress:910};
  for (let x=595;x<=3435;x+=20){
    const point={x,y:3196};
    const surface=walkSurface(building,pose,point);
    assert.ok(surface,`Blocked at ${x} before reaching the upper landing`);
    pose={...point,...surface};
  }
  assert.equal(pose.floorId,'upper');
  assert.equal(pose.elevation,2880);
});
