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
  const hasNativeTvStand = item => item.type==='tv' && !App.openFurnitureModels?.get(item.modelId);
  const wallMountable = item => App.furnitureHeight.WALL_TYPES.has(item?.type);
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
      return {length,thickness:curve.thickness,curve,at(along){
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
    let offset=(wall.thickness+f.d)/2;
    // 弧墙凹面一侧：平板两端会切进墙面，按弦高外移。
    const curve=wall.curve;
    if (curve && nx*(curve.cx-frame.x)+ny*(curve.cy-frame.y)>0){
      const inner=Math.max(1,curve.radius-wall.thickness/2), half=Math.min(f.w/2,inner);
      offset+=inner-Math.sqrt(inner*inner-half*half);
    }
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
  /* ---------- 窗帘：按所挂窗洞计算宽度、标高与朝向 ---------- */
  const DRAPE_GAP = 30;                         // 玻璃带室内侧面到窗帘包络的间隙
  const drapeDepths = {double:180, blackout:150, sheer:110};
  // 窗帘可挂的洞口：窗 winN（plan.wins 下标）或推拉门 slideN（plan.slides 下标）。
  const openingRef = id => {
    const m=/^(win|slide)(0|[1-9]\d*)$/.exec(id || '');
    if (!m) return null;
    const slide=m[1]==='slide', index=Number(m[2]), item=(slide ? App.store.SLIDES : App.store.WINS)?.[index];
    return item ? {id,slide,index,item} : null;
  };
  const openingName = id => {
    const m=/^(win|slide)(0|[1-9]\d*)$/.exec(id || '');
    return m ? (m[1]==='slide' ? tr('推拉门 ','Sliding door ') : tr('窗 ','Window ')) + (Number(m[2])+1) : tr('窗','Window');
  };
  const openingIds = () => [...App.store.WINS.map((_,i)=>'win'+i),...(App.store.SLIDES || []).map((_,i)=>'slide'+i)];
  // 推拉门：落地洞口，上沿取门高（图纸未给门高时为估算）。
  function openingHeights(ref){
    if (!ref) return null;
    if (!ref.slide) return App.windowHeight.values(ref.index);
    return {sill:0,head:App.plan.doorHead(ref.item),sillSource:'drawing',headSource:ref.item.head!==undefined ? 'drawing' : 'ai',slide:true};
  }
  const known = source => source==='drawing' || source==='user';
  function pathRun(points,half){
    const segments=[]; let length=0;
    for (let i=1;i<points.length;i++){
      const [x,y]=points[i-1], dx=points[i][0]-x, dy=points[i][1]-y, len=Math.hypot(dx,dy);
      if (len<1e-6) continue;
      segments.push({x,y,ux:dx/len,uy:dy/len,len,start:length});
      length+=len;
    }
    return length ? {length,segments,half} : null;
  }
  function curvePoints(curve){
    const n=Math.max(2,Math.min(48,Math.ceil(Math.abs(curve.radius*curve.sweep)/150)));
    return Array.from({length:n+1},(_,i)=>App.geom.curvePoint(curve,i/n));
  }
  // 飘窗挂在飘窗口（与室内相接的轮廓段）；其他窗沿玻璃带中心线。
  function drapeRun(ref,heights){
    if (!ref || !heights) return null;
    if (ref.slide) return App.windowFurnitureReview?.windowRun?.(ref.item.rect) ?? null;
    const win=ref.item;
    if (heights.bayId){
      const bay=App.windowHeight.layout().bays.find(item=>item.id===heights.bayId);
      const mouth=bay?.mouths?.slice().sort((a,b)=>b.length-a.length)[0];
      const run=mouth && pathRun(mouth.curve ? curvePoints(mouth.curve) : [mouth.a,mouth.b],10);
      if (run) return {...run,bay};
    }
    if (win[4]) return pathRun(curvePoints(win[4]),win[4].thickness/2);
    return App.windowFurnitureReview?.windowRun?.(win) ?? null;
  }
  function stationOf(run,distance){
    const d=Math.max(0,Math.min(run.length,distance));
    const s=run.segments.find(item=>item.start+item.len>=d-1e-9) || run.segments.at(-1);
    const t=d-s.start;
    return {x:s.x+s.ux*t,y:s.y+s.uy*t,ux:s.ux,uy:s.uy};
  }
  // 窗中点及朝向：弧窗中点切线与弦平行，取弦方向避免分段带来的偏角。
  function midFrame(run){
    const mid=stationOf(run,run.length/2), first=run.segments[0], last=run.segments.at(-1);
    const dx=last.x+last.ux*last.len-first.x, dy=last.y+last.uy*last.len-first.y, len=Math.hypot(dx,dy);
    return len>1 ? {...mid,ux:dx/len,uy:dy/len} : mid;
  }
  const indoorRooms = () => App.store.ROOMS.filter(r=>Array.isArray(r.poly) && !App.windowHeight.outdoors(r));
  function interiorSide(f,run){
    const mid=midFrame(run), probe=run.half+60;
    const rooms=indoorRooms(), bayRoom=run.bay && App.store.ROOMS.find(r=>r.id===run.bay.id);
    const candidates=[1,-1].map(side=>{
      const point=[mid.x-mid.uy*side*probe,mid.y+mid.ux*side*probe];
      if (bayRoom && App.ceilingModel.pointIn(bayRoom.poly,point)) return {side,room:null};
      const room=rooms.find(r=>!App.windowHeight.isBay(r) && App.ceilingModel.pointIn(r.poly,point));
      return {side,room};
    }).filter(item=>item.room);
    if (candidates.length===1) return candidates[0];
    // 内窗两侧都是房间，或都不在房间里：取窗帘当前所在的一侧；窗帘正压在洞口上时取面积较大的房间（如客厅而非阳台）。
    const offset=(f.cy-mid.y)*mid.ux-(f.cx-mid.x)*mid.uy;
    if (candidates.length===2 && Math.abs(offset)<=run.half+1){
      const area=poly=>Math.abs(poly.reduce((sum,[x,y],i)=>{const [u,v]=poly[(i+1)%poly.length]; return sum+x*v-u*y;},0))/2;
      return candidates.slice().sort((a,b)=>area(b.room.poly)-area(a.room.poly))[0];
    }
    const current=Math.sign(offset) || 1;
    return candidates.find(item=>item.side===current) || candidates[0] || {side:current,room:null};
  }
  // 顶面已有窗帘盒时，窗帘挂进盒内；否则轨道在窗顶上方 150 mm，且不碰顶。
  function curtainPocket(state,run,side,off){
    const mid=midFrame(run), nx=-mid.uy*side, ny=mid.ux*side;
    let best=null, distance=Infinity;
    for (const item of state.furniture || []){
      if (item.type!=='curtain' || ![item.cx,item.cy].every(Number.isFinite)) continue;
      const along=(item.cx-mid.x)*mid.ux+(item.cy-mid.y)*mid.uy, depth=(item.cx-mid.x)*nx+(item.cy-mid.y)*ny;
      const parallel=Math.abs(Math.cos(((item.rot ?? 0)*deg))*mid.ux+Math.sin(((item.rot ?? 0)*deg))*mid.uy);
      const gap=Math.abs(depth-off);
      if (Math.abs(along)>run.length/2+300 || depth<0 || gap>300 || (!run.segments[1] && parallel<.9)) continue;
      if (gap<distance){ best={item,depth}; distance=gap; }
    }
    return best;
  }
  // 返回窗帘的平面位姿和局部坐标下的轨道折线（mm，原点为家具中心，+y 指向室内）。
  function drapeFrame(f,p=f.placement,state=App.store.state){
    if (p?.kind!=='window') return null;
    const ref=openingRef(p.windowId), index=ref?.index ?? -1, heights=openingHeights(ref);
    const run=heights && drapeRun(ref,heights);
    if (!run) return null;
    const {side,room}=interiorSide(f,run);
    const layer=App.furnitureHeight.DRAPE_LAYERS.includes(f.layer) ? f.layer : App.furnitureHeight.drapeDefaults.layer;
    const depth=drapeDepths[layer];
    let off=run.half+DRAPE_GAP+depth/2;
    const ceilingScene=state.ceiling ?? App.store.state?.ceiling;
    const ceiling=room ? App.ceilingModel.baseHeight(ceilingScene,room.id) : (heights.limit ?? 2800);
    const pocket=curtainPocket(state,run,side,off);
    if (pocket) off=Math.max(off,pocket.depth);
    // 沿中心线逐点外移到室内侧，两端按外延量顺切线延长；外延不伸出房间。
    const vertices=[...run.segments.map(s=>[s.x,s.y]),(()=>{const s=run.segments.at(-1); return [s.x+s.ux*s.len,s.y+s.uy*s.len];})()];
    const normals=vertices.map((_,i)=>{
      const a=run.segments[Math.max(0,i-1)], b=run.segments[Math.min(run.segments.length-1,i)];
      const nx=-(a.uy+b.uy)*side, ny=(a.ux+b.ux)*side, len=Math.hypot(nx,ny) || 1;
      return [nx/len,ny/len];
    });
    const track=vertices.map(([x,y],i)=>[x+normals[i][0]*off,y+normals[i][1]*off]);
    const first=run.segments[0], last=run.segments.at(-1);
    const inside=point=>!room || App.ceilingModel.pointIn(room.poly,point);
    const reach=(point,ux,uy)=>{
      let overhang=p.overhang;
      while (overhang>0 && !inside([point[0]+ux*overhang,point[1]+uy*overhang])) overhang=Math.max(0,overhang-25);
      return overhang;
    };
    const left=reach(track[0],-first.ux,-first.uy), right=reach(track.at(-1),last.ux,last.uy);
    const path=[[track[0][0]-first.ux*left,track[0][1]-first.uy*left],...track.slice(1,-1),
      [track.at(-1)[0]+last.ux*right,track.at(-1)[1]+last.uy*right]];
    if (track.length>2) path.splice(1,0,track[0]), path.splice(path.length-1,0,track.at(-1));
    // 标高：窗顶或窗帘盒定上沿，落地或到窗台定下沿。
    const top=pocket ? ceiling-10 : Math.min(heights.head+150,ceiling-20);
    let bottom=p.drop==='sill' && !ref.slide && heights.sill>100 ? heights.sill-20 : 15;
    if (top-bottom<200) bottom=15;
    const estimated=(!pocket && !known(heights.headSource)) || (p.drop==='sill' && bottom>15 && !known(heights.sillSource));
    // 局部坐标：+y 为窗中点的室内法线方向。
    const mid=midFrame(run), nx=-mid.uy*side, ny=mid.ux*side;
    const rot=norm(Math.atan2(-nx,ny)/deg), ex=[ny,-nx];
    const local=path.map(([x,y])=>[(x-mid.x)*ex[0]+(y-mid.y)*ex[1],(x-mid.x)*nx+(y-mid.y)*ny]);
    const xs=local.map(q=>q[0]), ys=local.map(q=>q[1]);
    const cxl=(Math.min(...xs)+Math.max(...xs))/2, cyl=(Math.min(...ys)+Math.max(...ys))/2;
    const round=v=>Math.round(v*10)/10;
    const pose={cx:round(mid.x+ex[0]*cxl+nx*cyl),cy:round(mid.y+ex[1]*cxl+ny*cyl),
      w:Math.max(50,Math.round(Math.max(...xs)-Math.min(...xs))),d:Math.max(50,Math.round(Math.max(...ys)-Math.min(...ys)+depth)),
      rot:round(rot)%360,baseElevation:Math.round(bottom),bodyHeight:Math.round(top-bottom),
      heightSource:estimated ? 'ai' : 'spec',baseSource:estimated ? 'ai' : 'spec'};
    return {pose,points:local.map(([x,y])=>[x-cxl,y-cyl]),top,bottom,estimated,layer,depth,
      windowIndex:index,slide:ref.slide,roomId:room?.id ?? null,bay:Boolean(run.bay),pocketId:pocket?.item.id ?? null,curved:run.segments.length>1};
  }
  // 窗帘按开合度降低该窗洞的补光（精细预览用，1 为不遮挡）。
  function windowCover(windowId,state=App.store.state){
    return (state?.furniture || []).reduce((keep,f)=>f.type==='drape' && f.placement?.windowId===windowId ?
      keep*App.furnitureHeight.drapeCover(f) : keep,1);
  }
  /* 窗帘按下标（winN / slideN）绑定洞口。凡是重写 plan.wins / plan.slides 的路径（editScene、墙面设计删洞、
     setPlan 换方案）都经这里改写编号：remap(id,f) 返回新编号；返回 null 表示原洞口已删除，窗帘解除绑定并标记
     placementLost；返回 undefined 表示不变。返回改动的件数。 */
  function remapWindowMounts(furniture,remap){
    let changed=0;
    for (const f of furniture || []){
      const p=f?.placement;
      if (p?.kind!=='window') continue;
      const next=remap(p.windowId,f);
      if (next===undefined || next===p.windowId) continue;
      if (next) p.windowId=next;
      else { delete f.placement; f.placementLost=true; }
      changed++;
    }
    return changed;
  }
  // 删除部分洞口后的下标平移：prefix 为 'win' 或 'slide'，removed 为删除的旧下标。其他前缀不变。
  function openingShift(prefix,removed){
    const gone=new Set(removed);
    return id=>{
      const m=/^(win|slide)(0|[1-9]\d*)$/.exec(id || '');
      if (!m || m[1]!==prefix) return undefined;
      const n=Number(m[2]);
      return gone.has(n) ? null : prefix+(n-[...gone].filter(i=>i<n).length);
    };
  }
  // 换方案前后按几何对应洞口：轮廓在新旧方案里都唯一且相同才沿用（编号随新列表），否则视为已删除。
  function openingRemap(previous,plan){
    const key={win:item=>JSON.stringify(item),slide:item=>JSON.stringify([item?.rect,Boolean(item?.v)])};
    const unique=(rows,k)=>{
      const map=new Map();
      (Array.isArray(rows) ? rows : []).forEach((row,i)=>{ const s=k(row); map.set(s,map.has(s) ? -1 : i); });
      return map;
    };
    const tables={};
    for (const prefix of ['win','slide']){
      const field=prefix==='win' ? 'wins' : 'slides', before=previous?.[field] || [], k=key[prefix];
      tables[prefix]={before,old:unique(before,k),next:unique(plan?.[field],k),k};
    }
    return id=>{
      const m=/^(win|slide)(0|[1-9]\d*)$/.exec(id || '');
      if (!m) return undefined;
      const {before,old,next,k}=tables[m[1]], row=before[Number(m[2])];
      if (row===undefined) return null;
      const s=k(row), index=next.get(s);
      return old.get(s)===Number(m[2]) && index>=0 ? m[1]+index : null;
    };
  }
  // 绑定到窗：未指定时取离窗帘中心最近的窗或推拉门，返回洞口编号（winN / slideN），没有时为 null。
  function nearestWindow(f,limit=Infinity){
    let best=null, distance=limit;
    openingIds().forEach(id=>{
      const ref=openingRef(id), run=drapeRun(ref,openingHeights(ref));
      if (!run) return;
      for (const s of run.segments){
        const t=Math.max(0,Math.min(s.len,(f.cx-s.x)*s.ux+(f.cy-s.y)*s.uy));
        const gap=Math.hypot(f.cx-s.x-s.ux*t,f.cy-s.y-s.uy*t);
        if (gap<distance){ distance=gap; best=id; }
      }
    });
    return best;
  }
  function onWindow(f,windowId,settings={}){
    if (f.type!=='drape') fail('只有窗帘可以挂到窗上','Only curtains can hang at a window');
    const id=windowId ?? nearestWindow(f);
    const old=f.placement?.kind==='window' ? f.placement : {};
    const p=App.furnitureHeight.normalizePlacement({...App.furnitureHeight.drapeDefaults,...old,...settings,kind:'window',windowId:id});
    const frame=p && drapeFrame(f,p);
    if (!frame) fail('请选择可用的窗户','Choose an available window');
    Object.assign(f,frame.pose,{placement:p}); delete f.placementLost;
  }
  // 从家具库放下：窗帘挂到附近的窗，挂画与壁灯挂到附近的墙。失败时照常放在地面。
  function autoMount(f){
    try {
      if (f.type==='drape'){
        const id=nearestWindow(f,2500);
        if (!id) return false;
        onWindow(f,id);
        return true;
      }
      if (f.type!=='wallart' && f.type!=='walllamp') return false;
      let best=null, distance=1200;
      App.store.WALLS.forEach((w,i)=>{
        const key='w'+i, wall=wallGeometry(key);
        if (!wall || App.store.state.demolished.includes(key) || wall.length<f.w) return;
        const along=Math.max(f.w/2,Math.min(wall.length-f.w/2,wall.project(f.cx,f.cy))), frame=wall.at(along);
        const gap=Math.hypot(f.cx-frame.x,f.cy-frame.y);
        if (gap<distance){ distance=gap; best=key; }
      });
      if (!best) return false;
      onWall(f,best);
      return true;
    } catch { return false; }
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
      } else if (p.kind==='window'){
        pose=drapeFrame(f,p,state)?.pose;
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
  // furniture：检查台面已有物件用的列表，缺省为当前方案；AI 试搭一批时传入含同批已解析物件的列表。
  function inspectSurface(f,host,point,furniture=App.store.state.furniture){
    const reject=(zh,en)=>({error:tr(zh,en)});
    if (!f || f===host || !isSurface(host) || App.ceilingFurniture.is(f) || !canRest(f,host) ||
        (f.placement?.kind==='wall' && f.type!=='tv') || f.placement?.kind==='window'){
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
    const obstacles=furniture.filter(other=>{
      if (other.id===f.id || other.id===host.id || App.ceilingFurniture.is(other)) return false;
      const span=elevation(other);
      const fitting=other.type==='stove' || other.type==='ksink';
      if (!isBay && fitting && span.base<=height.base && span.top>=height.base-150) return true;
      const mount=other.placement;
      const sameSurface=mount?.kind==='surface' && mount.surface===p.surface && mount.hostId===p.hostId;
      return sameSurface && Math.min(height.top,span.top)-Math.max(height.base,span.base)>.01;
    });
    function available(placement){
      const next=surfacePose(placement,host);
      const proposed={...f,...next,placement};
      if (!supported(proposed,host) || obstacles.some(other=>overlaps(proposed,other))) return null;
      return {host,pose:next,placement};
    }
    return available(p) || (point===undefined && !isBay
      ? nearestFreeTop(f,host,p,obstacles,available) : null) ||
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
  function onSurface(f,host,point,furniture){
    const candidate=inspectSurface(f,host,point,furniture);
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
      return tr('安装位置超出墙面','The item extends beyond this wall');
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
    if (!wallMountable(f) || !wall || App.store.state.demolished.includes(key)) fail('请选择可用墙面','Choose an available wall');
    const old=f.placement, same=old?.kind==='wall' && key===wallKey(old.hostId);
    const along=same ? old.along : Math.max(f.w/2,Math.min(wall.length-f.w/2,wall.project(f.cx,f.cy)));
    if (side!==undefined && side!==1 && side!==-1) fail('无效的安装侧','Invalid wall face');
    const p={kind:'wall',side:side ?? (same ? old.side : wallSide(key,f.cx,f.cy) ?? 1),along,
      centerHeight:validDimension(centerHeight ?? (same ? old.centerHeight : App.furnitureHeight.wallCenters[f.type] ?? 1200))};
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
    if (p?.kind==='window') return;   // 窗帘随窗洞，不单独移动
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
    if (f.placement?.kind==='wall') fail('挂墙物件的朝向由所选墙面决定','The wall sets the orientation of a wall-mounted item');
    if (f.placement?.kind==='window') fail('窗帘的朝向由所挂窗户决定','The window sets the curtain orientation');
    if (f.placement?.kind==='surface') f.placement.rotation=norm(f.placement.rotation+angle-f.rot);
    f.rot=norm(angle);
  }
  function warnings(f){
    const result=[];
    if (f.placementLost) result.push(f.type==='drape' ? tr('原来的窗户已移除，请重新绑定窗','The window was removed. Bind the curtain to a window again.') :
      tr('原安装面已移除，请重新放置','The mounting surface was removed. Choose a new one.'));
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
  App.placement={wallIds:App.furnitureHeight.normalizeWallIds,isSurface,surfaceContains,surfaceCandidate,surfaceAt,
    overlaps,elevation,resolveAll,onSurface,onWall,wallSide,detach,move,rotate,setBase,setHeight,rememberElevation,restoreElevation,warnings,
    wallMountable,drapeFrame,windowCover,remapWindowMounts,openingShift,openingRemap,nearestWindow,openingName,openingIds,onWindow,autoMount,wallGeometry,wallPose,wallProblem};
})();
