/* Shared placement in Plan coordinates, with height measured from the finished floor. */
(() => {
  'use strict';
  const {devices,linkedKinds} = globalThis.MepCatalog;
  const ceiling = globalThis.CeilingModel;
  const deg = Math.PI / 180;
  const turn = 2 * Math.PI;
  const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
  const rounded = value => Number(value.toFixed(6));
  const angle = value => ((value % 360) + 360) % 360;
  const wallId = id => typeof id==='string' && /^wall-[a-zA-Z0-9_-]{1,80}$/.test(id);
  const doorHead = opening => globalThis.App?.plan?.doorHead?.(opening) ??
    opening.head ?? (opening.v === true ? 2400 : 2100);

  function wallGeometry(raw) {
    if (Array.isArray(raw)) {
      const [x0,y0,x1,y1,kind,height] = raw;
      const horizontal = x1-x0 >= y1-y0;
      const [x,y,ux,uy,length,thickness] = horizontal
        ? [x0,(y0+y1)/2,1,0,x1-x0,y1-y0] : [(x0+x1)/2,y0,0,1,y1-y0,x1-x0];
      if (!(length>0) || !Number.isFinite(thickness)) return null;
      return {length,thickness,kind,height,
        at:along=>({x:x+ux*along,y:y+uy*along,ux,uy}),
        project:(px,py)=>clamp((px-x)*ux+(py-y)*uy,0,length)};
    }
    if (!raw?.from || !raw?.to) return null;
    const [x,y]=raw.from, [qx,qy]=raw.to, sweep=raw.sweep*deg;
    const factor=Math.abs(raw.sweep)===180 ? 0 : .5/Math.tan(sweep/2);
    const cx=(x+qx)/2-(qy-y)*factor, cy=(y+qy)/2+(qx-x)*factor;
    const radius=Math.hypot(x-cx,y-cy), length=radius*Math.abs(sweep), sign=Math.sign(sweep);
    if (!Number.isFinite(length) || !(length>0)) return null;
    const start=Math.atan2(y-cy,x-cx);
    return {length,thickness:raw.thickness,kind:raw.kind,height:raw.height,
      at(along) {
        const a=start+sign*along/radius;
        return {x:cx+radius*Math.cos(a),y:cy+radius*Math.sin(a),ux:-sign*Math.sin(a),uy:sign*Math.cos(a)};
      },
      project(px,py) {
        const delta=((sign*(Math.atan2(py-cy,px-cx)-start)%turn)+turn)%turn;
        if (delta<Math.abs(sweep)+1e-8) return Math.min(length,delta*radius);
        return Math.hypot(px-x,py-y)<=Math.hypot(px-qx,py-qy) ? 0 : length;
      }};
  }

  function roomAt(plan,x,y,preferred) {
    const rooms=plan.rooms || [];
    const contains=room=>!room.bay && [x,y].every(Number.isFinite) && ceiling.pointIn(ceiling.outline(room),[x,y]);
    const prior=rooms.find(room=>room.id===preferred);
    return prior && contains(prior) ? prior : rooms.find(room=>!room.outdoor && contains(room)) || rooms.find(contains);
  }

  function ceilingHeight(state,room,x,y,zoneId) {
    const scene=state.ceiling;
    const surfaces=ceiling.shapes(scene,room);
    const covers=surface=>ceiling.pointIn(surface.poly,[x,y]) && !surface.holes.some(hole=>ceiling.pointIn(hole,[x,y],false));
    if (zoneId && !surfaces.some(surface=>surface.id===zoneId && covers(surface))) return null;
    if (room.outdoor && !surfaces.some(covers)) return null;
    return ceiling.fixtureHeight(scene,room,{x,y,zoneId});
  }

  function linkedDevice(device,plan,state,furniture) {
    if (!furniture?.ceiling || !Object.hasOwn(linkedKinds,furniture.type)) return null;
    const {cx:x,cy:y,rot,ceiling:mount}=furniture;
    const room=roomAt(plan,x,y,mount.roomId);
    if (!room || ![x,y].every(Number.isFinite)) return null;
    const elevation=ceilingHeight(state,room,x,y,mount.zoneId);
    if (elevation===null) return null;
    return {...device,x,y,elevation,rot:rot || 0,hostId:room.id,roomId:room.id,mount:'ceiling',
      placement:{kind:'ceiling',hostId:room.id,...(mount.zoneId ? {zoneId:mount.zoneId} : {})}};
  }

  function locationOnWall(point,wall,entry) {
    const frame=wall.at(point.along);
    const nx=-frame.uy*point.side, ny=frame.ux*point.side;
    const offset=(wall.thickness+entry.depth)/2;
    const normal=Math.abs(nx)>Math.abs(ny) ? (nx>0 ? 'e' : 'w') : (ny>0 ? 's' : 'n');
    return {x:rounded(frame.x+nx*offset),y:rounded(frame.y+ny*offset),rot:rounded(angle(Math.atan2(-nx,ny)/deg)),
      face:normal,elevation:point.centerHeight};
  }

  /* A symbol is on a face, but the supporting wall is evaluated at its centerline. */
  function blockedByOpening(plan,point,wall,entry) {
    const halfWidth=entry.width/2, halfHeight=entry.height/2;
    const bottom=point.centerHeight-halfHeight, top=point.centerHeight+halfHeight;
    const stations=[point.along-halfWidth,point.along,point.along+halfWidth];
    const overlapsRect=([x0,y0,x1,y1])=>stations.some(along=>{
      const f=wall.at(along);
      return f.x>=x0-.01 && f.x<=x1+.01 && f.y>=y0-.01 && f.y<=y1+.01;
    });
    for (const door of [...(plan.doors || []),...(plan.slides || [])]) {
      if (bottom<doorHead(door) && overlapsRect(door.rect)) return true;
    }
    return (plan.wins || []).some((window,index)=>{
      const levels=plan.windowHeights?.['win'+index];
      if (top<=(levels?.sill ?? 900) || bottom>=(levels?.head ?? 2200)) return false;
      if (Array.isArray(window)) return overlapsRect(window);
      const curve=wallGeometry(window);
      return curve && stations.some(along=>{
        const a=wall.at(along), b=curve.at(curve.project(a.x,a.y));
        return Math.hypot(a.x-b.x,a.y-b.y)<=window.thickness/2+.01;
      });
    });
  }

  function resolveDevice(plan,state,device) {
    const entry=devices[device.kind], p=device.placement;
    if (device.furnitureId) return linkedDevice(device,plan,state,state.furniture?.find(f=>f.id===device.furnitureId));
    if (!entry) return null;
    if (device.mount==='wall') {
      const key=Object.keys(plan.wallMountIds || {}).find(key=>plan.wallMountIds[key]===p?.hostId);
      const wall=key && wallGeometry(plan.walls[Number(key.slice(1))]);
      if (!wall || state.demolished?.includes(key) || p.kind!=='wall' ||
          p.along<entry.width/2-.01 || p.along>wall.length-entry.width/2+.01) return null;
      const pose=locationOnWall(p,wall,entry);
      const room=roomAt(plan,pose.x,pose.y);
      const bounds=wall.height ?? (wall.kind==='low' ? 1000 : ceiling.baseHeight(state.ceiling,room?.id));
      if (p.centerHeight-entry.height/2<0 || p.centerHeight+entry.height/2>bounds ||
          blockedByOpening(plan,p,wall,entry)) return null;
      return {...device,...pose,hostId:p.hostId,roomId:room?.id};
    }
    if (device.mount==='surface' && p?.kind==='surface') {
      const host=state.furniture?.find(f=>p.hostId===f.id);
      if (!host || Math.abs(p.x)>host.w/2 || Math.abs(p.y)>host.d/2) return null;
      const rotation=(host.rot||0)*deg, c=Math.cos(rotation), s=Math.sin(rotation);
      const x=rounded(host.cx+p.x*c-p.y*s), y=rounded(host.cy+p.x*s+p.y*c);
      const fallback=globalThis.InteriorFurnitureHeight?.defaults(host);
      const supportingTop=globalThis.App?.placement?.elevation(host).top ??
        (host.baseElevation ?? fallback?.base ?? 0)+(host.bodyHeight ?? fallback?.height ?? 0);
      const elevation=supportingTop+p.surfaceElevation;
      const room=roomAt(plan,x,y);
      return Number.isFinite(elevation) && elevation>=0 && elevation<=30000 && room
        ? {...device,x,y,elevation,roomId:room.id,hostId:host.id,rot:angle((host.rot||0)+(p.rotation||0))} : null;
    }
    const {x,y}=p?.kind==='floor' ? p : device;
    const preferred=p?.kind==='ceiling' ? p.hostId : p?.kind==='floor' ? p.roomId : undefined;
    const room=roomAt(plan,x,y,preferred);
    if (!room || (preferred && room.id!==preferred)) return null;
    if (device.mount==='ceiling') {
      const elevation=ceilingHeight(state,room,x,y,p?.zoneId);
      return elevation===null ? null : {...device,x,y,elevation,hostId:room.id,roomId:room.id};
    }
    return {...device,x,y,hostId:room.id,roomId:room.id};
  }

  function resolveAll(plan,mep,state={}) {
    if (!plan) return mep;
    return {...mep,devices:mep.devices.map(device=>{
      // The furniture record and its ceiling surface are the only stored geometry for linked fixtures.
      if (device.furnitureId) return device;
      const resolved=resolveDevice(plan,state,device);
      if (!resolved) {
        const {roomId,...data}=device;
        return {...data,pending:true,placementInvalid:true};
      }
      const {placementInvalid,pending,...data}=resolved;
      return pending && !placementInvalid ? {...data,pending:true} : data;
    })};
  }

  function findWall(plan,state,x,y,entry,preferred,distance,requestedSide,centerHeight) {
    const choices=[];
    plan.walls.forEach((raw,index)=>{
      const key='w'+index, identity=plan.wallMountIds?.[key];
      if (state.demolished?.includes(key) || (preferred && preferred!==identity && preferred!==key)) return;
      const wall=wallGeometry(raw);
      if (!wall || wall.length<entry.width) return;
      const along=clamp(wall.project(x,y),entry.width/2,wall.length-entry.width/2), f=wall.at(along);
      const side=requestedSide ?? (Math.sign((y-f.y)*f.ux-(x-f.x)*f.uy) || 1);
      const next={kind:'wall',along,side,centerHeight};
      const at=locationOnWall(next,wall,entry);
      const gap=Math.hypot(x-at.x,y-at.y);
      if ((!preferred && gap>distance) || blockedByOpening(plan,next,wall,entry)) return;
      choices.push({key,identity,wall,next,gap});
    });
    return choices.sort((a,b)=>a.gap-b.gap)[0];
  }

  function place(plan,state,input) {
    const entry=devices[input?.kind];
    if (!entry || ![input.x,input.y].every(Number.isFinite)) throw new Error('水电点位坐标或类型无效');
    if (input.furnitureId) throw new Error('请在天花编辑器移动已关联的灯具');
    const {x,y}=input, mount=input.mount || entry.mount;
    const room=roomAt(plan,x,y);
    const suggested=input.kind==='tapCold' || input.kind==='tapHot' ? (room && (room.type==='kitchen' || !room.type && /厨房|kitchen/i.test(room.name)) ? 1100 : entry.elevation) : entry.elevation;
    const elevation=input.placement?.centerHeight ?? input.elevation ?? state.mep?.settings?.defaults?.[input.kind] ?? suggested;
    const device={...input,mount,system:entry.system,name:input.name || entry.name,elevation,source:input.source || 'user'};
    delete device.snapDistance;
    delete device.placementInvalid;
    if (mount==='wall') {
      const old=input.placement?.kind==='wall' ? input.placement : undefined;
      const target=findWall(plan,state,x,y,entry,old?.hostId || input.hostId,input.snapDistance ?? 650,old?.side,elevation);
      if (!target) throw new Error('请在可用墙面附近放置水电点位');
      if (elevation<entry.height/2 || elevation+entry.height/2>(target.wall.height ??
          (target.wall.kind==='low' ? 1000 : ceiling.baseHeight(state.ceiling,room?.id)))) throw new Error('水电点位标高超出墙面');
      const {key}=target;
      const wallMountIds=plan.wallMountIds ??= {};
      const hostId=wallMountIds[key] ||= 'wall-' + (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2));
      device.placement={...target.next,hostId};
    } else if (mount==='ceiling') {
      if (!room) throw new Error('请在房间内放置顶装点位');
      const zoneId = input.placement?.kind==='ceiling' && input.placement.hostId===room.id ? input.placement.zoneId : undefined;
      device.placement={kind:'ceiling',hostId:room.id,...(zoneId ? {zoneId} : {})};
    } else if (mount==='floor') {
      if (!room) throw new Error('请在房间内放置地面点位');
      device.placement={kind:'floor',roomId:room.id,x,y};
    } else if (mount==='surface') {
      const host=state.furniture?.find(f=>f.id===(input.placement?.hostId || input.hostId));
      if (!host) throw new Error('请指定设备的安装支承面');
      const rotation=-(host.rot || 0)*deg, c=Math.cos(rotation), s=Math.sin(rotation);
      device.placement={kind:'surface',hostId:host.id,x:(x-host.cx)*c-(y-host.cy)*s,y:(x-host.cx)*s+(y-host.cy)*c,
        surfaceElevation:input.placement?.surfaceElevation ?? 0,rotation:input.placement?.rotation ?? 0};
    }
    const resolved = resolveDevice(plan,state,device);
    if (!resolved) throw new Error('水电点位和宿主位置不匹配');
    return resolved;
  }

  const placement=Object.freeze({wallId,wallGeometry,doorHead,roomAt,ceilingHeight,resolveDevice,resolveAll,place});
  globalThis.MepPlacement=placement;
  if (globalThis.App) globalThis.App.mepPlacement=placement;
})();
