// 机位与路线 state.cameras：每层一份，进入撤销与方案保存；缩略图只留在会话内存。
// 纯数据模块，浏览器和 Node 测试共用。
(() => {
  'use strict';
  const tr = (zh, en) => globalThis.App?.core?.tr ? globalThis.App.core.tr(zh, en) : zh;
  const record = value => Object.prototype.toString.call(value) === '[object Object]';
  const LIMITS = Object.freeze({
    shots:40, routes:10, routeShots:[2, 12], name:40,
    height:[.3, 3], fov:[30, 90], hour:[5, 22], speed:[.3, 1.5], hold:[0, 5],
  });
  const DEFAULTS = Object.freeze({fov:45, speed:.8, hold:1.2});
  const SIZES = Object.freeze({'720p':[1280, 720], '1080p':[1920, 1080]});
  const FPS = [24, 30];
  const SHOT_ID = /^shot-[A-Za-z0-9_-]{1,60}$/;
  const ROUTE_ID = /^route-[A-Za-z0-9_-]{1,60}$/;
  const clamp = (value, [lo, hi]) => Math.min(hi, Math.max(lo, value));
  const wrapAngle = angle => {
    const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
    return Math.abs(wrapped + Math.PI) < 1e-12 ? Math.PI : wrapped;
  };
  const round = (value, digits) => Number(value.toFixed(digits));
  const cleanName = value => typeof value === 'string' ? [...value.replace(/[\x00-\x1f\x7f]/g, ' ').trim()].slice(0, LIMITS.name).join('').trim() : '';

  // 站立点：户型毫米坐标；height 为相对本层楼板的眼高（米）；角度用弧度，fov 用度。
  function normalizePose(raw){
    if (!record(raw) || ![raw.x, raw.y, raw.height, raw.yaw, raw.pitch].every(Number.isFinite)) return null;
    if (Math.max(Math.abs(raw.x), Math.abs(raw.y)) > 1e8 || raw.height < LIMITS.height[0] || raw.height > LIMITS.height[1]) return null;
    if (Math.abs(raw.pitch) > Math.PI/2 + .001) return null;
    const fov = Number.isFinite(raw.fov) ? clamp(raw.fov, LIMITS.fov) : DEFAULTS.fov;
    const roomId = typeof raw.roomId === 'string' && raw.roomId ? raw.roomId.slice(0, 120) : null;
    return {x:round(raw.x, 1), y:round(raw.y, 1), height:round(raw.height, 4), yaw:round(wrapAngle(raw.yaw), 5),
      pitch:round(clamp(raw.pitch, [-Math.PI/2, Math.PI/2]), 5), fov:round(fov, 2), roomId};
  }
  function normalizeScene(raw){
    if (!record(raw) || !Number.isFinite(raw.hour) || typeof raw.night !== 'boolean') return null;
    return {hour:round(clamp(raw.hour, LIMITS.hour), 2), night:raw.night, fine:raw.fine === true};
  }
  function normalizeOutput(raw){
    if (!record(raw) || !Object.hasOwn(SIZES, raw.size) || !FPS.includes(raw.fps)) return null;
    return {size:raw.size, fps:raw.fps};
  }
  function normalizeShot(raw, ids){
    if (!record(raw) || typeof raw.id !== 'string' || !SHOT_ID.test(raw.id) || ids.has(raw.id)) return null;
    const pose = normalizePose(raw.pose);
    if (!pose) return null;
    const shot = {id:raw.id, name:cleanName(raw.name) || tr(`机位 ${ids.size + 1}`, `Shot ${ids.size + 1}`), pose};
    const scene = normalizeScene(raw.scene);
    if (scene) shot.scene = scene;
    return shot;
  }
  function normalizeRoute(raw, shotIds, ids){
    if (!record(raw) || typeof raw.id !== 'string' || !ROUTE_ID.test(raw.id) || ids.has(raw.id) || !Array.isArray(raw.shotIds)) return null;
    // 不存在的机位直接去掉；相邻重复的机位合并，非相邻的往返允许。
    const list = [];
    for (const id of raw.shotIds){
      if (!shotIds.has(id) || list.at(-1) === id) continue;
      list.push(id);
    }
    const order = list.slice(0, LIMITS.routeShots[1]);
    if (order.length < LIMITS.routeShots[0]) return null;
    const route = {id:raw.id, name:cleanName(raw.name) || tr(`路线 ${ids.size + 1}`, `Route ${ids.size + 1}`), shotIds:order,
      speed:round(Number.isFinite(raw.speed) ? clamp(raw.speed, LIMITS.speed) : DEFAULTS.speed, 2),
      hold:round(Number.isFinite(raw.hold) ? clamp(raw.hold, LIMITS.hold) : DEFAULTS.hold, 2)};
    const output = normalizeOutput(raw.output);
    if (output) route.output = output;
    return route;
  }
  // 读取时丢弃非法项；房间失效的机位保留（运行时提示），无内容时返回 null 由调用方省略字段。
  function normalize(raw){
    if (!record(raw)) return null;
    const shots = [], shotIds = new Set(), routes = [], routeIds = new Set();
    for (const item of Array.isArray(raw.shots) ? raw.shots : []){
      if (shots.length >= LIMITS.shots) break;
      const shot = normalizeShot(item, shotIds);
      if (!shot) continue;
      shotIds.add(shot.id); shots.push(shot);
    }
    for (const item of Array.isArray(raw.routes) ? raw.routes : []){
      if (routes.length >= LIMITS.routes) break;
      const route = normalizeRoute(item, shotIds, routeIds);
      if (!route) continue;
      routeIds.add(route.id); routes.push(route);
    }
    return shots.length ? {version:1, shots, routes} : null;
  }
  // 旧版 walk.views（从未有界面写入）迁成机位。
  function fromViews(views){
    if (!Array.isArray(views) || !views.length) return null;
    const used = new Set();
    const shots = views.slice(0, LIMITS.shots).map((view, index) => {
      if (!record(view)) return null;
      const base = String(view.id ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || String(index + 1);
      let id = `shot-v${base}`;
      for (let n = 2; used.has(id); n++) id = `shot-v${base}-${n}`;
      used.add(id);
      const scene = record(view.scene) ? {hour:view.scene.hour, night:view.scene.night, fine:false} : undefined;
      return {id, name:view.name, pose:{...view.pose, fov:DEFAULTS.fov}, ...(scene ? {scene} : {})};
    }).filter(Boolean);
    return normalize({version:1, shots, routes:[]});
  }
  // 方案读入时调用：已有 cameras 优先；没有时迁移旧 views，并清空旧字段，迁移只发生一次。
  function adopt(state){
    if (!record(state)) return state;
    const migrating = state.cameras === undefined && Array.isArray(state.walk?.views) && state.walk.views.length > 0;
    const cameras = normalize(migrating ? fromViews(state.walk.views) : state.cameras);
    if (migrating) state.walk = {...state.walk, views:[]};
    if (cameras) state.cameras = cameras;
    else delete state.cameras;
    return state;
  }

  function newId(prefix, taken){
    const used = new Set(taken);
    for (let i = 0; i < 1000; i++){
      const id = `${prefix}-${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 6)}`;
      if (!used.has(id)) return id;
    }
    return `${prefix}-${used.size + 1}`;
  }
  const empty = () => ({version:1, shots:[], routes:[]});
  const copyOf = cameras => {
    const source = normalize(cameras) || empty();
    return {version:1, shots:source.shots.map(shot => structuredClone(shot)), routes:source.routes.map(route => structuredClone(route))};
  };
  function defaultShotName(cameras, roomName){
    const taken = new Set((cameras?.shots || []).map(shot => shot.name));
    const base = cleanName(roomName) || tr('机位', 'Shot');
    for (let n = 1; n <= LIMITS.shots + 1; n++){
      const name = cleanName(`${base} ${n}`);
      if (!taken.has(name)) return name;
    }
    return base;
  }
  // 以下编辑函数都返回新的 cameras（或 null 表示已空），不修改入参；失败时抛出可显示的错误。
  function addShot(cameras, {name, pose, scene} = {}){
    const next = copyOf(cameras);
    if (next.shots.length >= LIMITS.shots) throw new Error(tr(`最多保存 ${LIMITS.shots} 个机位。`, `You can save up to ${LIMITS.shots} shots.`));
    const clean = normalizePose(pose);
    if (!clean) throw new Error(tr('当前位置不是有效的漫游站立点。', 'The current position is not a valid walk point.'));
    const shot = {id:newId('shot', next.shots.map(item => item.id)), name:cleanName(name) || defaultShotName(next), pose:clean};
    const cleanScene = normalizeScene(scene);
    if (cleanScene) shot.scene = cleanScene;
    next.shots.push(shot);
    return {cameras:normalize(next), shot};
  }
  function renameShot(cameras, id, name){
    const next = copyOf(cameras), shot = next.shots.find(item => item.id === id), clean = cleanName(name);
    if (!shot || !clean) return normalize(next);
    shot.name = clean;
    return normalize(next);
  }
  // 删除机位前可用 routesUsing 提示：路线少于 2 个机位时会一起移除。
  const routesUsing = (cameras, id) => (cameras?.routes || []).filter(route => route.shotIds.includes(id));
  function removeShot(cameras, id){
    const next = copyOf(cameras);
    next.shots = next.shots.filter(shot => shot.id !== id);
    next.routes = next.routes.map(route => ({...route, shotIds:route.shotIds.filter(shotId => shotId !== id)}));
    return normalize(next);
  }
  function moveShot(cameras, id, delta){
    const next = copyOf(cameras), index = next.shots.findIndex(shot => shot.id === id), target = index + delta;
    if (index < 0 || target < 0 || target >= next.shots.length) return normalize(next);
    const [shot] = next.shots.splice(index, 1);
    next.shots.splice(target, 0, shot);
    return normalize(next);
  }
  function addRoute(cameras, {name, shotIds, speed, hold, output} = {}){
    const next = copyOf(cameras);
    if (next.routes.length >= LIMITS.routes) throw new Error(tr(`最多保存 ${LIMITS.routes} 条路线。`, `You can save up to ${LIMITS.routes} routes.`));
    const id = newId('route', next.routes.map(item => item.id));
    const route = normalizeRoute({id, name:cleanName(name) || tr(`路线 ${next.routes.length + 1}`, `Route ${next.routes.length + 1}`),
      shotIds, speed, hold, output}, new Set(next.shots.map(shot => shot.id)), new Set(next.routes.map(item => item.id)));
    if (!route) throw new Error(tr(`路线需要 ${LIMITS.routeShots[0]}–${LIMITS.routeShots[1]} 个机位。`,
      `A route needs ${LIMITS.routeShots[0]}–${LIMITS.routeShots[1]} shots.`));
    next.routes.push(route);
    return {cameras:normalize(next), route};
  }
  // 编辑路线时，往返（A→B→A）合法，只有相邻两站相同才不行；读取旧数据时才合并相邻重复。
  const repeatsAdjacent = ids => Array.isArray(ids) && ids.some((id, i) => i > 0 && ids[i - 1] === id);
  const repeatError = () => new Error(tr('相邻两站不能是同一机位。', 'Two consecutive stops cannot be the same shot.'));
  // patch 可含 name / shotIds / speed / hold / output；shotIds 不足 2 个或有相邻重复时保持原顺序（不静默合并）。
  function updateRoute(cameras, id, patch = {}){
    const next = copyOf(cameras), index = next.routes.findIndex(route => route.id === id);
    if (index < 0) return normalize(next);
    if (repeatsAdjacent(patch.shotIds)) patch = {...patch, shotIds:next.routes[index].shotIds};
    const merged = {...next.routes[index], ...patch, id};
    if (patch.output === null) delete merged.output;
    const shotIds = new Set(next.shots.map(shot => shot.id));
    const others = new Set(next.routes.filter(route => route.id !== id).map(route => route.id));
    const route = normalizeRoute(merged, shotIds, others) ||
      normalizeRoute({...merged, shotIds:next.routes[index].shotIds}, shotIds, others) || next.routes[index];
    next.routes[index] = route;
    return normalize(next);
  }
  // 路线中第 index 站移动 delta 位后的顺序；越界返回 null。
  function movedOrder(route, index, delta){
    if (!route || index < 0 || index >= route.shotIds.length || index + delta < 0 || index + delta >= route.shotIds.length) return null;
    const order = [...route.shotIds];
    const [id] = order.splice(index, 1);
    order.splice(index + delta, 0, id);
    return order;
  }
  // 以下三个路线站点编辑在会让相邻两站相同时抛错，界面据此提示；往返路线不受影响。
  function moveRouteShot(cameras, routeId, index, delta){
    const order = movedOrder(cameras?.routes?.find(item => item.id === routeId), index, delta);
    if (!order) return normalize(cameras);
    if (repeatsAdjacent(order)) throw repeatError();
    return updateRoute(cameras, routeId, {shotIds:order});
  }
  function removeRouteShot(cameras, routeId, index){
    const route = cameras?.routes?.find(item => item.id === routeId);
    if (!route || index < 0 || index >= route.shotIds.length) return normalize(cameras);
    const order = route.shotIds.filter((_, i) => i !== index);
    if (order.length < LIMITS.routeShots[0]) throw new Error(tr(`路线至少需要 ${LIMITS.routeShots[0]} 个机位。`, `A route needs at least ${LIMITS.routeShots[0]} shots.`));
    if (repeatsAdjacent(order)) throw repeatError();
    return updateRoute(cameras, routeId, {shotIds:order});
  }
  function addRouteShot(cameras, routeId, shotId){
    const route = cameras?.routes?.find(item => item.id === routeId);
    if (!route || !cameras.shots.some(shot => shot.id === shotId)) return normalize(cameras);
    if (route.shotIds.length >= LIMITS.routeShots[1]) throw new Error(tr(`路线最多 ${LIMITS.routeShots[1]} 个机位。`, `A route can have up to ${LIMITS.routeShots[1]} shots.`));
    const order = [...route.shotIds, shotId];
    if (repeatsAdjacent(order)) throw repeatError();
    return updateRoute(cameras, routeId, {shotIds:order});
  }
  function removeRoute(cameras, id){
    const next = copyOf(cameras);
    next.routes = next.routes.filter(route => route.id !== id);
    return normalize(next);
  }
  // 运行时检查：房间已删除或改成飘窗时提示重新保存，不自动丢弃。
  function shotProblems(shot, {roomIds} = {}){
    const problems = [];
    if (shot?.pose?.roomId && roomIds && !new Set(roomIds).has(shot.pose.roomId)) problems.push({code:'roomMissing',
      message:tr('所在房间已不存在，请重新保存机位', 'Its room no longer exists. Save the shot again.')});
    return problems;
  }
  const outputSize = route => SIZES[route?.output?.size] || SIZES['720p'];
  const outputFps = route => route?.output?.fps || 30;

  const api = {
    LIMITS, DEFAULTS, SIZES, FPS, wrapAngle, normalizePose, normalizeScene, normalize, fromViews, adopt, newId, defaultShotName,
    addShot, renameShot, routesUsing, removeShot, moveShot, addRoute, updateRoute, moveRouteShot, removeRouteShot, addRouteShot,
    removeRoute, shotProblems, outputSize, outputFps, movedOrder, repeatsAdjacent,
  };
  globalThis.InteriorCameraModel = api;
  if (globalThis.App) globalThis.App.cameraModel = api;
})();
