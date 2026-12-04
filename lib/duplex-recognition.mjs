import { validateImportedFurniture, validatePlan, validateRecognizedOpeningModels } from './codex/plan.mjs';

const ELEVATION_SOURCES = new Set(['drawing', 'estimated', 'user']);
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const coordinate = value => Number.isFinite(value) && Math.abs(value) <= 100_000_000;
const label = (value, fallback) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : fallback;
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const point = (value, count) => Array.isArray(value) && value.length === count && value.every(coordinate);

export function requestsDuplexRecognition(names, note) {
  const lower = /下层|下楼|一层|一楼|首层|\b1F\b/i;
  const upper = /上层|上楼|二层|二楼|\b2F\b/i;
  const both = value => lower.test(value) && upper.test(value);
  const several = /多楼层|两层|上下[两二]?[层楼]/i;
  const duplex = /复式|跃层|\bduplex\b/i;
  const oneFloor = /(?:只|仅)(?:要|需|识别|看|导入|处理){0,3}\s*(?:单层|一层|二层|上层|下层|首层|[12]\s*[fF])(?:图纸|平面图)?(?:[，。；、\s]|$)/;
  if (oneFloor.test(note) && !both(note) && !several.test(note)) return false;
  if (duplex.test(note) || several.test(note) || both(note) || both(names.join(' '))) return true;
  return names.some(name => several.test(name) || (duplex.test(name) && !lower.test(name) && !upper.test(name)));
}

function geometryBounds(plan) {
  // Plan bounds can contain generous margins. Use room geometry when checking whether levels overlap.
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const room of plan.rooms) {
    for (const [x, y] of room.poly) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return { left, right, top, bottom };
}

function inBounds([x, y], bounds, margin = 0) {
  return x >= bounds.left - margin && x <= bounds.right + margin &&
    y >= bounds.top - margin && y <= bounds.bottom + margin;
}

function overlapping(a, b) {
  return Math.min(a.right, b.right) > Math.max(a.left, b.left) &&
    Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
}

function normalizeVoid(raw, ids, bounds) {
  if (!isRecord(raw) || !identifier(raw.id) || ids.has(raw.id) || !Array.isArray(raw.poly) ||
      raw.poly.length < 3 || raw.poly.length > 200 || !raw.poly.every(value => point(value, 2))) return null;
  const poly = raw.poly.map(([x, y]) => [x, y]);
  if (poly.length > 3 && poly[0][0] === poly.at(-1)[0] && poly[0][1] === poly.at(-1)[1]) poly.pop();
  const [originX, originY] = poly[0];
  const area = poly.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = poly[(i + 1) % poly.length];
    return sum + (x - originX) * (nextY - originY) - (nextX - originX) * (y - originY);
  }, 0);
  if (new Set(poly.map(value => value.join(','))).size !== poly.length || Math.abs(area) < 2 ||
      !poly.every(value => inBounds(value, bounds, 300))) return null;
  ids.add(raw.id);
  return { id: raw.id, name: label(raw.name, '楼板洞口'), poly };
}

function normalizeStair(raw, ids, floors, bounds) {
  if (!isRecord(raw) || !identifier(raw.id) || ids.has(raw.id) ||
      !Number.isFinite(raw.width) || raw.width < 200 || raw.width > 8000 ||
      !Array.isArray(raw.path) || raw.path.length < 2 || raw.path.length > 100 ||
      !raw.path.every(value => point(value, 3))) return null;
  const from = floors.get(raw.fromFloorId), to = floors.get(raw.toFloorId);
  if (!from || !to || from.elevation >= to.elevation) return null;
  const path = raw.path.map(value => [...value]);
  const start = path[0], end = path.at(-1);
  if (Math.abs(start[2] - from.elevation) > 20 || Math.abs(end[2] - to.elevation) > 20 ||
      !inBounds(start, bounds.get(from.id), raw.width / 2 + 300) ||
      !inBounds(end, bounds.get(to.id), raw.width / 2 + 300)) return null;
  start[2] = from.elevation;
  end[2] = to.elevation;
  const fromBounds = bounds.get(from.id), toBounds = bounds.get(to.id);
  const projectedExtent = {
    left: Math.min(fromBounds.left, toBounds.left), right: Math.max(fromBounds.right, toBounds.right),
    top: Math.min(fromBounds.top, toBounds.top), bottom: Math.max(fromBounds.bottom, toBounds.bottom),
  };
  for (let i = 1; i < path.length; i++) {
    const [previousX, previousY, previousZ] = path[i - 1];
    const [x, y, z] = path[i];
    if (z < previousZ || Math.hypot(x - previousX, y - previousY) < 1 ||
        !inBounds(path[i], projectedExtent, raw.width / 2 + 300)) return null;
  }
  ids.add(raw.id);
  return {id: raw.id, fromFloorId: from.id, toFloorId: to.id, path, width: raw.width};
}

