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
  const isSurface = item => !!item && (cabinetTypes.has(item.type) || Boolean(bay(item)));
  const rotatePoint = (x,y,angle) => {
    const c = Math.cos(angle*deg), s = Math.sin(angle*deg);
    return [x*c-y*s,x*s+y*c];
  };
  function elevation(f){
    const preset = App.furnitureHeight.defaults(f);
    const height = f.bodyHeight ?? preset.height;
    const base = f.baseElevation ?? preset.base;
    const stand = f.type === 'tv' && f.placement?.kind === 'surface' ? App.furnitureHeight.standHeight : 0;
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
  function surfacePose(p,host){
    const isBay=p.surface==='bay';
    const [cx,cy]=isBay ? bayOrigin(host) : [host.cx,host.cy];
    const rot=isBay ? 0 : host.rot;
    const [dx,dy]=rotatePoint(p.x,p.y,rot);
    return {cx:cx+dx,cy:cy+dy,rot:norm(rot+p.rotation),
      baseElevation:isBay ? host.bay?.sillHeight ?? 450 : elevation(host).top};
  }
  const corners=(cx,cy,w,d,rot)=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>{
    const [dx,dy]=rotatePoint(u*w/2,v*d/2,rot); return [cx+dx,cy+dy];
  });
  function supported(f,host){
    const {w,d}=f.type==='tv' ? App.furnitureHeight.standFootprint(f) : f;
    const footprint=corners(f.cx,f.cy,w,d,f.rot);
    if (bay(host)){
      const outline=host.vertices ? host.poly : App.geom.roomOutline(host);
      return App.ceilingModel.contained(footprint,outline);
    }
    return footprint.every(([x,y])=>{
      const [dx,dy]=rotatePoint(x-host.cx,y-host.cy,-host.rot);
      return Math.abs(dx)<=host.w/2+.01 && Math.abs(dy)<=host.d/2+.01;
    });
  }
  function detach(f){
    if (f.placement?.kind==='surface' && f.type==='tv') f.baseElevation=elevation(f).base+App.furnitureHeight.standHeight;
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
        if (isSurface(host) && (p.surface==='bay' || solve(host))) pose=surfacePose(p,host);
      }
      if (pose) Object.assign(f,pose);
      else {detach(f); f.placementLost=true;}
      solved.add(f); visiting.delete(f);
      return Boolean(pose);
    }
    state.furniture.forEach(solve);
  }
  function onSurface(f,host){
    if (f===host || !isSurface(host) || App.ceilingFurniture.is(f)) fail('请选择可放置的柜面或飘窗台','Choose a cabinet top or window seat');
    const visited=new Set([f.id]);
    for(let parent=host;parent;){
      if (visited.has(parent.id) && !bay(parent)) fail('物件不能循环支承','Support relationships cannot form a cycle');
      visited.add(parent.id);
      parent=parent.placement?.kind==='surface' && parent.placement.surface==='top' ? App.store.getF(parent.placement.hostId) : null;
    }
    const p={kind:'surface',hostId:host.id,surface:bay(host)?'bay':'top',x:0,y:0,rotation:0};
    if (p.surface==='bay') p.rotation=f.rot;
    const pose=surfacePose(p,host);
    if (!supported({...f,...pose},host)) fail('支脚或底面超出台面，请选择更大的支承面','The base extends beyond this support surface');
    Object.assign(f,pose,{placement:p}); delete f.placementLost; delete f.baseSource;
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
  App.placement={wallIds:App.furnitureHeight.normalizeWallIds,isSurface,overlaps,elevation,resolveAll,onSurface,onWall,wallSide,detach,move,rotate,setBase,setHeight,rememberElevation,restoreElevation,warnings};
})();
