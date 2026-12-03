// Shared water and electrical network geometry. All model lengths are in millimetres.
(() => {
  'use strict';
  const EPS = .001, STEP = 100, MIN_BEND_COST = 300;
  const electrical = new Set(['power', 'lighting']);
  const water = new Set(['supplyCold', 'supplyHot', 'drain']);
  const supplySources = {cold:['waterMeter','mainValve'],hot:['heaterElec','heaterGas']};
  const fixtureSupply = {vanity:['tapCold','tapHot'],toilet:['toiletInlet'],ksink:['tapCold','tapHot'],
    shower:['showerValve'],bathtub:['tapCold','tapHot']};
  const designDefaults = {
    lighting: [1.5, 10, false], socketGeneral: [2.5, 16, true],
    kitchen: [4, 25, true], bathroom: [4, 20, true], ac: [4, 25, true],
    waterHeater: [4, 25, true], floorHeat: [4, 25, true],
  };
  const roleColor = {L:'火线', N:'零线', PE:'保护地线', control:'控制线'};
  const nodeNames = {junction:'接线盒', tee:'三通', elbow:'弯头', valve:'阀门'};
  const xyLength = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);
  const distance = (a,b) => Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
  const same = (a,b) => distance(a,b)<EPS;
  const runLength = run => (run?.nodes || []).reduce((sum,p,i,points)=>i ? sum+distance(points[i-1],p) : sum,0);
  const ceilingLib = () => globalThis.CeilingModel;
  const outline = room => ceilingLib()?.outline(room) || room.poly || [];
  const roomKind = room => room?.type || globalThis.MepModel?.roomType?.(room) || 'other';
  const pointKey = p => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`;
  const point = (x,y,z) => ({x,y,z});
  const mid = (a,b,t=.5) => point(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t,a.z+(b.z-a.z)*t);
  const inside = (poly,p) => {
    if (ceilingLib()?.pointIn) return ceilingLib().pointIn(poly,[p.x,p.y]);
    let yes=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++){
      const [x,y]=poly[i], [u,v]=poly[j];
      if ((y>p.y)!==(v>p.y) && p.x < x+(u-x)*(p.y-y)/(v-y)) yes=!yes;
    }
    return yes;
  };
  const rectPoly = ([x0,y0,x1,y1]) => [[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
  const rectContains = ([x0,y0,x1,y1],p,pad=0) => p.x>=x0-pad && p.x<=x1+pad && p.y>=y0-pad && p.y<=y1+pad;
  function pointsBounds(poly){
    const bounds=[Infinity,Infinity,-Infinity,-Infinity];
    for(const [x,y] of poly){
      bounds[0]=Math.min(bounds[0],x); bounds[1]=Math.min(bounds[1],y);
      bounds[2]=Math.max(bounds[2],x); bounds[3]=Math.max(bounds[3],y);
    }
    return bounds;
  }
  const shape=(poly,props={})=>({poly,box:pointsBounds(poly),...props});
  const covers=(item,p)=>rectContains(item.box,p) && inside(item.poly,p) && !(item.holes || []).some(h=>inside(h,p));
  function curvedWall(w){
    const {from:a,to:b,thickness}=w, sweep=w.sweep*Math.PI/180;
    const k=Math.abs(w.sweep)===180 ? 0 : .5/Math.tan(sweep/2);
    const cx=(a[0]+b[0])/2-(b[1]-a[1])*k, cy=(a[1]+b[1])/2+(b[0]-a[0])*k;
    const r=Math.hypot(a[0]-cx,a[1]-cy), start=Math.atan2(a[1]-cy,a[0]-cx);
    const count=Math.max(8,Math.ceil(Math.abs(w.sweep)/4));
    const samples=offset=>Array.from({length:count+1},(_,i)=>{
      const angle=start+sweep*i/count;
      return [cx+(r+offset)*Math.cos(angle),cy+(r+offset)*Math.sin(angle)];
    });
    return [...samples(thickness/2),...samples(-thickness/2).reverse()];
  }
  function geometry(plan,state,mep){
    const settings=mep.settings || {};
    const rooms=(plan.rooms || []).filter(room=>!room.outdoor && !room.bay).map(room=>{
      const base=ceilingLib()?.baseHeight(state.ceiling,room.id) || state.ceiling?.rooms?.[room.id]?.baseHeight || state.ceiling?.baseHeight || 2800;
      const zones=(state.ceiling?.rooms?.[room.id]?.zones || []).map(zone=>shape(outline(zone),{holes:zone.holes,base,drop:zone.drop}));
      return shape(outline(room),{room,base,zones,overrides:settings.roomOverrides?.[room.id]});
    });
    const demolished=new Set(state.demolished || []);
    const walls=(plan.walls || []).flatMap((wall,i)=>{
      if(demolished.has('w'+i)) return [];
      const rect=Array.isArray(wall), kind=rect ? wall[4] : wall.kind, id=plan.wallMountIds?.['w'+i];
      return [shape(rect ? rectPoly(wall) : curvedWall(wall),{kind,id,key:id || 'w'+i,straight:rect,
        height:(rect ? wall[5] : wall.height) ?? (kind==='low' ? 1000 : 2800)})];
    });
    const openings=[...(plan.doors || []),...(plan.slides || [])].map(opening=>({
      box:opening.rect,sill:0,head:globalThis.MepPlacement.doorHead(opening),
    }));
    (plan.wins || []).forEach((win,i)=>{
      const levels=plan.windowHeights?.['win'+i];
      if(Array.isArray(win) && Number.isFinite(levels?.sill) && Number.isFinite(levels?.head))
        openings.push({box:win,sill:levels.sill,head:levels.head,window:true});
    });
    const furniture=globalThis.MepModel.floorFurniture(state.furniture).map(f=>{
      const angle=(f.rot || 0)*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
      const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>
        [f.cx+x*f.w/2*cos-y*f.d/2*sin,f.cy+x*f.w/2*sin+y*f.d/2*cos]);
      return shape(corners);
    });
    const rings=[...walls,...rooms,...rooms.flatMap(r=>r.zones),...furniture];
    const gas=devicesIn(mep,plan,state).filter(d=>d.system==='gas' && [d.x,d.y,d.elevation].every(Number.isFinite));
    return {rooms,walls,openings,furniture,rings,gas,settings,runs:mep.runs || []};
  }
  const ownRoom=(g,p)=>g.rooms.find(r=>covers(r,p));
  const foot=(a,b,p)=>{
    const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
    const t=length ? Math.max(0,Math.min(1,((p.x-a[0])*dx+(p.y-a[1])*dy)/length)) : 0;
    return Math.hypot(p.x-a[0]-dx*t,p.y-a[1]-dy*t);
  };
  const distanceToRing=(poly,p)=>poly.reduce((min,a,i)=>Math.min(min,foot(a,poly[(i+1)%poly.length],p)),Infinity);
  function ceilingIntervals(g,p){
    const room=ownRoom(g,p);
    if(!room) return [];
    if(g.settings.ceilingVoidMode==='fixed'){
      const drop=room.overrides?.ceilingVoid ?? g.settings.ceilingVoid;
      return drop>50 ? [[room.base-drop+50,room.base]] : [];
    }
    return room.zones.filter(zone=>zone.drop>50 && covers(zone,p)).map(zone=>[zone.base-zone.drop+50,zone.base]);
  }
  const screed=(g,p)=>ownRoom(g,p)?.overrides?.floorScreed ?? g.settings.floorScreed ?? 50;
  const slopeFor=diameter=>diameter>=110 ? 12 : diameter>=75 ? 15 : 25;
  function openingAt(g,wall,p,radius){
    const width=wall.box[2]-wall.box[0], height=wall.box[3]-wall.box[1];
    return g.openings.find(o=>rectContains(o.box,p,1) &&
      (width>=height ? p.x>=o.box[0]+radius && p.x<=o.box[2]-radius : p.y>=o.box[1]+radius && p.y<=o.box[3]-radius));
  }
  function permittedPoint(g,p,{mode,radius,anchorWall,vertical=false}){
    const room=ownRoom(g,p);
    const walls=g.walls.filter(w=>covers(w,p) && p.z-radius<w.height);
    const design=[];

    for(const wall of walls){
      if(anchorWall && wall.id===anchorWall) continue;
      const opening=openingAt(g,wall,p,radius);
      if(opening && p.z-radius>=opening.sill-EPS && p.z+radius<=opening.head+EPS){
        design.push({wall:wall.key,message:opening.window ? '窗洞位置与穿越做法须现场确认' : '门洞穿越做法须现场确认'});
        continue;
      }
      if(opening && p.z+radius>opening.head+EPS) return {code:'E-DOOR-HEAD',message:'管线标高超过洞口净高'};
      if(wall.kind==='e'||wall.kind==='b'||!wall.straight) return {code:'E-WALL-PENETRATION',message:'管线与承重墙、外墙或未确认的弧墙相交'};
      design.push({wall:wall.key,message:mode==='floor' ? '隔墙下方净空须现场确认' : '非承重隔墙穿越及开槽须现场确认'});
    }

    const openingInGap=g.openings.find(o=>rectContains(o.box,p,1) && p.z-radius>=o.sill-EPS && p.z+radius<=o.head+EPS);
    if(!room && !walls.length && !openingInGap)
      return {code:'E-ROUTE-OUTSIDE',message:'管线超出户型可通行区域'};
    if(mode==='ceiling' && !vertical){
      const ranges=ceilingIntervals(g,p);
      if(!ranges.some(([low,high])=>p.z-radius>=low-EPS && p.z+radius<=high+EPS))
        return {code:ranges.length?'E-CEILING-VOID':'E-CEILING-ZONE',message:'管线与吊顶区域或净空不匹配'};
    }
    if(mode==='floor' && !vertical){
      if(p.z-radius< -screed(g,p)-EPS || p.z+radius>EPS)
        return {code:'W-FLOOR-THICKNESS',message:'管线外径和标高超出地面构造净空'};
      if(g.furniture.some(f=>covers(f,p))) return {code:'E-ROUTE-FURNITURE',message:'走地管线穿过家具占地区'};
    }
    return {design};
  }
  // Include polygon crossing parameters as well as regular probes so thin walls
  // and small holes cannot disappear between the fixed grid points.
  function sampling(g,a,b){
    const dx=b.x-a.x,dy=b.y-a.y;
    const samples=[0,1];
    const size=Math.max(1,Math.ceil(xyLength(a,b)/50),Math.ceil(Math.abs(b.z-a.z)/100));
    for(let i=1;i<size;i++) samples.push(i/size);
    if(Math.abs(dx)+Math.abs(dy)<EPS) return samples.sort((x,y)=>x-y);
    const box=[Math.min(a.x,b.x),Math.min(a.y,b.y),Math.max(a.x,b.x),Math.max(a.y,b.y)];
    for(const item of g.rings){
      if(item.box[0]>box[2] || item.box[2]<box[0] || item.box[1]>box[3] || item.box[3]<box[1]) continue;
      for(const poly of [item.poly,...(item.holes || [])]) for(let i=0;i<poly.length;i++){
        const [x,y]=poly[i], [u,v]=poly[(i+1)%poly.length];
        const cross=dx*(v-y)-dy*(u-x);
        if(Math.abs(cross)<EPS) continue;
        const t=((x-a.x)*(v-y)-(y-a.y)*(u-x))/cross;
        const along=((x-a.x)*dy-(y-a.y)*dx)/cross;
        if(t>EPS && t<1-EPS && along>=-EPS && along<=1+EPS) samples.push(t);
      }
    }
    samples.sort((x,y)=>x-y);
    return samples.flatMap((value,i)=>i && value-samples[i-1]>EPS ? [(value+samples[i-1])/2,value] : [value]);
  }
  // Closest points on finite 3D line segments, including vertical drops.
  function segmentDistance(a,b,c,d){
    const sub=(x,y)=>[x.x-y.x,x.y-y.y,x.z-y.z];
    const dot=(x,y)=>x[0]*y[0]+x[1]*y[1]+x[2]*y[2];
    const u=sub(b,a),v=sub(d,c),w=sub(a,c);
    const aa=dot(u,u), bb=dot(u,v), cc=dot(v,v), dd=dot(u,w), ee=dot(v,w);
    const den=aa*cc-bb*bb, clamp=t=>Math.max(0,Math.min(1,t));
    let s=den>EPS ? clamp((bb*ee-cc*dd)/den) : 0;
    let t=cc>EPS ? clamp((bb*s+ee)/cc) : 0;
    s=aa>EPS ? clamp((bb*t-dd)/aa) : 0;
    t=cc>EPS ? clamp((bb*s+ee)/cc) : 0;
    return distance(mid(a,b,s),mid(c,d,t));
  }
  function separation(g,sys,other,a,b,c,d){
    const limits=g.settings.clearances || {};
    const strongWeak=(electrical.has(sys)&&other==='weak') || (sys==='weak'&&electrical.has(other));
    if(strongWeak){
      const cross=(b.x-a.x)*(d.y-c.y)-(b.y-a.y)*(d.x-c.x);
      const parallel=xyLength(a,b)>EPS && xyLength(c,d)>EPS && Math.abs(cross)/(xyLength(a,b)*xyLength(c,d))<.01;
      return parallel ? ['E-STRONG-WEAK',limits.strongWeak ?? 300,'强弱电平行间距不足'] : null;
    }
    if((electrical.has(sys)&&water.has(other))||(water.has(sys)&&electrical.has(other)))
      return ['E-WATER-POWER',limits.waterPower ?? 300,'水管与电管间距不足'];
    if((sys==='supplyCold'&&other==='supplyHot')||(sys==='supplyHot'&&other==='supplyCold'))
      return ['W-HOT-COLD',limits.hotCold ?? 150,'冷热水管间距待复核'];
    return null;
  }
  function checkSegment(g,a,b,options){
    const vertical=xyLength(a,b)<EPS;
    const design=new Map();
    const {radius,mode,system,anchorWall,skipRun}=options;
    const picks=sampling(g,a,b);
    for(const t of picks){
      const p=mid(a,b,t);
      const finding=permittedPoint(g,p,{mode,radius,anchorWall,vertical});
      if(finding.code) return finding;
      for(const {wall,message} of finding.design)
        if(!design.has(wall)) design.set(wall,{message,point:p});
      if(!vertical && radius>EPS){
        const dx=b.x-a.x,dy=b.y-a.y,length=xyLength(a,b);
        for(const side of [-1,1]){
          const offset=point(p.x-dy/length*radius*side,p.y+dx/length*radius*side,p.z);
          const envelope=permittedPoint(g,offset,{mode,radius,anchorWall,vertical});
          if(envelope.code) return envelope;
          for(const {wall,message} of envelope.design)
            if(!design.has(wall)) design.set(wall,{message,point:p});
        }
      }
    }
    for(const run of g.runs){
      if(run.id===skipRun || run.stale) continue;
      for(let i=1;i<run.nodes.length;i++){
        const c=run.nodes[i-1],d=run.nodes[i];
        const range=separation(g,system,run.system,a,b,c,d);
        if(!range) continue;
        const [code,limit,message]=range;
        const otherRadius=(run.outerDiameter || run.diameter)/2;
        if(segmentDistance(a,b,c,d)+EPS<limit+radius+otherRadius){
          if(code==='W-HOT-COLD'){
            design.set('separation:'+run.id,{message,point:mid(a,b),code,severity:'warn'});
          }else return {code,message};
        }
      }
    }
    if(electrical.has(system) || system==='weak'){
      const minimum=(g.settings.clearances?.gasPower ?? 500)+radius;
      if(g.gas.some(d=>{
        const at=point(d.x,d.y,d.elevation);
        return segmentDistance(a,b,at,at)+EPS<minimum;
      })) return {code:'E-GAS-CLEARANCE',message:'管线与燃气点位间距不足'};
    }
    if(mode==='wall'&&!vertical&&!anchorWall){
      const pos=mid(a,b);
      const wall=g.walls.find(w=>covers(w,pos) &&
        (w.box[2]-w.box[0]>=w.box[3]-w.box[1] ? Math.abs(b.x-a.x)>EPS : Math.abs(b.y-a.y)>EPS));
      if(wall){
        const insideDepth=distanceToRing(wall.poly,pos)+radius;
        if(xyLength(a,b)>(g.settings.wallChase?.maxHorizontal ?? 500) || insideDepth>(g.settings.wallChase?.maxDepth ?? 40))
          return {code:'E-CHASE-DEPTH',message:'墙内横向管段超过可开槽长度或深度'};
      }
    }
    return {design};
  }

  class Queue {
    items=[];
    add(value){
      let i=this.items.length;
      this.items.push(value);
      while(i>0){
        const parent=(i-1)>>1;
        if(this.items[parent].score<=value.score) break;
        this.items[i]=this.items[parent]; i=parent;
      }
      this.items[i]=value;
    }
    pop(){
      const first=this.items[0], last=this.items.pop();
      if(this.items.length===0) return first;
      let i=0;
      while(i*2+1<this.items.length){
        let child=i*2+1;
        if(child+1<this.items.length&&this.items[child+1].score<this.items[child].score) child++;
        if(this.items[child].score>=last.score) break;
        this.items[i]=this.items[child]; i=child;
      }
      this.items[i]=last;
      return first;
    }
  }
  function compress(points,keep=false){
    if(keep) return points.filter((p,i)=>!i||!same(p,points[i-1]));
    const result=[];
    for(const next of points){
      const last=result.at(-1), former=result.at(-2);
      if(last && same(last,next)) continue;
      if(former && Math.abs(distance(former,last)+distance(last,next)-distance(former,next))<EPS)
        result.pop();
      result.push(next);
    }
    return result;
  }
  function pathAcross(a,b,g,options){
    const {mode,radius}=options;
    const solve=(xFirst)=>compress([a,xFirst?point(b.x,a.y,a.z):point(a.x,b.y,a.z),b]);
    const direct=[solve(true),solve(false)];
    function trace(points){
      const pending=[];
      for(let i=1;i<points.length;i++){
        const result=checkSegment(g,points[i-1],points[i],options);
        if(result.code) return null;
        pending.push(...result.design.values());
      }
      return {nodes:points,pending};
    }
    const directPaths=direct.map(trace).filter(Boolean).sort((x,y)=>x.pending.length-y.pending.length);
    if(directPaths[0] && !directPaths[0].pending.length && mode!=='wall') return directPaths[0];

    // Exact ends share a rectilinear lattice with the regular 100 mm grid. No
    // diagonal snap or unchecked jump from a grid cell to the terminal is used.
    const ext=pointsBounds(g.rooms.flatMap(r=>r.poly));
    const coords=(start,end,lo,hi)=>{
      const values=new Set([start,end]);
      for(let n=Math.ceil(lo/STEP)*STEP;n<=hi;n+=STEP) values.add(n);
      return [...values].sort((x,y)=>x-y);
    };
    if(!ext.every(Number.isFinite) || (ext[2]-ext[0])*(ext[3]-ext[1])/STEP**2>30000) return directPaths[0] || null;
    const xs=coords(a.x,b.x,ext[0],ext[2]), ys=coords(a.y,b.y,ext[1],ext[3]);
    const startX=xs.indexOf(a.x),startY=ys.indexOf(a.y),endX=xs.indexOf(b.x),endY=ys.indexOf(b.y);
    const key=(x,y,dir)=>(y*xs.length+x)*5+dir;
    const remain=(x,y)=>Math.abs(b.x-xs[x])+Math.abs(b.y-ys[y]);
    const open=new Queue(), costs=new Map(), edgeCache=new Map();
    const start={x:startX,y:startY,dir:4,cost:0,score:remain(startX,startY)};
    open.add(start); costs.set(key(startX,startY,4),0);
    const steps=[[1,0],[0,1],[-1,0],[0,-1]];
    const at=(x,y)=>point(xs[x],ys[y],a.z);
    for(let count=0;open.items.length && count<65000;count++){
      const curr=open.pop();
      if(curr.cost!==costs.get(key(curr.x,curr.y,curr.dir))) continue;
      if(curr.x===endX&&curr.y===endY){
        const reverse=[];
        for(let prev=curr;prev;prev=prev.prev) reverse.push(at(prev.x,prev.y));
        return trace(compress(reverse.reverse())) || directPaths[0] || null;
      }
      const here=at(curr.x,curr.y);
      for(let dir=0;dir<steps.length;dir++){
        const [dx,dy]=steps[dir],x=curr.x+dx,y=curr.y+dy;
        if(x<0||x>=xs.length||y<0||y>=ys.length) continue;
        const p=at(x,y), before=curr.y*xs.length+curr.x, after=y*xs.length+x;
        const edgeKey=before<after ? `${before}:${after}` : `${after}:${before}`;
        let edge=edgeCache.get(edgeKey);
        if(!edge){
          edge=checkSegment(g,here,p,options);
          edgeCache.set(edgeKey,edge);
        }
        if(edge.code) continue;
        const room=ownRoom(g,p), near=room?distanceToRing(room.poly,p):0;
        const len=xyLength(here,p);
        const costsExtra=mode==='wall' ? Math.max(0,near-100)/STEP*len :
          near < Math.max(radius,100) && remain(x,y)>STEP ? len*.1 : 0;
        const bend=curr.dir!==4&&curr.dir!==dir ? MIN_BEND_COST : 0;
        const cost=curr.cost+len+bend+edge.design.size*150+costsExtra;
        if(cost>=(costs.get(key(x,y,dir)) ?? Infinity)-EPS) continue;
        costs.set(key(x,y,dir),cost);
        open.add({x,y,dir,cost,score:cost+remain(x,y),prev:curr});
      }
    }
    return directPaths[0] || null;
  }

  function routeBetween(a,b,{plan,state={},mep={},system,mode='wall',diameter=20,
    fromWall,toWall,geometry:providedGeometry,startModeFallback=true}){
    if(![a?.x,a?.y,a?.z,b?.x,b?.y,b?.z].every(Number.isFinite)) return null;
    const g=providedGeometry || geometry(plan,state,mep), radius=diameter/2;
    if(!g.rooms.length) return null;
    const routes=mode==='ceiling' && startModeFallback ? ['ceiling','floor','wall'] : [mode];
    for(const choice of routes){
      let heights=[];
      if(choice==='ceiling'){
        const first=ceilingIntervals(g,a),last=ceilingIntervals(g,b);
        for(const l of first) for(const r of last){
          const lo=Math.max(l[0],r[0])+radius, hi=Math.min(l[1],r[1])-radius;
          if(lo<=hi) heights.push((lo+hi)/2);
        }
      }else if(choice==='floor'){
        heights=[-Math.min(screed(g,a),screed(g,b))/2].filter(z=>z+radius<=EPS);
      }else{
        heights=[a.z,b.z,Math.min(a.z,b.z)].filter(z=>z>=radius);
      }
      for(const z of new Set(heights)){
        const start=point(a.x,a.y,z),finish=point(b.x,b.y,z);
        const opts={mode:choice,radius,system};
        const aDrop=checkSegment(g,a,start,{...opts,anchorWall:fromWall});
        const bDrop=checkSegment(g,finish,b,{...opts,anchorWall:toWall});
        if(aDrop.code||bDrop.code) continue;
        const route=pathAcross(start,finish,g,opts);
        if(!route) continue;
        const pending=[...route.pending];
        for(const result of [aDrop,bDrop]) pending.push(...result.design.values());
        if(choice==='ceiling'){
          pending.push({message:'吊顶内梁位及可走管空间须现场复核',point:mid(start,finish)});
        }
        const nodes=compress([a,...route.nodes,b]);
        if(nodes.length<2) continue;
        return {nodes,pending,mode:choice,fallback:choice!==mode};
      }
    }
    return null;
  }

  function devicesIn(mep,plan,state){
    if(!Array.isArray(mep?.devices)) return [];
    return globalThis.MepModel?.projectedDevices?.(mep,plan,state) || mep.devices;
  }
  function circuitKind(device,room){
    if(device.system==='weak') return 'weak';
    if(device.system==='lighting') return 'lighting';
    if(['acWall','acFloor'].includes(device.kind)) return 'ac';
    if(device.kind==='heaterSocket') return 'waterHeater';
    if(device.kind==='floorHeatPanel') return 'floorHeat';
    if(device.kind==='socketKitchen'||roomKind(room)==='kitchen') return 'kitchen';
    if(roomKind(room)==='bathroom') return 'bathroom';
    return 'socketGeneral';
  }
  function suggestCircuits(mep,plan,state={}){
    const g=geometry(plan,state,mep);
    const actual=devicesIn(mep,plan,state);
    const fixed=(mep.circuits || []).filter(c=>c.origin==='user').map(c=>({...c,deviceIds:[...c.deviceIds]}));
    const assigned=new Map(fixed.flatMap(c=>c.deviceIds.map(id=>[id,c.id])));
    const groups=new Map(), individual=new Set(['ac','waterHeater','floorHeat']);
    for(const d of actual){
      if(assigned.has(d.id)||['panel','weakPanel'].includes(d.kind)||![...electrical,'weak'].includes(d.system)) continue;
      const room=ownRoom(g,d)?.room;
      const kind=circuitKind(d,room);
      // Reserve all related lights and controls together. Room-specific
      // groups keep wet and kitchen loads separate from general sockets.
      const group=individual.has(kind) ? d.id : ['bathroom','kitchen','socketGeneral'].includes(kind) ? room?.id || 'unmapped' : '';
      const key=kind+':'+group;
      if(!groups.has(key)) groups.set(key,{kind,items:[],room});
      groups.get(key).items.push(d);
    }
    const circuits=[...fixed], ids=new Set(fixed.map(c=>c.id)), numbers=new Set(fixed.map(c=>c.no));
    let nextNo=1,nextId=1;
    const supply=mep.settings?.supply || {};
    for(const {kind,items,room} of groups.values()){
      const max=kind==='socketGeneral' ? Math.max(1,Math.min(10,Math.floor(mep.settings?.socketLimit || 10))) : items.length;
      for(let start=0;start<items.length;start+=max){
        const devices=items.slice(start,start+max), deviceIds=devices.map(d=>d.id);
        while(ids.has('mc-auto-'+nextId)) nextId++;
        while(numbers.has('WL'+nextNo)) nextNo++;
        const id='mc-auto-'+nextId++,no='WL'+nextNo++;
        const names={lighting:'照明',socketGeneral:'普通插座',kitchen:'厨房插座',bathroom:'卫生间插座',
          ac:'空调',waterHeater:'电热水器',floorHeat:'地暖',weak:'弱电'};
        const name=(room?.name && ['bathroom','kitchen','socketGeneral'].includes(kind) ? room.name+' ' : '')+names[kind];
        const c={id,no,name,kind,deviceIds,routeMode:kind==='lighting'?'ceiling':'floor',origin:'auto',
          ...(room?.id ? {roomId:room.id} : {}),reason:`${name} ${deviceIds.length} 位，按用途和房间划分`};
        if(kind!=='weak'){
          const [defaultSection,amp,rcd]=designDefaults[kind];
          const section=Math.max(defaultSection,mep.settings?.minCableSection?.[kind] || 0);
          c.breaker={poles:2,amp,curve:'C',rcd,...(rcd ? {rcdMa:30} : {})};
          c.cable={model:'BV',cores:3,section,pe:true};
          c.conduit={material:'PVC',diameter:20};
          c.basis='方案建议值，按设备负荷、导线产品和实际敷设条件复核选型';
          const loadW=devices.reduce((sum,d)=>sum+(d.loadW ?? d.spec?.ratedW ?? 0),0);
          c.computed={loadW,currentA:loadW/((supply.voltage || 220)*(supply.cosPhi || .9))};
        }
        circuits.push(c);
        for(const deviceId of deviceIds) assigned.set(deviceId,id);
      }
    }
    const devices=(mep.devices || []).map(d=>{
      const current={...d};
      if(assigned.has(d.id)) current.circuitId=assigned.get(d.id);
      else delete current.circuitId;
      return current;
    });
    return {devices,circuits};
  }

  function wiring(circuit,roles,namespace=''){
    if(!circuit.cable) return [];
    return roles.map((entry,i)=>{
      const [role,id]=Array.isArray(entry)?entry:[entry,entry];
      const wireId=circuit.id+':'+(role==='control' ? namespace+':' : '')+id;
      const outside=circuit.cable.outerDiameter;
      return {circuitId:circuit.id,role,section:circuit.cable.section,color:roleColor[role],
        wireId:wireId || String(i),...(outside ? {outerDiameter:outside} : {})};
    });
  }
  function drainPath(source,destination,diameter,args){
    const designated=args.mep.settings?.drainSlopes?.[args.nominalDiameter ?? diameter];
    const slope=designated>0 ? designated : slopeFor(args.nominalDiameter ?? diameter);
    const route=routeBetween(source,destination,{...args,system:'drain',mode:'floor',diameter,startModeFallback:false});
    if(!route) return null;
    const distances=[];
    for(let i=0,d=0;i<route.nodes.length;i++){
      if(i) d+=xyLength(route.nodes[i-1],route.nodes[i]);
      distances.push(d);
    }
    const total=distances.at(-1), radius=diameter/2;
    if(total<EPS){
      return destination.z<source.z-EPS ? {...route,slope} : null;
    }
    const g=args.geometry;
    let upper=source.z,lower=destination.z+total*slope/1000;
    for(let i=1;i<route.nodes.length;i++){
      if(xyLength(route.nodes[i-1],route.nodes[i])<EPS) continue;
      for(const t of sampling(g,route.nodes[i-1],route.nodes[i])){
        const at=mid(route.nodes[i-1],route.nodes[i],t),atLength=distances[i-1]+(distances[i]-distances[i-1])*t;
        upper=Math.min(upper,-radius+atLength*slope/1000);
        lower=Math.max(lower,-screed(g,at)+radius+atLength*slope/1000);
      }
    }
    if(upper+EPS<lower) return null;
    const path=[source,...route.nodes.map((p,i)=>point(p.x,p.y,upper-distances[i]*slope/1000)),destination];
    const nodes=compress(path);
    for(let i=1;i<nodes.length;i++){
      const result=checkSegment(g,nodes[i-1],nodes[i],{radius,system:'drain',mode:'floor',
        anchorWall:i===1 ? args.fromWall : i===nodes.length-1 ? args.toWall : undefined});
      if(result.code) return null;
    }
    return {...route,nodes,slope};
  }
  function hash(text){
    let value=2166136261;
    for(let i=0;i<text.length;i++) value=Math.imul(value^text.charCodeAt(i),16777619);
    return (value>>>0).toString(36);
  }
  const segmentKey=(a,b)=>{
    const keys=[pointKey(a),pointKey(b)].sort();
    return keys.join('|');
  };
  function onSegment(a,b,p){
    const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,length=dx*dx+dy*dy+dz*dz;
    if(length<EPS**2) return same(a,p);
    const t=((p.x-a.x)*dx+(p.y-a.y)*dy+(p.z-a.z)*dz)/length;
    return t>=-EPS && t<=1+EPS && same(p,mid(a,b,Math.max(0,Math.min(1,t))));
  }
  function makePhysicalRuns(paths,manual,priorNodes,recordConflict){
    // A run is a physical centre-line. Split where a coincident trunk ends,
    // but do not introduce a joint at a projected crossing.
    const endpointByGroup=new Map(), groups=new Map();
    for(const path of paths){
      const endKey=p=>path.system+':'+(path.circuitId || '')+':'+pointKey(p);
      endpointByGroup.set(endKey(path.points[0]),path.from);
      endpointByGroup.set(endKey(path.points.at(-1)),path.to);
      for(let i=1;i<path.points.length;i++){
        const a=path.points[i-1],b=path.points[i];
        const key=[path.system,path.circuitId || ''].join(':');
        if(!groups.has(key)) groups.set(key,[]);
        const diameter=i===path.points.length-1 ? path.terminalDiameter || path.diameter : path.diameter;
        groups.get(key).push({path,a,b,diameter});
      }
    }
    const runs=[...manual], nodes=[];
    const ids=new Set([...runs.map(r=>r.id),...priorNodes.map(n=>n.id)]);
    const stable=(prefix,value)=>{
      const base=prefix+hash(value);
      for(let id=base,i=2;;id=base+'-'+i++){
        if(!ids.has(id)){ ids.add(id); return id; }
      }
    };
    for(const [group,segments] of groups){
      const physical=new Map(), adjacent=new Map();
      const sample=segments[0].path;
      const retained=manual.filter(run=>run.system===sample.system&&run.circuitId===sample.circuitId);
      const retainedSegments=retained.flatMap(run=>run.nodes.slice(1).map((b,i)=>({a:run.nodes[i],b,run})));
      const retainedEndpoints=new Map(retained.flatMap(run=>[
        [pointKey(run.nodes[0]),run.from],[pointKey(run.nodes.at(-1)),run.to],
      ]));
      const endpoints=[...new Map([...segments,...retainedSegments].flatMap(({a,b})=>[[pointKey(a),a],[pointKey(b),b]])).values()];
      for(const {path,a,b,diameter} of segments){
        const cuts=endpoints.filter(p=>onSegment(a,b,p))
          .sort((x,y)=>distance(a,x)-distance(a,y));
        for(let i=1;i<cuts.length;i++){
          const p=cuts[i-1],q=cuts[i],key=segmentKey(p,q);
          const covering=retainedSegments.find(s=>onSegment(s.a,s.b,p)&&onSegment(s.a,s.b,q));
          if(covering){
            const wireIds=new Set((covering.run.conductors || []).map(w=>w.wireId));
            if(!retainedEndpoints.get(pointKey(p)) || !retainedEndpoints.get(pointKey(q)) ||
              covering.run.pending || covering.run.stale || path.conductors.some(w=>!wireIds.has(w.wireId)) ||
              path.signal && !covering.run.signals?.includes(path.signal)){
              recordConflict(covering.run,mid(p,q),path);
            }
            continue;
          }
          const match=physical.get(key);
          if(match){
            if(path.system==='drain'&&!same(p,match.a)) continue;
            for(const conductor of path.conductors) match.wires.set(conductor.wireId,conductor);
            if(path.signal) match.signals.add(path.signal);
            match.diameter=Math.max(match.diameter,diameter);
            match.pending ||= path.pending;
            continue;
          }
          physical.set(key,{p,q,a:p,b:q,path,diameter,pending:path.pending,
            wires:new Map(path.conductors.map(w=>[w.wireId,w])),signals:new Set(path.signal ? [path.signal] : [])});
        }
      }
      for(const [key,entry] of physical){
        const id=stable('mr-auto-',group+':'+key);
        for(const p of [entry.p,entry.q]){
          const pkey=pointKey(p);
          if(!adjacent.has(pkey)) adjacent.set(pkey,{point:p,runIds:[]});
          adjacent.get(pkey).runIds.push(id);
        }
        const {path,p,q,diameter,pending}=entry;
        const conductors=[...entry.wires.values()];
        const kind=conductors.length && conductors.every(w=>w.role==='control') ? 'control' : path.kind;
        entry.run={id,kind,system:path.system,nodes:[p,q],diameter,material:path.material,routeMode:path.mode,
          conductors,source:'auto',...(path.circuitId?{circuitId:path.circuitId}:{}),
          ...(path.slope?{slopePermille:path.slope}:{}),...(pending?{pending:true}:{})};
        if(entry.signals.size) entry.run.signals=[...entry.signals];
        if(path.circuitId){
          if(path.innerDiameter) entry.run.innerDiameter=path.innerDiameter;
          if(path.outerDiameter) entry.run.outerDiameter=path.outerDiameter;
        }
      }
      const terminal=new Map();
      for(const [key,{point:p,runIds}] of adjacent){
        const endpoint=retainedEndpoints.get(key) || endpointByGroup.get(sample.system+':'+(sample.circuitId || '')+':'+key);
        if(endpoint){
          terminal.set(key,endpoint);
          const existing=priorNodes.find(n=>n.id===endpoint.nodeId);
          if(existing){
            const current=nodes.find(n=>n.id===existing.id);
            if(current) current.runIds.push(...runIds);
            else nodes.push({...existing,runIds:[...existing.runIds,...runIds]});
          }
          continue;
        }
        const id=stable('mn-auto-',group+':'+key);
        const kind=runIds.length>2 ? water.has(sample.system)?'tee':'junction' : 'elbow';
        nodes.push({id,...p,kind,system:sample.system,runIds});
        terminal.set(key,{nodeId:id});
      }
      for(const {p,q,run} of physical.values()){
        run.from=terminal.get(pointKey(p));
        run.to=terminal.get(pointKey(q));
        runs.push(run);
      }
    }
    const manualNodeIds=new Set(manual.flatMap(r=>[r.from?.nodeId,r.to?.nodeId]).filter(Boolean));
    const manualIds=new Set(manual.map(r=>r.id));
    const merged=new Set(nodes.map(n=>n.id));
    const keptNodes=priorNodes.filter(n=>manualNodeIds.has(n.id)&&!merged.has(n.id)).map(n=>({...n,runIds:n.runIds.filter(id=>manualIds.has(id))}));
    return {runs,nodes:[...keptNodes,...nodes]};
  }

  function estimateDrawingSupply(mep,plan,state={}){
    const meta=state.mepMeta;
    if(meta?.source!=='drawing' || !meta.evidence?.length || mep.runs.some(run=>water.has(run.system))) return null;
    const catalog=globalThis.MepCatalog.devices, placement=globalThis.MepPlacement;
    const proven=new Set(meta.evidence.map(item=>item.objectId));
    const projected=devicesIn(mep,plan,state);
    const sources=new Map();
    const available=new Set();
    for(const [medium,kinds] of Object.entries(supplySources)){
      const host=projected.find(device=>kinds.includes(device.kind) && !device.placementInvalid &&
        (globalThis.MepModel.ports(device).some(port=>port.medium===medium) || proven.has(device.id) && device.ports?.length===0));
      if(!host) continue;
      available.add(medium);
      if(host.ports?.length===0){
        const ports=catalog[host.kind].ports.filter(port=>port.medium===medium || medium==='hot' && port.medium==='cold');
        sources.set(host.id,ports.map(port=>({...port,confirmed:false})));
      }
    }
    if(!available.size) return null;

    const draftPlan={...plan,wallMountIds:{...plan.wallMountIds}};
    const draftDevices=mep.devices.map(device=>sources.has(device.id) ? {...device,pending:true,ports:sources.get(device.id)} : device);
    const occupied=projected.slice();
    const add=[];
    const walls=plan.walls.map(placement.wallGeometry);
    for(const fixture of state.furniture || []){
      if(!Object.hasOwn(fixtureSupply,fixture.type) || ![fixture.cx,fixture.cy].every(Number.isFinite)) continue;
      const room=placement.roomAt(plan,fixture.cx,fixture.cy);
      if(!room || room.outdoor || !['kitchen','bathroom'].includes(roomKind(room))) continue;
      for(const kind of fixtureSupply[fixture.type]){
        const definition=catalog[kind];
        const ports=definition.ports.filter(port=>available.has(port.medium));
        if(!ports.length) continue;
        const maxDistance=Math.max(fixture.w || 0,fixture.d || 0)/2 + 500;
        const elevation=mep.settings?.defaults?.[kind] ?? (roomKind(room)==='kitchen' ? 1100 : definition.elevation);
        const candidates=[];
        for(const [index,wall] of walls.entries()){
          if(!wall || wall.length<definition.width) continue;
          const key='w'+index;
          if(state.demolished?.includes(key)) continue;
          const station=wall.project(fixture.cx,fixture.cy), half=definition.width/2;
          for(const offset of [0,-180,180,-360,360]){
            const along=Math.min(wall.length-half,Math.max(half,station+offset)), frame=wall.at(along);
            for(const side of [1,-1]){
              const face=side*(wall.thickness+definition.depth)/2;
              const x=frame.x-frame.uy*face,y=frame.y+frame.ux*face;
              const distance=Math.hypot(x-fixture.cx,y-fixture.cy);
              if(distance<=maxDistance && placement.roomAt(plan,x,y)?.id===room.id) candidates.push({key,side,x,y,distance});
            }
          }
        }
        candidates.sort((a,b)=>a.distance-b.distance);
        const deviceId='fixture-water-'+hash(JSON.stringify([fixture.id,kind,room.id,fixture.cx,fixture.cy]));
        if(occupied.some(other=>other.id===deviceId || other.roomId===room.id && other.kind===kind &&
          Math.hypot(other.x-fixture.cx,other.y-fixture.cy)<=maxDistance)) continue;
        for(const candidate of candidates){
          const {key,side,x,y}=candidate;
          const present=draftPlan.wallMountIds[key];
          let hostId=present || 'wall-estimated-water-'+key;
          for(let i=1;!present && Object.values(draftPlan.wallMountIds).includes(hostId);i++) hostId='wall-estimated-water-'+key+'-'+i;
          draftPlan.wallMountIds[key]=hostId;
          let item;
          try {
            item=placement.place(draftPlan,state,{id:deviceId,kind,x,y,elevation,
              name:(fixture.name || room.name)+' · '+definition.name,source:'ai',pending:true,
              note:'根据图中洁具估算的供水点位，位置、标高与管径待核。',
              placement:{kind:'wall',hostId,side},ports:ports.map(port=>({...port,confirmed:false}))});
          } catch { /* Try another wall face if an opening blocks this outlet. */ }
          const blocks=item && occupied.some(other=>other.placement?.hostId===hostId && other.placement.side===side &&
            Math.abs(other.elevation-elevation)<90 && Math.abs(other.placement.along-item.placement.along)<105);
          if(item?.roomId===room.id && !blocks){
            occupied.push(item);
            add.push(item);
            break;
          }
          if(!present) delete draftPlan.wallMountIds[key];
        }
      }
    }
    if(!add.length && !sources.size) return null;
    return {plan:draftPlan,devices:[...draftDevices,...add],estimatedIds:new Set([...sources.keys(),...add.map(device=>device.id)])};
  }

  function generateRoutes(mep,plan,state={}){
    const devices=devicesIn(mep,plan,state);
    const byId=new Map(devices.map(d=>[d.id,d]));
    const evidence=state.mepMeta?.source==='drawing' && Array.isArray(state.mepMeta.evidence) ? state.mepMeta.evidence : [];
    const drawingIds=new Set(evidence.map(item=>item?.objectId));
    const unverifiedBoardPort=(device,port)=>device.kind==='panel' &&
      (port.confirmed===false || drawingIds.has(device.id) && port.confirmed!==true);
    const retained=(mep.runs || []).filter(r=>r.source==='user'||drawingIds.has(r.id));
    const previousPending=new Map((mep.pending || []).filter(p=>p.id.startsWith('route-')).map(p=>[p.id,p]));
    const pending=new Map((mep.pending || []).filter(p=>!p.id.startsWith('route-')).map(p=>[p.id,p]));
    const g=geometry(plan,state,{...mep,runs:[...retained]});
    const paths=[],findings=[];
    function issue(message,{kind='site',code='I-ROUTE-PENDING',at,deviceIds=[],geometryKey='',permanent=false}={}){
      const p=Number.isFinite(at?.x) && Number.isFinite(at?.y) ? [Math.round(at.x),Math.round(at.y)] : undefined;
      const id='route-'+hash(JSON.stringify([message,deviceIds,p,geometryKey]));
      const resolved=!permanent && previousPending.get(id)?.resolved===true;
      pending.set(id,{id,kind,message,...(p?{at:p}:{}),deviceIds,blocksExport:true,resolved});
      if(!resolved) findings.push({code,severity:'info',message,objectIds:deviceIds,...(p?{at:p}:{})});
      return !resolved;
    }
    const ports=d=>globalThis.MepModel?.ports(d) || d.ports || [];
    function terminal(d,medium,{input=false}={}){
      if(!d) return null;
      const list=ports(d).filter(p=>!medium||p.medium===medium);
      const port=list.find(p=>input?/in/i.test(p.id):/out/i.test(p.id)) || list[0];
      if(!port) return null;
      const at=globalThis.MepModel?.portPosition(d,port.id) ||
        point(d.x+(port.x ?? 0),d.y+(port.y ?? 0),d.elevation+(port.z ?? 0));
      if(!at || ![at.x,at.y,at.z].every(Number.isFinite)) return null;
      return {d,port,at,ref:{deviceId:d.id,portId:port.id},wall:d.placement?.kind==='wall'?d.placement.hostId:undefined};
    }
    function coveredRun(from,to,system,circuitId){
      const scoped=retained.filter(r=>r.system===system&&r.circuitId===circuitId&&!r.stale&&!r.pending);
      if(!scoped.length) return false;
      const refKey=ref=>ref?.deviceId ? ref.deviceId+':'+(ref.portId || '') : ref?.nodeId;
      const first=refKey(from.ref),last=refKey(to.ref);
      const neighbor=new Map();
      for(const r of scoped){
        const a=refKey(r.from),b=refKey(r.to);
        if(!a||!b) continue;
        if(!neighbor.has(a)) neighbor.set(a,[]);
        if(!neighbor.has(b)) neighbor.set(b,[]);
        neighbor.get(a).push(b);
        if(system!=='drain') neighbor.get(b).push(a);
      }
      const queue=[first],seen=new Set();
      for(const id of queue){
        if(id===last) return true;
        if(seen.has(id)) continue;
        seen.add(id);
        for(const next of neighbor.get(id) || []) if(!seen.has(next)) queue.push(next);
      }
      return false;
    }
    function connect(from,to,{system,kind,mode,diameter,terminalDiameter,material,circuit,conductors=[],outerDiameter,signal,pending:needsFeed=false}){
      if(!from||!to) return false;
      if(coveredRun(from,to,system,circuit?.id)) return true;
      const deviceIds=[from.d.id,to.d.id];
      const args={plan,state,mep,geometry:g,system,mode,diameter:outerDiameter || diameter,nominalDiameter:diameter,
        fromWall:from.wall,toWall:to.wall};
      if(system==='drain' && to.port.confirmed!==true && to.d.kind==='stack'){
        issue('排水立管接入标高待现场测量', {kind:'riser',permanent:true,at:to.at,deviceIds});
        return false;
      }
      if(same(from.at,to.at)){
        issue('两个设备端口坐标重合，须核对连接位置', {deviceIds,at:from.at,permanent:true});
        return false;
      }
      const route=system==='drain' ? drainPath(from.at,to.at,outerDiameter || diameter,args) : routeBetween(from.at,to.at,args);
      if(!route){
        issue(system==='drain'?'没有满足净空及逐段坡度的排水路线':'没有找到满足洞口、净空和间距的管线',
          {code:system==='drain'?'W-DRAIN-SLOPE':'I-NO-ROUTE',at:to.at,deviceIds,permanent:true});
        if(mode==='ceiling') findings.push({code:'E-CEILING-VOID',severity:'warn',
          message:'吊顶净空不足，候选走法均不可用',objectIds:deviceIds,at:[to.at.x,to.at.y]});
        return false;
      }
      if(route.fallback) findings.push({code:'E-CEILING-VOID',severity:'warn',message:'吊顶条件不足，已生成替代走法供复核',objectIds:deviceIds,at:[to.at.x,to.at.y]});
      let deferred=Boolean(needsFeed||from.d.pending||to.d.pending||
        system==='lighting'&&unverifiedBoardPort(from.d,from.port));
      const geometryKey=route.nodes.map(pointKey).join('|');
      for(const candidate of route.pending){
        if(candidate.severity==='warn'){
          findings.push({code:candidate.code,severity:'warn',message:candidate.message,objectIds:deviceIds,
            at:[candidate.point.x,candidate.point.y]});
          continue;
        }
        const requires=issue(candidate.message,{kind:route.mode==='ceiling'?'beam':'concealed',at:candidate.point,deviceIds,geometryKey});
        deferred ||= requires;
      }
      const path={points:route.nodes,from:from.ref,to:to.ref,mode:route.mode,pending:deferred,
        system,kind,diameter,terminalDiameter,material,conductors,signal,...(circuit?{circuitId:circuit.id,
          innerDiameter:circuit.conduit?.innerDiameter,outerDiameter}:{}),slope:route.slope};
      paths.push(path);
      g.runs.push({id:'candidate-'+paths.length,nodes:path.points,diameter,outerDiameter,system});
      return true;
    }
    function connectTree(root,targets,args,ordered=false){
      if(!root) return;
      const remaining=targets.filter(Boolean).filter(t=>t.d.id!==root.d.id);
      const connected=[root];
      while(remaining.length){
        if(ordered){
          const to=remaining.shift(),from=connected.at(-1);
          if(connect(from,to,args)) connected.push(to);
          continue;
        }
        let bestFrom,bestTo,shortest=Infinity;
        for(const from of connected) for(const to of remaining){
          const length=xyLength(from.at,to.at);
          if(length<shortest-EPS){ bestFrom=from; bestTo=to; shortest=length; }
        }
        remaining.splice(remaining.indexOf(bestTo),1);
        if(connect(bestFrom,bestTo,args)) connected.push(bestTo);
      }
    }
    const choosePanel=(kind,accept=()=>true)=>devices.find(d=>d.kind===kind&&!d.pending&&accept(d)) || devices.find(d=>d.kind===kind&&accept(d));
    const lightingMembers=new Set((mep.circuits || []).filter(circuit=>circuit.kind==='lighting').flatMap(circuit=>circuit.deviceIds));
    for(const fixture of mep.devices || []){
      if(fixture.system!=='lighting'||fixture.kind==='switch') continue;
      const projected=byId.get(fixture.id);
      if(!lightingMembers.has(fixture.id)){
        issue(`${fixture.name} 尚未分配照明回路，请在点位属性中选择回路或更新回路建议`,
          {code:'I-LIGHTING-UNASSIGNED',at:projected,deviceIds:[fixture.id],permanent:true});
      }else if(!projected || projected.placementInvalid){
        issue(`${fixture.name} 的安装位置待核对，尚无法生成接线`,
          {code:'I-LIGHTING-POSITION',at:projected,deviceIds:[fixture.id],permanent:true});
      }else if(!terminal(projected,'wireL')){
        issue(`${fixture.name} 缺少可用接线端口`,
          {code:'I-LIGHTING-TERMINAL',at:projected,deviceIds:[fixture.id],permanent:true});
      }
    }
    for(const circuit of mep.circuits || []){
      if(circuit.stale || !circuit.deviceIds.length) continue;
      const weak=circuit.kind==='weak';
      const panelKind=weak?'weakPanel':'panel';
      const panelLabel=weak?'弱电箱':'户内配电箱';
      const system=weak?'weak':circuit.kind==='lighting'?'lighting':'power';
      const medium=weak?'control':'wireL';
      const memberIds=circuit.deviceIds, members=memberIds.map(id=>byId.get(id)).filter(Boolean);
      const terminalFor=d=>d?.placementInvalid ? null : terminal(d,medium) || (weak?terminal(d):null);
      const usablePanel=d=>!d.placementInvalid&&terminalFor(d);
      const panel=circuit.panelId ? devices.find(d=>d.id===circuit.panelId&&d.kind===panelKind)
        : choosePanel(panelKind,usablePanel) || choosePanel(panelKind);
      const root=panel && usablePanel(panel);
      if(!root){
        if(!panel){
          issue('缺少已定位的'+panelLabel,{kind:'panel',at:members[0],deviceIds:memberIds,permanent:true});
        } else {
          issue(panel.placementInvalid?panelLabel+'位置待重新定位':panelLabel+'已定位，缺少可用接线端口',
            {kind:'panel',at:panel,deviceIds:[panel.id],permanent:true});
        }
        if(system!=='lighting') continue;
      } else if(panel.pending || unverifiedBoardPort(panel,root.port)) issue(panelLabel+'位置和接线端口待现场确认',
        {kind:'panel',at:root.at,deviceIds:[panel.id],permanent:true});
      const common={system,kind:'conduit',mode:circuit.routeMode,diameter:circuit.conduit?.diameter || 20,
        outerDiameter:circuit.conduit?.outerDiameter,material:circuit.conduit?.material || 'PVC',circuit};
      if(system==='weak'){
        for(const member of members) connect(root,terminalFor(member),{...common,signal:member.id});
        continue;
      }
      if(system!=='lighting'){
        connectTree(root,members.map(terminalFor),{...common,conductors:wiring(circuit,['L','N','PE'])},circuit.origin==='user');
        continue;
      }
      // 已指定的开关和灯具可以先预览局部走线。配电箱未定位时保留待核状态。
      const controlRun=root ? common : {...common,pending:true};
      const switches=members.filter(d=>d.kind==='switch'), handled=new Set(), controlled=new Set();
      const feeds=[];
      for(const sw of switches){
        if(handled.has(sw.id)) continue;
        handled.add(sw.id);
        const from=terminalFor(sw), pair=sw.pairedSwitchId&&byId.get(sw.pairedSwitchId);
        const lamps=(sw.controls || []).filter(id=>memberIds.includes(id)&&id!==sw.id&&!controlled.has(id)).map(id=>byId.get(id)).filter(Boolean);
        if(!from) continue;
        feeds.push(from);
        if(!lamps.length){
          issue('开关尚未关联本回路的灯具',{at:sw,deviceIds:[sw.id],permanent:true});
          continue;
        }
        let output=from;
        if(sw.switchMode==='double'){
          const match=pair?.switchMode==='double'&&memberIds.includes(pair.id)&&pair.pairedSwitchId===sw.id&&
            (pair.controls || []).length===lamps.length&&lamps.every(d=>pair.controls.includes(d.id));
          if(!match || !(output=terminalFor(pair))){
            issue('双控开关须相互配对，并关联同一组灯具',{at:sw,deviceIds:[sw.id],permanent:true});
            continue;
          }
          handled.add(pair.id);
          const wires=wiring(circuit,['N','PE',['control','联络线一'],['control','联络线二']],sw.id);
          connect(from,output,{...controlRun,conductors:wires});
        }
        for(const d of lamps) controlled.add(d.id);
        connectTree(output,lamps.map(terminalFor),{...controlRun,conductors:wiring(circuit,['N','PE',['control','回线']],sw.id)});
      }
      const standalone=members.filter(d=>d.kind!=='switch'&&!controlled.has(d.id)).map(terminalFor);
      // Each switched group gets its feed without daisy-chaining through a
      // controlled lamp or treating the traveller wires as circuit feeders.
      for(const feeder of feeds) connect(root,feeder,{...common,conductors:wiring(circuit,['L','N','PE'])});
      connectTree(root,standalone,{...common,conductors:wiring(circuit,['L','N','PE'])},circuit.origin==='user');
    }

    const waterPorts=(medium,sourceKinds)=>{
      const choices=sourceKinds.flatMap(kind=>devices.filter(d=>d.kind===kind));
      const usable=choices.filter(device=>!device.placementInvalid && terminal(device,medium));
      const source=usable.find(d=>!d.pending) || usable[0];
      const root=terminal(source,medium), targets=[];
      for(const d of devices){
        if(sourceKinds.includes(d.kind) || !ports(d).some(p=>p.medium===medium)) continue;
        const input=terminal(d,medium,{input:true});
        if(input) targets.push(input);
      }
      return {root,targets};
    };
    for(const cfg of [
      {system:'supplyCold',kind:'pipeCold',material:'PPR',medium:'cold',sourceKinds:['waterMeter','mainValve']},
      {system:'supplyHot',kind:'pipeHot',material:'PPR',medium:'hot',sourceKinds:['heaterElec','heaterGas']},
    ]){
      const {root,targets}=waterPorts(cfg.medium,cfg.sourceKinds);
      if(!targets.length) continue;
      if(!root){
        issue(cfg.medium==='cold'?'冷水管缺少入户水表或总阀':'热水管缺少已定位的热水器出口',
          {at:targets[0].at,deviceIds:targets.map(t=>t.d.id),permanent:true});
        continue;
      }
      let outlet=root;
      if(root.d.kind==='waterMeter'){
        const valve=choosePanel('mainValve');
        const inlet=terminal(valve,cfg.medium,{input:true});
        if(inlet){
          if(!connect(root,inlet,{...cfg,mode:'ceiling',diameter:root.port.diameter || 25})) continue;
          outlet=terminal(valve,cfg.medium);
        }
      }
      // Each fixture connects to the feed. Coincident trunks become shared
      // physical pipes and their divergence becomes a tee, not a connection
      // through the previous fixture's terminal.
      for(const target of targets){
        const terminalDiameter=target.port.diameter || 15;
        const diameter=Math.max(20,terminalDiameter);
        connect(outlet,target,{...cfg,mode:'ceiling',diameter,terminalDiameter});
      }
    }
    const stacks=devices.filter(d=>d.kind==='stack').map(d=>terminal(d,'drain',{input:true})).filter(Boolean);
    for(const stack of devices.filter(device=>device.kind==='stack' && !terminal(device,'drain',{input:true}))){
      issue('排水立管已定位，接入口标高待现场测量',{kind:'riser',permanent:true,at:stack,deviceIds:[stack.id]});
    }
    for(const d of devices.filter(d=>d.system==='drain'&&d.kind!=='stack')){
      const from=terminal(d,'drain');
      if(!from) continue;
      const candidates=stacks.slice().sort((a,b)=>
        Number(b.port.confirmed===true)-Number(a.port.confirmed===true)||xyLength(from.at,a.at)-xyLength(from.at,b.at));
      if(!candidates.length){
        issue('排水点尚无已定位的排水立管',{kind:'riser',at:from.at,deviceIds:[d.id],permanent:true});
        continue;
      }
      connect(from,candidates[0],{system:'drain',kind:'pipeDrain',mode:'floor',
        material:'PVC-U',diameter:from.port.diameter || (d.kind==='toiletTrap'?110:50)});
    }
    const retainedIds=new Set(retained.map(r=>r.id));
    const priorNodes=(mep.nodes || []).filter(n=>n.runIds?.some(id=>retainedIds.has(id)))
      .map(n=>({...n,runIds:n.runIds.filter(id=>retainedIds.has(id))}));
    const physical=makePhysicalRuns(paths,retained,priorNodes,(run,at,path)=>{
      issue('候选路线与已有管段重合，请确认接入点和导线',{
        code:'I-ROUTE-MANUAL-RECHECK',at,deviceIds:[path.from.deviceId,path.to.deviceId].filter(Boolean),
        permanent:true,geometryKey:run.id,
      });
    });
    const generatedRunIds=physical.runs.slice(retained.length).map(run=>run.id);
    return {...physical,generatedRunIds,pending:[...pending.values()],findings};
  }

  function validateRoute(run,plan,state={},mep={}){
    if(!run || !Array.isArray(run.nodes) || run.nodes.length<2) return [];
    const g=geometry(plan,state,mep), byId=new Map(devicesIn(mep,plan,state).map(d=>[d.id,d]));
    const related=[run.id,run.from?.deviceId,run.to?.deviceId].filter(Boolean);
    const radius=(run.outerDiameter || run.diameter)/2;
    const findings=[];
    const seen=new Set();
    function finding(code,message,at,severity='error'){
      if(seen.has(code)) return;
      seen.add(code);
      findings.push({code,severity,message,objectIds:related,at:[at.x,at.y]});
    }
    for(let i=1;i<run.nodes.length;i++){
      const a=run.nodes[i-1],b=run.nodes[i];
      const horizontal=xyLength(a,b)>EPS;
      if(horizontal&&Math.abs(a.x-b.x)>EPS&&Math.abs(a.y-b.y)>EPS)
        finding('E-ROUTE-NONORTHOGONAL','管线平面段需要正交连接',a);
      if(horizontal&&run.system!=='drain'&&Math.abs(a.z-b.z)>EPS)
        finding('E-ROUTE-NONORTHOGONAL','斜向高差应拆成水平段与竖向段',a);
      const mode=run.routeMode || (a.z<0&&b.z<0?'floor':a.z>2300&&b.z>2300?'ceiling':'wall');
      const from=byId.get(run.from?.deviceId), to=byId.get(run.to?.deviceId);
      const endpoint=i===1&&i===run.nodes.length-1 ? (a.z>b.z?from:to) :
        i===1 ? from : i===run.nodes.length-1 ? to : null;
      const anchorWall=horizontal ? undefined : endpoint?.placement?.hostId;
      const checked=checkSegment(g,a,b,{mode,radius,system:run.system,anchorWall,skipRun:run.id});
      if(checked.code){
        finding(checked.code,checked.message,mid(a,b),checked.severity);
      }else{
        for(const {message,point:at,code,severity} of checked.design.values()){
          if(severity==='warn'){
            finding(code,message,at,severity);
            continue;
          }
          if(run.pending || run.stale) continue;
          const accepted=(mep.pending || []).some(item=>item.resolved && item.message===message &&
            Array.isArray(item.at) && Math.hypot(item.at[0]-at.x,item.at[1]-at.y)<=Math.max(1,radius));
          if(!accepted) findings.push({code:'I-PENDING',severity:'pending',blocking:true,
            id:'crossing-'+hash(message+pointKey(at)),message,objectIds:related,at:[at.x,at.y]});
        }
      }
      if(run.system==='drain'){
        const required=horizontal ? xyLength(a,b)*(run.slopePermille || slopeFor(run.diameter))/1000 : 0;
        if(a.z-b.z<required-EPS || (horizontal&&b.z>=a.z-EPS))
          finding('W-DRAIN-BACKFALL','排水管段平坡、倒坡或坡度不足',mid(a,b));
      }
    }
    return findings;
  }

  function takeoff(mep,{plan,state={},reserve=mep.settings?.reserveRate ?? .1,
    terminationAllowance=mep.settings?.connectionAllowanceMm ?? 0}={}){
    const allDevices=plan ? devicesIn(mep,plan,state) : mep.devices || [];
    const byId=new Map(allDevices.map(d=>[d.id,d]));
    const byCircuit=new Map((mep.circuits || []).map(c=>[c.id,c]));
    const deviceRows=allDevices.map(d=>({id:d.id,name:d.name,kind:d.kind,system:d.system,
      x:d.x,y:d.y,elevation:d.elevation,circuitNo:byCircuit.get(d.circuitId)?.no,pending:Boolean(d.pending)}));
    const usableRuns=(mep.runs || []).filter(run=>!run.stale);
    const runRows=usableRuns.map(run=>({id:run.id,system:run.system,kind:run.kind,diameter:run.diameter,
      lengthM:runLength(run)/1000,material:run.material,pending:Boolean(run.pending)}));
    const supply=mep.settings?.supply || {};
    const circuitRows=(mep.circuits || []).map(c=>{
      const loadW=c.deviceIds.reduce((sum,id)=>{
        const d=byId.get(id);
        return sum+(d?.loadW ?? d?.spec?.ratedW ?? 0);
      },0);
      return {id:c.id,no:c.no,name:c.name,loadW,currentA:loadW/((supply.voltage || 220)*(supply.cosPhi || .9)),
        deviceCount:c.deviceIds.length,lengthM:usableRuns.filter(r=>r.circuitId===c.id).reduce((sum,r)=>sum+runLength(r)/1000,0),
        breaker:c.breaker,cable:c.cable,conduit:c.conduit,stale:Boolean(c.stale)};
    });
    const rows=new Map(), connectedTerminals=new Map();
    function add(key,name,spec,quantity,unit,estimated=false,priceKey=key){
      if(!(quantity>0)) return;
      const row=rows.get(key);
      if(row){ row.quantity+=quantity; row.estimated ||= estimated; return; }
      const price=mep.prices?.[priceKey] ?? mep.prices?.[key];
      rows.set(key,{key,name,spec,quantity,unit,estimated,...(Number.isFinite(price)?{price}:{})});
    }
    for(const d of allDevices){
      const entry=globalThis.MepCatalog?.devices?.[d.kind];
      const label=entry?.name || d.name || d.kind;
      const spec=d.spec?.model || '';
      add(d.kind+':'+spec,label,spec,1,'个',Boolean(d.pending),d.kind);
      if(d.mount==='wall' && (entry?.icon==='socket'||entry?.icon==='switch'||entry?.icon==='data'))
        add('back-box','安装底盒','壁装',1,'个',Boolean(d.pending));
      if(d.spec?.trap) add('trap','存水弯','',1,'个',Boolean(d.pending));
    }
    for(const c of circuitRows){
      if(c.breaker){
        const spec=`${c.breaker.curve}${c.breaker.amp}/${c.breaker.poles}P`;
        add('breaker:'+spec,'断路器',spec,1,'个',c.stale,'breaker');
        if(c.breaker.rcd){ const ma=c.breaker.rcdMa || 30; add('rcd:'+ma,'漏电保护',ma+' mA',1,'个',c.stale,'rcd'); }
      }
    }
    for(const run of usableRuns){
      const lengthM=runLength(run)/1000, spec=(run.material || '')+' Ø'+run.diameter;
      const wireRun=electrical.has(run.system)||run.system==='weak';
      const category=wireRun ? 'conduit' : run.system;
      const name=wireRun ? '线管' : (globalThis.MepCatalog?.systems?.[run.system]?.name || run.system)+'管';
      add(category+':'+spec,name,spec,lengthM,'m',Boolean(run.pending),category);
      if(run.system==='supplyHot') add('insulation:Ø'+run.diameter,'热水保温','Ø'+run.diameter,lengthM,'m',Boolean(run.pending),'insulation');
      if(!wireRun){
        const elbows=run.nodes.slice(1,-1).filter((p,i)=>{
          const a=run.nodes[i],b=run.nodes[i+2];
          return distance(a,p)+distance(p,b)-distance(a,b)>EPS;
        }).length;
        if(elbows) add('bend:'+spec,'管路弯头',spec,elbows,'个',true,'bend');
      }
      if(run.system==='weak'){
        add('signal:unselected','弱电线缆','规格待确认',lengthM*(run.signals?.length || 1),'m',true,'signal');
      }
      for(const wire of run.conductors || []){
        const model=byCircuit.get(wire.circuitId)?.cable?.model || 'BV';
        const color=wire.color || roleColor[wire.role];
        const wireSpec=`${model} ${wire.section} mm² ${color}`;
        const key='wire:'+wireSpec;
        add(key,'导线净量',wireSpec,lengthM,'m',Boolean(run.pending),'wire');
        if(reserve>0) add('reserve:'+wireSpec,'导线采购预留',wireSpec,lengthM*reserve,'m',true,'wire');
        if(terminationAllowance>0){
          for(const end of [run.from,run.to]){
            if(!end?.deviceId) continue;
            const wireKey=[wire.wireId || wire.circuitId+':'+wire.role,end.deviceId,end.portId].join(':');
            if(!connectedTerminals.has(wireKey)){
              connectedTerminals.set(wireKey,true);
              add('termination:'+wireSpec,'接线端预留',wireSpec,terminationAllowance/1000,'m',true,'wire');
            }
          }
        }
      }
    }
    const usableIds=new Set(usableRuns.map(run=>run.id));
    for(const node of mep.nodes || []){
      if(!node.runIds?.some(id=>usableIds.has(id)) || !nodeNames[node.kind]) continue;
      add('node:'+node.kind,nodeNames[node.kind],'',1,'个',Boolean(node.pending),'node:'+node.kind);
    }
    const materials=[...rows.values()].map(row=>Number.isFinite(row.price)?{...row,subtotal:row.price*row.quantity}:row);
    const priced=materials.filter(row=>Number.isFinite(row.subtotal));
    return {devices:deviceRows,circuits:circuitRows,runs:runRows,materials,
      ...(priced.length?{totalPrice:priced.reduce((sum,row)=>sum+row.subtotal,0)}:{})};
  }

  const api=Object.freeze({suggestCircuits,generateRoutes,estimateDrawingSupply,routeBetween,validateRoute,runLength,takeoff,roomKind});
  globalThis.MepNetwork=api;
  if(globalThis.App) globalThis.App.mepNetwork=api;
})();