function invalid(error) {
  return { ok: false, error };
}

export function validateDuplexBuilding(raw) {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.floors) ||
      raw.floors.length < 2 || raw.floors.length > 12 || !Array.isArray(raw.stairs) || raw.stairs.length > 64) {
    return invalid('复式识别需要至少两层完整户型和楼梯记录。请核对上下层图纸。');
  }

  const floors = new Map(), bounds = new Map(), elevations = new Set();
  for (const floor of raw.floors) {
    if (!isRecord(floor) || !identifier(floor.id) || floors.has(floor.id) || !Number.isFinite(floor.elevation) || Math.abs(floor.elevation) > 100_000 ||
        !ELEVATION_SOURCES.has(floor.elevationSource) || elevations.has(floor.elevation)) {
      return invalid('楼层编号或标高无效。请核对各层的名称和层高。');
    }

    const name = label(floor.name, floor.id);
    const normalized = validatePlan(floor.plan);
    if (!normalized.ok) return invalid(`${name}缺少有效的平面图：${normalized.error}`);
    const plan = validateRecognizedOpeningModels(normalized.plan);
    const extent = geometryBounds(plan);
    const rawFurniture = floor.state?.furniture ?? floor.furniture ?? [];
    if (!Array.isArray(rawFurniture)) return invalid(`${name}的家具数据格式无效。`);
    const furniture = validateImportedFurniture(rawFurniture, plan.bounds);
    if (!Array.isArray(floor.voids) || floor.voids.length > 64) return invalid(`${name}缺少楼板洞口清单。`);
    const voidIds = new Set();
    const voids = floor.voids.map(value => normalizeVoid(value, voidIds, extent));
    if (voids.includes(null)) return invalid(`${name}有无法定位或形状无效的楼板洞口。`);

    bounds.set(floor.id, extent);
    elevations.add(floor.elevation);
    floors.set(floor.id, {id: floor.id, name, elevation: floor.elevation,
      elevationSource: floor.elevationSource, plan, state: {furniture}, voids});
  }

  const ordered = [...floors.values()].sort((first, second) => first.elevation - second.elevation);
  for (let i = 1; i < ordered.length; i++) {
    if (!overlapping(bounds.get(ordered[i - 1].id), bounds.get(ordered[i].id))) {
      return invalid(`${ordered[i - 1].name}和${ordered[i].name}没有对齐到同一建筑坐标。请核对共用轴线、外墙或楼梯口。`);
    }
  }

  const stairIds = new Set();
  const stairs = raw.stairs.map(stair => normalizeStair(stair, stairIds, floors, bounds));
  if (stairs.includes(null)) return invalid('楼梯路径、连接楼层或平台标高不一致。请核对上下层楼梯口。');

  const activeFloorId = floors.has(raw.activeFloorId) ? raw.activeFloorId : ordered[0].id;
  const building = {version: 1, activeFloorId, floors: ordered, stairs};
  return {ok: true, building, activeFloor: floors.get(activeFloorId)};
}

export function duplexRecognitionNotes(building) {
  const estimated = building.floors.filter(floor => floor.elevationSource === 'estimated');
  return [
    estimated.length ? `${estimated.map(floor => floor.name + ' ' + floor.elevation + ' mm').join('、')}标高为估算值，请按原图或现场实测复核。` : '',
    building.stairs.length ? '' : '原图未确认可连接的楼梯，楼梯位置和两层的对应关系请复核。',
  ].filter(Boolean);
}
