import {createHash} from 'node:crypto';
import '../js/ceiling-model.js';
import '../js/furniture-height.js';
import '../js/mep-catalog.js';
import '../js/mep-placement.js';
import '../js/mep-model.js';
import '../js/mep-network.js';

const catalog = globalThis.MepCatalog;
const model = globalThis.MepModel;
const placement = globalThis.MepPlacement;
const ceilings = globalThis.CeilingModel;
const network = globalThis.MepNetwork;
const socketRooms = new Set(['living','dining','bedroom','kitchen','study','storage']);
const waterFixtures = {
  ksink:['tapCold','tapHot','sinkDrain'], vanity:['tapCold','tapHot','basinDrain'],
  toilet:['toiletInlet','toiletTrap'], shower:['showerValve','showerDrain'],
  bathtub:['tapCold','tapHot','floorDrain'],
};
const rows = value => Array.isArray(value) ? value : [];
const unique = values => [...new Set(values.filter(Boolean))];
const finitePoint = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
const id = (...parts) => 'draft-' + createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,16);
const privateRoom = room => !room.outdoor && !room.bay && room.counted !== false;
const inside = (outline, x, y) => ceilings.pointIn(outline,[x,y]);

function lightFurniture(ceiling, roomIds, furniture) {
  const occupied = new Set(furniture.map(item=>item.id));
  const lights = [];
  for (const [roomId, room] of Object.entries(ceiling?.rooms ?? {})) {
    if (!roomIds.has(roomId)) continue;
    for (const fixture of rows(room?.fixtures)) {
      if (!fixture?.id || occupied.has(fixture.id) || !Object.hasOwn(catalog.linkedKinds, fixture.type)) continue;
      if (!Number.isFinite(fixture.x) || !Number.isFinite(fixture.y)) continue;
      lights.push({id:fixture.id,type:fixture.type,cx:fixture.x,cy:fixture.y,rot:fixture.rotation || 0,
        ceiling:{roomId,zoneId:fixture.zoneId}});
      occupied.add(fixture.id);
    }
  }
  return lights;
}

function targetInRoom(room, outline) {
  if (finitePoint(room.at) && inside(outline,...room.at)) return room.at;
  const [sumX,sumY] = outline.reduce(([x,y],[a,b])=>[x+a,y+b],[0,0]);
  return outline.length ? [sumX/outline.length,sumY/outline.length] : null;
}

function roomEntrance(plan, outline, target) {
  const closeDoors = [];
  for (const door of [...rows(plan.doors),...rows(plan.slides)]) {
    const rect = door?.rect;
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) continue;
    const [x0,y0,x1,y1] = rect;
    const x=(x0+x1)/2, y=(y0+y1)/2;
    const faces=(x1-x0)>=y1-y0 ? [[x,y0-50],[x,y1+50]] : [[x0-50,y],[x1+50,y]];
    if (faces.some(p=>inside(outline,...p))) closeDoors.push({point:[x,y],distance:Math.hypot(x-target[0],y-target[1])});
  }
  return closeDoors.sort((a,b)=>a.distance-b.distance)[0]?.point;
}

function wallCandidates(walls, outline, [x,y], type, maxDistance) {
  const entry = catalog.devices[type];
  const half=entry.width/2;
  const proposals = [];
  for (const [index, wall] of walls.entries()) {
    if (!wall || wall.length < entry.width) continue;
    const near = wall.project(x,y);
    const clamp = at => Math.min(wall.length-half, Math.max(half, at));
    const stations = new Set([near,near-180,near+180,near-360,near+360,near-540,near+540].map(clamp));
    const offset=(wall.thickness+entry.depth)/2;
    for (const along of stations) {
      const frame = wall.at(along);
      for (const side of [1,-1]) {
        const px=frame.x-frame.uy*side*offset, py=frame.y+frame.ux*side*offset;
        const distance=Math.hypot(px-x,py-y);
        if (distance<=maxDistance && inside(outline,px,py)) proposals.push({index,side,x:px,y:py,distance});
      }
    }
  }
  return proposals.sort((a,b)=>a.distance-b.distance);
}

function placeOnWall(plan, state, walls, points, room, outline, target, input, maxDistance) {
  const entry = catalog.devices[input.kind];
  for (const anchor of wallCandidates(walls,outline,target,input.kind,maxDistance)) {
    const key = `w${anchor.index}`;
    const previous = plan.wallMountIds[key];
    let hostId = previous ?? `wall-mep-draft-${anchor.index}`;
    for (let i=1; !previous && Object.values(plan.wallMountIds).includes(hostId); i++) hostId=`wall-mep-draft-${anchor.index}-${i}`;
    plan.wallMountIds[key]=hostId;
    let device;
    try {
      device = placement.place(plan,state,{...input,x:anchor.x,y:anchor.y,placement:{kind:'wall',hostId,side:anchor.side}});
      const collision = points.some(other=>other.placement?.kind==='wall' &&
        other.placement.hostId===hostId && other.placement.side===anchor.side &&
        Math.abs(other.placement.along-device.placement.along)<(catalog.devices[other.kind].width+entry.width)/2 &&
        Math.abs(other.elevation-device.elevation)<(catalog.devices[other.kind].height+entry.height)/2);
      if (device.roomId === room.id && !collision) return device;
    } catch {
      // An opening or unsupported elevation can make an adjacent wall unavailable.
    }
    if (previous === undefined) delete plan.wallMountIds[key];
  }
  return null;
}

