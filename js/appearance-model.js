// 方案外观绑定 state.appearance：房间地面、家具部位、墙面两侧引用材质目录中的饰面。
// 纯数据模块，浏览器和 Node 测试共用；贴图与预览状态不进入方案。
(() => {
  'use strict';
  const tr = (zh, en) => globalThis.App?.core?.tr ? globalThis.App.core.tr(zh, en) : zh;
  const record = value => Object.prototype.toString.call(value) === '[object Object]';
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  const safeKey = key => typeof key === 'string' && key.length > 0 && key.length <= 120 && key !== '-' && !unsafe.has(key);
  const ASSET_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
  const TINT = /^#[0-9a-f]{6}$/;
  const ROTATIONS = [0, 90, 180, 270];
  const SCALE = [0.25, 4];
  const FINISH_KEYS = ['assetId', 'tint', 'rotationDeg', 'scale'];
  const GROUPS = ['roomFloors', 'furnitureSlots', 'wallFaces'];
  const SIDES = ['left', 'right'];

  const seat = ['upholstery', 'frame', 'legs', 'pillows'];
  const table = ['top', 'legs'];
  const SLOTS = Object.freeze({
    sofa:seat, armchair:seat, cornersofa:seat,
    bed:['bedding', 'frame'], crib:['frame'],
    chair:['upholstery', 'frame'], barstool:['upholstery', 'frame'], officechair:['upholstery', 'frame'],
    beanbag:['upholstery'], baycushion:['upholstery'],
    coffeetable:table, table, roundtable:table, sidetable:table, desk:table,
    island:['top', 'body'],
    nightstand:['body'], wardrobe:['body'], cabinet:['body'], shoecab:['body'], dresser:['body'],
    tvstand:['body'], bookshelf:['body'], vanity:['body'],
    rug:['body'],
    drape:['fabric'], wallart:['frame'], walllamp:['frame'], tablelamp:['frame'],
  });
  for (const list of Object.values(SLOTS)) Object.freeze(list);
  // 部位键的固定顺序，使就地修改与重新读取得到相同的 JSON；各类型的部位表都是它的子序列。
  const SLOT_ORDER = ['bedding', 'upholstery', 'top', 'frame', 'legs', 'pillows', 'body', 'fabric'];
  // 部位或房间面可用的目录材质类别；目录条目的 surfaces 也可直接声明适用面。
  const KINDS = Object.freeze({
    upholstery:['fabric', 'leather'], pillows:['fabric', 'leather'], bedding:['fabric', 'leather'],
    frame:['wood', 'paint', 'metal'], legs:['wood', 'paint', 'metal'], body:['wood', 'paint', 'metal'],
    top:['stone', 'wood', 'paint'], rug:['fabric', 'carpet'],
    floor:['floor-wood', 'floor-tile', 'floor-stone', 'carpet'], wall:['paint', 'plaster'],
  });
  const LABELS = {
    upholstery:['布面', 'Upholstery'], frame:['框架', 'Frame'], legs:['腿脚', 'Legs'], pillows:['抱枕', 'Pillows'],
    bedding:['床品', 'Bedding'], top:['台面', 'Top'], body:['柜体', 'Body'], fabric:['帘布', 'Curtain fabric'],
  };

  const slotsFor = type => SLOTS[type] || [];
  function slotLabel(slot, type){
    if (type === 'bed' && slot === 'frame') return tr('床架', 'Bed frame');
    if (type === 'rug' && slot === 'body') return tr('地毯面', 'Rug surface');
    if ((type === 'walllamp' || type === 'tablelamp') && slot === 'frame') return tr('灯座', 'Lamp base');
    if (type === 'wallart' && slot === 'frame') return tr('画框', 'Picture frame');
    const label = LABELS[slot];
    return label ? tr(...label) : String(slot);
  }
  const sidesFor = () => SIDES;
  // 目录筛选用的面：家具部位名，地毯面为 rug，房间为 floor / wall。
  const surfaceOf = (type, slot) => type === 'rug' && slot === 'body' ? 'rug' : slot;
  const fits = (entry, surface) => Boolean(entry) &&
    ((Array.isArray(entry.surfaces) && entry.surfaces.includes(surface)) || (KINDS[surface] || []).includes(entry.kind));

  // 宽松读取单个饰面：非法的可选字段丢弃，材质编号非法时整条无效。
  function cleanFinish(f){
    if (!record(f) || typeof f.assetId !== 'string' || !ASSET_ID.test(f.assetId)) return null;
    const out = {assetId:f.assetId};
    if (typeof f.tint === 'string' && TINT.test(f.tint.toLowerCase())) out.tint = f.tint.toLowerCase();
    if (Number.isFinite(f.rotationDeg)){
      const rotation = ((f.rotationDeg % 360) + 360) % 360;
      if (ROTATIONS.includes(rotation)) out.rotationDeg = rotation;
    }
    if (Number.isFinite(f.scale)) out.scale = Math.min(SCALE[1], Math.max(SCALE[0], f.scale));
    return out;
  }
  const finishKey = f => f ? [f.assetId, f.tint || '', f.rotationDeg || 0, f.scale ?? 1].join('|') : '';
  const sameFinish = (a, b) => finishKey(a || null) === finishKey(b || null);

  // 校验上下文：房间编号、家具 {id,type}、当前墙面挂装标识。
  const contextFor = (plan, furniture) => ({
    roomIds:(plan?.rooms || []).map(room => room.id),
    furniture:Array.isArray(furniture) ? furniture : [],
    wallMountIds:Object.values(plan?.wallMountIds || {}),
  });
  function contextSets(ctx){
    return {
      rooms:new Set(ctx?.roomIds || []),
      furniture:new Map((ctx?.furniture || []).filter(Boolean).map(item => [item.id, item.type])),
      walls:new Set(ctx?.wallMountIds || []),
    };
  }
  // 各组的目标存在性与部位列表；三组共用一套遍历。
  function groupRules(sets){
    return {
      roomFloors:{exists:id => sets.rooms.has(id), slots:null},
      furnitureSlots:{exists:id => sets.furniture.has(id), slots:id => slotsFor(sets.furniture.get(id))},
      wallFaces:{exists:id => sets.walls.has(id), slots:() => SIDES},
    };
  }
  const ordered = (entry, order) => Object.fromEntries(order.filter(key => entry[key]).map(key => [key, entry[key]]));
  function finalize(groups){
    const out = {version:1};
    for (const name of GROUPS) if (Object.keys(groups[name]).length) out[name] = groups[name];
    return Object.keys(out).length > 1 ? out : undefined;
  }

  function normalize(raw, ctx){
    if (!record(raw)) return undefined;
    const rules = groupRules(contextSets(ctx));
    const groups = {roomFloors:{}, furnitureSlots:{}, wallFaces:{}};
    for (const name of GROUPS){
      const source = raw[name], {exists, slots} = rules[name];
      if (!record(source)) continue;
      for (const [id, value] of Object.entries(source)){
        if (!safeKey(id) || !exists(id)) continue;
        if (!slots){
          const finish = cleanFinish(value);
          if (finish) groups[name][id] = finish;
          continue;
        }
        if (!record(value)) continue;
        const allowed = slots(id), entry = {};
        for (const slot of allowed){
          const finish = Object.hasOwn(value, slot) ? cleanFinish(value[slot]) : null;
          if (finish) entry[slot] = finish;
        }
        if (Object.keys(entry).length) groups[name][id] = entry;
      }
    }
    return finalize(groups);
  }

  // 严格校验编辑后的外观。ctx.previous 为编辑前的外观：与之相同的绑定沿用宽松规则，
  // 目标在本次编辑中被删除时随之丢弃，未知材质也照常保留；新增或改动的绑定逐项检查。
  function validate(raw, ctx, catalog){
    if (raw === undefined) return undefined;
    const fail = (zh, en) => { throw new Error(tr(zh, en)); };
    if (!record(raw)) fail('外观数据必须是对象', 'Appearance data must be an object');
    for (const key of Object.keys(raw)){
      if (key !== 'version' && !GROUPS.includes(key)) fail(`外观数据含未知字段：${key}`, `Unknown appearance field: ${key}`);
    }
    if (raw.version !== undefined && raw.version !== 1) fail('外观数据版本必须为 1', 'Appearance version must be 1');
    const sets = contextSets(ctx), rules = groupRules(sets), previous = record(ctx?.previous) ? ctx.previous : {};
    const lookup = catalog && typeof catalog.get === 'function' ? id => catalog.get(id) : null;
    const unchanged = (name, id, slot, value) => {
      const before = slot === undefined ? previous[name]?.[id] : previous[name]?.[id]?.[slot];
      return before !== undefined && JSON.stringify(before) === JSON.stringify(value);
    };
    const strictFinish = (value, surface, where) => {
      if (!record(value)) fail(`${where} 的饰面必须是对象`, `The finish for ${where} must be an object`);
      for (const key of Object.keys(value)){
        if (!FINISH_KEYS.includes(key)) fail(`${where} 的饰面含未知字段：${key}`, `Unknown finish field for ${where}: ${key}`);
      }
      if (typeof value.assetId !== 'string' || !ASSET_ID.test(value.assetId))
        fail(`${where} 的材质编号无效`, `Invalid material ID for ${where}`);
      if (value.tint !== undefined && (typeof value.tint !== 'string' || !TINT.test(value.tint)))
        fail(`${where} 的颜色需为小写 #rrggbb`, `The tint for ${where} must be lowercase #rrggbb`);
      if (value.rotationDeg !== undefined && !ROTATIONS.includes(value.rotationDeg))
        fail(`${where} 的纹理方向只能是 0、90、180 或 270`, `The texture rotation for ${where} must be 0, 90, 180 or 270`);
      if (value.scale !== undefined && !(Number.isFinite(value.scale) && value.scale >= SCALE[0] && value.scale <= SCALE[1]))
        fail(`${where} 的纹理尺度需在 0.25–4 之间`, `The texture scale for ${where} must be between 0.25 and 4`);
      if (lookup){
        const entry = lookup(value.assetId);
        if (!entry) fail(`材质目录中没有 ${value.assetId}`, `The material library has no ${value.assetId}`);
        if (!fits(entry, surface)) fail(`${value.assetId} 不适用于${where}`, `${value.assetId} does not suit ${where}`);
      }
      return cleanFinish(value);
    };
    const groups = {roomFloors:{}, furnitureSlots:{}, wallFaces:{}};
    for (const name of GROUPS){
      const source = raw[name], {exists, slots} = rules[name];
      if (source === undefined) continue;
      if (!record(source)) fail(`外观数据 ${name} 必须是对象`, `Appearance ${name} must be an object`);
      for (const [id, value] of Object.entries(source)){
        if (!safeKey(id)) fail(`外观数据含无效编号：${id}`, `Invalid appearance identifier: ${id}`);
        if (!slots){
          if (unchanged(name, id, undefined, value)){
            if (exists(id)) groups[name][id] = cleanFinish(value);
            continue;
          }
          if (!exists(id)) fail(`房间不存在：${id}`, `Room not found: ${id}`);
          groups[name][id] = strictFinish(value, 'floor', tr(`房间 ${id} 地面`, `the floor of room ${id}`));
          continue;
        }
        if (!record(value)) fail(`外观数据 ${name}.${id} 必须是对象`, `Appearance ${name}.${id} must be an object`);
        const entry = {}, allowed = exists(id) ? slots(id) : [];
        for (const [slot, finish] of Object.entries(value)){
          if (unchanged(name, id, slot, finish)){
            if (allowed.includes(slot)) entry[slot] = cleanFinish(finish);
            continue;
          }
          if (name === 'furnitureSlots'){
            const type = sets.furniture.get(id);
            if (!exists(id)) fail(`家具不存在：${id}`, `Furniture not found: ${id}`);
            if (!allowed.includes(slot)) fail(`家具 ${id}（${type}）没有部位 ${slot}`, `Furniture ${id} (${type}) has no part ${slot}`);
            entry[slot] = strictFinish(finish, surfaceOf(type, slot), tr(`家具 ${id} 的${slotLabel(slot, type)}`, `${slotLabel(slot, type)} of furniture ${id}`));
          } else {
            if (!exists(id)) fail(`墙面标识不存在：${id}`, `Wall identifier not found: ${id}`);
            if (!allowed.includes(slot)) fail(`墙面只有 left 和 right 两侧：${slot}`, `Walls only have left and right sides: ${slot}`);
            entry[slot] = strictFinish(finish, 'wall', tr(`墙 ${id} 的 ${slot} 侧`, `the ${slot} side of wall ${id}`));
          }
        }
        if (Object.keys(entry).length) groups[name][id] = ordered(entry, allowed);
      }
    }
    return finalize(groups);
  }

  function setAt(state, name, id, slot, finish){
    const order = name === 'wallFaces' ? SIDES : SLOT_ORDER;
    if (!record(state) || !safeKey(id) || (name !== 'roomFloors' && !order.includes(slot)))
      throw new Error(tr('外观绑定目标无效', 'Invalid appearance target'));
    const clean = finish == null ? null : cleanFinish(finish);
    if (finish != null && !clean) throw new Error(tr('饰面数据无效', 'Invalid finish data'));
    const current = record(state.appearance) ? state.appearance : {};
    const groups = Object.fromEntries(GROUPS.map(key => [key, record(current[key]) ? {...current[key]} : {}]));
    const group = groups[name];
    if (slot === undefined){
      if (clean) group[id] = clean; else delete group[id];
    } else {
      const entry = {...(record(group[id]) ? group[id] : {})};
      if (clean) entry[slot] = clean; else delete entry[slot];
      if (Object.keys(entry).length) group[id] = ordered(entry, order); else delete group[id];
    }
    const next = finalize(groups);
    if (next) state.appearance = next; else delete state.appearance;
    return state;
  }
  const setFurnitureSlot = (state, fid, slot, finish) => setAt(state, 'furnitureSlots', fid, slot, finish);
  const setWallFace = (state, mountId, side, finish) => setAt(state, 'wallFaces', mountId, side, finish);
  // 地面贴图带有计价材料时，同一次修改也更新房间的预算材料（该键存在于 plan.materials 时）。
  function setRoomFloor(state, roomId, finish, {catalog, materials} = {}){
    setAt(state, 'roomFloors', roomId, undefined, finish);
    const key = finish && typeof catalog?.get === 'function' ? catalog.get(finish.assetId)?.floorMat : null;
    if (key && materials && Object.hasOwn(materials, key)){
      const rooms = state.rooms = record(state.rooms) ? state.rooms : {};
      rooms[roomId] = {...rooms[roomId], mat:key};
    }
    return state;
  }

  // 地面贴图对应一种计价材料（catalog floorMat）。两者不一致时以本次改动的一方为准：
  // 只换了贴图就同步计价材料；只换了计价材料（面板、AI 的 setRoom 等）就移除旧贴图，避免 3D 与预算各说各话。
  function alignFloors(state, previous, {catalog, materials} = {}){
    const floors = state?.appearance?.roomFloors;
    if (!record(floors) || typeof catalog?.get !== 'function' || !record(materials)) return state;
    const removed = [];
    for (const [roomId, finish] of Object.entries(floors)){
      const key = catalog.get(finish?.assetId)?.floorMat, room = state.rooms?.[roomId];
      if (!key || !Object.hasOwn(materials, key) || !record(room) || room.mat === key) continue;
      const finishChanged = !sameFinish(previous?.appearance?.roomFloors?.[roomId], finish);
      const matChanged = previous?.rooms?.[roomId]?.mat !== room.mat;
      if (finishChanged && !matChanged) room.mat = key;
      else removed.push(roomId);
    }
    for (const roomId of removed) setRoomFloor(state, roomId, null);
    return state;
  }

  function copyFurniture(state, fromId, toId){
    const slots = state?.appearance?.furnitureSlots?.[fromId];
    if (!record(slots)) return state;
    for (const [slot, finish] of Object.entries(slots)) setFurnitureSlot(state, toId, slot, finish);
    return state;
  }
  // 墙面饰面以持久挂装标识定位；墙还没有标识时就地创建，与挂装家具的做法一致。
  function ensureWallMountId(plan, wallKey, makeId){
    const ids = plan.wallMountIds ??= {};
    if (!ids[wallKey]){
      const used = new Set(Object.values(ids));
      let id;
      do { id = 'wall-' + makeId(); } while (used.has(id));
      ids[wallKey] = id;
    }
    return ids[wallKey];
  }
  // 弧墙被反向描述后，沿墙方向的左右两侧互换，实际饰面位置不动。
  function flipWallFaces(appearance, mountId){
    const entry = appearance?.wallFaces?.[mountId];
    if (!record(entry)) return appearance;
    const {left, right} = entry;
    delete entry.left; delete entry.right;
    if (right) entry.left = right;
    if (left) entry.right = left;
    return appearance;
  }

  // 预览与方案合并成完整视图。preview 结构同 appearance，值为 null 表示预览中移除。
  function effective(base, preview){
    const out = {version:1, roomFloors:{}, furnitureSlots:{}, wallFaces:{}};
    for (const source of [base, preview]){
      if (!record(source)) continue;
      for (const name of GROUPS){
        const group = source[name];
        if (!record(group)) continue;
        for (const [id, value] of Object.entries(group)){
          if (!safeKey(id)) continue;
          if (name === 'roomFloors'){
            const finish = value === null ? null : cleanFinish(value);
            if (finish) out.roomFloors[id] = finish;
            else if (value === null) delete out.roomFloors[id];
            continue;
          }
          if (value === null){ delete out[name][id]; continue; }
          if (!record(value)) continue;
          const entry = {...out[name][id]};
          for (const [slot, finish] of Object.entries(value)){
            if (!safeKey(slot)) continue;
            const clean = finish === null ? null : cleanFinish(finish);
            if (clean) entry[slot] = clean;
            else if (finish === null) delete entry[slot];
          }
          if (Object.keys(entry).length) out[name][id] = entry;
          else delete out[name][id];
        }
      }
    }
    return out;
  }

  const KIND = {roomFloors:'roomFloor', furnitureSlots:'furnitureSlot', wallFaces:'wallFace'};
  // 逐项列出两份外观的差异，供 AI 试搭清单与局部应用使用。
  function diffItems(before, after){
    const a = effective(before), b = effective(after), items = [];
    for (const name of GROUPS){
      const ids = [...new Set([...Object.keys(a[name]), ...Object.keys(b[name])])];
      for (const id of ids){
        if (name === 'roomFloors'){
          const x = a[name][id] || null, y = b[name][id] || null;
          if (!sameFinish(x, y)) items.push({kind:KIND[name], target:id, before:x, after:y, path:['state', 'appearance', name, id]});
          continue;
        }
        const left = a[name][id] || {}, right = b[name][id] || {};
        for (const slot of [...new Set([...Object.keys(left), ...Object.keys(right)])]){
          const x = left[slot] || null, y = right[slot] || null;
          if (sameFinish(x, y)) continue;
          items.push({kind:KIND[name], target:id, [name === 'wallFaces' ? 'side' : 'slot']:slot,
            before:x, after:y, path:['state', 'appearance', name, id, slot]});
        }
      }
    }
    return items;
  }
  // 差异项转成一组 editScene 改动；io 会为这些路径预置外观及中间容器。
  const toSceneChanges = items => items.map(item => item.after
    ? {action:item.before ? 'replace' : 'add', path:[...item.path], value:{...item.after}}
    : {action:'remove', path:[...item.path]});

  const api = {
    SLOTS, KINDS, slotsFor, slotLabel, sidesFor, surfaceOf, fits,
    contextFor, normalize, validate, finishKey, sameFinish, cleanFinish,
    setFurnitureSlot, setRoomFloor, setWallFace, alignFloors, copyFurniture, flipWallFaces, ensureWallMountId,
    effective, diffItems, toSceneChanges,
  };
  globalThis.InteriorAppearanceModel = api;
  if (globalThis.App) globalThis.App.appearanceModel = api;
})();
