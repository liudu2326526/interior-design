/* Floor openings and stair movement in the building's millimetre coordinates. */
(() => {
  'use strict';

  const EPSILON = 1e-6;
  const TARGET_RISER = 170;
  const LANDING_APPROACH = 180;

  const cross = ([ax,ay],[bx,by],[cx,cy]) => (bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
  const clamp = (value,low,high) => Math.min(high,Math.max(low,value));
  const ringOf = opening => Array.isArray(opening) ? opening : opening.poly;

  function pointInRing(ring,x,y){
    let inside = false;
    for (let i=0,j=ring.length-1; i<ring.length; j=i++){
      const [ax,ay]=ring[j], [bx,by]=ring[i];
      if (Math.abs(cross(ring[j],ring[i],[x,y])) <= EPSILON &&
          x >= Math.min(ax,bx) && x <= Math.max(ax,bx) && y >= Math.min(ay,by) && y <= Math.max(ay,by)) return true;
      if ((ay>y)!==(by>y) && x < ax+(bx-ax)*(y-ay)/(by-ay)) inside=!inside;
    }
    return inside;
  }

  function pointInVoid(floor,x,y){
    return floor?.voids?.some(opening => pointInRing(ringOf(opening),x,y)) ?? false;
  }

  function stairCrossesOpening(path,opening){
    const ring=ringOf(opening);
    for (let index=0;index<path.length;index++){
      const to=path[index];
      if (pointInRing(ring,to[0],to[1])) return true;
      if (!index) continue;
      const from=path[index-1];
      for (let edge=0;edge<ring.length;edge++){
        const a=ring[edge], b=ring[(edge+1)%ring.length];
        const separated=[0,1].some(axis=>Math.max(from[axis],to[axis])<Math.min(a[axis],b[axis]) ||
          Math.max(a[axis],b[axis])<Math.min(from[axis],to[axis]));
        if (!separated && cross(from,to,a)*cross(from,to,b)<=0 && cross(a,b,from)*cross(a,b,to)<=0) return true;
      }
    }
    return false;
  }

  function areaTwice(ring){
    if (ring.length < 3) return 0;
    let area = 0;
    for (let index=1; index<ring.length-1; index++) area+=cross(ring[0],ring[index],ring[index+1]);
    return area;
  }

  function trianglesOf(ring,triangulate){
    const points=[...ring];
    const first=points[0], last=points.at(-1);
    if (first && last && first[0]===last[0] && first[1]===last[1]) points.pop();
    if (points.length < 3) return [];
    return triangulate(points).map(face => face.map(index=>points[index])).flatMap(triangle => {
      const area=areaTwice(triangle);
      if (Math.abs(area) <= EPSILON) return [];
      return [area>0 ? triangle : triangle.reverse()];
    });
  }

  function bounds(ring){
    return ring.reduce(([x0,y0,x1,y1],[x,y]) =>
      [Math.min(x0,x),Math.min(y0,y),Math.max(x1,x),Math.max(y1,y)], [Infinity,Infinity,-Infinity,-Infinity]);
  }

  function boundsOverlap(a,b){
    return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  }

  function splitByEdge(ring,a,b){
    const inside=[], outside=[];
    let previous=ring.at(-1), before=cross(a,b,previous);
    for (const point of ring){
      const after=cross(a,b,point);
      if ((before > EPSILON && after < -EPSILON) || (before < -EPSILON && after > EPSILON)){
        const ratio=before/(before-after);
        const intersection=[previous[0]+ratio*(point[0]-previous[0]),previous[1]+ratio*(point[1]-previous[1])];
        inside.push(intersection);
        outside.push(intersection);
      }
      if (after >= -EPSILON) inside.push(point);
      if (after <= EPSILON) outside.push(point);
      previous=point;
      before=after;
    }
    return {inside,outside};
  }

  function subtractTriangle(ring,triangle){
    const kept=[];
    let overlap=ring;
    for (let i=0; i<3; i++){
      const {inside,outside}=splitByEdge(overlap,triangle[i],triangle[(i+1)%3]);
      if (areaTwice(outside) > EPSILON) kept.push(outside);
      if (areaTwice(inside) <= EPSILON) break;
      overlap=inside;
    }
    return kept;
  }

  // Subtract the opening triangles in turn. Each fragment stays convex and can be triangulated as a fan.
  // This also handles an opening shared by several rooms and partially overlapping openings.
  function cutFloorRing(poly,voids,triangulate){
    const perimeter=bounds(poly);
    let pieces=trianglesOf(poly,triangulate);
    for (const opening of voids ?? []){
      const ring=ringOf(opening);
      if (!boundsOverlap(perimeter,bounds(ring))) continue;
      for (const triangle of trianglesOf(ring,triangulate)){
        const clipBounds=bounds(triangle);
        pieces=pieces.flatMap(piece => boundsOverlap(bounds(piece),clipBounds) ? subtractTriangle(piece,triangle) : [piece]);
      }
    }
    const faces=[];
    for (const piece of pieces){
      for (let i=1; i<piece.length-1; i++){
        if (cross(piece[0],piece[i],piece[i+1]) > EPSILON) faces.push([piece[0],piece[i],piece[i+1]]);
      }
    }
    return faces;
  }

  function convexParts(ring,triangulate){
    const oriented=areaTwice(ring)<0 ? [...ring].reverse() : ring;
    const convex=oriented.every((point,index)=>cross(point,oriented[(index+1)%oriented.length],
      oriented[(index+2)%oriented.length])>=-EPSILON);
    return convex ? [oriented] : trianglesOf(oriented,triangulate);
  }

  function intersectRings(first,second,triangulate){
    if (!boundsOverlap(bounds(first),bounds(second))) return [];
    if (first.length===second.length && first.every(([x,y],index)=>x===second[index][0] && y===second[index][1])){
      return [first];
    }
    const overlap=[];
    const clips=convexParts(second,triangulate).map(poly=>({poly,box:bounds(poly)}));
    for (const subject of convexParts(first,triangulate)){
      const subjectBox=bounds(subject);
      for (const {poly,box} of clips){
        if (!boundsOverlap(subjectBox,box)) continue;
        let fragment=subject;
        for (let i=0;i<poly.length && fragment.length>=3;i++){
          fragment=splitByEdge(fragment,poly[i],poly[(i+1)%poly.length]).inside;
        }
        if (areaTwice(fragment)>EPSILON) overlap.push(fragment);
      }
    }
    return overlap;
  }

  function wallSeamPatches(lowerFaces,upperFaces,levelRise,slabDepth,triangulate){
    if (levelRise<=0 || slabDepth<=0) return [];
    const upper=upperFaces.filter(face=>Math.abs(face.bottom)<EPSILON).map(({poly})=>({poly,box:bounds(poly)}));
    const patches=[];
    for (const lower of lowerFaces){
      const depth=levelRise-lower.top;
      // A display seam can complete the slab edge at a joined wall. A larger gap
      // represents actual separation in the model, including intentionally low walls.
      if (depth<=EPSILON || depth>slabDepth+EPSILON) continue;
      const lowerBox=bounds(lower.poly);
      for (const {poly,box} of upper) if (boundsOverlap(lowerBox,box)){
        for (const overlap of intersectRings(lower.poly,poly,triangulate)) patches.push({poly:overlap,depth});
      }
    }
    return patches;
  }

  function edgeCuts(a,b,c,d){
    const dx=b[0]-a[0], dy=b[1]-a[1], ex=d[0]-c[0], ey=d[1]-c[1];
    const rx=c[0]-a[0], ry=c[1]-a[1], determinant=dx*ey-dy*ex;
    if (Math.abs(determinant) > EPSILON){
      const t=(rx*ey-ry*ex)/determinant, u=(rx*dy-ry*dx)/determinant;
      return t>0 && t<1 && u>=-EPSILON && u<=1+EPSILON ? [t] : [];
    }
    if (Math.abs(cross(a,b,c)) > EPSILON) return [];
    const lengthSquared=dx*dx+dy*dy;
    return [(rx*dx+ry*dy)/lengthSquared,((rx+ex)*dx+(ry+ey)*dy)/lengthSquared].filter(t=>t>0 && t<1);
  }

  function cutBoundarySegments(poly,voids){
    const perimeter=bounds(poly);
    const holes=(voids ?? []).map(ringOf).filter(ring=>boundsOverlap(perimeter,bounds(ring)));
    const edges=[poly,...holes].flatMap(ring=>ring.map((point,index)=>[point,ring[(index+1)%ring.length]]))
      .filter(([a,b])=>a[0]!==b[0] || a[1]!==b[1]);
    const covered=([x,y])=>pointInRing(poly,x,y) && !holes.some(ring=>pointInRing(ring,x,y));
    const result=new Map();
    for (const edge of edges){
      const [a,b]=edge, dx=b[0]-a[0], dy=b[1]-a[1], length=Math.hypot(dx,dy);
      const cuts=[0,1,...edges.flatMap(other=>other===edge ? [] : edgeCuts(a,b,...other))].sort((a,b)=>a-b);
      const at=t=>[a[0]+dx*t,a[1]+dy*t];
      for (let i=1; i<cuts.length; i++){
        const fraction=cuts[i]-cuts[i-1];
        if (fraction*length < EPSILON) continue;
        const [x,y]=at((cuts[i]+cuts[i-1])/2), offset=Math.min(.01/length,fraction*.02);
        const left=covered([x-dy*offset,y+dx*offset]);
        if (left===covered([x+dy*offset,y-dx*offset])) continue;
        const side=[at(cuts[i-1]),at(cuts[i])];
        if (!left) side.reverse();
        const key=side.flat().map(value=>Math.round(value*1e6)).join(',');
        result.set(key,side);
      }
    }
    return [...result.values()];
  }

  function stairProfile(stair){
    const {path,width}=stair;
    if (!Array.isArray(path) || path.length < 2 || !Number.isFinite(width) || width <= 0) return null;
    if (!path.every(point => Array.isArray(point) && point.length===3 && point.every(Number.isFinite))) return null;
    const segments=[];
    let total=0;
    for (let i=1; i<path.length; i++){
      const from=path[i-1], to=path[i];
      const dx=to[0]-from[0], dy=to[1]-from[1], length=Math.hypot(dx,dy);
      if (length <= EPSILON) return null;
      segments.push({from,to,start:total,length,ux:dx/length,uy:dy/length});
      total+=length;
    }
    return {segments,total,width};
  }

  function stairTreads(stair){
    const profile=stairProfile(stair);
    if (!profile) return [];
    const treads=[];
    for (const {from,to,length,ux,uy} of profile.segments){
      const rise=to[2]-from[2], heading=Math.atan2(uy,ux);
      const count=Math.max(1,Math.round(Math.abs(rise)/TARGET_RISER));
      const depth=length/count, riser=rise/count;
      for (let i=0; i<count; i++){
        const center=depth*(i+.5);
        treads.push({x:from[0]+ux*center,y:from[1]+uy*center,heading,depth,width:stair.width,
          elevation:from[2]+riser*(rise>0 ? i+1 : i),height:Math.max(120,Math.abs(riser)+20)});
      }
    }
    return treads;
  }

  function project(point,segment){
    const {from,to,start,length,ux,uy}=segment;
    const dx=point.x-from[0], dy=point.y-from[1];
    const station=dx*ux+dy*uy;
    const along=clamp(station,0,length);
    return {progress:start+along,elevation:from[2]+(to[2]-from[2])*along/length,
      distance:Math.hypot(dx-ux*along,dy-uy*along),onTread:Math.abs(station-along)<=EPSILON};
  }

  function floorSurface(floor){
    return {floorId:floor.id,elevation:floor.elevation,stairId:null,stairProgress:null};
  }

  function stairSurface(stair,previous,projection){
    return {floorId:previous.floorId,elevation:projection.elevation,stairId:stair.id,stairProgress:projection.progress};
  }

  function straightFlightLength(segments,index){
    const {ux,uy}=segments[index];
    const continues=segment=>segment.ux*ux+segment.uy*uy>=1-EPSILON;
    let start=index, end=index;
    while (start>0 && continues(segments[start-1])) start--;
    while (end<segments.length-1 && continues(segments[end+1])) end++;
    return segments[end].start+segments[end].length-segments[start].start;
  }

  function climb(building,stair,profile,previous,next,distance){
    const {segments,total,width}=profile;
    if (!Number.isFinite(previous.stairProgress)) return null;
    const candidates=segments.map((segment,index)=>({...project(next,segment),index})).filter(candidate=>
      candidate.distance <= width/2 && (candidate.onTread || candidate.progress<=EPSILON || candidate.progress>=total-EPSILON));
    const reach=distance*1.6+2;
    const currentIndex=segments.findIndex((segment,index)=>
      previous.stairProgress < segment.start+segment.length-EPSILON || index===segments.length-1);
    const current=segments[currentIndex];
    // Overlapping flights can be crossed at their shared corner, even when the walker
    // turns before reaching the centre line. Limit the handover to adjacent treads.
    const atJoint=candidate=>{
      const direction=candidate.index-currentIndex;
      if (Math.abs(direction)!==1 || !candidate.onTread) return false;
      const nextFlight=segments[candidate.index], joint=segments[Math.max(currentIndex,candidate.index)];
      // CAD can split a straight flight at intermediate measured heights.
      const radius=Math.min(width/4,160,straightFlightLength(segments,currentIndex)/4,
        straightFlightLength(segments,candidate.index)/4);
      const heading=(next.x-previous.x)*nextFlight.ux+(next.y-previous.y)*nextFlight.uy;
      return heading*direction>EPSILON &&
        Math.abs(previous.stairProgress-joint.start)<=radius && Math.abs(candidate.progress-joint.start)<=radius &&
        Math.hypot(previous.x-joint.from[0],previous.y-joint.from[1])<=radius &&
        Math.hypot(next.x-joint.from[0],next.y-joint.from[1])<=radius &&
        Math.abs(candidate.elevation-project(previous,current).elevation)<=TARGET_RISER;
    };
    candidates.sort((a,b) => a.distance-b.distance || Math.abs(a.progress-previous.stairProgress)-Math.abs(b.progress-previous.stairProgress));
    const projection=candidates.find(candidate=>Math.abs(candidate.progress-previous.stairProgress) <= reach || atJoint(candidate));
    if (!projection) return null;
    const atStart=projection.progress <= EPSILON, atEnd=projection.progress >= total-EPSILON;
    if (atStart || atEnd){
      const floor=building.floors.find(item=>item.id===(atStart ? stair.fromFloorId : stair.toFloorId));
      if (floor && !pointInVoid(floor,next.x,next.y)) return floorSurface(floor);
    }
    return stairSurface(stair,previous,projection);
  }

  function approach(stair,profile,previous,next){
    const enteringStart=stair.fromFloorId===previous.floorId;
    if (!enteringStart && stair.toFloorId!==previous.floorId) return null;
    const {segments,total,width}=profile;
    const segment=enteringStart ? segments[0] : segments.at(-1);
    const before=project(previous,segment), after=project(next,segment);
    const near=enteringStart ? before.progress : total-before.progress;
    const advance=(after.progress-before.progress)*(enteringStart ? 1 : -1);
    if (near > LANDING_APPROACH || advance <= EPSILON || !after.onTread || after.distance > width/2) return null;
    return stairSurface(stair,previous,after);
  }

  function walkSurface(building,previous,next){
    const current=building?.floors?.find(floor=>floor.id===previous.floorId);
    if (!current) return null;
    const distance=Math.hypot(next.x-previous.x,next.y-previous.y);
    if (!Number.isFinite(distance)) return null;
    if (previous.stairId){
      const stair=building.stairs?.find(item=>item.id===previous.stairId);
      const profile=stair && stairProfile(stair);
      return profile ? climb(building,stair,profile,previous,next,distance) : null;
    }
    const landings=[];
    for (const stair of building.stairs ?? []){
      const profile=stairProfile(stair);
      const candidate=profile && approach(stair,profile,previous,next);
      if (candidate) landings.push(candidate);
    }
    if (landings.length === 1) return landings[0];
    return pointInVoid(current,next.x,next.y) ? null : floorSurface(current);
  }

  function walkCollisionRadius(foot, bottom, top){
    const reach=(low,high,radius)=>{
      const gap=Math.max(foot+low+radius-top,bottom-(foot+high-radius),0);
      return gap<radius ? Math.sqrt(radius*radius-gap*gap) : 0;
    };
    // Preserve shoulder clearance near walls and use the narrower head profile under edges.
    return Math.max(reach(0,1400,220),reach(1290,1580,90));
  }

  const api={cutFloorRing,cutBoundarySegments,intersectRings,wallSeamPatches,pointInVoid,stairCrossesOpening,
    stairTreads,walkSurface,walkCollisionRadius};
  globalThis.InteriorDuplex3d=api;
  if (globalThis.App) globalThis.App.duplex3d=api;
})();