function recognitionMetadata(meta) {
  if (meta?.source !== 'generated') return {...(meta ?? {source:'unavailable', warnings:[], evidence:[]})};
  const {recognitionSource, recognitionWarnings, estimated, generatedCount, source, warnings, ...raw} = meta;
  return {...raw, source:recognitionSource ?? 'unavailable', warnings:rows(recognitionWarnings)};
}

/** Draft placement proposes editable points. Original evidence and supply/routing facts are separate. */
export function buildMepDraft({plan, furniture = [], ceiling, mepMeta} = {}) {
  const recognized = recognitionMetadata(mepMeta);
  if (recognized.source === 'drawing' || !Array.isArray(plan?.walls)) return {mepMeta:recognized};
  const rooms = rows(plan.rooms).filter(privateRoom);
  const roomIds = new Set(rooms.map(room=>room.id));
  const workingPlan = {...plan,wallMountIds:{...plan.wallMountIds}};
  const state = {ceiling, furniture:[...furniture,...lightFurniture(ceiling,roomIds,furniture)]};
  const walls=plan.walls.map(placement.wallGeometry);
  const outlines=new Map(rooms.map(room=>[room.id,ceilings.outline(room)]));
  const points=[], unresolved=[], used = new Set();

  function propose(room, target, kind, key, context, maxDistance=Infinity) {
    const deviceId=id(room.id,kind,key);
    if (used.has(deviceId)) return;
    used.add(deviceId);
    const label=catalog.devices[kind].name;
    const title=`${context} · ${label}`;
    const input={id:deviceId,kind,name:context === room.name ? label : title,source:'ai',pending:true,
      note:'户型生成的候选点位，需核对位置、安装高度和接入条件。'};
    let device;
    if (catalog.devices[kind].mount==='wall') {
      device=placeOnWall(workingPlan,state,walls,points,room,outlines.get(room.id),target,input,maxDistance);
    } else {
      try {
        const floor=placement.place(workingPlan,state,{...input,x:target[0],y:target[1]});
        if (floor.roomId===room.id) device=floor;
      } catch { /* Keep an unavailable floor location in the site checklist. */ }
    }
    if (device) points.push(device);
    else unresolved.push({id:`${deviceId}-site`,kind:'site',message:`${title}缺少可定位的安装位置，需在图上或现场确认。`,at:target,
      resolved:false,blocksExport:true});
  }

  for (const room of rooms) {
    const category=model.roomType(room);
    const outline=outlines.get(room.id);
    const target=targetInRoom(room,outline);
    if (!target) continue;
    if (socketRooms.has(category)) {
      propose(room,target,category==='kitchen'?'socketKitchen':'socket','outlet',room.name);
    }
    if (socketRooms.has(category) || category==='hallway') {
      const entry=roomEntrance(plan,outline,target);
      if (entry) propose(room,entry,'switch','entry',room.name);
    }
  }

  for (const item of furniture) {
    if (!Object.hasOwn(waterFixtures,item.type) || !Number.isFinite(item.cx) || !Number.isFinite(item.cy)) continue;
    const room=placement.roomAt(workingPlan,item.cx,item.cy);
    if (!roomIds.has(room?.id)) continue;
    const key=item.id || [item.type,item.cx,item.cy];
    const maxDistance=Math.max(item.w || 0,item.d || 0)/2+500;
    for (const kind of waterFixtures[item.type]) propose(room,[item.cx,item.cy],kind,key,item.name || room.name,maxDistance);
  }

  const seeded=model.normalize({version:1,devices:points},workingPlan,state);
  seeded.devices=seeded.devices.map(device=>({...device,source:'ai',pending:true}));
  if (!seeded.devices.length) return {mepMeta:recognized};
  const checklist = [
    ['panel','panel','确认入户配电箱位置、供电条件与可用回路。'],
    ['inlet','site','实测入户水表或总阀位置，并确认冷、热水来源。'],
    ['riser','riser','实测排水立管位置、接入标高和可用管径。'],
    ['paths','concealed','确认入户条件、管道路径、标高及固有结构后，再布置和校核管线。'],
  ].map(([key,kind,message])=>({id:`draft-site-${key}`,kind,message,resolved:false,blocksExport:true}));
  const proposed=network.suggestCircuits(seeded,workingPlan,state);
  const mep=model.validate({...seeded,...proposed,pending:[...checklist,...unresolved]},workingPlan,state);
  if (Object.keys(workingPlan.wallMountIds).length) plan.wallMountIds=workingPlan.wallMountIds;
  const {source:recognitionSource,warnings,...recognitionDetails} = recognized;
  const recognitionWarnings=rows(warnings);
  return {mep,mepMeta:{...recognitionDetails, source:'generated',estimated:true,generatedCount:mep.devices.length,
    recognitionSource,recognitionWarnings,
    warnings:unique([...recognitionWarnings,'水电为根据户型和可辨洁具生成的可编辑草案。点位高度、回路参数及接入条件均需现场确认。',
      '入户与立管条件待确认，管线路径保留为待核事项。'])}};
}
