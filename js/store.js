/* 当前方案、状态、存储与撤销历史。
 * 依赖 App.core、App.plan、App.geom、App.draw2d。
 */
(() => {
  'use strict';
  const App = globalThis.App;

  const PLAN_KEY = 'interior-plan-v1' + App.core.projectScope;
  const STATE_KEY = 'interior-state-v1' + App.core.projectScope;
  const RENDERS_KEY = 'interior-renders-v1' + App.core.projectScope;   // 读取旧版单独保存的效果图记录。
  let PLAN = null;
  let WALLS = [], WINS = [], DOORS = [], SLIDES = [], ROOMS = [], MATS = {};
  let BOUNDS = App.plan.FALLBACK_PLAN.bounds;
  let planRev = 0;                     // 每次换方案 +1：3D 用它判断顶层几何要不要重建
  let stateRev = 0;
  let sceneRev = 0;                    // 只在场景（机位与路线以外）变化时 +1，试搭预览据此判断是否过期
  // PLAN 各字段同步成模块级别名；planRev 变化会让 3D 顶层重建
  function installPlan(plan){
    PLAN = plan; planRev++;
    ui.ceilingPreview = null;
    ui.mepPreview = null;
    ui.appearancePreview = null;
    ui.furniturePreview = null;
    WALLS = plan.walls.map(w => {
      if (Array.isArray(w)) return w;
      const curve = App.geom.curvedSpan(w);
      return [...App.geom.curveBounds(curve), w.kind, w.height, curve];
    });
    WINS = plan.wins.map(w => {
      if (Array.isArray(w)) return w;
      const curve = App.geom.curvedSpan(w);
      return [...App.geom.curveBounds(curve), curve];
    });
    DOORS = plan.doors; SLIDES = plan.slides;
    ROOMS = plan.rooms.map(r => r.arcs?.length ? {...r, vertices:r.poly, poly:App.geom.roomOutline(r)} : r);
    MATS = plan.materials; BOUNDS = plan.bounds;
    App.windowHeight.syncBaySills(plan);
    App.geom.clearMaterialPatterns();
  }

  function readStoredPlan(){
    try {
      const raw = localStorage.getItem(PLAN_KEY);
      if (!raw) return null;
      const res = App.plan.sanitizePlan(JSON.parse(raw));
      return res.ok ? res.plan : null;
    } catch(e){ return null; }
  }

  function readSceneCache(){
    try {
      const raw = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
      const {projectCache, ...state} = raw || {};
      if (projectCache?.version !== 1 || typeof projectCache.sceneKey !== 'string' ||
          !Number.isFinite(projectCache.updatedAt) || !Array.isArray(state.furniture)) return null;
      const result = App.plan.sanitizePlan(projectCache.plan);
      return result.ok ? {...projectCache, state, plan:result.plan} : null;
    } catch(e){ return null; }
  }

  const initialSceneCache = readSceneCache();
  let hasSceneCache = Boolean(initialSceneCache);


  // 房间的当前状态（名称 / 地面），缺失时按 Plan 补上
  function roomState(id){
    const def = App.plan.roomDef(id);
    let st = state.rooms[id];
    if (!st || typeof st !== 'object') st = state.rooms[id] = {name: def ? def.name : String(id), mat: App.plan.matKey(def && def.mat)};
    if (!MATS[st.mat]) st.mat = App.plan.matKey(def && def.mat);
    return st;
  }
  // 换方案后按新 ROOMS 重建 state.rooms：房间名与地面尽量沿用，消失的房间丢弃
  function reconcileRooms(old){
    const src = old && typeof old === 'object' ? old : {}, out = {};
    ROOMS.forEach(r => {
      const o = src[r.id] || {};
      out[r.id] = {name:String(o.name || r.name), mat:App.plan.matKey(o.mat || r.mat),
        ...(o.nameCustomized === true ? {nameCustomized:true} : {})};
    });
    return out;
  }
  function defaultState(){
    return {furniture:[], rooms:reconcileRooms({}), demolished:[], measures:[], dimensionMarks:[], walk:{recent:[], views:[]}};
  }
  function normalizeWalk(walk){
    const pose = item => {
      if (!item || ![item.x, item.y, item.height, item.yaw, item.pitch].every(Number.isFinite) ||
          Math.max(Math.abs(item.x), Math.abs(item.y)) > 1e8 || item.height < .3 || item.height > 3 ||
          Math.abs(item.yaw) > Math.PI + .001 || Math.abs(item.pitch) > Math.PI/2 + .001) return null;
      const {x, y, height, yaw, pitch} = item;
      const roomId = typeof item.roomId === 'string' && item.roomId ? item.roomId.slice(0, 120) : null;
      return {x, y, height, yaw, pitch, roomId};
    };
    const recent = [], views = [], scopes = new Set(), ids = new Set();
    for (const item of (Array.isArray(walk?.recent) ? walk.recent : []).slice(0, 30)){
      const point = pose(item);
      if (!point || scopes.has(point.roomId)) continue;
      scopes.add(point.roomId); recent.push(point);
    }
    for (const item of (Array.isArray(walk?.views) ? walk.views : []).slice(0, 30)){
      const point = pose(item?.pose);
      const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 60) : '';
      const id = typeof item?.id === 'string' ? item.id.slice(0,120) : '';
      if (!point || !name || !id || ids.has(id)) continue;
      const view = {id, name, pose:point};
      if (Number.isFinite(item.scene?.hour) && typeof item.scene.night === 'boolean' && typeof item.scene.furn === 'boolean'){
        view.scene = {hour:Math.max(7, Math.min(18, item.scene.hour)), night:item.scene.night, furn:item.scene.furn};
      }
      ids.add(id); views.push(view);
    }
    return {recent, views};
  }
  function readRenders(){
    try {
      const list = JSON.parse(localStorage.getItem(RENDERS_KEY) || '[]');
      return Array.isArray(list) ? list.filter(r => r && typeof r.url === 'string') : [];
    } catch(e){ return []; }
  }
  function fixState(s){
    s = (s && typeof s === 'object') ? s : {};
    const ceiling = App.ceilingModel.normalize(s.ceiling, PLAN.rooms);
    const savedFurniture = Array.isArray(s.furniture) ? s.furniture : [];
    const furniture = App.furnitureHeight.migrateLegacyTVStands(savedFurniture).map(App.geom.normalizeFurn).filter(Boolean);
    Object.assign(s, App.ceilingFurniture.split(ceiling,furniture));
    s.furniture = s.furniture.map(item=>App.ceilingFurniture.place(item,s.ceiling,ROOMS) || item);
    s.rooms = reconcileRooms(s.rooms);
    s.demolished = (Array.isArray(s.demolished) ? s.demolished : []).map(String).filter(App.plan.validWallId);
    App.placement.resolveAll(s);
    s.furniture = App.furnitureHeight.migrateLegacyTVStands(s.furniture);
    s.measures = (Array.isArray(s.measures) ? s.measures : []).filter(m => m && m.a && m.b && [m.a.x, m.a.y, m.b.x, m.b.y].every(Number.isFinite));
    s.dimensionMarks = App.dimensions.normalizeMarks(s.dimensionMarks);
    normalizeAppearance(s);
    // 机位与路线进入撤销；旧 walk.views 在这里迁成机位一次。
    App.cameraModel.adopt(s);
    s.walk = normalizeWalk(s.walk);
    s.renders = (Array.isArray(s.renders) ? s.renders : readRenders()).filter(r => r && typeof r.url === 'string').slice(-30);
    s.mep = App.mepModel.normalize(s.mep, PLAN, s);
    return s;
  }
  function load(){
    try {
      const {projectCache, ...legacy} = JSON.parse(localStorage.getItem(STATE_KEY) || 'null') || {};
      if (!projectCache && Array.isArray(legacy.furniture)) return fixState(legacy);
    } catch(e) {}
    return null;
  }

  /* ======================= 状态 / 历史 / 存储 ======================= */
  let state;
  const ui = {tool:'select', sel:null, mA:null, mCur:null,
    layers:{dims:true, labels:true, furn:true, grid:false, bearing:false, wallSnap:true}, ceilingPreview:null, mepPreview:null, appearancePreview:null, furniturePreview:null};
  const view = {x0:0, y0:0, s:.06};
  const undoStack = [], redoStack = [];
  let onProjectSave = () => {};

  // 写入一个带方案身份的本地缓存，避免旧项目指针和新方案状态拼在一起。
  function save(){
    try {
      const building = App.duplex?.current();
      localStorage.setItem(STATE_KEY, JSON.stringify({...state,
        projectCache:{version:1, sceneKey:App.projects?.cacheSceneKey || '', updatedAt:Date.now(), plan:PLAN,
          ...(building ? {building} : {})}}));
      hasSceneCache = true;
      // Retain the plan-only key for older editor pages, not for cross-scheme recovery.
      localStorage.setItem(PLAN_KEY, JSON.stringify(PLAN));
    } catch(e){ /* IndexedDB is the project store. Its write result controls the save status. */ }
    onProjectSave();
  }
  const snap = () => JSON.stringify({plan: PLAN, state: {...state, renders: undefined, walk: undefined}});
  // 两份快照（已解析）只差机位与路线时为 true：存机位、改路线输出不改场景，
  // 不应清掉未应用的试搭预览（appearancePreview / furniturePreview），也不推进 sceneRevision。
  const sceneJson = o => JSON.stringify({plan:o?.plan, state:{...o?.state, renders:undefined, walk:undefined, cameras:undefined}});
  function camerasOnly(a, b){
    if (!a?.state || !b?.state || JSON.stringify(a.state.cameras ?? null) === JSON.stringify(b.state.cameras ?? null)) return false;
    return sceneJson(a) === sceneJson(b);
  }
  // current 为撤销 / 重做前的快照；给出时可识别只改机位的一步，保留试搭预览。
  function restore(snapshot, current){
    let o; try { o = JSON.parse(snapshot); } catch(e){ return; }
    let keepTryon = false;
    if (current && o?.plan && o.state){ try { keepTryon = camerasOnly(JSON.parse(current), o); } catch(e){} }
    stateRev++;
    if (!keepTryon) sceneRev++;
    if (ui.sel?.kind === 'measure') ui.sel = null;
    ui.mepPreview = null;
    if (!keepTryon){
      ui.appearancePreview = null;
      ui.furniturePreview = null;
    }
    // 只差机位时户型完全相同，不重装户型（重装会推进 planRev、清掉预览并让 3D 重建）。
    if (o && o.plan && o.state){ const r = keepTryon ? null : App.plan.sanitizePlan(o.plan); if (r?.ok) installPlan(r.plan); state = fixState({...o.state, renders: state.renders, walk:state.walk}); }
    else if (o && Array.isArray(o.furniture)) state = fixState({...o, renders: state.renders, walk:state.walk});   // 兼容旧格式快照
  }
  // Finishes of deleted furniture, rooms or walls leave in the same undo step as their target.
  function normalizeAppearance(s){
    const appearance = App.appearanceModel.normalize(s.appearance, App.appearanceModel.contextFor(PLAN, s.furniture));
    if (appearance) s.appearance = appearance; else delete s.appearance;
  }
  function commit(before){
    const old = JSON.parse(before);
    App.placement.resolveAll(state);
    state.mep = App.mepModel.reconcile(old, PLAN, state);
    normalizeAppearance(state);
    if (state.appearance?.roomFloors){
      App.appearanceModel.alignFloors(state, old.state, {catalog:App.appearanceCatalog, materials:MATS});
      normalizeAppearance(state);
    }
    const keepTryon = camerasOnly(old, {plan:PLAN, state});
    stateRev++;
    if (!keepTryon) sceneRev++;
    ui.ceilingPreview = null;
    ui.mepPreview = null;
    if (!keepTryon){
      ui.appearancePreview = null;
      ui.furniturePreview = null;
    }
    undoStack.push(before);
    if (undoStack.length > 150) undoStack.shift();
    redoStack.length = 0;
    save();
  }
  function mutate(fn){ const b = snap(); fn(); commit(b); App.draw2d.renderAll(); }
  // 撤销 / 重做 / 换方案后：除状态外，材质图案、尺寸标注、门窗也都可能变
  function afterHistory(){ validateSel(); App.geom.buildDefs(); App.draw2d.renderDims(); App.draw2d.renderOpenings(); save(); App.draw2d.renderAll(); }
  function undo(){ if (!undoStack.length) return App.core.toast(App.core.tr('没有可撤销的操作', 'Nothing to undo')); const now = snap(); redoStack.push(now); restore(undoStack.pop(), now); afterHistory(); }
  function redo(){ if (!redoStack.length) return; const now = snap(); undoStack.push(now); restore(redoStack.pop(), now); afterHistory(); }
  function selOk(sel){
    if (!sel || !sel.kind) return false;
    if (sel.kind === 'furn') return !!getF(sel.id);
    if (sel.kind === 'furnGroup') return Array.isArray(sel.ids) && sel.ids.some(id => getF(id));
    if (sel.kind === 'measure') return Number.isInteger(sel.id) && Boolean(state.measures[sel.id]);
    if (sel.kind === 'room') return !!App.plan.roomDef(sel.id);
    if (sel.kind === 'wall') return !!App.plan.wallOf(sel.id);
    if (sel.kind === 'window') return typeof sel.id === 'string' && /^win(0|[1-9]\d*)$/.test(sel.id) && Number(sel.id.slice(3)) < WINS.length;
    if (sel.kind === 'opening') return Boolean(App.wallDesign?.opening(sel.id));
    if (sel.kind === 'mep-device') return state.mep.devices.some(device => device.id === sel.id);
    if (sel.kind === 'mep-run') return state.mep.runs.some(run => run.id === sel.id);
    if (sel.kind === 'mep-circuit') return state.mep.circuits.some(circuit => circuit.id === sel.id);
    return false;
  }
  function validateSel(){ if (ui.sel && !selOk(ui.sel)) ui.sel = null; }
  const getF = id => state.furniture.find(f => f.id === id);

  Object.assign(App.store, {
    PLAN_KEY, initialSceneCache, hasStoredPlan:() => hasSceneCache || Boolean(readStoredPlan()),
    installPlan, roomState, defaultState, fixState, ui, view, undoStack, redoStack, save, snap,
    commit, mutate, restore, afterHistory, undo, redo, selOk, validateSel, getF,
  });
  Object.defineProperties(App.store, {
    PLAN: {get: () => PLAN},
    WALLS: {get: () => WALLS},
    WINS: {get: () => WINS},
    DOORS: {get: () => DOORS},
    SLIDES: {get: () => SLIDES},
    ROOMS: {get: () => ROOMS},
    MATS: {get: () => MATS},
    BOUNDS: {get: () => BOUNDS},
    planRev: {get: () => planRev},
    revision: {get: () => planRev + ':' + stateRev},
    sceneRevision: {get: () => planRev + ':' + sceneRev},
    state: {get: () => state, set: value => { state = value; }},
    onProjectSave: {get: () => onProjectSave, set: value => { onProjectSave = value; }},
  });

  // 先公开当前方案的读取接口，状态恢复时才能按当前的墙体和材质校对旧数据。
  installPlan(initialSceneCache?.plan || readStoredPlan() || App.plan.sanitizePlan(App.plan.FALLBACK_PLAN).plan);
  state = initialSceneCache ? fixState(initialSceneCache.state) : load() || fixState(defaultState());
})();
