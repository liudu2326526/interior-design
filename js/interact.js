/* 平面视图、指针交互、快捷键和家具库。
 * 依赖 App.core、App.store、App.geom、App.plan、App.draw2d、App.panel、App.io。
 */
(() => {
  'use strict';
  const App = globalThis.App;

  /* ======================= 操作 ======================= */
  const mounted = item => Boolean(App.ceilingFurniture?.is(item));
  const layoutSelect = () => !App.io.is3D() && App.store.ui.mode === 'plan' && App.store.ui.tool === 'select';
  const multiButton = App.core.$('#multiSelectLayout');
  let multiScene = null;
  const multiActive = () => layoutSelect() && multiScene !== null && multiScene === App.projects.activeSceneKey;
  const groupableItem = item => Boolean(item && !mounted(item) && item.placement?.kind !== 'wall' && !App.geom.isStructuralFurniture(item));
  const groupedItems = () => App.store.ui.sel?.kind === 'furnGroup'
    ? App.store.ui.sel.ids.map(App.store.getF).filter(groupableItem) : [];

  function syncMultiSelect(){
    const on = multiActive();
    multiButton?.classList.toggle('on', on);
    multiButton?.setAttribute('aria-pressed', String(on));
  }

  function setMultiSelect(on){
    if (on && App.store.ui.tool !== 'select') setTool('select');
    multiScene = on ? App.projects.activeSceneKey : null;
    if (!on && App.store.ui.sel?.kind === 'furnGroup'){
      const item = groupedItems()[0];
      select(item ? {kind:'furn', id:item.id} : null);
      syncModeHint();
      return;
    }
    const item = on && App.store.ui.sel?.kind === 'furn' && App.store.getF(App.store.ui.sel.id);
    if (groupableItem(item)) select({kind:'furnGroup', ids:[item.id]});
    else App.panel.renderPanel();
    syncModeHint();
  }

  function toggleGroupedItem(id){
    if (!layoutSelect() || !groupableItem(App.store.getF(id))) return;
    if (!multiActive()) setMultiSelect(true);
    const ids = groupedItems().map(item => item.id);
    if (ids.includes(id)) select({kind:'furnGroup', ids:ids.filter(member => member !== id)});
    else select({kind:'furnGroup', ids:[...ids, id]});
    syncModeHint();
  }

  function groupOrigins(items = groupedItems()){
    return items.map(({id,cx,cy}) => ({id,cx,cy}));
  }

  function moveGroupFrom(origins, dx, dy){
    const selectedIds = new Set(origins.map(item => item.id));
    for (const {id,cx,cy} of origins){
      const item = App.store.getF(id);
      if (!item) continue;
      // Attached equipment follows its host without changing its offset on the support surface.
      if (item.placement?.kind === 'surface' && selectedIds.has(item.placement.hostId)) continue;
      App.placement.move(item, cx+dx, cy+dy);
    }
    App.placement.resolveAll();
  }

  function nudgeGroup(dx, dy){
    if (!layoutSelect() || ![dx,dy].every(Number.isFinite) || (!dx && !dy)) return;
    const origins = groupOrigins();
    if (!origins.length || !origins.every(({cx,cy}) => [cx+dx,cy+dy].every(Number.isFinite))) return;
    applyFurnitureEdit(origins.map(item => item.id), () => moveGroupFrom(origins, dx, dy));
  }

  function measurePoints(measure, dx, dy, end){
    const {a,b} = measure;
    const shifted = p => ({x:p.x+dx,y:p.y+dy});
    return {a:end === 'b' ? a : shifted(a), b:end === 'a' ? b : shifted(b)};
  }

  function updateMeasure(index, next){
    const length = Math.hypot(next.a.x-next.b.x,next.a.y-next.b.y);
    if (!App.store.state.measures[index] || ![next.a.x,next.a.y,next.b.x,next.b.y,length].every(Number.isFinite) || length < 1) return false;
    App.store.mutate(() => Object.assign(App.store.state.measures[index], next));
    return true;
  }
  function placementHint(){
    App.core.toast(App.core.tr('顶装家具的完整轮廓需落在可安装的顶面内', 'The full item needs to fit on a valid ceiling surface'));
  }
  function canPlaceCeilingItem(){
    if (!App.store.ui.ceilingPreview) return true;
    App.core.toast(App.core.tr('先应用或取消天花预览，再摆放家具', 'Apply or cancel the ceiling preview before placing furniture'));
    return false;
  }
  function select(sel){
    App.store.ui.sel = App.store.selOk(sel)
      ? sel.kind === 'furnGroup' ? {kind:'furnGroup', ids:[...sel.ids]} : {kind:sel.kind, id:sel.id}
      : null;
    App.store.ui.dimensionRoomPoint = App.store.ui.sel?.kind === 'room' ? sel.point : null;
    if(App.store.ui.sel?.kind==='furn'){
      const f=App.store.getF(sel.id);
      if(mounted(f)) App.ceilingEditor?.selectFurniture(f);
    }
    syncMultiSelect();
    App.draw2d.renderSel(); App.draw2d.renderMeasure(); App.panel.renderPanel();
  }
  function updateFurniture(item,patch){
    const candidate={...item,...patch};
    const placed=mounted(candidate)?App.ceilingFurniture.placeEdited(candidate):candidate;
    if (!placed){ placementHint(); App.panel.renderPanel(); return false; }
    const applied = applyFurnitureEdit([item.id], () => {
      if (mounted(item)) Object.assign(item,placed);
      else {
        if (patch.cx !== undefined || patch.cy !== undefined) App.placement.move(item, candidate.cx, candidate.cy);
        if (patch.rot !== undefined) App.placement.rotate(item, candidate.rot);
        for (const [key,value] of Object.entries(patch)) if (!['cx','cy','rot'].includes(key)) item[key] = value;
      }
    });
    if (!applied) return false;
    if(mounted(placed)&&App.ceilingEditor?.active()) select({kind:'furn',id:item.id});
    return true;
  }
  function rotateSel(d){
    const f=App.store.ui.sel?.kind==='furn' && App.store.getF(App.store.ui.sel.id);
    if(f)updateFurniture(f,{rot:App.geom.norm(f.rot+d)});
  }
  function deleteSel(){
    const sel = App.store.ui.sel;
    if (sel?.kind === 'measure' && !App.io.is3D() && App.store.ui.mode === 'plan'){
      App.store.ui.sel = null;
      App.store.mutate(() => App.store.state.measures.splice(sel.id,1));
      return;
    }
    const ids = sel?.kind === 'furn' ? [sel.id] : layoutSelect() ? groupedItems().map(item => item.id) : [];
    if (!ids.length) return;
    const selected = new Set(ids);
    App.store.ui.sel = null;
    App.store.mutate(() => App.store.state.furniture = App.store.state.furniture.filter(f => !selected.has(f.id)));
  }
  function duplicateSel(){
    if (App.store.ui.sel?.kind !== 'furn') return;
    const f = App.store.getF(App.store.ui.sel.id), n = {...App.core.deepCopy(f), id:App.geom.uid()};
    const host = supportFor(f);
    if (n.placement) App.placement.detach(n);
    n.cx += 200; n.cy += 200;
    let copy = n;
    if (mounted(n)){
      copy = App.ceilingFurniture.placeEdited(n) || App.ceilingFurniture.placeEdited({...n,cx:f.cx,cy:f.cy});
      if (!copy){ placementHint(); return; }
    } else if (host){
      try { App.placement.onSurface(n,host); }
      catch (error){ App.core.toast(error.message); return; }
    } else if (solidLayoutItem(n) && !findFreeFloorPose(n)){
      reportFurnitureConflict(layoutCollisions(n).items[0]);
      return;
    }
    App.store.ui.sel = {kind:'furn', id:copy.id}; App.store.mutate(() => App.store.state.furniture.push(copy));
    if(mounted(copy))select({kind:'furn',id:copy.id});
    reportPlacement(copy);
  }
  // 新放下的家具若压在墙 / 窗上，沿穿透较浅的方向推出来，刚好贴墙
  function pushOut(f){
    for (let n = 0; n < 4; n++){
      let moved = false;
      for (const r of App.geom.snapRects()){
        const {hw, hh} = App.geom.aabb(f), ox = Math.min(f.cx+hw, r[2]) - Math.max(f.cx-hw, r[0]), oy = Math.min(f.cy+hh, r[3]) - Math.max(f.cy-hh, r[1]);
        if (ox <= 0 || oy <= 0) continue;
        if (ox < oy) f.cx = f.cx < (r[0]+r[2])/2 ? r[0]-hw : r[2]+hw;
        else f.cy = f.cy < (r[1]+r[3])/2 ? r[1]-hh : r[3]+hh;
        moved = true;
      }
      if (!moved) return;
    }
  }
  function samePlane(f, other){
    const top = mounted(f);
    return top === mounted(other) && (!top ||
      f.ceiling?.roomId === other.ceiling?.roomId && f.ceiling?.zoneId === other.ceiling?.zoneId);
  }
  function samePlacement(f, other){
    return f.id !== other.id && samePlane(f, other) && f.type === other.type && f.w === other.w && f.d === other.d &&
      f.rot % 180 === other.rot % 180 && Math.hypot(f.cx - other.cx, f.cy - other.cy) < 1 &&
      (mounted(f) || Math.abs(App.placement.elevation(f).base-App.placement.elevation(other).base)<1);
  }
  function insideFloor(f, rooms = App.store.ROOMS){
    if (!rooms.length) return true;
    const a = f.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    // Inset samples slightly so a footprint placed flush on a room edge still fits.
    const w = Math.max(0, f.w / 2 - 2), d = Math.max(0, f.d / 2 - 2);
    const top = App.geom.tableTopType(f.type) && App.geom.tableTopShape(f);
    const samples = f.type === 'roundtable' || top === 'round' || top === 'oval'
      ? Array.from({length:8}, (_, i) => [w * Math.cos(i * Math.PI / 4), d * Math.sin(i * Math.PI / 4)])
      : [[-w,-d], [0,-d], [w,-d], [w,0], [w,d], [0,d], [-w,d], [-w,0]];
    return [[0, 0], ...samples].every(([u,v]) => rooms.some(room =>
      App.assistant.pointInPoly(f.cx + u*c - v*s, f.cy + u*s + v*c, room.poly)));
  }

  let collisionWallKey, collisionWalls;
  function currentCollisionWalls(){
    const {state,planRev,PLAN,WALLS} = App.store, key = planRev + ':' + state.demolished.join(',');
    if (key === collisionWallKey) return collisionWalls;
    collisionWallKey = key;
    const cuts = App.plan.wallOpeningRectangles(PLAN);
    collisionWalls = WALLS.flatMap((wall,index) => {
      if (state.demolished.includes('w'+index)) return [];
      const wallHeight = App.plan.wallHeight(wall);
      return App.plan.wallFootprints(wall,cuts).flatMap(([x,y,right,bottom,,,curve]) => {
        if (!curve) return [{cx:(x+right)/2,cy:(y+bottom)/2,w:right-x,d:bottom-y,rot:0,wallHeight}];
        const n = Math.max(4,Math.min(48,Math.ceil(Math.abs(curve.radius*curve.sweep)/250)));
        return Array.from({length:n}, (_,i) => {
          const [x0,y0] = App.geom.curvePoint(curve,i/n), [x1,y1] = App.geom.curvePoint(curve,(i+1)/n);
          return {cx:(x0+x1)/2,cy:(y0+y1)/2,w:Math.hypot(x1-x0,y1-y0),d:curve.thickness,
            rot:Math.atan2(y1-y0,x1-x0)*180/Math.PI,wallHeight};
        });
      });
    });
    return collisionWalls;
  }

  const contactTolerance = .01;
  const solidLayoutItem = f => Boolean(f && !mounted(f) && f.type!=='rug' && !App.geom.isStructuralFurniture(f));
  function collisionBoxes(item){
    const elevation = App.placement.elevation(item);
    return App.furnitureCollisionShapes?.boxes(item,elevation) || [{...item,base:elevation.base,top:elevation.top}];
  }
  function furniturePairCollides(a,b){
    if (!solidLayoutItem(a) || !solidLayoutItem(b) || (a.id != null && a.id===b.id) ||
        Math.abs(a.cx-b.cx)>Math.max(a.w,a.d)+Math.max(b.w,b.d) ||
        Math.abs(a.cy-b.cy)>Math.max(a.w,a.d)+Math.max(b.w,b.d)) return false;
    const boxesB = collisionBoxes(b);
    return collisionBoxes(a).some(part => boxesB.some(other =>
      Math.min(part.top,other.top)-Math.max(part.base,other.base)>contactTolerance && App.placement.overlaps(part,other)));
  }
  function layoutCollisions(f){
    if (!solidLayoutItem(f)) return {wall:false,items:[]};
    const volume = App.placement.elevation(f);
    // Millimetre drawing tolerances and intentional touching should not show as collisions.
    const footprint = {...f,w:Math.max(1,f.w-12),d:Math.max(1,f.d-12)};
    const wall = f.placement?.kind !== 'wall' && currentCollisionWalls().some(piece =>
      volume.base + 6 < piece.wallHeight && App.placement.overlaps(footprint,piece));
    const items = App.store.state.furniture.filter(other => furniturePairCollides(f,other));
    return {wall,items};
  }

  function supportFor(item){
    const mount = item?.placement;
    if (mount?.kind !== 'surface') return null;
    return mount.surface === 'bay' ? App.plan.roomDef(mount.hostId) : App.store.getF(mount.hostId);
  }

  const shapeKeys = ['w','d','height','bodyHeight','topShape','handedness','type','modelId'];
  const geometryKeys = ['cx','cy','rot','baseElevation',...shapeKeys];
  function geometryChanged(item,previous){
    return !previous || geometryKeys.some(key => item[key] !== previous[key]) ||
      item.placement?.hostId !== previous.placement?.hostId || item.placement?.kind !== previous.placement?.kind;
  }

  const furnitureById = before => new Map((Array.isArray(before) ? before :
    JSON.parse(before).state.furniture).map(f => [f.id,f]));

  function editedFurniture(old, ids){
    const furniture = App.store.state.furniture;
    const affected = new Set(ids);
    const children = new Map();
    for (const item of furniture){
      if (item.placement?.kind !== 'surface' || item.placement.surface === 'bay') continue;
      const hostId = item.placement.hostId;
      if (!children.has(hostId)) children.set(hostId,[]);
      children.get(hostId).push(item.id);
    }
    for (const id of affected) for (const child of children.get(id) || []) affected.add(child);
    return furniture.filter(f => affected.has(f.id) && geometryChanged(f,old.get(f.id)));
  }

  function sameRelativePose(a,b,oldA,oldB){
    if (!oldA || !oldB || shapeKeys.some(key => a[key] !== oldA[key] || b[key] !== oldB[key])) return false;
    const delta = a.rot-oldA.rot;
    if (Math.abs(Math.sin((b.rot-oldB.rot-delta)*Math.PI/360))>1e-6) return false;
    const angle = delta*Math.PI/180, c = Math.cos(angle), s = Math.sin(angle);
    const dx = oldB.cx-oldA.cx, dy = oldB.cy-oldA.cy;
    const {elevation} = App.placement;
    return Math.hypot(b.cx-a.cx-(dx*c-dy*s),b.cy-a.cy-(dx*s+dy*c))<=contactTolerance &&
      Math.abs(elevation(b).base-elevation(a).base-elevation(oldB).base+elevation(oldA).base)<=contactTolerance &&
      furniturePairCollides(oldA,oldB);
  }

  function furnitureConflict(before, ids){
    const old = furnitureById(before);
    for (const item of editedFurniture(old,ids)){
      const other = App.store.state.furniture.find(f => furniturePairCollides(item,f) &&
        !sameRelativePose(item,f,old.get(item.id),old.get(f.id)));
      if (other) return other;
    }
    return null;
  }

  function furnitureSupportProblem(before, ids){
    const edited = editedFurniture(furnitureById(before),ids);
    const editedIds = new Set(edited.map(f => f.id));
    for (const item of App.store.state.furniture){
      const mount = item.placement;
      if (mount?.kind !== 'surface' || !(editedIds.has(item.id) || editedIds.has(mount.hostId))) continue;
      const host = supportFor(item);
      if (host && !App.placement.isSupported(item,host)){
        const name = App.core.furnitureName(item);
        return App.core.tr(`「${name}」的底面会超出台面，请调整位置或尺寸`, `"${name}" would extend past its support surface. Adjust its position or size.`);
      }
    }
    return null;
  }

  function furnitureConflictMessage(other){
    if (!other) return App.core.tr('附近没有足够的摆放空间', 'No nearby space for this item');
    const name = App.core.furnitureName(other);
    return App.core.tr(`这里会与「${name}」发生碰撞，请换个位置或调整尺寸`, `This would collide with "${name}". Change its position or size.`);
  }

  function reportFurnitureConflict(other){ App.core.toast(furnitureConflictMessage(other)); }

  function validateFurnitureEdit(before,ids){
    App.placement.resolveAll();
    const problem = furnitureSupportProblem(before,ids);
    if (problem) throw new Error(problem);
    const other = furnitureConflict(before,ids);
    if (other) throw new Error(furnitureConflictMessage(other));
  }

  function applyFurnitureEdit(ids,edit){
    const before = App.store.snap();
    try {
      edit();
      validateFurnitureEdit(before,ids);
    } catch (error){
      const snapshot = JSON.parse(before);
      App.store.state.furniture = snapshot.state.furniture;
      if (snapshot.plan.wallMountIds) App.store.PLAN.wallMountIds = snapshot.plan.wallMountIds;
      else delete App.store.PLAN.wallMountIds;
      App.draw2d.renderAll();
      App.core.toast(error.message);
      return false;
    }
    App.store.commit(before);
    App.draw2d.renderAll();
    return true;
  }

  function findFreeFloorPose(f,room){
    const start = {cx:f.cx,cy:f.cy};
    const region = room || App.store.ROOMS.find(r => !r.bay && App.assistant.pointInPoly(start.cx,start.cy,r.poly));
    const rooms = region ? [region] : App.store.ROOMS;
    const trySpot = (cx,cy) => {
      const candidate = {...f,cx,cy};
      pushOut(candidate);
      if (!insideFloor(candidate,rooms)) return false;
      const {wall,items} = layoutCollisions(candidate);
      if (wall || items.length) return false;
      f.cx = candidate.cx;
      f.cy = candidate.cy;
      return true;
    };
    if (trySpot(start.cx,start.cy)) return true;
    const spots = [];
    // Search in increasing distance from the requested pose and keep the item in this room.
    const step = Math.max(50,Math.min(250,Math.round(Math.min(f.w,f.d)/2)));
    const reach = Math.min(4000, Math.max(1200, f.w, f.d));
    const cells = Math.ceil(reach/step);
    for (let i=-cells; i<=cells; i++){
      for (let j=-cells; j<=cells; j++){
        spots.push([i*step,j*step,i*i+j*j]);
      }
    }
    spots.sort((a,b) => a[2]-b[2]);
    return spots.some(([dx,dy]) => trySpot(start.cx+dx,start.cy+dy));
  }

  function furnitureWarnings(f){
    const { tr } = App.core, notes = [];
    const { w, h } = App.store.BOUNDS;
    if (Math.max(f.w, f.d) > Math.max(10000, w, h)){
      notes.push(tr('家具尺寸很大，请核对毫米单位', 'This item is unusually large. Check the dimensions in millimetres.'));
    }
    if (!mounted(f) && !insideFloor(f)){
      notes.push(tr('家具占地可能超出已绘制区域', 'Part of this footprint may be outside the drawn area.'));
    }
    if (App.store.state.furniture.some(other => samePlacement(f, other))){
      notes.push(tr('这里有一件同样的家具完全重叠', 'An identical item overlaps this one.'));
    }
    if (!mounted(f)){
      notes.push(...App.placement.warnings(f));
      const {wall,items} = layoutCollisions(f);
      if (wall) notes.push(tr('家具可能压住墙体，请核对位置', 'Footprint may cross a wall. Check its position.'));
      for (const other of items.slice(0,3)){
        if (samePlacement(f,other)) continue;
        const name = App.core.furnitureName?.(other) ?? other.name;
        notes.push(tr(`可能与「${name}」重叠`, `May overlap "${name}"`));
      }
    }
    return notes;
  }
  function reportPlacement(f, message){
    const notes = furnitureWarnings(f);
    if (message || notes.length) App.core.toast([message, ...notes].filter(Boolean).join(' · '));
  }
  function separateRepeatedPlacement(f, room){
    const items = App.store.state.furniture.filter(other => samePlane(f, other));
    if (!items.some(other => samePlacement(f, other))) return false;
    const top = mounted(f);
    const { hw, hh } = App.geom.aabb(f);
    const x = hw*2 + 100, y = hh*2 + 100;
    const spots = [[x,0],[-x,0],[0,y],[0,-y],[x,y],[x,-y],[-x,y],[-x,-y]];
    for (const [dx,dy] of spots){
      let next = {...f, cx:f.cx+dx, cy:f.cy+dy};
      if (top){
        next = App.ceilingFurniture.placeEdited(next);
        if (!next || !samePlane(f, next)) continue;
      } else {
        pushOut(next);
        if (!insideFloor(next, room ? [room] : undefined)) continue;
      }
      const overlaps = items.some(other => {
        const size = App.geom.aabb(other);
        return Math.abs(next.cx-other.cx) < hw+size.hw && Math.abs(next.cy-other.cy) < hh+size.hh;
      });
      if (!overlaps){
        f.cx = next.cx; f.cy = next.cy;
        return true;
      }
    }
    return false;
  }
  function addItem(entry, x, y, { automatic = false, room, surface } = {}){
    const model = App.openFurnitureModels?.get(App.geom.catalogItemDetails(entry)?.modelId);
    if (model?.opening){ void App.wallDesign.activate(model.id); return null; }
    const cx = Math.round(x/10)*10, cy = Math.round(y/10)*10;
    let f = App.geom.placeCatalogItem(entry, cx, cy);
    if (!f) return null;
    if (!mounted(f) && !App.io.is3D() && App.store.ui.mode !== 'plan' && !App.geom.isStructuralFurniture(f)){
      App.core.toast(App.core.tr('切换到「布局」放置普通家具', 'Switch to Layout to place standard furniture.'));
      return null;
    }
    if (mounted(f)){
      if (!canPlaceCeilingItem()) return null;
      if (surface?.roomId) f.ceiling = {...f.ceiling, roomId:surface.roomId, ...(surface.zoneId ? {zoneId:surface.zoneId} : {})};
      f = App.ceilingFurniture.placeEdited(f, {snap:true});
      if (!f){ placementHint(); return null; }
    } else if (surface?.host){
      try { App.placement.onSurface(f,surface.host,surface.centered ? undefined : [x,y]); }
      catch (error){ App.core.toast(error.message); return null; }
    } else {
      pushOut(f);
    }
    const firstPosition = [f.cx,f.cy];
    if (mounted(f) && automatic) separateRepeatedPlacement(f,room);
    else if (!surface?.host && solidLayoutItem(f) && automatic){
      if (!findFreeFloorPose(f,room)){
        reportFurnitureConflict(layoutCollisions(f).items[0]);
        return null;
      }
    } else {
      const other = App.store.state.furniture.find(item => furniturePairCollides(f,item));
      if (other){
        reportFurnitureConflict(other);
        return null;
      }
    }
    const moved = f.cx !== firstPosition[0] || f.cy !== firstPosition[1];
    App.store.ui.sel = {kind:'furn', id:f.id};
    const {type, w, d} = f;
    App.store.mutate(() => type === 'rug' ? App.store.state.furniture.unshift(f) : App.store.state.furniture.push(f));
    if (mounted(f)) select({kind:'furn', id:f.id});
    const {tr, roomName, furnitureName} = App.core;
    const host = surface?.host;
    const message = host
      ? tr('已放在「', 'Placed on "') + (host.poly ? roomName(host.id) : furnitureName(host)) + tr('」上', '"')
      : tr('已添加「', 'Added "') + furnitureName(f) + tr('」', '" ') + `${w}×${d}`;
    reportPlacement(f, moved ? message + App.core.tr(' · 已避开重叠', ' · Moved to avoid overlap') : message);
    return f;
  }
  function mountCeilingModel(item){
    const model = App.openFurnitureModels?.get(item?.modelId);
    if (!model?.ceilingMount || mounted(item) || !canPlaceCeilingItem()) return false;
    const candidate = App.geom.normalizeFurn({...item,type:model.ceilingMount,ceiling:{hang:0}});
    const placed = App.ceilingFurniture.placeEdited(candidate);
    if (!placed){
      App.core.toast(App.core.tr('请先把灯具移到可安装顶面下方，再安装。','Move the fixture under a valid ceiling surface before mounting.'));
      return false;
    }
    App.store.mutate(() => {
      App.store.state.furniture = App.store.state.furniture.map(f => f.id === item.id ? placed : f);
    });
    select({kind:'furn',id:placed.id});
    App.core.toast(App.core.tr('已安装到顶面，可撤销。','Mounted to the ceiling. You can undo this change.'));
    return true;
  }
  function toggleWall(id){
    const w = App.plan.wallOf(id);
    if (!w) return App.core.toast(App.core.tr('墙体不存在', 'Wall not found'));
    if (w[4]==='b') return App.core.toast(App.core.tr('承重墙（黑色）不可拆除', 'Load-bearing walls (black) cannot be removed'));
    if (w[4]==='e') return App.core.toast(App.core.tr('外墙属于建筑外围护结构，不建议拆除', 'Exterior walls are part of the building envelope and should not be removed'));
    const on = App.store.state.demolished.includes(id);
    App.store.mutate(() => App.store.state.demolished = on ? App.store.state.demolished.filter(x => x!==id) : [...App.store.state.demolished, id]);
    const length = Math.round(App.geom.wallLength(w));
    App.core.toast(on ? App.core.tr('已恢复墙体', 'Wall restored') : App.core.tr(`已标记拆除 ${length} mm 墙体`, `Marked ${length} mm of wall for removal`));
  }

  function setTool(t){
    const wasWall = App.store.ui.tool === 'wall';
    if (App.furniturePlacementUI?.activePick()) App.furniturePlacementUI.cancelPick();
    App.dimensions.toggleTool(t === 'dimension');
    App.store.ui.tool = t; App.store.ui.mA = null; App.store.ui.mCur = null;
    App.core.svg.setAttribute('class', 'tool-' + t);
    document.querySelectorAll('#tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
    if (t !== 'select') setMultiSelect(false);
    if (App.store.ui.sel?.kind === 'measure' && !['select','measure'].includes(t)) select(null);
    syncModeHint();
    App.draw2d.renderMeasure();
    if (t === 'wall' || wasWall){
      App.wallDesign?.toolChanged(t === 'wall');
      App.panel.renderPanel();
    }
  }
  function syncModeHint(){
    const hints = {select:'',
      measure:App.core.COARSE ? App.core.tr('拖动或依次点两点测量 · 点已有测量线可调整', 'Drag or tap two points to measure · tap an existing line to edit')
        : App.core.tr('点击两点或拖动测量 · Shift 锁定方向 · 点击已有测量线可调整', 'Click two points or drag to measure · Shift locks direction · click an existing line to edit'),
      demolish:App.core.tr('点击灰色非承重墙标记拆除，再次点击恢复 · 黑色承重墙不可拆', 'Click a grey non-bearing wall to remove it, click again to restore · black bearing walls cannot be removed'),
      wall:App.core.tr('点击墙体新增门窗 · 点击现有门窗换款', 'Select a wall to add an opening, or select an opening to restyle it'),
      dimension:App.core.tr('依次点两处墙面或房间边缘，添加水平或竖直尺寸 · Esc 退出', 'Pick two wall faces or room edges to add a horizontal or vertical dimension · Esc to exit')};
    const hint = multiActive() ? App.core.tr('逐件点选 · 拖动已选家具可一起移动', 'Select items one at a time · drag a selected item to move them together')
      : hints[App.store.ui.tool];
    syncMultiSelect();
    const h = App.core.$('#modehint'); h.textContent = hint; h.classList.toggle('show', !!hint);
  }
  if (multiButton) multiButton.onclick = () => setMultiSelect(!multiActive());

  /* ======================= 视图 ======================= */
  function applyView(){
    const W = App.core.svg.clientWidth, H = App.core.svg.clientHeight;
    App.core.svg.setAttribute('viewBox', `${App.store.view.x0} ${App.store.view.y0} ${W/App.store.view.s} ${H/App.store.view.s}`);
    const ratio = 1/(App.store.view.s*App.core.PX_MM);
    App.core.$('#ratio').textContent = '1:' + Math.round(ratio);
    const nice = [100,200,500,1000,2000,5000].find(v => v*App.store.view.s >= 60) || 5000;
    App.core.$('#sbBar').style.width = nice*App.store.view.s + 'px';
    App.core.$('#sbText').textContent = nice >= 1000 ? `${nice/1000} m` : `${nice} mm`;
    App.draw2d.renderSel(); App.draw2d.renderMeasure(); App.dimensions.updateView(); App.draw2d.resizeMountedSymbols(); App.ceilingEditor?.renderSketch(); App.mepEditor?.renderOverlay();
  }
  function fitView(){
    const W = App.core.svg.clientWidth, H = App.core.svg.clientHeight;
    if (!W || !H) return;
    const bounds = App.dimensions.frameBounds();
    App.store.view.s = Math.min(W/bounds.w, H/bounds.h);
    App.store.view.x0 = bounds.x - (W/App.store.view.s - bounds.w)/2; App.store.view.y0 = bounds.y - (H/App.store.view.s - bounds.h)/2;
    applyView();
  }
  function zoomAt(ns, mx, my){
    ns = Math.max(.012, Math.min(2, ns));
    const px = App.store.view.x0 + mx/App.store.view.s, py = App.store.view.y0 + my/App.store.view.s;
    App.store.view.s = ns; App.store.view.x0 = px - mx/ns; App.store.view.y0 = py - my/ns; applyView();
  }
  const zoomCenter = k => zoomAt(App.store.view.s*k, App.core.svg.clientWidth/2, App.core.svg.clientHeight/2);
  const setRatio = r => zoomAt(1/(r*App.core.PX_MM), App.core.svg.clientWidth/2, App.core.svg.clientHeight/2);

  function toMM(e){
    const pt = App.core.svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(App.core.svg.getScreenCTM().inverse());
  }

  function planPointAt(event){
    const target = document.elementFromPoint(event.clientX,event.clientY);
    return !App.io.is3D() && App.core.svg.contains(target) ? toMM(event) : null;
  }

  /* ======================= 吸附 ======================= */
  const grid = () => 10;
  function snapMove(f, cx, cy){
    let nx = Math.round(cx/grid())*grid(), ny = Math.round(cy/grid())*grid();
    if (!App.store.ui.layers.wallSnap) return [nx, ny];
    const {hw, hh} = App.geom.aabb(f), tol = 10/App.store.view.s;
    let bx = tol, by = tol;
    for (const r of App.geom.snapRects()){
      if (!(r[3] < cy-hh-tol || r[1] > cy+hh+tol)) for (const ex of [r[0], r[2]]) for (const c of [ex+hw, ex-hw]) if (Math.abs(c-cx) < bx){ bx = Math.abs(c-cx); nx = c; }
      if (!(r[2] < cx-hw-tol || r[0] > cx+hw+tol)) for (const ey of [r[1], r[3]]) for (const c of [ey+hh, ey-hh]) if (Math.abs(c-cy) < by){ by = Math.abs(c-cy); ny = c; }
    }
    return [nx, ny];
  }
  function snapPoint(p, shift){
    let x = Math.round(p.x/10)*10, y = Math.round(p.y/10)*10;
    const tol = 8/App.store.view.s; let bx = tol, by = tol;
    for (const r of App.geom.snapRects()){
      for (const ex of [r[0], r[2]]) if (Math.abs(ex-p.x) < bx){ bx = Math.abs(ex-p.x); x = ex; }
      for (const ey of [r[1], r[3]]) if (Math.abs(ey-p.y) < by){ by = Math.abs(ey-p.y); y = ey; }
    }
    let curveTolerance = Math.min(bx, by);
    for (const curve of App.geom.snapCurves()) for (const offset of [-curve.thickness / 2, curve.thickness / 2]){
      const [px, py] = App.geom.closestCurvePoint(curve, p.x, p.y, offset);
      const distance = Math.hypot(px - p.x, py - p.y);
      if (distance < curveTolerance){ x = px; y = py; curveTolerance = distance; }
    }
    if (shift && App.store.ui.mA){ if (Math.abs(x-App.store.ui.mA.x) > Math.abs(y-App.store.ui.mA.y)) y = App.store.ui.mA.y; else x = App.store.ui.mA.x; }
    return {x, y};
  }

  /* ======================= 指针交互 ======================= */
  let drag = null, pinch = null;
  const touches = new Map();                     // 当前按在平面图上的手指
  const svgXY = (x, y) => { const r = App.core.svg.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  function pinchInfo(){
    const [a, b] = [...touches.values()];
    return {d:Math.max(1, Math.hypot(b.x-a.x, b.y-a.y)), c:svgXY((a.x+b.x)/2, (a.y+b.y)/2)};
  }
  function previewFurnitureEdit(d,ids,edit){
    const state = App.store.state, saved = state.furniture;
    const previous = d.preview || saved;
    const furniture = previous.map(f => f.placement ? {...f,placement:{...f.placement}} : {...f});
    state.furniture = furniture;
    try {
      edit();
      validateFurnitureEdit(previous,ids);
      d.preview = furniture;
      d.moved = true;
      d.problem = null;
      App.draw2d.renderFurn();
      App.draw2d.renderSel();
    } catch (error){
      d.problem = error.message;
    } finally {
      state.furniture = saved;
    }
  }
  function finishFurnitureDrag(d,cancel){
    const accepted = !cancel && d.revision===App.store.revision;
    if (accepted && d.preview){
      App.store.state.furniture = d.preview;
      if (App.store.snap() !== d.before) App.store.commit(d.before);
    }
    App.draw2d.renderAll();
    if (!accepted) return;
    if (d.problem) App.core.toast(d.problem);
    else if (d.moved && d.id) reportPlacement(App.store.getF(d.id));
  }
  // 结束当前拖动：移动过的家具记入撤销栈
  function endDrag(cancel){
    const d = drag; drag = null; App.core.svg.classList.remove('panning');
    if (!d) return;
    if (d.kind === 'ceiling'){ App.ceilingEditor.endPointer(d, cancel); return; }
    if (d.kind === 'mep'){ App.mepEditor.endPointer(d, cancel); return; }
    if (d.kind === 'measure'){
      if (cancel){ App.store.ui.mA = App.store.ui.mCur = null; App.draw2d.renderMeasure(); return; }
      if (d.moved && App.store.ui.mA && App.store.ui.mCur && Math.hypot(App.store.ui.mCur.x-App.store.ui.mA.x, App.store.ui.mCur.y-App.store.ui.mA.y) > 20){
        const a = App.store.ui.mA, b = App.store.ui.mCur; App.store.ui.mA = App.store.ui.mCur = null; App.store.mutate(() => App.store.state.measures.push({a, b}));
      }
      App.draw2d.renderMeasure(); return;                   // 没拖动：保留起点，等第二次点击
    }
    if (d.kind === 'measureEdit'){
      if (d.moved && !cancel && App.store.state.measures[d.index]) App.store.commit(d.before);
      else if (d.moved && App.store.state.measures[d.index]) Object.assign(App.store.state.measures[d.index],d.original);
      App.draw2d.renderAll();
      return;
    }
    if (d.kind === 'groupMove'){
      if (d.moved || d.problem) finishFurnitureDrag(d,cancel);
      else if (!cancel) toggleGroupedItem(d.tapId);
      return;
    }
    if (d.kind === 'pan'){
      if (!cancel && !d.moved && App.store.ui.tool === 'select' && !multiActive()) select(d.room ? {kind:'room', id:d.room, point:d.roomPoint} : null);
      return;
    }
    if (d.kind === 'dimension'){
      if (!cancel && !d.moved) App.dimensions.addPoint(d.point);
      return;
    }
    if(cancel && d.original){
      const item=App.store.getF(d.id);
      if(item)Object.assign(item,d.original);
      App.draw2d.renderAll();return;
    }
    if (!cancel && !d.moved && !d.problem && d.tapId && d.tapId!==d.id){
      select({kind:'furn',id:d.tapId});
      return;
    }
    if (d.revision !== undefined){
      if (d.moved || d.problem) finishFurnitureDrag(d,cancel);
      return;
    }
    if (d.moved){
      App.store.commit(d.before); App.draw2d.renderAll();
      const f=App.store.getF(d.id);
      if(mounted(f)&&App.ceilingEditor?.active())select({kind:'furn',id:f.id});
      if (!cancel && !d.invalid && f) reportPlacement(f);
    }
    if (!cancel && d.invalid) placementHint();
  }

  App.core.svg.addEventListener('pointerdown', e => {
    if (e.button === 1 || e.button === 2 || e.target.closest('[data-dim-mark]')) return;
    App.panel.closeDrawers(); App.core.$('details.menu').open = false;
    if (e.pointerType !== 'mouse'){
      touches.set(e.pointerId, {x:e.clientX, y:e.clientY});
      App.core.svg.setPointerCapture(e.pointerId);
      if (touches.size >= 2){                    // 第二根手指落下：取消单指操作，进入双指缩放 / 平移
        endDrag(!!drag?.original || drag?.revision!==undefined || ['measure','pan','dimension','ceiling','mep'].includes(drag?.kind));
        const {d, c} = pinchInfo();
        pinch = {d, c, s:App.store.view.s, px:App.store.view.x0 + c[0]/App.store.view.s, py:App.store.view.y0 + c[1]/App.store.view.s};
        return;
      }
    }
    if (pinch) return;
    const p = toMM(e), t = e.target;
    const mepDrag = App.mepEditor?.startPointer(e, p);
    if (mepDrag){
      drag = mepDrag;
      App.core.svg.setPointerCapture(e.pointerId);
      return;
    }
    if (App.furniturePlacementUI?.activePick()){
      const elements = document.elementsFromPoint(e.clientX,e.clientY);
      const hosts = elements.map(node=>node.closest('#plan [data-fid]')?.dataset.fid).filter(Boolean);
      const supportId = hosts.find(id=>id!==App.store.ui.sel?.id && App.placement.isSurface(App.store.getF(id)));
      const room = elements.map(node=>node.closest('#plan [data-room]')?.dataset.room).find(id=>id && App.placement.isSurface(App.plan.roomDef(id)));
      const wall = elements.map(node=>node.closest('#plan [data-wall]')?.dataset.wall).find(Boolean);
      App.furniturePlacementUI.pickTarget({furnId:supportId, roomId:room, wallId:wall, point:p});
      return;
    }
    const handle=t.closest('[data-handle]'), hit=t.closest('[data-fid]');
    const editingMounted=App.ceilingEditor?.context()?.tool==='select' &&
      !App.store.ui.ceilingPreview && mounted(App.store.getF(hit?.dataset.fid || (handle && App.store.ui.sel?.id)));
    if (App.ceilingEditor?.active() && !editingMounted){
      drag = App.ceilingEditor.startPointer(e, p);
      App.core.svg.setPointerCapture(e.pointerId);
      return;
    }
    if (App.wallDesign?.isActive() && App.wallDesign.pick(t,p)) return;
    if (App.store.ui.tool === 'dimension'){
      drag = {kind:'dimension', point:[p.x,p.y], sx:e.clientX, sy:e.clientY, moved:false};
      App.core.svg.setPointerCapture(e.pointerId);
      return;
    }
    const measuring = App.store.ui.tool === 'measure';
    const measureMarker = t.closest('[data-measure-index]');
    if (measureMarker && App.store.ui.mode === 'plan' && !App.store.ui.mA && (layoutSelect() || measuring) && !multiActive()){
      const index = Number(measureMarker.dataset.measureIndex), original = App.store.state.measures[index];
      if (original){
        const end = t.closest('[data-measure-end]')?.dataset.measureEnd;
        select({kind:'measure',id:index});
        drag = {kind:'measureEdit',index,original,end,start:p,sx:e.clientX,sy:e.clientY,before:App.store.snap(),moved:false};
        App.core.svg.setPointerCapture(e.pointerId);
        return;
      }
    }
    if (measuring){
      const q = snapPoint(p, e.shiftKey);
      if (!App.store.ui.mA){ App.store.ui.mA = q; App.store.ui.mCur = q; drag = {kind:'measure', sx:e.clientX, sy:e.clientY, moved:false}; App.core.svg.setPointerCapture(e.pointerId); }
      else { const a = App.store.ui.mA; App.store.ui.mA = null; App.store.ui.mCur = null; if (Math.hypot(q.x-a.x, q.y-a.y) > 20) App.store.mutate(() => App.store.state.measures.push({a, b:q})); }
      App.draw2d.renderMeasure(); return;
    }
    const h = handle;
    if (layoutSelect() && hit && (multiActive() || e.shiftKey)){
      const id = hit.dataset.fid, item = App.store.getF(id);
      if (!groupableItem(item)){
        App.core.toast(App.core.tr('多选移动仅适用于可移动的家具', 'Multi-select moves standard movable furniture'));
      } else if (e.shiftKey || !groupedItems().some(member => member.id === id)){
        toggleGroupedItem(id);
      } else {
        drag = {kind:'groupMove',tapId:id,origins:groupOrigins(),revision:App.store.revision,
          start:p,sx:e.clientX,sy:e.clientY,before:App.store.snap(),moved:false};
        App.core.svg.setPointerCapture(e.pointerId);
      }
      return;
    }
    if (h && App.store.ui.sel?.kind === 'furn'){
      drag = {kind:h.dataset.handle, id:App.store.ui.sel.id, sx:e.clientX, sy:e.clientY, start:p, before:App.store.snap(), moved:false};
    } else if (App.store.ui.tool === 'demolish' && t.closest('[data-wall]')){
      toggleWall(t.closest('[data-wall]').dataset.wall); return;
    } else if (App.store.ui.tool === 'select' && t.closest('[data-window-id]')){
      select({kind:'window',id:t.closest('[data-window-id]').dataset.windowId});
      return;
    } else if (App.store.ui.tool === 'select' && t.closest('[data-fid]')){
      const hits = App.furniturePlacementUI.rememberHits(e.clientX,e.clientY);
      const selected = App.store.ui.sel?.kind === 'furn' && App.store.ui.sel.id;
      const f = App.store.getF(hits.includes(selected) ? selected : t.closest('[data-fid]').dataset.fid);
      select({kind:'furn', id:f.id});
      // A tap selects the visible object. A drag can move the underlying item
      // explicitly selected from the overlap list at the same point.
      drag = {kind:'move', id:f.id, tapId:hits[0], sx:e.clientX, sy:e.clientY, ox:p.x-f.cx, oy:p.y-f.cy, before:App.store.snap(), moved:false};
    } else {
      const room = t.closest('[data-room]');
      drag = {kind:'pan', sx:e.clientX, sy:e.clientY, x0:App.store.view.x0, y0:App.store.view.y0, room:room && room.dataset.room, roomPoint:[p.x,p.y], moved:false};
    }
    if(drag?.id){
      const f=App.store.getF(drag.id);
      if(mounted(f))drag.original={...f,ceiling:{...f.ceiling}};
      else drag.revision=App.store.revision;
    }
    App.core.svg.setPointerCapture(e.pointerId);
  });

  App.core.svg.addEventListener('pointermove', e => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if (pinch){
      if (touches.size < 2) return;
      const {d, c} = pinchInfo(), ns = Math.max(.012, Math.min(2, pinch.s * d / pinch.d));
      App.store.view.s = ns; App.store.view.x0 = pinch.px - c[0]/ns; App.store.view.y0 = pinch.py - c[1]/ns; applyView();
      return;
    }
    const p = toMM(e);
    App.core.$('#cx').textContent = Math.round(p.x) + ' mm'; App.core.$('#cy').textContent = Math.round(p.y) + ' mm';
    if (!drag){
      if (App.ceilingEditor?.active()){ App.ceilingEditor.hover(p); return; }
      const room = e.target.closest && e.target.closest('[data-room]'), def = room && App.plan.roomDef(room.dataset.room);
      App.core.$('#hover').innerHTML = def ? `<b>${App.core.esc(App.core.roomName(def.id))}</b> ${App.geom.fmt(App.geom.roomArea(def))} m²` : '';
      if (App.store.ui.tool === 'measure' && App.store.ui.mA){ App.store.ui.mCur = snapPoint(p, e.shiftKey); App.draw2d.renderMeasure(); }
      if (App.store.ui.tool === 'dimension') App.dimensions.preview([p.x,p.y]);
      return;
    }
    const far = Math.hypot(e.clientX-drag.sx, e.clientY-drag.sy) >= App.core.TAP;
    if (drag.revision !== undefined && drag.revision !== App.store.revision){ endDrag(true); return; }
    if (drag.kind === 'ceiling'){ App.ceilingEditor.movePointer(drag,e,p,far); return; }
    if (drag.kind === 'mep'){ App.mepEditor.movePointer(drag,p,far); return; }
    if (drag.kind === 'measure'){
      if (far) drag.moved = true;
      App.store.ui.mCur = snapPoint(p, e.shiftKey); App.draw2d.renderMeasure(); return;
    }
    if (drag.kind === 'measureEdit' || drag.kind === 'groupMove'){
      if (!drag.moved && !far) return;
      const dx = Math.round((p.x-drag.start.x)/10)*10, dy = Math.round((p.y-drag.start.y)/10)*10;
      if (drag.kind === 'groupMove'){
        previewFurnitureEdit(drag,drag.origins.map(item => item.id),() => moveGroupFrom(drag.origins,dx,dy));
        return;
      } else if (App.store.state.measures[drag.index]){
        const next = measurePoints(drag.original,dx,dy,drag.end);
        if (Math.hypot(next.a.x-next.b.x,next.a.y-next.b.y) < 1) return;
        App.store.state.measures[drag.index] = {...drag.original,...next};
        App.draw2d.renderMeasure();
      }
      drag.moved = true;
      return;
    }
    if (drag.kind === 'dimension'){
      if (far) drag.moved = true;
      App.dimensions.preview([p.x,p.y]);
      return;
    }
    if (drag.kind === 'pan'){
      if (!drag.moved && !far) return;
      drag.moved = true; App.core.svg.classList.add('panning');
      App.store.view.x0 = drag.x0 - (e.clientX-drag.sx)/App.store.view.s; App.store.view.y0 = drag.y0 - (e.clientY-drag.sy)/App.store.view.s; applyView(); return;
    }
    const target = App.store.getF(drag.id); if (!target) return;
    if (!drag.moved && !far) return;             // 轻点家具不应让它抖动一下
    const f={...target};
    if (drag.kind === 'move'){
      if (drag.original){
        f.cx = p.x - drag.ox;
        f.cy = p.y - drag.oy;
      } else {
        [f.cx, f.cy] = snapMove(f, p.x-drag.ox, p.y-drag.oy);
      }
    } else if (drag.kind === 'rot'){
      let a = Math.atan2(p.y-f.cy, p.x-f.cx)*180/Math.PI + 90;
      f.rot = App.geom.norm(e.shiftKey ? a : Math.round(a/15)*15);
    } else if (drag.kind === 'size'){
      const a=f.rot*Math.PI/180, c=Math.cos(a), s=Math.sin(a);
      if(drag.original){
        const from=drag.original, dx=p.x-drag.start.x, dy=p.y-drag.start.y;
        const quantize=(initial,delta)=>Math.max(1,Math.min(30000,initial+Math.round(delta/10)*10));
        f.w=quantize(from.w,dx*c+dy*s);f.d=quantize(from.d,-dx*s+dy*c);
        const mx=(f.w-from.w)/2,my=(f.d-from.d)/2;
        f.cx=from.cx+mx*c-my*s;f.cy=from.cy+mx*s+my*c;
      }else{
        const dx=p.x-f.cx,dy=p.y-f.cy,lx=dx*c+dy*s,ly=-dx*s+dy*c;
        const ax=-f.w/2,ay=-f.d/2;
        const nw=Math.max(100,Math.round((lx-ax)/10)*10),nd=Math.max(100,Math.round((ly-ay)/10)*10);
        const mx=ax+nw/2,my=ay+nd/2;
        f.cx+=mx*c-my*s;f.cy+=mx*s+my*c;f.w=nw;f.d=nd;
      }
    }
    if(drag.original){
      const placed = App.ceilingFurniture.placeEdited(f, {snap:drag.kind === 'move'});
      drag.invalid = !placed;
      if(!placed)return;
      Object.assign(target,placed);
    } else {
      previewFurnitureEdit(drag,[target.id],() => {
        const candidate = App.store.getF(target.id);
        if (drag.kind === 'size') { candidate.w = f.w; candidate.d = f.d; }
        if (drag.kind === 'rot') App.placement.rotate(candidate,f.rot);
        else App.placement.move(candidate,f.cx,f.cy);
      });
      return;
    }
    drag.moved = true;
    App.draw2d.renderFurn(); App.draw2d.renderSel();
  });

  function onPointerEnd(e){
    touches.delete(e.pointerId);
    if (pinch){ if (touches.size < 2) pinch = null; return; }   // 双指结束后，剩下的手指不再触发操作
    endDrag(e.type === 'pointercancel');
  }
  App.core.svg.addEventListener('pointerup', onPointerEnd);
  App.core.svg.addEventListener('pointercancel', onPointerEnd);
  App.core.svg.addEventListener('pointerleave', () => { if (App.store.ui.tool === 'dimension') App.dimensions.preview(null); });
  // 阻止 iPad Safari 把双指手势当成整页缩放
  ['gesturestart','gesturechange','gestureend'].forEach(t => App.core.svg.addEventListener(t, e => e.preventDefault()));

  App.core.svg.addEventListener('wheel', e => {
    e.preventDefault();
    const r = App.core.svg.getBoundingClientRect();
    zoomAt(App.store.view.s*Math.exp(-e.deltaY*(e.ctrlKey ? .01 : .0015)), e.clientX-r.left, e.clientY-r.top);
  }, {passive:false});
  App.core.svg.addEventListener('dblclick', e => { if (App.store.ui.tool==='select' && !multiActive() && e.target.closest('[data-fid]')) rotateSel(90); });
  App.core.svg.addEventListener('contextmenu', e => { if (App.store.ui.tool==='measure'){ e.preventDefault(); App.store.ui.mA = null; App.draw2d.renderMeasure(); } });
  App.core.$('#gMeasure').addEventListener('keydown', e => {
    const line = e.target.closest('[data-measure-index]');
    if (!line || !['Enter',' '].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    select({kind:'measure',id:Number(line.dataset.measureIndex)});
  });


  /* ======================= 键盘 ======================= */
  document.addEventListener('keydown', e => {
    if (document.querySelector('#impWrap.on, #impView.on')) return;
    if (e.defaultPrevented || e.target.closest?.('input,select,textarea,[contenteditable],dialog[open]')) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (k === 't' && !mod && !e.altKey){ if (!e.repeat) App.io.toggleView(); return; }
    if (App.view3d?.walking()) return;
    if (k === 'escape' && App.furniturePlacementUI?.activePick()){
      e.preventDefault(); App.furniturePlacementUI.cancelPick(); App.panel.renderPanel(); return;
    }
    if (mod && k === 'z'){ e.preventDefault(); e.shiftKey ? App.store.redo() : App.store.undo(); return; }
    if (mod && k === 'y'){ e.preventDefault(); App.store.redo(); return; }
    if (App.mepEditor?.active() && App.mepEditor.key(e)) return;
    if (App.ceilingEditor?.active() && App.ceilingEditor.key(e)) return;
    const {mode, sel} = App.store.ui;
    if (!App.io.is3D() && mode !== 'plan' && sel?.kind === 'furn' &&
        !App.draw2d.furnitureSelectionVisible(App.store.getF(sel.id))) select(null);
    if (mod && k === 'd'){ e.preventDefault(); duplicateSel(); return; }
    if (mod) return;
    if (k === '[' || k === ']'){ App.panel.drawer(k === '[' ? 'lib' : 'panel'); return; }
    if (k === 'f' && e.shiftKey){ App.io.toggleFullscreen(); return; }
    if (App.io.is3D() && ['v','m','d','x','f','+','=','-'].includes(k)) return;
    if (['m','d','x'].includes(k) && (App.ceilingEditor?.active() || App.mepEditor?.active())) return;
    if (k === 'v') setTool('select');
    else if (k === 'm') setTool('measure');
    else if (k === 'd') setTool('dimension');
    else if (k === 'x') setTool('demolish');
    else if (k === 'f') fitView();
    else if (k === 'r') rotateSel(e.shiftKey ? -90 : 90);
    else if (k === 'delete' || k === 'backspace'){ e.preventDefault(); deleteSel(); }
    else if (k === 'escape'){
      // 室内视角优先退出：清除裁切、回到鸟瞰；其次才是测量 / 选择
      if (App.view3d?.roomViewing?.()) App.view3d.exitRoom();
      else if (App.store.ui.mA){ App.store.ui.mA = null; App.draw2d.renderMeasure(); }
      else if (multiActive()){ setMultiSelect(false); select(null); syncModeHint(); }
      else { App.dimensions.closeEditor(); if (App.store.ui.tool !== 'select') setTool('select'); select(null); }
    }
    else if (k.startsWith('arrow') && ['furn','furnGroup','measure'].includes(sel?.kind)){
      if (sel.kind !== 'furn' && (mode !== 'plan' || App.io.is3D())) return;
      const st = e.shiftKey ? 100 : 10, offsets = {arrowleft:[-st,0],arrowright:[st,0],arrowup:[0,-st],arrowdown:[0,st]};
      if (!offsets[k]) return;
      e.preventDefault();
      const [dx,dy] = offsets[k];
      if (sel.kind === 'furnGroup') nudgeGroup(dx,dy);
      else if (sel.kind === 'measure'){
        const measure = App.store.state.measures[sel.id];
        if (measure) updateMeasure(sel.id, measurePoints(measure,dx,dy));
      } else {
        const f = App.store.getF(sel.id);
        if (f) updateFurniture(f,{cx:f.cx+dx,cy:f.cy+dy});
      }
    }
    else if (k === '+' || k === '=') zoomCenter(1.25);
    else if (k === '-') zoomCenter(.8);
  });

  /* ======================= 家具库 ======================= */
  const library = App.core.$('#lib'), librarySearch = App.core.$('#libSearch');
  const categoryMenu = App.core.$('#libCategoryMenu'), groupMenu = App.core.$('#libGroupMenu');
  const categoryCurrent = App.core.$('#libCategoryCurrent'), groupCurrent = App.core.$('#libGroupCurrent');
  const sources = App.core.$('#libSources'), categories = App.core.$('#libCategories'), groups = App.core.$('#libGroups');
  const libraryCards = App.core.$('#libItems');
  const modelType = App.core.$('#libModelType'), openProvider = App.core.$('#libOpenProvider');
  const libraryPageSize = 48;
  let librarySource = 'default', libraryCategory = 'all', libraryGroup = '', libraryEntries = [], libraryPage = 0;

  const allCategories = {id:'all',name:'全部',en:'All categories',groups:[]};
  const decorCategory = {id:'decor',name:'摆件',en:'Tabletop accessories',groups:[]};
  const otherCategory = {id:'other',name:'其他模型',en:'Other models',groups:[]};
  const otherGroup = {id:'other',name:'其他',en:'Other'};
  const decorPlacement = {category:decorCategory,group:otherGroup};
  const furnitureCategories = [allCategories, ...App.geom.FURNITURE_CATALOG, decorCategory, otherCategory];
  const openProviders = App.openFurnitureModels?.category.groups || [];
  const sourceFilters = [
    ['all','全部来源','All sources'], ['default','默认模型','Default models'],
    ['open-models','开源模型','Open models'], ['my-assets','我的素材','My assets'],
  ];
  const nativeGroups = new Map();
  const defaultLibrary = App.geom.FURNITURE_CATALOG.flatMap(category => category.groups.flatMap(group =>
    group.items.map(entry => {
      const [type] = entry;
      const groups = nativeGroups.get(type) || [];
      if (!groups.some(placement => placement.group === group)) groups.push({category,group});
      nativeGroups.set(type,groups);
      const detail = App.geom.catalogItemDetails(entry);
      const placements = [{category,group}];
      if (App.surfaceRules.classify(detail).mode === 'prop') placements.push(decorPlacement);
      return {entry,detail,placements};
    })
  ));
  const openCategories = new Map([
    ['卧室','bedroom'], ['客厅','living'], ['餐厅','dining'], ['餐具','dining'], ['厨房','kitchen'],
    ['食物与厨具','kitchen'], ['卫浴','bath'], ['卫浴用品','bath'], ['家电','appliances'],
    ['电子与家电','appliances'], ['冰箱','appliances'], ['烤箱','appliances'], ['灯具','ceiling'],
    ['顶装灯具','ceiling'], ['台灯','study'], ['书房办公','study'], ['办公文具','study'],
    ['收纳','entry'], ['容器与收纳','entry'], ['置物架','entry'], ['橱柜','kitchen'], ['吊柜','kitchen'],
    ['餐边柜','dining'],
  ]);
  function modelPlacements(detail, model){
    const {type} = detail;
    const categoryId = openCategories.get(model?.category);
    const typePlacements = nativeGroups.get(type) || [];
    // These two fallback types are shared by several rooms in the default catalog.
    const primaryRoom = type === 'cabinet' ? 'entry' : type === 'armchair' ? 'living' : null;
    const placements = primaryRoom ? typePlacements.filter(({category}) => category.id === (categoryId || primaryRoom)) : [...typePlacements];
    if (categoryId && !placements.some(placement => placement.category.id === categoryId)){
      const category = furnitureCategories.find(item => item.id === categoryId);
      placements.push({category,group:otherGroup});
    }
    if (App.surfaceRules.classify(detail).mode === 'prop') placements.push(decorPlacement);
    return placements.length ? placements : [{category:otherCategory,group:otherGroup}];
  }
  const openLibrary = openProviders.flatMap(provider => provider.items.map(entry => {
    const detail = App.geom.catalogItemDetails(entry);
    const model = App.openFurnitureModels.get(detail.modelId);
    return {entry,detail,model,provider,placements:modelPlacements(detail,model)};
  }));

  const libraryMenus = [categoryMenu, groupMenu].filter(Boolean);
  const LIB_MENUS_KEY = 'huxing-lib-menus';
  try {
    const open = JSON.parse(localStorage.getItem(LIB_MENUS_KEY));
    for (const menu of libraryMenus) if (open?.[menu.id] === false) menu.open = false;
  } catch(e) {}
  for (const menu of libraryMenus) menu.addEventListener('toggle', () => {
    try {
      const open = Object.fromEntries(libraryMenus.map(item => [item.id, item.open]));
      localStorage.setItem(LIB_MENUS_KEY, JSON.stringify(open));
    } catch(e) {}
  });

  const libraryShape = details => App.draw2d.furnitureShape(details);

  function libraryFilter(kind, id, name, selected){
    return `<button type="button" class="btn${selected ? ' on' : ''}" data-lib-${kind}="${App.core.esc(id)}" aria-controls="libItems" aria-pressed="${selected}">${App.core.esc(name)}</button>`;
  }

  function buildLib(){
    const { $, esc, nm, tr } = App.core;
    const assets = App.customFurniture?.list?.() || [];
    const category = furnitureCategories.find(item => item.id === libraryCategory);
    const browsingDecor = category === decorCategory;
    const query = librarySearch.value.normalize('NFKC').toLowerCase().match(/\S+/gu) || [];
    const active = document.activeElement?.dataset;
    const browsingModels = librarySource === 'open-models';
    const providerId = openProvider.value;
    openProvider.parentElement.hidden = !browsingModels;
    openProvider.innerHTML = `<option value="">${tr('全部开源项目','All open-source projects')}</option>` + openProviders.map(provider =>
      `<option value="${esc(provider.id)}">${esc(provider.name)}</option>`).join('');
    if (openProviders.some(provider => provider.id === providerId)) openProvider.value = providerId;
    const catalog = [];
    if (librarySource === 'all' || librarySource === 'default') catalog.push(...defaultLibrary);
    if (librarySource === 'all' || browsingModels) catalog.push(...openLibrary.filter(item => !browsingModels ||
      !openProvider.value || item.provider.id === openProvider.value));
    if (librarySource === 'all' || librarySource === 'my-assets') catalog.push(...assets.map(entry => ({
      entry,detail:entry,model:App.openFurnitureModels?.get(entry.modelId),placements:modelPlacements(entry),
    })));
    const categoryGroups = [...category.groups];
    if (categoryGroups.length && (libraryGroup === otherGroup.id || catalog.some(item => !item.model?.opening &&
        item.placements.some(placement => placement.category === category && placement.group === otherGroup)))) categoryGroups.push(otherGroup);
    const selectedGroup = categoryGroups.find(group => group.id === libraryGroup);

    librarySearch.placeholder = librarySource === 'all' ? tr('搜索全部家具','Search all furniture') : tr('搜索当前来源','Search this source');
    librarySearch.setAttribute('aria-label', librarySearch.placeholder);
    categories.setAttribute('aria-label', tr('家具大类', 'Furniture categories'));
    groups.setAttribute('aria-label', tr('家具子类', 'Furniture subcategories'));
    if (categoryCurrent) categoryCurrent.textContent = query.length && !browsingDecor ? '' : tr(category.name, category.en);
    if (groupCurrent) groupCurrent.textContent = selectedGroup ? tr(selectedGroup.name, selectedGroup.en) : tr('全部', 'All');
    sources.innerHTML = sourceFilters.map(([id,name,en]) => libraryFilter('source',id,tr(name,en),id === librarySource)).join('');
    categories.innerHTML = furnitureCategories.filter(item => item !== otherCategory || librarySource !== 'default' || category === otherCategory).map(item =>
      libraryFilter('category', item.id, tr(item.name, item.en), (!query.length || browsingDecor) && item.id === libraryCategory)).join('');
    // Whether subcategories apply is separate from whether the user prefers to see their panel.
    const hideGroups = query.length > 0 || categoryGroups.length <= 1;
    if (groupMenu) groupMenu.hidden = hideGroups;
    else groups.hidden = hideGroups;
    groups.innerHTML = hideGroups ? '' : libraryFilter('group', '', tr('全部', 'All'), !libraryGroup) +
      categoryGroups.map(group => libraryFilter('group', group.id, tr(group.name, group.en), group.id === libraryGroup)).join('');

    const types = new Map();
    const matchesFilter = [];
    const matchingOpenings = [];
    for (const {entry,detail,model,provider,placements} of catalog){
      if ((!query.length || browsingDecor) && category !== allCategories && !placements.some(placement => placement.category === category &&
          (!selectedGroup || placement.group === selectedGroup))) continue;
      const rawTypeLabel = model?.typeLabel || model?.category;
      const typeLabel = globalThis.InteriorFurnitureCatalog.typeNames[detail.type] || App.openFurnitureModels?.localizedType(rawTypeLabel) || detail.type;
      const name = Array.isArray(entry) ? tr(detail.name, detail.en || nm(detail.name)) : detail.name;
      const {mode,canRest,canSupport} = App.surfaceRules.classify(detail);
      const placementLabel = canRest || canSupport ? App.surfaceRules.label(mode) : '';
      if (query.length){
        const labels = placements.flatMap(({category,group}) => [category.name,category.en,group.name,group.en]);
        const matches = [detail.name, detail.en, name, detail.type, ...labels, placementLabel, provider?.name, model?.category, typeLabel, rawTypeLabel, model?.id]
          .join(' ').normalize('NFKC').toLowerCase();
        if (!query.every(word => matches.includes(word))) continue;
      }
      if (model?.opening){
        if (query.length) matchingOpenings.push(model.id);
        continue;
      }
      if (browsingModels){
        const displayType = types.get(typeLabel) || {count:0, en:rawTypeLabel || nm(typeLabel)};
        displayType.count++;
        types.set(typeLabel,displayType);
      }
      matchesFilter.push({entry, detail, name, model, typeLabel, placementLabel, mode, canRest});
    }
    const selectedType = !query.length && types.has(modelType?.value) ? modelType.value : '';
    if (modelType){
      modelType.parentElement.hidden = !browsingModels || query.length > 0 || types.size <= 1;
      const options = [...types].sort(([a],[b]) => a.localeCompare(b, 'zh-Hans'));
      modelType.innerHTML = `<option value="">${tr('所有模型类型','All model types')}</option>` +
        options.map(([type,{count,en}]) => `<option value="${esc(type)}">${esc(tr(type,en))} (${count})</option>`).join('');
      modelType.value = selectedType;
    }
    const entries = selectedType ? matchesFilter.filter(entry => entry.typeLabel === selectedType) : matchesFilter;
    const pages = Math.ceil(entries.length / libraryPageSize);
    libraryPage = Math.max(0, Math.min(libraryPage, pages - 1));
    libraryEntries = entries.slice(libraryPage * libraryPageSize, (libraryPage + 1) * libraryPageSize);
    const description = $('#libStatus');
    const wallLibraryLink = $('#wallLibraryLink');
    if (wallLibraryLink){
      wallLibraryLink.hidden = !(browsingModels && !query.length && category === allCategories) && !matchingOpenings.length;
      wallLibraryLink.dataset.modelId = matchingOpenings.length === 1 ? matchingOpenings[0] : '';
    }
    description.textContent = query.length ? tr(`搜索结果 · ${entries.length} 件`, `Search results · ${entries.length}`)
      : browsingModels ? tr(`${entries.length} 件 · 尺寸为模型参考值`, `${entries.length} items · Reference dimensions`)
      : browsingDecor ? tr(`${entries.length} 件`, `${entries.length} items`) : '';
    const libraryHint = $('#libHint');
    libraryHint.hidden = !libraryEntries.length;
    libraryHint.textContent = browsingDecor
      ? tr('选中桌台后点击摆件，也可以把摆件拖到台面。','Select a table before adding an item, or drag the item onto its surface.')
      : tr('点击添加，或拖到平面图中摆放。','Click to add, or drag to a position on the plan.');
    if (libraryEntries.length){
      const hint = esc(tr('点击添加，或拖到平面图中摆放', 'Click to add, or drag to a position on the plan'));
      const mountHint = esc(tr('点击安装到顶面，或拖动指定位置','Click to mount to the ceiling, or drag to a position'));
      const tabletopHint = esc(tr('点击添加，或拖到台面上叠放','Click to add, or drag onto a support surface'));
      const bayHint = esc(tr('点击添加，或拖到飘窗台上','Click to add, or drag onto a bay sill'));
      const nav = pages > 1 ? `<nav class="lib-page" aria-label="${tr('模型结果分页','Model result pages')}">
        <button type="button" class="btn" data-lib-page="-1" ${libraryPage === 0 ? 'disabled' : ''}>${tr('上一页','Previous')}</button>
        <span aria-live="polite">${libraryPage + 1} / ${pages}</span>
        <button type="button" class="btn" data-lib-page="1" ${libraryPage === pages - 1 ? 'disabled' : ''}>${tr('下一页','Next')}</button></nav>` : '';
      libraryCards.innerHTML = `${nav}<div class="lib-grid">${libraryEntries.map(({detail, name, model, placementLabel, mode, canRest}, i) => {
        const {w,d} = detail, pad = Math.max(w,d)*.08;
        const modelKey = model ? ` data-model-id="${esc(model.id)}"` : '';
        const size = model ? `${w}×${d}×${model.h} mm` : `${w}×${d} mm`;
        const symbol = mounted(detail) ? App.ceilingEditor.toolThumbnail(detail.type)
          : `<svg viewBox="${-w/2-pad} ${-d/2-pad} ${w+2*pad} ${d+2*pad}" aria-hidden="true">${libraryShape(detail)}</svg>`;
        const art = model?.previewUrl ? `<span class="lib-model-preview">${symbol}<img src="${esc(model.previewUrl)}" alt="" loading="lazy" decoding="async" draggable="false"></span>` : symbol;
        const placementHint = mode === 'bay' ? bayHint : canRest ? tabletopHint : hint;
        return `<button class="item" type="button" data-key="${i}"${modelKey} title="${mounted(detail) ? mountHint : placementHint}">
          ${art}
          <b>${esc(name)}</b><small>${size}</small>${model ? `<small>${esc(model.source)} · ${mounted(detail) ? tr('顶面安装','Ceiling mount') : tr('参考尺寸','Reference size')}</small>` : ''}
          ${placementLabel ? `<small>${esc(placementLabel)}</small>` : ''}</button>`;
      }).join('')}</div>`;
    } else {
      const emptyAssets = !query.length && librarySource === 'my-assets' && !assets.length;
      const message = emptyAssets ? tr('还没有保存的素材。', 'No saved assets yet.') : tr('没有找到家具。', 'No matching furniture.');
      const create = emptyAssets && App.core.PUBLIC_ACCESS !== 'guest' && App.assistant.startFurnitureCreation
        ? `<button class="btn chip" id="libCreateAsset" type="button">${tr('在助手创建', 'Create with Assistant')}</button>` : '';
      libraryCards.innerHTML = `<div class="lib-empty"><p>${message}</p>${create}</div>`;
    }
    if (active?.libSource !== undefined) sources.querySelector(`[data-lib-source="${CSS.escape(active.libSource)}"]`)?.focus({preventScroll:true});
    if (active?.libCategory !== undefined) categories.querySelector(`[data-lib-category="${CSS.escape(active.libCategory)}"]`)?.focus({preventScroll:true});
    if (active?.libGroup !== undefined) groups.querySelector(`[data-lib-group="${CSS.escape(active.libGroup)}"]`)?.focus({preventScroll:true});
  }

  function openCeilingLibrary(){
    librarySource='default';libraryCategory='ceiling';libraryGroup='';librarySearch.value='';libraryPage=0;
    buildLib();App.panel.drawer('lib',true);
    library.scrollIntoView({block:'start'});
    const focus = categoryMenu?.open === false ? App.core.$('#libCategoryToggle') : categories.querySelector('[data-lib-category="ceiling"]');
    focus?.focus({preventScroll:true});
  }
  function resetLibraryPage(){ libraryPage = 0; buildLib(); }
  libraryCards.addEventListener('load', event => event.target.closest?.('.lib-model-preview')?.classList.add('ready'),true);
  librarySearch.addEventListener('input', resetLibraryPage);
  modelType?.addEventListener('change', resetLibraryPage);
  openProvider.addEventListener('change', resetLibraryPage);
  library.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.libSource !== undefined){
      librarySource = button.dataset.libSource;
      resetLibraryPage();
    } else if (button.dataset.libCategory !== undefined){
      libraryCategory = button.dataset.libCategory;
      if (libraryCategory === decorCategory.id && librarySource === 'default' &&
          !defaultLibrary.some(item => item.placements.includes(decorPlacement))) librarySource = 'all';
      libraryGroup = ''; librarySearch.value = '';
      if (modelType) modelType.value = '';
      resetLibraryPage();
    } else if (button.dataset.libGroup !== undefined){
      libraryGroup = button.dataset.libGroup;
      resetLibraryPage();
    } else if (button.dataset.libPage !== undefined){
      libraryPage += Number(button.dataset.libPage);
      buildLib();
      const target = libraryCards.querySelector(`[data-lib-page="${button.dataset.libPage}"]:enabled`)
        || libraryCards.querySelector('[data-lib-page]:enabled');
      target?.focus({preventScroll:true});
    } else if (button.id === 'libCreateAsset') {
      App.assistant.startFurnitureCreation?.();
    } else if (button.id === 'wallLibraryLink') {
      void App.wallDesign?.activate(button.dataset.modelId);
    } else if (e.detail === 0 && button.dataset.key !== undefined) {
      // 指针轻点已在 pointerup 放置，保留按钮的键盘和辅助技术激活。
      placeLibraryAsset(libraryEntries[Number(button.dataset.key)]?.entry);
    }
  });

  // 家具库拖放：用 pointer 事件实现（iPad 上 HTML5 拖放不可靠）。
  // 列表设置了 touch-action:pan-y，竖向滑动交给浏览器滚动（会触发 pointercancel），横向拖动才开始拖放。
  let libDrag = null;
  library.addEventListener('pointerdown', e => {
    const el = e.target.closest('.item[data-key]');
    if (!el || e.button || libDrag) return;
    const item = libraryEntries[Number(el.dataset.key)];
    if (item) libDrag = {el, entry:item.entry, detail:item.detail, id:e.pointerId, sx:e.clientX, sy:e.clientY, ghost:null};
  });
  // 屏幕坐标 → 户型坐标（mm）。室内视角读实际安装面，鸟瞰取地面投影。
  function dropPoint(x, y, item, detectSurface=false){
    const r = App.core.$('#stage').getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
    if (document.elementFromPoint(x, y)?.closest('aside.open,#fab,#walkOverlay,#joy,#walkExit')) return null;
    const canRest = detectSurface && App.surfaceRules.classify(item).canRest;
    if (App.io.is3D()){
      const surface=mounted(item) && App.view3d?.ceilingAt?.(x,y);
      const tabletop=canRest && App.view3d?.surfaceAt?.(x,y);
      return surface || tabletop || App.view3d?.groundAt(x,y) || null;
    }
    const p = toMM({clientX:x, clientY:y});
    const result = {x:p.x, y:p.y, s:App.store.view.s};
    if (canRest && App.store.ui.layers.furn){
      result.host = App.placement.surfaceAt([p.x,p.y]);
    }
    return result;
  }
  addEventListener('pointermove', e => {
    if (!libDrag || e.pointerId !== libDrag.id) return;
    const {detail} = libDrag, {w,d} = detail;
    if (!libDrag.ghost){
      if (Math.hypot(e.clientX-libDrag.sx, e.clientY-libDrag.sy) < App.core.TAP) return;
      const g = libDrag.ghost = document.createElement('div'); g.id = 'ghost';
      g.innerHTML = `<svg viewBox="${-w/2} ${-d/2} ${w} ${d}">${libraryShape(detail)}</svg>`;
      document.body.appendChild(g); libDrag.el.classList.add('dragging');
    }
    // 幽灵图按落点处的比例显示真实大小（3D 中近大远小）
    const g = libDrag.ghost, s = Math.max(dropPoint(e.clientX, e.clientY, detail)?.s || (App.io.is3D() ? .05 : App.store.view.s), .02);
    Object.assign(g.style, {width:Math.max(28, w*s)+'px', height:Math.max(20, d*s)+'px', left:e.clientX+'px', top:e.clientY+'px'});
    const lib = App.core.$('aside.lib');
    if (App.core.narrow() && lib.classList.contains('open') && e.clientX > lib.getBoundingClientRect().right) App.panel.drawer(null);   // 拖出抽屉后自动收起
  });
  function endLibDrag(e, ok){
    if (!libDrag || e.pointerId !== libDrag.id) return;
    const d = libDrag; libDrag = null;
    d.el.classList.remove('dragging');
    if (d.ghost){
      d.ghost.remove();
      if (!ok) return;
      const p = dropPoint(e.clientX, e.clientY, d.detail, true);
      if (p) addItem(d.entry, p.x, p.y, {surface:p});
      else if(mounted(d.detail))placementHint();
      else if (App.io.is3D() && e.clientX > App.core.$('#stage').getBoundingClientRect().left) App.core.toast(App.core.tr('请拖到地面上', 'Drop it on the floor'));
      return;
    }
    if (ok) placeLibraryAsset(d.entry);
  }
  function placeLibraryAsset(entry){
    if (!entry) return null;
    // 轻点：放到选中房间中心，否则放到画面中心（3D 取屏幕中心对应的地面位置）
    const detail=App.geom.catalogItemDetails(entry),isMounted=mounted(detail),sel=App.store.ui.sel;
    const selectedRoom=sel?.kind==='room'?sel.id:null;
    const selectedItem=sel?.kind==='furn' ? App.store.getF(sel.id) : null;
    const host=selectedItem
      ? (App.placement.isSurface(selectedItem) ? selectedItem : supportFor(selectedItem))
      : App.plan.roomDef(selectedRoom);
    const placement = App.surfaceRules.classify(detail);
    if (placement.canRest && App.placement.isSurface(host) && (placement.mode !== 'bay' || host.poly)){
      const added = addItem(entry,host.cx ?? 0,host.cy ?? 0,{surface:{host,centered:true}});
      if (added) App.panel.closeDrawers();
      return added;
    }
    const roomId=isMounted?(App.ceilingEditor?.context()?.roomId || (App.io.is3D()&&App.view3d?.roomId?.()) || selectedRoom):selectedRoom;
    const def=roomId && App.plan.roomDef(roomId);
    let p=null;
    if(def){
      if(isMounted){
        const spans=App.dimensionGeometry.roomSpans(def);
        if(spans)p={x:spans.y[0].across,y:spans.x[0].across,roomId};
      }else{
        const bounds=App.geom.bbox(def.poly);
        p={x:(bounds[0]+bounds[2])/2,y:(bounds[1]+bounds[3])/2};
      }
    }else if(App.io.is3D()){
      const r=App.core.$('#stage').getBoundingClientRect();
      p=dropPoint(r.left+r.width/2,r.top+r.height/2,detail);
    }
    if(!p)p={x:App.store.view.x0+App.core.svg.clientWidth/2/App.store.view.s,y:App.store.view.y0+App.core.svg.clientHeight/2/App.store.view.s};
    // A whole-home view can be centred over a stairwell or between rooms.
    if(isMounted&&!def&&!p.roomId&&!App.store.ROOMS.some(r=>!r.bay&&!r.outdoor&&App.ceilingModel.pointIn(r.poly,[p.x,p.y]))){
      const indoor=App.store.ROOMS.filter(r=>!r.outdoor&&!r.bay).map(r=>({id:r.id,span:App.dimensionGeometry.roomSpans(r)})).filter(t=>t.span)
        .map(({id,span})=>({x:span.y[0].across,y:span.x[0].across,roomId:id}));
      const nearest=indoor.sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y))[0];
      if(nearest)p=nearest;
    }
    const added = addItem(entry, p.x, p.y, {automatic:true, room:def, surface:p});
    if (added) App.panel.closeDrawers();
    return added;
  }
  addEventListener('pointerup', e => endLibDrag(e, true));
  addEventListener('pointercancel', e => endLibDrag(e, false));

  Object.assign(App.interact, {
    select, updateFurniture, rotateSel, deleteSel, duplicateSel, pushOut, furnitureWarnings, toggleWall, setTool, syncModeHint, applyView,
    fitView, zoomCenter, setRatio, snapMove, snapPoint, buildLib, openCeilingLibrary, placeLibraryAsset, mountCeilingModel, planPointAt,
    groupedItems, groupableItem, layoutSelect, layoutCollisions, multiActive, setMultiSelect, syncMultiSelect, toggleGroupedItem, nudgeGroup, updateMeasure,
    furniturePairCollides, furnitureConflict, furnitureSupportProblem, reportFurnitureConflict, applyFurnitureEdit,
  });
})();
