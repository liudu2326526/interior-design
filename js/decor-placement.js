/* AI 试搭新增软装（契约 §4 addDecor）：把一条 addDecor 解析成带持久安装关系的普通家具。
   只读方案与状态，不改 App.store；墙还没有挂装标识时返回待建的标识，由调用方随同一次编辑写入。 */
(() => {
  'use strict';
  const App = globalThis.App;
  const tr = (...args) => App.core.tr(...args);
  const fail = (zh, en) => { throw new Error(tr(zh, en)); };

  // kind → 家具类型、默认尺寸与可用的安装方式。尺寸为 mm，高度缺省时取家具高度表。
  const KINDS = Object.freeze({
    drape:{type:'drape', mounts:['window'], w:1800, d:180},
    wallart:{type:'wallart', mounts:['wall'], w:900, d:30},
    walllamp:{type:'walllamp', mounts:['wall'], w:200, d:150, lamp:true},
    tablelamp:{type:'tablelamp', mounts:['floor', 'surface'], w:350, d:350, lamp:true},
    floorlamp:{type:'floorlamp', mounts:['floor'], w:450, d:450, lamp:true},
    pendant:{type:'pendant', mounts:['ceiling'], w:400, d:400, lamp:true},
    plant:{type:'plant', mounts:['floor', 'surface'], w:500, d:500},
  });
  const MOUNTS = ['window', 'wall', 'ceiling', 'floor', 'surface'];
  const REF = /^new-[a-z0-9-]{1,32}$/;
  const MAX_DECOR = 12;
  const LIGHT = {kelvin:[1800, 10000], intensity:[0, 100]};
  const DEFAULT_LIGHT = {kelvin:2700, intensity:100};
  const PENDANT_KELVIN = 3000;
  const kindNames = {drape:['窗帘', 'Curtains'], wallart:['挂画', 'Wall art'], walllamp:['壁灯', 'Wall lamp'],
    tablelamp:['台灯', 'Table lamp'], floorlamp:['落地灯', 'Floor lamp'], pendant:['吊灯', 'Pendant'], plant:['绿植', 'Plant']};
  const record = value => Object.prototype.toString.call(value) === '[object Object]';
  const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  const round10 = value => Math.round(value / 10) * 10;
  const kindName = kind => tr(...(kindNames[kind] || [kind, kind]));
  const pointIn = (poly, point) => Array.isArray(poly) && App.ceilingModel.pointIn(poly, point);
  const rooms = () => App.store.ROOMS.filter(r => Array.isArray(r.poly));
  const outdoors = r => Boolean(r?.outdoor || App.windowHeight?.outdoors?.(r));
  const roomAt = (x, y, indoor = false) => rooms().find(r => (!indoor || !outdoors(r)) && pointIn(r.poly, [x, y])) || null;
  const roomLabel = id => App.core.roomName?.(id) ?? App.store.ROOMS.find(r => r.id === id)?.name ?? id;
  const lampModel = () => App.lampModel || globalThis.InteriorLampModel || null;
  // 洞口名称：窗 N / 推拉门 N（中英两份，供拼接错误信息）。
  const openingLabel = id => {
    const slide = String(id).startsWith('slide'), n = Number(String(id).replace(/^\D+/, '')) + 1;
    return {zh:(slide ? '推拉门 ' : '窗 ') + n, en:(slide ? 'Sliding door ' : 'Window ') + n};
  };
  const newId = () => App.geom?.uid?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function size(op, key, fallback, min, max){
    if (op[key] === undefined) return {value:fallback, given:false};
    if (!finite(op[key], min, max)) fail(`尺寸 ${key} 超出范围（${min}–${max} mm）`, `Size ${key} is out of range (${min}–${max} mm)`);
    return {value:Math.round(op[key]), given:true};
  }

  function normalizeLight(raw){
    if (raw === undefined) return null;
    if (!record(raw)) fail('灯光参数无效', 'Invalid light settings');
    const light = {};
    for (const [key, [min, max]] of Object.entries(LIGHT)){
      if (raw[key] === undefined) continue;
      if (!finite(raw[key], min, max)) fail(key === 'kelvin' ? '色温需在 1800–10000 K' : '亮度需在 0–100%',
        key === 'kelvin' ? 'Colour temperature must be 1800–10000 K' : 'Brightness must be 0–100%');
      light[key] = Math.round(raw[key]);
    }
    return light;
  }

  // 只允许一种安装方式，且需与类型相符。
  function mountOf(op, spec){
    if (!record(op.mount)) fail('缺少安装位置 mount', 'Missing mount');
    const keys = MOUNTS.filter(key => op.mount[key] !== undefined);
    if (keys.length !== 1) fail('mount 只能给出一种安装方式', 'Give exactly one mount kind');
    const [kind] = keys;
    if (!spec.mounts.includes(kind)){
      const need = {window:'挂到窗（mount.window）', wall:'挂到墙（mount.wall）', ceiling:'吊顶安装（mount.ceiling）',
        floor:'落地（mount.floor）', surface:'放在台面（mount.surface）'};
      fail(`${kindName(op.kind)}需要${spec.mounts.map(key => need[key]).join('或')}`, `${kindName(op.kind)} needs ${spec.mounts.join(' or ')} mount`);
    }
    return kind;
  }

  function windowMount(f, op, state){
    const {window:windowId, room, drop, overhang, open} = op.mount;
    // windowId 可为窗 winN 或推拉门 slideN（客厅通阳台的推拉门常挂落地帘）。
    const match = /^(win|slide)(0|[1-9]\d*)$/.exec(windowId || ''), slide = match?.[1] === 'slide';
    const index = match ? Number(match[2]) : -1, opening = index >= 0 ? (slide ? App.store.SLIDES : App.store.WINS)?.[index] : null;
    if (!opening) fail(`窗或推拉门 ${windowId} 不存在`, `Window or sliding door ${windowId} does not exist`);
    const label = openingLabel(windowId);
    const settings = {};
    if (drop !== undefined){
      if (!['floor', 'sill'].includes(drop)) fail('下沿只能是落地（floor）或到窗台（sill）', 'Drop must be floor or sill');
      settings.drop = drop;
    }
    if (overhang !== undefined){
      if (!finite(overhang, 0, 600)) fail('两侧外延需在 0–600 mm', 'Overhang must be 0–600 mm');
      settings.overhang = Math.round(overhang);
    }
    if (open !== undefined){
      if (!finite(open, 0, 1)) fail('开合度需在 0–1', 'Openness must be 0–1');
      settings.open = open;
    }
    const target = room !== undefined ? App.store.ROOMS.find(r => r.id === room) : null;
    if (room !== undefined && !target) fail(`房间 ${room} 不存在`, `Room ${room} does not exist`);
    // 内窗两侧都是房间时，取所给房间那一侧：先把窗帘放在房间中心，再按窗计算。
    const rect = slide ? opening.rect : opening, anchor = target?.poly?.length ?
      target.poly.reduce((sum, [x, y]) => [sum[0] + x / target.poly.length, sum[1] + y / target.poly.length], [0, 0]) :
      [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
    [f.cx, f.cy] = anchor;
    const holder = (state.furniture || []).find(item => item.type === 'drape' && item.placement?.kind === 'window' && item.placement.windowId === windowId);
    if (holder) fail(`${label.zh} 已挂窗帘「${holder.name}」`, `${label.en} already has curtains (${holder.name})`);
    App.placement.onWindow(f, windowId, settings);
    const frame = App.placement.drapeFrame(f, f.placement, state);
    if (target && frame.roomId && frame.roomId !== target.id) fail(`${label.zh} 不朝向${roomLabel(target.id)}`, `${label.en} does not face ${roomLabel(target.id)}`);
    const notes = [];
    if (slide && drop === 'sill') notes.push(tr('推拉门没有窗台，按落地计算', 'A sliding door has no sill; hangs to the floor'));
    if (frame.pocketId) notes.push(tr('挂进已有窗帘盒', 'Hangs in the existing curtain pocket'));
    if (frame.bay) notes.push(tr('挂在飘窗口', 'Hangs at the bay window opening'));
    return {roomId:frame.roomId ?? roomAt(f.cx, f.cy)?.id ?? null, estimated:frame.estimated ? ['h'] : [], notes,
      mount:{kind:'window', windowId, index, ...(slide ? {slide:true} : {}), overhang:f.placement.overhang, drop:slide ? 'floor' : f.placement.drop,
        top:Math.round(frame.top), estimated:frame.estimated}};
  }

  // 同一墙面（同一挂装标识或墙号、同一侧）已有的挂墙物件：沿墙与标高都相交即冲突，返回冲突物件。
  function wallClash(f, placement, pose, key, state){
    const P = App.placement, height = P.elevation(f).height, base = pose.baseElevation;
    return (state.furniture || []).find(other => {
      const p = other.placement;
      if (other.id === f.id || p?.kind !== 'wall' || p.side !== placement.side || (p.hostId !== placement.hostId && p.hostId !== key)) return false;
      const span = P.elevation(other);
      return Math.min(placement.along + f.w / 2, p.along + other.w / 2) - Math.max(placement.along - f.w / 2, p.along - other.w / 2) > .01 &&
        Math.min(base + height, span.top) - Math.max(base, span.base) > .01;
    }) || null;
  }

  function wallMount(f, op, state, ctx = {}){
    const {wall:key, room, along, centerHeight} = op.mount;
    const P = App.placement;
    const wall = typeof key === 'string' && /^w(0|[1-9]\d*)$/.test(key) ? P.wallGeometry(key) : null;
    if (!wall || state.demolished?.includes(key)) fail(`墙 ${key} 不存在或已拆除`, `Wall ${key} does not exist or was removed`);
    if (room !== undefined && !App.store.ROOMS.some(r => r.id === room)) fail(`房间 ${room} 不存在`, `Room ${room} does not exist`);
    const probe = wall.thickness / 2 + 80;
    const faceRoom = (a, side) => {
      const s = wall.at(a);
      return roomAt(s.x - s.uy * side * probe, s.y + s.ux * side * probe, room === undefined);
    };
    const half = f.w / 2;
    if (wall.length < f.w) fail(`墙 ${key} 长度不足 ${f.w} mm`, `Wall ${key} is shorter than ${f.w} mm`);
    // 沿墙每 50 mm 取样，找出朝向目标房间的一侧及可用里程。
    const stations = [];
    for (let a = half; a <= wall.length - half + 1e-6; a += 50) stations.push(Math.min(a, wall.length - half));
    if (stations.at(-1) < wall.length - half - 1e-6) stations.push(wall.length - half);
    const facing = side => stations.filter(a => {
      const r = faceRoom(a, side);
      return r && (room === undefined || r.id === room);
    });
    const options = [1, -1].map(side => ({side, stations:facing(side)})).filter(item => item.stations.length);
    if (!options.length) fail(room !== undefined ? `墙 ${key} 不与${roomLabel(room)}相邻` : `墙 ${key} 两侧都不是室内`,
      room !== undefined ? `Wall ${key} does not face ${roomLabel(room)}` : `Wall ${key} has no interior face`);
    if (options.length > 1 && room === undefined){
      const a = faceRoom(options[0].stations[0], 1)?.id, b = faceRoom(options[1].stations[0], -1)?.id;
      if (a !== b) fail(`墙 ${key} 两侧都有房间，请指定 room`, `Wall ${key} has rooms on both sides; give room`);
    }
    const {side} = options.sort((a, b) => b.stations.length - a.stations.length)[0];
    const height = finite(centerHeight, 300, 3500) ? Math.round(centerHeight) : centerHeight === undefined ? App.furnitureHeight.wallCenters[f.type] : NaN;
    if (!Number.isFinite(height)) fail('中心离地需在 300–3500 mm', 'Centre height must be 300–3500 mm');
    // 墙的挂装标识：方案已有的，或同一批前面物件待建的（ctx.wallMountIds），便于检查同批物件互相重叠。
    const known = App.store.PLAN.wallMountIds?.[key], pending = known ? null : ctx.wallMountIds?.[key];
    const hostId = known || pending;
    const candidate = a => {
      const placement = {kind:'wall', hostId:hostId || 'wall-pending', side, along:a, centerHeight:height};
      const pose = P.wallPose(f, placement, wall);
      const clash = wallClash(f, placement, pose, key, state);
      const problem = P.wallProblem({...f, ...pose, placement}, key, wall) ||
        (clash ? tr(`与墙上的「${clash.name}」重叠`, `Overlaps ${clash.name} on this wall`) : '');
      return {placement, pose, problem};
    };
    let chosen;
    if (along !== undefined){
      if (!finite(along, half, wall.length - half)) fail(`沿墙位置需在 ${Math.ceil(half)}–${Math.floor(wall.length - half)} mm`,
        `Position along the wall must be ${Math.ceil(half)}–${Math.floor(wall.length - half)} mm`);
      chosen = candidate(Math.round(along));
      const r = faceRoom(chosen.placement.along, side);
      if (!r || (room !== undefined && r.id !== room)) fail(`该位置的墙面不朝向${roomLabel(room ?? '')}`, 'The wall at this position does not face the room');
      if (chosen.problem) throw new Error(chosen.problem);
    } else {
      // 未给沿墙位置：从朝向房间的最长一段墙的中点起，找最近的避开门窗的位置。
      const free = options.find(item => item.side === side).stations;
      let best = [free[0], free[0]], start = free[0];
      for (let i = 1; i <= free.length; i++){
        if (i < free.length && free[i] - free[i - 1] <= 51) continue;
        if (free[i - 1] - start > best[1] - best[0]) best = [start, free[i - 1]];
        start = free[i];
      }
      const ideal = (best[0] + best[1]) / 2;
      const order = [...new Set([round10(ideal), ...free.map(round10)])]
        .filter(a => a >= half - 1e-6 && a <= wall.length - half + 1e-6).sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal));
      for (const a of order){
        const r = faceRoom(a, side);
        if (!r || (room !== undefined && r.id !== room)) continue;
        const next = candidate(a);
        if (!next.problem){ chosen = next; break; }
      }
      if (!chosen) fail(`墙 ${key} 上没有放得下的空墙面（需避开门窗和已挂物件）`, `Wall ${key} has no clear area for this item (doors, windows and mounted items excluded)`);
    }
    const roomId = faceRoom(chosen.placement.along, side)?.id ?? null;
    const created = hostId ? null : 'wall-' + newId();
    chosen.placement.hostId = hostId || created;
    Object.assign(f, chosen.pose, {placement:chosen.placement});
    // AI 给定的中心离地记为估算来源；未给时取类型默认值，清单与属性栏标「默认，待确认」。
    if (centerHeight !== undefined) f.baseSource = 'ai';
    return {roomId, estimated:centerHeight === undefined ? ['centerHeight'] : [], notes:[],
      wallMount:created ? {key, id:created} : pending ? {key, id:pending} : null,
      mount:{kind:'wall', wall:key, side, along:chosen.placement.along, centerHeight:height}};
  }

  function ceilingMount(f, op, state){
    const {cx, cy, hang} = record(op.mount.ceiling) ? op.mount.ceiling : {};
    if (![cx, cy].every(Number.isFinite)) fail('吊灯需要顶面坐标 cx、cy', 'A pendant needs ceiling coordinates cx and cy');
    if (hang !== undefined && !finite(hang, 0, 3000)) fail('吊线长度需在 0–3000 mm', 'Hang must be 0–3000 mm');
    Object.assign(f, {cx:Math.round(cx), cy:Math.round(cy), rot:0, ceiling:{hang:Math.round(hang ?? App.ceilingFurniture.defaults('pendant')?.hang ?? 600)}});
    const light = normalizeLight(op.light);
    if (light?.kelvin !== undefined) f.ceiling.kelvin = light.kelvin;
    if (light?.intensity !== undefined) f.ceiling.intensity = light.intensity;
    const placed = App.ceilingFurniture.placeEdited(f, {ceiling:state.ceiling ?? App.store.state.ceiling});
    if (!placed) fail('吊灯位置不在可安装的室内顶面', 'The pendant is not on an installable indoor ceiling');
    Object.assign(f, placed);
    const notes = [];
    if (hang !== undefined && f.ceiling.hang < hang) notes.push(tr(`吊线按层高收短为 ${f.ceiling.hang} mm`, `Hang shortened to ${f.ceiling.hang} mm for the ceiling height`));
    // 与已有或同批先解析的顶装件投影相交时提示（坐标由 AI 给定，不自动挪动）。
    const clash = (state.furniture || []).filter(item => item.id !== f.id && App.ceilingFurniture?.is?.(item) && App.placement.overlaps(f, item));
    if (clash.length) notes.push(tr(`与顶面的「${clash.map(item => item.name).join('」「')}」位置重叠，请核对`, `Overlaps ${clash.map(item => item.name).join(', ')} on the ceiling; check the layout`));
    return {roomId:f.ceiling.roomId ?? roomAt(f.cx, f.cy)?.id ?? null, estimated:hang === undefined ? ['hang'] : [], notes, mount:{kind:'ceiling', hang:f.ceiling.hang}};
  }

  function floorMount(f, op, state){
    const {cx, cy, rot} = record(op.mount.floor) ? op.mount.floor : {};
    if (![cx, cy].every(Number.isFinite)) fail('落地物件需要地面坐标 cx、cy', 'A floor item needs floor coordinates cx and cy');
    if (rot !== undefined && !Number.isFinite(rot)) fail('朝向角度无效', 'Invalid rotation');
    Object.assign(f, {cx:Math.round(cx), cy:Math.round(cy), rot:(((Math.round(rot ?? 0)) % 360) + 360) % 360});
    const room = roomAt(f.cx, f.cy);
    if (!room) fail('落地位置不在任何房间内', 'The floor position is outside every room');
    const notes = [];
    // 压到墙时按手动放置的规则推开，并写明挪动的距离。
    if (App.interact?.pushOut){
      const draft = {...f};
      App.interact.pushOut(draft);
      const moved = Math.hypot(draft.cx - f.cx, draft.cy - f.cy);
      if (moved >= 5){
        f.cx = Math.round(draft.cx); f.cy = Math.round(draft.cy);
        notes.push(tr(`已避开墙体，挪动 ${Math.round(moved)} mm`, `Moved ${Math.round(moved)} mm clear of walls`));
      }
    }
    const blockers = (state.furniture || []).filter(item => !App.ceilingFurniture?.is?.(item) && !App.furnitureHeight.decorTypes?.has(item.type) &&
      item.type !== 'rug' && !item.placement && App.placement.overlaps(f, item));
    if (blockers.length) notes.push(tr(`与「${blockers.map(item => item.name).join('」「')}」重叠，请核对`, `Overlaps ${blockers.map(item => item.name).join(', ')}; check the layout`));
    return {roomId:room.id, estimated:[], notes, mount:{kind:'floor'}};
  }

  function surfaceMount(f, op, state){
    const hostId = op.mount.surface;
    // 台面只能是方案里已有的家具；同批新增物件（new-…）不能作台面。
    const host = typeof hostId === 'string' && !REF.test(hostId) && (state.furniture || []).find(item => item.id === hostId);
    if (!host) fail(`台面家具 ${hostId} 不存在`, `Support furniture ${hostId} does not exist`);
    // 未指定尺寸时，默认方形底座放不下（如 450 mm 圆边几）就逐级缩小，并写明缩小后的估算尺寸。
    const given = op.w !== undefined || op.d !== undefined, [w0, d0] = [f.w, f.d], notes = [];
    const scales = given ? [1] : [1, .9, .8, .7, .6];
    for (const k of scales){
      [f.w, f.d] = [Math.round(w0 * k), Math.round(d0 * k)];
      [f.cx, f.cy, f.rot] = [host.cx, host.cy, host.rot ?? 0];
      // 台面上已有的物件（含同批先解析的）都参与避让。
      try { App.placement.onSurface(f, host, undefined, state.furniture || []); }
      catch (error){ if (k === scales[scales.length - 1]) throw error; continue; }
      if (k < 1) notes.push(tr(`默认底座放不下，已缩小为 ${f.w}×${f.d} mm（估算）`, `Default base did not fit; reduced to ${f.w}×${f.d} mm (estimate)`));
      break;
    }
    return {roomId:roomAt(f.cx, f.cy)?.id ?? null, estimated:[], notes, mount:{kind:'surface', hostId, hostName:host.name}};
  }

  const MOUNT = {window:windowMount, wall:wallMount, ceiling:ceilingMount, floor:floorMount, surface:surfaceMount};

  // 解析一条 addDecor。ctx.state 缺省为当前状态；返回 {ref, kind, item, roomId, mount, notes, estimated, wallMount}，失败时抛中文错误。
  function resolve(op, ctx = {}){
    const state = ctx.state || App.store.state;
    if (!record(op)) fail('addDecor 参数无效', 'Invalid addDecor');
    // 服务端发现结构无效时只标记该项（invalid 为中文原因），在清单中显示为无效行，其余照常。
    if (op.invalid !== undefined) fail(String(op.invalid).slice(0, 200) || 'addDecor 参数无效', String(op.invalid).slice(0, 200) || 'Invalid addDecor');
    const ref = op.ref;
    if (typeof ref !== 'string' || !REF.test(ref)) fail('ref 需为 new- 开头的小写编号', 'ref must look like new-…');
    if ((state.furniture || []).some(item => item.id === ref)) fail(`编号 ${ref} 已被占用`, `${ref} is already in use`);
    const spec = Object.hasOwn(KINDS, op.kind) ? KINDS[op.kind] : null;
    if (!spec) fail(`不支持的软装类型 ${op.kind}`, `Unsupported decor kind ${op.kind}`);
    const mountKind = mountOf(op, spec);
    if (op.name !== undefined && (typeof op.name !== 'string' || !op.name.trim() || op.name.length > 40)) fail('名称无效', 'Invalid name');
    if (op.color !== undefined && !/^#[0-9a-f]{6}$/i.test(op.color)) fail('颜色需为 #rrggbb', 'Colour must be #rrggbb');
    if (op.layer !== undefined && (spec.type !== 'drape' || !App.furnitureHeight.DRAPE_LAYERS.includes(op.layer))) fail('窗帘层只能是 double、blackout 或 sheer', 'Curtain layer must be double, blackout or sheer');
    const light = normalizeLight(op.light);
    if (light && !spec.lamp) fail(`${kindName(op.kind)}不是灯具，不能设置灯光`, `${kindName(op.kind)} is not a lamp`);
    const sized = spec.type === 'drape' ? {w:{value:spec.w}, d:{value:spec.d}, h:{given:false}} :
      {w:size(op, 'w', spec.w, 50, 4000), d:size(op, 'd', spec.d, 10, 4000), h:size(op, 'h', undefined, 50, 4000)};
    const f = {id:ref, type:spec.type, name:(op.name ?? App.furnitureCatalog?.typeNames?.[spec.type] ?? globalThis.InteriorFurnitureCatalog?.typeNames?.[spec.type] ?? kindName(op.kind)).trim(),
      cx:0, cy:0, w:sized.w.value, d:sized.d.value, rot:0};
    if (op.color) f.color = op.color.toLowerCase();
    if (spec.type === 'drape') f.layer = op.layer ?? App.furnitureHeight.drapeDefaults.layer;
    if (sized.h.given){ f.bodyHeight = sized.h.value; f.heightSource = 'ai'; }
    const placed = MOUNT[mountKind](f, op, state, ctx);
    const notes = [...placed.notes];
    if (light && spec.type !== 'pendant'){
      const model = lampModel();
      const clean = model?.normalizeLight?.(light);
      if (clean) f.light = clean;
      else if (!model) notes.push(tr('灯光参数待灯光设置上线后可调', 'Lamp settings become adjustable once lamp controls are available'));
    }
    // 规范化后再交给编辑：与提交时的检查一致，避免清单能勾选而应用失败。
    const item = App.geom?.normalizeFurn ? App.geom.normalizeFurn(f) : f;
    if (!item) fail('物件尺寸或位置无效', 'Invalid item size or position');
    // 尺寸 w/d/h 之外，安装用的缺省值（中心离地 centerHeight、吊线 hang）也列入 estimated。
    const estimated = spec.type === 'drape' ? placed.estimated : ['w', 'd', 'h', ...placed.estimated];
    return {ref, kind:op.kind, item, roomId:placed.roomId, mount:placed.mount, notes, estimated, wallMount:placed.wallMount ?? null,
      light:spec.lamp ? lightOf(item) : null};
  }

  // 灯具的色温与亮度（显示用）；缺省值标出，亮度为示意。
  function lightOf(item){
    if (item.type === 'pendant'){
      return {kelvin:item.ceiling?.kelvin ?? PENDANT_KELVIN, intensity:item.ceiling?.intensity ?? 100,
        defaulted:item.ceiling?.kelvin === undefined && item.ceiling?.intensity === undefined};
    }
    const settings = lampModel()?.settings?.(item);
    const light = settings || {...DEFAULT_LIGHT, ...(item.light || {})};
    return {kelvin:light.kelvin, intensity:light.intensity, defaulted:!item.light};
  }

  // 解析一批：ref 不重复、同一扇窗只挂一幅、数量有上限；每条单独成败，其余照常。
  // 按顺序解析，后面的物件把前面已解析成功的当作已有物件：同一面墙自动错开（给定 along 时重叠报错），
  // 同一台面互相避让，落地与顶装重叠写入说明。
  function resolveBatch(ops, ctx = {}){
    const state = ctx.state || App.store.state;
    const working = {...state, furniture:[...(state.furniture || [])]};
    const seen = new Set(), windows = new Map(), mountIds = new Map();
    return (Array.isArray(ops) ? ops : []).map((op, index) => {
      const ref = typeof op?.ref === 'string' ? op.ref : `#${index + 1}`;
      try {
        if (index >= MAX_DECOR) fail(`一次最多新增 ${MAX_DECOR} 件软装`, `At most ${MAX_DECOR} new decor items per reply`);
        if (seen.has(ref)) fail(`编号 ${ref} 重复`, `Duplicate ref ${ref}`);
        seen.add(ref);
        const windowId = op?.kind === 'drape' ? op.mount?.window : null;
        if (windowId && windows.has(windowId)) fail(`窗 ${windowId} 已由 ${windows.get(windowId)} 挂窗帘`, `Window ${windowId} already gets curtains from ${windows.get(windowId)}`);
        const result = resolve(op, {state:working, wallMountIds:Object.fromEntries(mountIds)});
        working.furniture.push(result.item);
        if (windowId) windows.set(windowId, ref);
        // 同一面墙只建一个挂装标识，后续物件沿用。
        if (result.wallMount){
          const prior = mountIds.get(result.wallMount.key);
          if (prior){ result.item.placement.hostId = prior; result.wallMount = {key:result.wallMount.key, id:prior}; }
          else mountIds.set(result.wallMount.key, result.wallMount.id);
        }
        return {ref, op, result, error:null};
      } catch(e){
        return {ref, op, result:null, error:e.message || String(e)};
      }
    });
  }

  // 清单与回执里的说明行（中文为主，英文经 tr）。
  function describe(result){
    const {item, mount, estimated, light, roomId} = result;
    const est = tr('（估算）', ' (estimate)');
    const height = mount.kind === 'ceiling' ? null : Math.round(App.placement?.elevation ? App.placement.elevation(item).height :
      item.bodyHeight ?? App.furnitureHeight.defaults(item).height);
    let size;
    if (item.type === 'drape'){
      size = tr(`宽 ${item.w} × 高 ${height} mm`, `W ${item.w} × H ${height} mm`) +
        (mount.slide ? (estimated.includes('h') ? tr('（宽按推拉门洞，高度估算·门高待确认）', ' (width from the sliding door, height estimated)') : tr('（按推拉门洞计算）', ' (from the sliding door opening)')) :
          estimated.includes('h') ? tr('（宽按窗洞，高度估算·窗高待确认）', ' (width from the window, height estimated)') : tr('（按窗洞计算）', ' (from the window opening)'));
    } else if (mount.kind === 'ceiling'){
      size = tr(`宽 ${item.w} × 深 ${item.d} mm`, `W ${item.w} × D ${item.d} mm`) + (['w', 'd'].some(key => estimated.includes(key)) ? est : '');
    } else {
      size = tr(`宽 ${item.w} × 深 ${item.d} × 高 ${height} mm`, `W ${item.w} × D ${item.d} × H ${height} mm`) + (['w', 'd', 'h'].some(key => estimated.includes(key)) ? est : '');
    }
    const defaulted = key => estimated.includes(key) ? tr('（默认，待确认）', ' (default, to confirm)') : '';
    const drop = mount.drop === 'sill' ? tr('到窗台', 'to the sill') : tr('落地', 'floor length');
    const mountText = {
      window:() => tr(`挂到${openingLabel(mount.windowId).zh}（${mount.windowId}）· 两侧外延 ${mount.overhang} mm · ${drop} · 轨道离地 ${mount.top} mm`,
        `At ${openingLabel(mount.windowId).en.toLowerCase()} (${mount.windowId}) · ${mount.overhang} mm past each side · ${drop} · track at ${mount.top} mm`) + (mount.estimated ? est : ''),
      wall:() => tr(`挂墙 ${mount.wall}（朝${roomId ? roomLabel(roomId) : '室内'}）· 沿墙 ${Math.round(mount.along)} mm · 中心离地 ${mount.centerHeight} mm`,
        `On wall ${mount.wall} (facing ${roomId ? roomLabel(roomId) : 'the room'}) · ${Math.round(mount.along)} mm along · centre ${mount.centerHeight} mm`) + defaulted('centerHeight'),
      ceiling:() => tr(`吊顶安装 · 吊线 ${mount.hang} mm`, `Ceiling mounted · ${mount.hang} mm drop`) + defaulted('hang'),
      floor:() => tr(`落地 · 中心 (${Math.round(item.cx)}, ${Math.round(item.cy)})`, `Floor · centre (${Math.round(item.cx)}, ${Math.round(item.cy)})`),
      surface:() => tr(`放在「${mount.hostName}」上`, `On ${mount.hostName}`),
    }[mount.kind]();
    const lightText = light ? tr(`${light.kelvin} K · 亮度 ${light.intensity}%${light.defaulted ? '（默认）' : ''} · 亮度为示意`,
      `${light.kelvin} K · ${light.intensity}%${light.defaulted ? ' (default)' : ''} · brightness is illustrative`) : '';
    return {size, mount:mountText, light:lightText};
  }

  // 对话上下文 context.decor：可挂窗帘的窗、各墙朝向的房间、类型与灯光范围。数值为 mm。
  function context(state = App.store.state){
    const known = source => source === 'drawing' || source === 'user';
    const windows = App.store.WINS.map((win, index) => {
      const id = 'win' + index, values = App.windowHeight?.values?.(index) || {};
      const probe = {id:'probe', type:'drape', name:'', cx:(win[0] + win[2]) / 2, cy:(win[1] + win[3]) / 2, w:1000, d:180, rot:0, layer:'double'};
      let frame = null;
      try { frame = App.placement.drapeFrame(probe, {kind:'window', windowId:id, ...App.furnitureHeight.drapeDefaults}, state); } catch { frame = null; }
      const curve = win[4], width = curve ? Math.abs(curve.radius * curve.sweep) : Math.max(win[2] - win[0], win[3] - win[1]);
      const holder = (state.furniture || []).find(item => item.type === 'drape' && item.placement?.windowId === id);
      return {id, room:frame?.roomId ?? null, width:Math.round(width), sill:values.sill, head:values.head,
        ...(known(values.sillSource) && known(values.headSource) ? {} : {heightEstimated:true}),
        ...(curve ? {curved:true} : {}), ...(frame?.bay ? {bay:true} : {}), ...(holder ? {drape:holder.id} : {})};
    });
    // 推拉门（落地洞口）同样可挂窗帘：sill 为 0，head 为门高，图纸未给门高时标 heightEstimated。
    (App.store.SLIDES || []).forEach((slide, index) => {
      const id = 'slide' + index, [x0, y0, x1, y1] = slide.rect;
      const probe = {id:'probe', type:'drape', name:'', cx:(x0 + x1) / 2, cy:(y0 + y1) / 2, w:1000, d:180, rot:0, layer:'double'};
      let frame = null;
      try { frame = App.placement.drapeFrame(probe, {kind:'window', windowId:id, ...App.furnitureHeight.drapeDefaults}, state); } catch { frame = null; }
      if (!frame) return;
      const holder = (state.furniture || []).find(item => item.type === 'drape' && item.placement?.windowId === id);
      windows.push({id, slide:true, room:frame.roomId ?? null, width:Math.round(Math.max(x1 - x0, y1 - y0)), sill:0, head:App.plan.doorHead(slide),
        ...(slide.head === undefined ? {heightEstimated:true} : {}), ...(holder ? {drape:holder.id} : {})});
    });
    const walls = [];
    App.store.WALLS.forEach((_, index) => {
      const key = 'w' + index, wall = App.placement.wallGeometry?.(key);
      if (!wall || state.demolished?.includes(key) || wall.length < 300) return;
      const probe = wall.thickness / 2 + 80, faces = new Set();
      for (const t of [.25, .5, .75]){
        const s = wall.at(wall.length * t);
        for (const side of [1, -1]){
          const room = roomAt(s.x - s.uy * side * probe, s.y + s.ux * side * probe);
          if (room) faces.add(room.id);
        }
      }
      if (faces.size) walls.push({id:key, length:Math.round(wall.length), rooms:[...faces]});
    });
    return {kinds:Object.keys(KINDS), windows, walls:walls.slice(0, 120),
      lights:{kelvin:LIGHT.kelvin, intensity:LIGHT.intensity, defaultKelvin:DEFAULT_LIGHT.kelvin}, maxItems:MAX_DECOR};
  }

  const api = {KINDS, MOUNTS, REF, MAX_DECOR, LIGHT, kindName, resolve, resolveBatch, describe, lightOf, context};
  globalThis.InteriorDecorPlacement = api;
  if (App) App.decorPlacement = api;
})();
