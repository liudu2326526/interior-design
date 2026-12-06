/* 家具的世界坐标用毫米，柜面坐标相对柜心，墙面坐标沿墙中心线量取。 */
(() => {
  'use strict';
  const App = globalThis.App;
  const tr = (...args) => App.core.tr(...args);
  const fail = (zh,en) => { throw new Error(tr(zh,en)); };
  const deg = Math.PI / 180;
  const norm = angle => ((angle % 360) + 360) % 360;
  const cabinetTypes = new Set(['tvstand','cabinet','shoecab','counter','island','desk','table']);
  const bay = r => !!r?.poly && !r.outdoor && (r.bay || r.counted === false && /[飘飄凸]窗|窗[台臺]|bay|window seat/i.test(r.name));
  const isSurface = item => Boolean(item && (bay(item) ||
    (App.surfaceRules?.classify(item)?.canSupport ?? cabinetTypes.has(item.type))));
  const canRest = (item,host) => item.type==='baycushion' ? bay(host) :
    (App.surfaceRules?.classify(item)?.canRest ?? (item.type==='tv'));
  const canRestOn = (item,host) => Boolean(item && item!==host && isSurface(host) && !App.ceilingFurniture.is(item) &&
    canRest(item,host) && (item.placement?.kind!=='wall' || item.type==='tv'));
  const hasNativeTvStand = item => item.type==='tv' && !App.openFurnitureModels?.get(item.modelId);
  const rotatePoint = (x,y,angle) => {
    const c = Math.cos(angle*deg), s = Math.sin(angle*deg);
    return [x*c-y*s,x*s+y*c];
  };
  function elevation(f){
    const preset = App.furnitureHeight.defaults(f);
    const height = f.bodyHeight ?? preset.height;
    const base = f.baseElevation ?? preset.base;
    const stand = f.placement?.kind === 'surface' && hasNativeTvStand(f) ? App.furnitureHeight.standHeight : 0;
    return {base,height,top:base+height+stand};
  }
  function validDimension(n,min=0){
    if (!Number.isFinite(n) || n<min || n>30000) fail('标高或尺寸超出范围','Elevation or dimension is out of range');
    return n;
  }
  function wallKey(id){
    if (App.plan.validWallId(id)) return id;
    return Object.keys(App.store.PLAN.wallMountIds || {}).find(key=>App.store.PLAN.wallMountIds[key]===id);
  }
  function wallGeometry(key){
    const w=key && App.plan.wallOf(key);
    if (!w) return null;
    if (w[6]){
      const curve=w[6], length=Math.abs(curve.radius*curve.sweep);
      return {length,thickness:curve.thickness,at(along){
        const t=along/length, [x,y]=App.geom.curvePoint(curve,t);
        const angle=curve.start+curve.sweep*t+Math.sign(curve.sweep)*Math.PI/2;
        return {x,y,ux:Math.cos(angle),uy:Math.sin(angle)};
      },project(x,y){
        const [px,py]=App.geom.closestCurvePoint(curve,x,y);
        const sweep=(Math.atan2(py-curve.cy,px-curve.cx)-curve.start)*Math.sign(curve.sweep);
        const delta=((sweep%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
        return delta>2*Math.PI-1e-8 ? 0 : Math.min(length,curve.radius*delta);
      }};
    }
    const horizontal=w[2]-w[0]>=w[3]-w[1];
    const x=horizontal?w[0]:(w[0]+w[2])/2, y=horizontal?(w[1]+w[3])/2:w[1];
    const ux=horizontal?1:0, uy=horizontal?0:1;
    return {length:horizontal?w[2]-w[0]:w[3]-w[1],thickness:horizontal?w[3]-w[1]:w[2]-w[0],
      at:along=>({x:x+ux*along,y:y+uy*along,ux,uy}),project:(cx,cy)=>(cx-x)*ux+(cy-y)*uy};
  }
  function wallPose(f,p,wall){
    const frame=wall.at(p.along);
    const nx=-frame.uy*p.side, ny=frame.ux*p.side;
    const offset=(wall.thickness+f.d)/2;
    return {cx:frame.x+nx*offset,cy:frame.y+ny*offset,rot:norm(Math.atan2(-nx,ny)/deg),
      baseElevation:p.centerHeight-elevation(f).height/2};
  }
  function bayOrigin(r){
    return r.at || App.geom.polyCenter(r.poly);
  }
  const supportElevation = host => bay(host) ? host.bay?.sillHeight ?? 450 : elevation(host).top;
  function surfacePose(p,host){
    const isBay=p.surface==='bay';
    const [cx,cy]=isBay ? bayOrigin(host) : [host.cx,host.cy];
    const rot=isBay ? 0 : host.rot ?? 0;
    const [dx,dy]=rotatePoint(p.x,p.y,rot);
    return {cx:cx+dx,cy:cy+dy,rot:norm(rot+p.rotation),baseElevation:supportElevation(host)};
  }
  const corners=(cx,cy,w,d,rot)=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>{
    const [dx,dy]=rotatePoint(u*w/2,v*d/2,rot); return [cx+dx,cy+dy];
  });
  const bayOutline = host => host.vertices ? host.poly : App.geom.roomOutline(host);
  const pointCoordinates = point => Array.isArray(point) ? point.slice(0,2) : [point?.x,point?.y];

  function topRegion(host){
    let {w,d}=host, y=0;
    const shape=App.surfaceRules?.classify(host)?.shape;
    let ellipse=shape===undefined ? host.type==='roundtable' : shape==='ellipse';
    if (!host.modelId){
      ellipse ||= App.geom.tableTopType?.(host.type) && App.geom.tableTopShape(host)!=='rect';
      if (host.type==='tvstand' || host.type==='nightstand') { d-=20; y=-10; }
      // The countertop behind this line is underneath the attached wall cabinet.
      if (host.type==='counter') { d-=330; y=165; }
    }
    return {w,d,y,ellipse};
  }
  function pointOnTop(host,region,[x,y]){
    const {w,d,y:offset,ellipse}=region;
    if (!(w>0 && d>0)) return false;
    const [dx,dy]=rotatePoint(x-host.cx,y-host.cy,-(host.rot ?? 0));
    const u=dx/(w/2+.01), v=(dy-offset)/(d/2+.01);
    return ellipse ? Math.hypot(u,v)<=1 : Math.abs(u)<=1 && Math.abs(v)<=1;
  }
  function surfaceContains(host,point){
    const coordinates=pointCoordinates(point);
    if (!isSurface(host) || coordinates.length!==2 || !coordinates.every(Number.isFinite)) return false;
    return bay(host) ? App.ceilingModel.pointIn(bayOutline(host),coordinates) : pointOnTop(host,topRegion(host),coordinates);
  }
  const supportFootprint = f => hasNativeTvStand(f) ? App.furnitureHeight.standFootprint(f) : f;
  function supported(f,host){
    const {w,d}=supportFootprint(f);
    const footprint=corners(f.cx,f.cy,w,d,f.rot);
    if (bay(host)) return App.ceilingModel.contained(footprint,bayOutline(host));
    const region=topRegion(host);
    return footprint.every(point=>pointOnTop(host,region,point));
  }
  function detach(f){
    if (f.placement?.kind==='surface' && hasNativeTvStand(f)) f.baseElevation=elevation(f).base+App.furnitureHeight.standHeight;
    delete f.placement; delete f.placementLost;
  }
  function resolveAll(state=App.store.state){
    if (!state?.furniture) return;
    const items=new Map(state.furniture.map(f=>[f.id,f])), solved=new Set(), visiting=new Set();
    function solve(f){
      if (solved.has(f) || !f.placement) return true;
      if (visiting.has(f)) return false;
      visiting.add(f);
      const p=f.placement;
      let pose;
      if (p.kind==='wall'){
        const key=wallKey(p.hostId), wall=wallGeometry(key);
        if (wall && !state.demolished?.includes(key)) pose=wallPose(f,p,wall);
      } else {
        const host=p.surface==='bay' ? App.store.ROOMS.find(r=>r.id===p.hostId && bay(r)) : items.get(p.hostId);
        if (host && (p.surface==='bay' || solve(host))) pose=surfacePose(p,host);
      }
      if (pose) Object.assign(f,pose);
      else {detach(f); f.placementLost=true;}
      solved.add(f); visiting.delete(f);
      return Boolean(pose);
    }
    state.furniture.forEach(solve);
  }
  const difference = (a,b) => [a[0]-b[0],a[1]-b[1]];
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1];
  const cross = (a,b) => a[0]*b[1]-a[1]*b[0];
  const pointAt = (a,v,t) => [a[0]+v[0]*t,a[1]+v[1]*t];
  const lengthSquared = p => dot(p,p);

  function convexOutline(points){
    points.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    function halfOutline(ordered){
      const half=[];
      for (const point of ordered){
        while (half.length>=2 && cross(difference(half.at(-1),half.at(-2)),difference(point,half.at(-1)))<=0) half.pop();
        half.push(point);
      }
      return half.slice(0,-1);
    }
    return [...halfOutline(points),...halfOutline(points.reverse())];
  }
  // Grow the obstacle by the moving rectangle: its outline is where the two footprints touch.
  function obstacleEdges(other,host,itemCorners){
    const angle=host.rot ?? 0;
    const [x,y]=rotatePoint(other.cx-host.cx,other.cy-host.cy,-angle);
    const points=corners(x,y,other.w,other.d,(other.rot ?? 0)-angle).flatMap(([a,b])=>
      itemCorners.map(([u,v])=>[a+u,b+v]));
    const outline=convexOutline(points);
    return outline.map((point,i)=>[point,outline[(i+1)%outline.length]]);
  }
  function edgeOnTop([a,b],region,footprint){
    const {w,d,y,ellipse}=region, velocity=difference(b,a);
    // Stay inside the same 0.01 mm contact tolerance as the final footprint test.
    const rx=w/2+.009999, ry=d/2+.009999;
    let from=0,to=1;
    const restrict = (first,last) => {
      from=Math.max(from,Math.min(first,last));
      to=Math.min(to,Math.max(first,last));
      return from<=to;
    };
    if (!ellipse){
      for (const [axis,center,limit] of [[0,0,rx-footprint.w/2],[1,y,ry-footprint.d/2]]){
        const offset=a[axis]-center, speed=velocity[axis];
        if (Math.abs(speed)<1e-8){if (Math.abs(offset)>limit) return null;}
        else if (!restrict((-limit-offset)/speed,(limit-offset)/speed)) return null;
      }
    } else {
      const speed=[velocity[0]/rx,velocity[1]/ry], speedSquared=lengthSquared(speed);
      for (const [dx,dy] of corners(0,0,footprint.w,footprint.d,0)){
        const start=[(a[0]+dx)/rx,(a[1]+dy-y)/ry];
        const projection=dot(start,speed), offset=lengthSquared(start)-1;
        if (speedSquared<1e-16){if (offset>1e-8) return null; continue;}
        const discriminant=projection*projection-speedSquared*offset;
        if (discriminant < -1e-12) return null;
        const radius=Math.sqrt(Math.max(0,discriminant));
        if (!restrict((-projection-radius)/speedSquared,(-projection+radius)/speedSquared)) return null;
      }
    }
    return [pointAt(a,velocity,from),pointAt(a,velocity,to)];
  }
  function edgeIntersection([a,b],[c,d]){
    const u=difference(b,a), v=difference(d,c), offset=difference(c,a);
    const det=cross(u,v);
    if (Math.abs(det)<1e-8) return null;
    const s=cross(offset,v)/det, t=cross(offset,u)/det;
    return s>=-1e-8 && s<=1+1e-8 && t>=-1e-8 && t<=1+1e-8 ? pointAt(a,u,s) : null;
  }
  function nearestFreeTop(f,host,p,obstacles,available){
    const region=topRegion(host), footprint=supportFootprint(f), center=[p.x,p.y];
    const itemCorners=corners(0,0,f.w,f.d,0);
    const edgeGroups=obstacles.map(other=>obstacleEdges(other,host,itemCorners)
      .map(edge=>edgeOnTop(edge,region,footprint)).filter(Boolean));
    let best=null,distance=Infinity;
    function consider(point){
      const nextDistance=lengthSquared(difference(point,center));
      if (nextDistance>=distance) return;
      const next=available({...p,x:point[0],y:point[1]});
      if (next){best=next;distance=nextDistance;}
    }
    // The nearest valid center is on an obstacle edge, an intersection between edges,
    // or a clipped endpoint at the boundary of the support surface.
    for (let i=0;i<edgeGroups.length;i++) for (const [a,b] of edgeGroups[i]){
      consider(a); consider(b);
      const v=difference(b,a), along=dot(difference(center,a),v)/(lengthSquared(v) || 1);
      if (along>0 && along<1) consider(pointAt(a,v,along));
      for (let j=0;j<i;j++) for (const edge of edgeGroups[j]){
        const point=edgeIntersection([a,b],edge);
        if (point) consider(point);
      }
    }
    return best;
  }
  function inspectSurface(f,host,point){
    const reject=(zh,en)=>({error:tr(zh,en)});
    if (!canRestOn(f,host)){
      return reject('请选择适合此物件的桌面、柜面或飘窗台','Choose a compatible table, cabinet top or window seat');
    }
    const visited=new Set([f.id]);
    for(let parent=host;parent;){
      if (visited.has(parent.id) && !bay(parent)) return reject('物件不能循环支承','Support relationships cannot form a cycle');
      visited.add(parent.id);
      parent=parent.placement?.kind==='surface' && parent.placement.surface==='top' ? App.store.getF(parent.placement.hostId) : null;
    }
    const isBay=bay(host);
    const rotation=f.rot ?? 0;
    const frontCounter = host.type==='counter' && !host.modelId;
    const p={kind:'surface',hostId:host.id,surface:isBay?'bay':'top',x:0,y:frontCounter?topRegion(host).y:0,rotation:isBay?rotation:0};
    if (point!==undefined){
      const [cx,cy]=pointCoordinates(point), [hx,hy]=isBay ? bayOrigin(host) : [host.cx,host.cy];
      if (![cx,cy].every(Number.isFinite)) return reject('请选择有效放置位置','Choose a valid placement point');
      const angle=isBay?0:host.rot ?? 0;
      [p.x,p.y]=rotatePoint(cx-hx,cy-hy,-angle);
      p.rotation=!isBay && f.placement?.kind==='wall' ? 0 : norm(rotation-angle);
    }
    const pose=surfacePose(p,host);
    if (!Number.isFinite(pose.baseElevation) || pose.baseElevation<0 || pose.baseElevation>30000 || !supported({...f,...pose},host)){
      return reject('支脚或底面超出台面，请选择更大的支承面','The base extends beyond this support surface');
    }
    const height=elevation({...f,...pose,placement:p});
    const pairCollides=App.interact?.furniturePairCollides;
    const obstacles=App.store.state.furniture.flatMap(other=>{
      if (other.id===f.id || App.ceilingFurniture.is(other)) return [];
      const span=elevation(other);
      const fitting=other.type==='stove' || other.type==='ksink';
      if (!isBay && fitting && span.base<=height.base && span.top>=height.base-150) return [{other,fitting:true}];
      const mount=other.placement;
      const sameSurface=mount?.kind==='surface' && mount.surface===p.surface && mount.hostId===p.hostId;
      return (pairCollides || sameSurface) && Math.min(height.top,span.top)-Math.max(height.base,span.base)>.01
        ? [{other,fitting:false}] : [];
    });
    function available(placement){
      const next=surfacePose(placement,host);
      const proposed={...f,...next,placement};
      if (!supported(proposed,host) || obstacles.some(({other,fitting})=>
        fitting || !pairCollides ? overlaps(proposed,other) : pairCollides(proposed,other))) return null;
      return {host,pose:next,placement};
    }
    return available(p) || (point===undefined && !isBay
      ? nearestFreeTop(f,host,p,obstacles.map(({other})=>other),available) : null) ||
      reject('这个位置有其他物件，请换一个位置','Choose a spot clear of other items');
  }
  function surfaceCandidate(f,host,point){
    const candidate=inspectSurface(f,host,point);
    return candidate.error ? null : candidate;
  }
  function surfaceAt(point){
    const sources=[...App.store.state.furniture].reverse().concat(App.store.ROOMS);
    let best=null, top=-Infinity;
    for (const host of sources){
      if (!surfaceContains(host,point)) continue;
      const height=supportElevation(host);
      if (height>top){ best=host; top=height; }
    }
    return best;
  }
  function onSurface(f,host,point){
    const candidate=inspectSurface(f,host,point);
    if (candidate.error) throw new Error(candidate.error);
    Object.assign(f,candidate.pose,{placement:candidate.placement}); delete f.placementLost; delete f.baseSource;
  }
  // 严格相交才算穿插，共边/贴面允许。仅对参与安装校验的实心柜体和电视使用。
  function overlaps(a,b){
    const pa=corners(a.cx,a.cy,a.w,a.d,a.rot), pb=corners(b.cx,b.cy,b.w,b.d,b.rot);
    for (const angle of [a.rot,a.rot+90,b.rot,b.rot+90]){
      const ux=Math.cos(angle*deg),uy=Math.sin(angle*deg);
      const va=pa.map(([x,y])=>x*ux+y*uy),vb=pb.map(([x,y])=>x*ux+y*uy);
      if (Math.min(Math.max(...va),Math.max(...vb))-Math.max(Math.min(...va),Math.min(...vb))<=.01) return false;
    }
    return true;
  }
  function wallProblem(f,key,wall){
    const p=f.placement, {base,top}=elevation(f);
    const w=App.plan.wallOf(key);
    let wallTop=App.plan.wallHeight(w);
    if (w[5]==null && w[4]!=='low'){
      const [dx,dy]=rotatePoint(0,f.d/2+10,f.rot);
      const room=App.store.ROOMS.find(r=>App.ceilingModel.pointIn(r.poly,[f.cx+dx,f.cy+dy]));
      wallTop=App.ceilingModel.baseHeight(App.store.state.ceiling,room?.id);
    }
    if (base<0 || top>wallTop || p.along-f.w/2<-.01 || p.along+f.w/2>wall.length+.01)
      return tr('电视超出可安装的墙面','The TV extends beyond this wall');
    const frame=wall.at(p.along);
    const backing={...f,cx:frame.x,cy:frame.y,d:wall.thickness};
    function acrossOpening(rect,curve){
      if (!curve) return overlaps(backing,{cx:(rect[0]+rect[2])/2,cy:(rect[1]+rect[3])/2,w:rect[2]-rect[0],d:rect[3]-rect[1],rot:0});
      // 将弧窗离散成窄带，避免把弧窗包围盒里的整片内墙误判为洞口。
      const length=curve.radius*Math.abs(curve.sweep), count=Math.min(128,Math.max(1,Math.ceil(length/100)));
      let a=App.geom.curvePoint(curve,0);
      for (let i=1;i<=count;i++){
        const b=App.geom.curvePoint(curve,i/count);
        if (overlaps(backing,{cx:(a[0]+b[0])/2,cy:(a[1]+b[1])/2,w:Math.hypot(b[0]-a[0],b[1]-a[1]),d:curve.thickness,rot:Math.atan2(b[1]-a[1],b[0]-a[0])/deg})) return true;
        a=b;
      }
      return false;
    }
    if (App.store.WINS.some((r,i)=>{
      if (!acrossOpening(r,r[4])) return false;
      const {sill,head}=App.windowHeight.values(i);
      return base<head && top>sill;
    })) return tr('安装位置与窗洞相交','The mounting area intersects a window opening');
    if ([...App.store.DOORS,...App.store.SLIDES].some(o=>base<App.plan.doorHead(o) && acrossOpening(o.rect)))
      return tr('安装位置与门洞相交','The mounting area intersects a doorway');
    return '';
  }
  function wallSide(id,x,y){
    const wall=wallGeometry(wallKey(id));
    if (!wall || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    const frame=wall.at(wall.project(x,y));
    const signed=(y-frame.y)*frame.ux-(x-frame.x)*frame.uy;
    return Math.abs(signed)<.01 ? undefined : Math.sign(signed);
  }
  function onWall(f,id,centerHeight,side){
    const key=wallKey(id), wall=wallGeometry(key);
    if (f.type!=='tv' || !wall || App.store.state.demolished.includes(key)) fail('请选择可用墙面','Choose an available wall');
    const old=f.placement, same=old?.kind==='wall' && key===wallKey(old.hostId);
    const along=same ? old.along : Math.max(f.w/2,Math.min(wall.length-f.w/2,wall.project(f.cx,f.cy)));
    if (side!==undefined && side!==1 && side!==-1) fail('无效的安装侧','Invalid wall face');
    const p={kind:'wall',side:side ?? (same ? old.side : wallSide(key,f.cx,f.cy) ?? 1),along,
      centerHeight:validDimension(centerHeight ?? (same ? old.centerHeight : 1200))};
    const pose=wallPose(f,p,wall);
    const warning=wallProblem({...f,...pose,placement:p},key,wall);
    if (warning) throw new Error(warning);
    const refs=App.store.PLAN.wallMountIds ??= {};
    p.hostId=refs[key] ??= 'wall-'+App.geom.uid();
    Object.assign(f,pose,{placement:p,baseSource:'user'}); delete f.placementLost;
  }
  const fields={
    height:{value:'bodyHeight',source:'heightSource'},
    base:{value:'baseElevation',source:'baseSource'},
  };
  function rememberElevation(f,key){
    if (key==='base' && f.placement || f.elevationOrigin?.[key]) return;
    const field=fields[key], source=f[field.source];
    f.elevationOrigin={...f.elevationOrigin,[key]:{value:f[field.value] ?? null,...(source?{source}:{})}};
  }
  function checkWallHeight(f,height){
    if (f.placement?.kind!=='wall') return;
    const key=wallKey(f.placement.hostId), wall=wallGeometry(key);
    if (wall){
      const draft={...f,bodyHeight:height};
      Object.assign(draft,wallPose(draft,f.placement,wall));
      const warning=wallProblem(draft,key,wall);
      if (warning) throw new Error(warning);
    }
  }
  function restoreElevation(f,key){
    const origin=f.elevationOrigin?.[key], field=fields[key];
    if (!origin || !field || (key==='base' && f.placement)) return;
    if (key==='height') checkWallHeight(f,origin.value ?? undefined);
    if (origin.value===null) delete f[field.value]; else f[field.value]=origin.value;
    if (origin.source) f[field.source]=origin.source; else delete f[field.source];
    delete f.elevationOrigin[key];
    if (!Object.keys(f.elevationOrigin).length) delete f.elevationOrigin;
  }
  function setHeight(f,n){
    validDimension(n,1);
    checkWallHeight(f,n);
    rememberElevation(f,'height');
    f.bodyHeight=n; f.heightSource='user';
  }
  function setBase(f,n){validDimension(n);rememberElevation(f,'base');detach(f);f.baseElevation=n;f.baseSource='user';}
  function move(f,cx,cy){
    if (![cx,cy].every(Number.isFinite)) return;
    const p=f.placement;
    if (p?.kind==='wall'){
      const wall=wallGeometry(wallKey(p.hostId));
      if (wall){
        p.along=Math.max(f.w/2,Math.min(wall.length-f.w/2,wall.project(cx,cy)));
        Object.assign(f,wallPose(f,p,wall));return;
      }
    } else if (p?.kind==='surface'){
      const host=p.surface==='bay' ? App.store.ROOMS.find(r=>r.id===p.hostId) : App.store.getF(p.hostId);
      if (host){
        const [x,y]=p.surface==='bay'?bayOrigin(host):[host.cx,host.cy];
        [p.x,p.y]=rotatePoint(cx-x,cy-y,p.surface==='bay'?0:-host.rot);
      }
    }
    f.cx=cx; f.cy=cy;
  }
  function rotate(f,angle){
    if (f.placement?.kind==='wall') fail('壁挂电视的朝向由所选墙面决定','The wall sets the TV orientation');
    if (f.placement?.kind==='surface') f.placement.rotation=norm(f.placement.rotation+angle-f.rot);
    f.rot=norm(angle);
  }
  function warnings(f){
    const result=[];
    if (f.placementLost) result.push(tr('原安装面已移除，请重新放置','The mounting surface was removed. Choose a new one.'));
    const p=f.placement;
    if (p?.kind==='surface'){
      const host=p.surface==='bay' ? App.store.ROOMS.find(r=>r.id===p.hostId) : App.store.getF(p.hostId);
      if (host && !supported(f,host)) result.push(tr('支脚或底面超出台面','The base extends beyond the support surface'));
    } else if (p?.kind==='wall'){
      const key=wallKey(p.hostId),wall=wallGeometry(key);
      if (wall){const msg=wallProblem(f,key,wall);if(msg) result.push(msg);}
    }
    if (f.type==='tv' || cabinetTypes.has(f.type)){
      const a=elevation(f);
      for (const other of App.store.state.furniture){
        if (other.id===f.id || !(f.type==='tv' && cabinetTypes.has(other.type) || other.type==='tv' && cabinetTypes.has(f.type))) continue;
        const b=elevation(other), depth=Math.min(a.top,b.top)-Math.max(a.base,b.base);
        if (depth>.01 && overlaps(f,other))
          result.push(tr('与「'+other.name+'」竖向穿插 '+Math.round(depth)+' mm','Intersects '+other.name+' by '+Math.round(depth)+' mm vertically'));
      }
    }
    return result;
  }
  App.placement={wallIds:App.furnitureHeight.normalizeWallIds,isSurface,canRestOn,isSupported:supported,surfaceContains,surfaceCandidate,surfaceAt,
    overlaps,elevation,resolveAll,onSurface,onWall,wallSide,detach,move,rotate,setBase,setHeight,rememberElevation,restoreElevation,warnings};
})();
