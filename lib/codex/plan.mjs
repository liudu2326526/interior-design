/**
 * 方案相关的纯函数：从 codex 回复里抠 JSON、解析对话补丁（契约 §4）、校验 Plan（契约 §1）。
 * 不依赖 HTTP，方便单独测试。
 */

import '../../js/furniture-catalog.js';
import '../../js/furniture-height.js';
import '../../js/lamp-model.js';
import '../../js/window-height.js';
import '../../js/swing-door-groups.js';
import { getOpenRecognitionModel } from '../open-furniture-recognition.mjs';

const heightModel = globalThis.InteriorFurnitureHeight;
const lampModel = globalThis.InteriorLampModel;
const windowHeight = globalThis.InteriorWindowHeights;
const groupSwingDoors = globalThis.InteriorSwingDoorGroups;

/** 允许的对话操作（契约 §4）。 */
export const PATCH_OPS = new Set([
  'moveFurniture',
  'placeFurniture',
  'rotateFurniture',
  'resizeFurniture',
  'addFurniture',
  'deleteFurniture',
  'setRoom',
  'demolishWall',
  'restoreWall',
  'setPlan',
  'editScene',
  'addDecor',
]);

/** 默认材料表（与 data/empty-plan.json 一致）。 */
export const DEFAULT_MATERIALS = {
  wood: { name: '橡木地板', price: 320, sw: '#d8b88a' },
  walnut: { name: '胡桃木地板', price: 380, sw: '#9b7250' },
  tile800: { name: '800 地砖', price: 220, sw: '#ebe6dc' },
  tile600: { name: '600 地砖', price: 160, sw: '#dfe3e1' },
  marble: { name: '大理石', price: 650, sw: '#f1eee8' },
  antislip: { name: '300 防滑砖', price: 140, sw: '#d3d8d4' },
  terrazzo: { name: '水磨石', price: 280, sw: '#e6dfd3' },
  carpet: { name: '满铺地毯', price: 200, sw: '#c9c3d3' },
};

const WALL_KINDS = new Set(['e', 'b', 'n', 'low']);
const ROOM_TYPES = new Set(['living','dining','bedroom','kitchen','bathroom','balcony','hallway','storage','study','terrace','other']);
const MAX_OPS = 200;
const SCENE_FIELDS = {
  plan: new Set(['name', 'bounds', 'walls', 'wins', 'windowHeights', 'doors', 'slides', 'openingModels', 'rooms', 'materials', 'wallMountIds']),
  state: new Set(['furniture', 'rooms', 'demolished', 'measures', 'ceiling', 'mep', 'appearance']),
};
const SCENE_ACTIONS = new Set(['add', 'replace', 'remove']);
const UNSAFE_SCENE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const { types, ceilingTypes: CEILING_FURNITURE_TYPES } = globalThis.InteriorFurnitureCatalog;
const FURNITURE_TYPES = new Set(types);
const COMPONENT_PART_SHAPES = new Set(['box', 'cylinder', 'stairs', 'winder']);
const TABLE_TOP_SHAPES = new Set(['rect', 'round', 'oval']);
const MAX_COMPONENT_PARTS = 48;
const MAX_COMPONENT_HEIGHT = 10_000;
const MAX_FURNITURE_ASSETS = 8;
const MAX_ASSET_SIDE = 10_000;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isFiniteNumber = (v) => isNum(v);
const validDoorHead = value => Number.isInteger(value) && value > 0 && value <= 30000;
const normalizeDegrees = (value) => ((value % 360) + 360) % 360;
const isFurnitureColor = (value) => typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);

/** 从第一个 `{` / `[` 开始做括号配对（跳过字符串里的括号），返回第一个完整 JSON 文本。 */
function firstBalanced(text) {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * 从任意文本里取 JSON：先试整段，再试 ``` 围栏，最后从第一个括号做配对。
 * 解析不出来返回 null。
 */
export function extractJson(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const trimmed = text.trim();
  const candidates = [];

  const fence = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/g;
  let match;
  while ((match = fence.exec(trimmed))) {
    const body = match[1].trim();
    if (body) candidates.push(body);
  }
  candidates.push(trimmed);
  const balanced = firstBalanced(trimmed);
  if (balanced && balanced !== trimmed) candidates.push(balanced);

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* 下一个 */
    }
  }
  return null;
}

function cloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

function validScenePath(path) {
  if (!Array.isArray(path) || path.length < 2 || typeof path[0] !== 'string' || !Object.hasOwn(SCENE_FIELDS, path[0])) return false;
  if (!SCENE_FIELDS[path[0]].has(path[1])) return false;
  return path.every(key => typeof key === 'string'
    ? key.length > 0 && !UNSAFE_SCENE_KEYS.has(key)
    : Number.isInteger(key) && key >= 0 && key < 2 ** 32 - 1);
}

function isSceneData(value) {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (item === null || typeof item === 'string' || typeof item === 'boolean' || isNum(item)) continue;
    if (Array.isArray(item)) {
      for (const member of item) pending.push(member);
      continue;
    }
    if (typeof item !== 'object' || Object.getPrototypeOf(item) !== Object.prototype) return false;
    for (const [key, member] of Object.entries(item)) {
      if (UNSAFE_SCENE_KEYS.has(key)) return false;
      pending.push(member);
    }
  }
  return true;
}

// plan.wallMountIds 只能追加：给尚无标识的墙建标识。删除或改写已有条目会让挂装物件、墙饰面和水电点位失去宿主。
// 服务端不知道当前方案，只拒绝 remove、单项 replace 和格式错误；整表替换是否保留全部已有条目由页面核对。
const WALL_ADDRESS = /^w(?:0|[1-9]\d*)$/;
const WALL_MOUNT_ID = /^wall-[a-zA-Z0-9_-]{1,80}$/;
function wallMountIdsChangeValid({ action, path, value }) {
  if (path[0] !== 'plan' || path[1] !== 'wallMountIds') return true;
  if (action === 'remove' || path.length > 3) return false;
  if (path.length === 3) return action === 'add' && WALL_ADDRESS.test(path[2]) && typeof value === 'string' && WALL_MOUNT_ID.test(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const ids = Object.values(value);
  return Object.keys(value).every(key => WALL_ADDRESS.test(key)) && ids.every(id => typeof id === 'string' && WALL_MOUNT_ID.test(id)) &&
    new Set(ids).size === ids.length;
}

function normalizeSceneEdit(op) {
  if (!Array.isArray(op.changes) || !op.changes.length || op.changes.length > MAX_OPS) {
    throw new Error(`方案编辑需要提供 1 至 ${MAX_OPS} 项改动，本次改动未应用。`);
  }
  const changes = op.changes.map((change, index) => {
    if (!change || !SCENE_ACTIONS.has(change.action) || !validScenePath(change.path)) {
      throw new Error(`方案编辑的第 ${index + 1} 项操作或路径无效，本次改动未应用。`);
    }
    const { action, path, value } = change;
    if (!wallMountIdsChangeValid(change)) {
      throw new Error(`方案编辑的第 ${index + 1} 项：挂装标识只能为尚无标识的墙追加，不能删除或改写已有条目，本次改动未应用。`);
    }
    if (action === 'remove') return { action, path };
    if (!Object.hasOwn(change, 'value') || !isSceneData(value)) {
      throw new Error(`方案编辑的第 ${index + 1} 项缺少有效数据，本次改动未应用。`);
    }
    return { action, path, value };
  });
  return { op: 'editScene', changes };
}

/** AI 试搭新增软装（契约 §4 addDecor）。这里只校验结构并去掉未知字段；安装位置与尺寸范围由浏览器逐项核对。 */
const DECOR_KINDS = new Set(['drape', 'wallart', 'walllamp', 'tablelamp', 'floorlamp', 'pendant', 'plant']);
const DECOR_REF = /^new-[a-z0-9-]{1,32}$/;
const DECOR_MOUNT_FIELDS = {
  window: ['room', 'drop', 'overhang', 'open'],
  wall: ['room', 'along', 'centerHeight'],
};
const shortId = value => typeof value === 'string' && value.length > 0 && value.length <= 120 && !UNSAFE_SCENE_KEYS.has(value);
class DecorError extends Error {}
// 结构无效的 addDecor 只让该项失败（与页面 resolveBatch 逐项成败一致）：去掉其余字段，以 invalid 写明原因交给页面，
// 试搭清单把这一行标为无效，同一回复的文字和其他操作照常。
function normalizeDecorOp(item, refs) {
  try {
    return cleanDecorOp(item, refs);
  } catch (error) {
    if (!(error instanceof DecorError)) throw error;
    const flagged = { op: 'addDecor', invalid: error.message };
    if (typeof item.ref === 'string' && item.ref) flagged.ref = item.ref.slice(0, 40);
    if (DECOR_KINDS.has(item.kind)) flagged.kind = item.kind;
    if (typeof item.name === 'string' && item.name.trim()) flagged.name = item.name.trim().slice(0, 40);
    return flagged;
  }
}
function cleanDecorOp(item, refs) {
  const bad = (why) => { throw new DecorError(why); };
  if (typeof item.ref !== 'string' || !DECOR_REF.test(item.ref)) bad('ref 需为 new- 开头的小写编号');
  if (refs.has(item.ref)) bad(`编号 ${item.ref} 重复`);
  refs.add(item.ref);
  if (!DECOR_KINDS.has(item.kind)) bad('类型不受支持');
  const mount = item.mount;
  if (!mount || typeof mount !== 'object' || Array.isArray(mount)) bad('缺少安装位置');
  const kinds = ['window', 'wall', 'ceiling', 'floor', 'surface'].filter(key => mount[key] !== undefined);
  if (kinds.length !== 1) bad('需要且只能有一种安装方式');
  const [kind] = kinds, clean = {};
  if (kind === 'window' || kind === 'wall') {
    if (!shortId(mount[kind])) bad('安装目标无效');
    // 窗帘挂到窗 winN 或推拉门 slideN（plan.wins / plan.slides 下标）。
    if (kind === 'window' && !/^(?:win|slide)(?:0|[1-9]\d{0,4})$/.test(mount.window)) bad('窗或推拉门编号无效（winN 或 slideN）');
    clean[kind] = mount[kind];
    for (const key of DECOR_MOUNT_FIELDS[kind]) {
      if (mount[key] === undefined) continue;
      if (key === 'room' ? !shortId(mount[key]) : key === 'drop' ? !['floor', 'sill'].includes(mount[key]) : !isNum(mount[key])) bad(`安装参数 ${key} 无效`);
      clean[key] = mount[key];
    }
  } else if (kind === 'surface') {
    if (!shortId(mount.surface)) bad('台面家具编号无效');
    clean.surface = mount.surface;
  } else {
    const point = mount[kind], keys = kind === 'ceiling' ? ['cx', 'cy', 'hang'] : ['cx', 'cy', 'rot'];
    if (!point || typeof point !== 'object' || !isNum(point.cx) || !isNum(point.cy)) bad('需要坐标 cx、cy');
    clean[kind] = {};
    for (const key of keys) {
      if (point[key] === undefined) continue;
      if (!isNum(point[key])) bad(`安装参数 ${key} 无效`);
      clean[kind][key] = point[key];
    }
  }
  const op = { op: 'addDecor', ref: item.ref, kind: item.kind, mount: clean };
  if (typeof item.name === 'string' && item.name.trim()) op.name = item.name.trim().slice(0, 40);
  if (typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color)) op.color = item.color;
  if (typeof item.layer === 'string' && heightModel.DRAPE_LAYERS.includes(item.layer)) op.layer = item.layer;
  for (const key of ['w', 'd', 'h']) {
    if (item[key] === undefined) continue;
    if (!isNum(item[key])) bad(`尺寸 ${key} 无效`);
    op[key] = item[key];
  }
  if (item.light !== undefined) {
    const light = item.light;
    if (!light || typeof light !== 'object' || Array.isArray(light) ||
        (light.kelvin !== undefined && !(isNum(light.kelvin) && light.kelvin >= 1800 && light.kelvin <= 10000)) ||
        (light.intensity !== undefined && !(isNum(light.intensity) && light.intensity >= 0 && light.intensity <= 100))) bad('灯光参数无效');
    op.light = {};
    if (light.kelvin !== undefined) op.light.kelvin = light.kelvin;
    if (light.intensity !== undefined) op.light.intensity = light.intensity;
  }
  return op;
}

function normalizeOps(value) {
  if (!Array.isArray(value)) return [];
  if (value.length > MAX_OPS && value.some(item => item?.op === 'editScene')) {
    throw new Error(`本次操作超过 ${MAX_OPS} 项，本次改动未应用。`);
  }
  const out = [], decorRefs = new Set();
  for (const item of value.slice(0, MAX_OPS)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (typeof item.op !== 'string' || !PATCH_OPS.has(item.op)) continue;
    if (item.op === 'editScene') {
      out.push(normalizeSceneEdit(item));
      continue;
    }
    if (item.op === 'addDecor') {
      out.push(normalizeDecorOp(item, decorRefs));
      continue;
    }
    const clean = cloneJson(item);
    if (clean) out.push(clean);
  }
  return out;
}

function sanitizeFocus(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const focus = {};
  if (typeof value.room === 'string' && value.room) focus.room = value.room;
  if (Array.isArray(value.furn)) focus.furn = value.furn.filter((id) => typeof id === 'string').slice(0, 50);
  if (value.ceiling && ['zone', 'edge', 'fixture'].includes(value.ceiling.kind) &&
      typeof value.ceiling.id === 'string' && value.ceiling.id.length > 0 && value.ceiling.id.length <= 120) {
    focus.ceiling = { kind: value.ceiling.kind, id: value.ceiling.id };
  }
  return Object.keys(focus).length ? focus : null;
}

/**
 * 解析 codex 的最终回答（契约 §4）。
 * 解析失败时按契约降级为 `{reply: 原文, ops: []}`；无效的 editScene 报错，阻止提交同一回复中的其他操作；
 * 结构无效的 addDecor 只把该项标为 `invalid`，不影响其他操作。
 */
export function parsePatch(text) {
  const raw = typeof text === 'string' ? text : '';
  const parsed = extractJson(raw);

  if (Array.isArray(parsed)) {
    const ops = normalizeOps(parsed);
    return { reply: ops.length ? '已更新方案。' : raw.trim(), ops };
  }

  if (parsed && typeof parsed === 'object') {
    if (parsed.op === 'editScene' && !Array.isArray(parsed.ops)) {
      throw new Error('方案编辑缺少 ops 列表，本次改动未应用。');
    }
    const ops = normalizeOps(parsed.ops);
    const furniture = Object.hasOwn(parsed, 'furniture') ? normalizeFurnitureAssets(parsed.furniture) : [];
    const reply = typeof parsed.reply === 'string' && parsed.reply.trim()
      ? parsed.reply.trim()
      : furniture.length ? '已生成家具素材。' : ops.length ? '已更新方案。' : raw.trim();
    const result = { reply, ops };
    if (furniture.length) result.furniture = furniture;
    const focus = sanitizeFocus(parsed.focus);
    if (focus) result.focus = focus;
    return result;
  }

  return { reply: raw.trim(), ops: [] };
}

function rect4(value) {
  if (!Array.isArray(value) || value.length < 4) return null;
  const [x0, y0, x1, y1] = value.slice(0, 4).map(Number);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

function point(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  const [x, y] = value.slice(0, 2).map(Number);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function poly(value) {
  if (!Array.isArray(value)) return null;
  const points = [];
  for (const p of value) {
    const pt = point(p);
    if (pt) points.push(pt);
  }
  if (points.length >= 4 && points[0][0] === points[points.length - 1][0] && points[0][1] === points[points.length - 1][1]) {
    points.pop();
  }
  return points.length >= 3 ? points : null;
}

function centroid(points) {
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
  }
  return [Math.round(x / points.length), Math.round(y / points.length)];
}

// The left normal puts positive sweeps clockwise in the plan's y-down coordinates.
export function arcGeometry(from, to, sweep) {
  if (!from || !to || !isNum(sweep) || Math.abs(sweep) < 0.5 || Math.abs(sweep) > 180) return null;
  const angle = sweep * Math.PI / 180;
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const radius = Math.hypot(dx, dy) / (2 * Math.sin(Math.abs(angle) / 2));
  const offset = Math.abs(sweep) === 180 ? 0 : 0.5 / Math.tan(angle / 2);
  const cx = from[0] / 2 + to[0] / 2 - dy * offset;
  const cy = from[1] / 2 + to[1] / 2 + dx * offset;
  if (!isNum(radius) || radius <= 0 || ![cx - radius, cx + radius, cy - radius, cy + radius].every(isNum)) return null;
  return { cx, cy, radius, start: Math.atan2(from[1] - cy, from[0] - cx), angle };
}

/** Sample curved polygon edges without replacing the source vertices or edge indices. */
export function roomOutlinePoints(points, arcs = []) {
  if (points.length < 3 || !arcs.length) return points;
  const byEdge = new Map(arcs.filter(Boolean).map(({ edge, sweep }) => [edge, sweep]));
  return points.flatMap((from, i) => {
    const sweep = byEdge.get(i);
    const curve = sweep === undefined ? null : arcGeometry(from, points[(i + 1) % points.length], sweep);
    if (!curve) return [from];
    const count = Math.ceil(Math.abs(sweep) / 5);
    const samples = [from];
    for (let step = 1; step < count; step++) {
      const angle = curve.start + curve.angle * step / count;
      samples.push([curve.cx + curve.radius * Math.cos(angle), curve.cy + curve.radius * Math.sin(angle)]);
    }
    return samples;
  });
}

function normalizeArcBand(raw) {
  const { from, to, sweep, thickness } = raw ?? {};
  const isEndpoint = (p) => Array.isArray(p) && p.length === 2 && isNum(p[0]) && isNum(p[1]);
  if (!isEndpoint(from) || !isEndpoint(to) || !isNum(thickness) || thickness <= 0) return null;
  const arc = arcGeometry(from, to, sweep);
  if (!arc || thickness / 2 >= arc.radius) return null;
  const outer = arc.radius + thickness / 2;
  if (![arc.cx - outer, arc.cx + outer, arc.cy - outer, arc.cy + outer].every(isNum)) return null;
  return { from: [...from], to: [...to], sweep, thickness };
}

const isArcBand = (raw) => raw && typeof raw === 'object' && !Array.isArray(raw) &&
  ['from', 'to', 'sweep', 'thickness'].some(key => Object.hasOwn(raw, key));

function normalizeRoomArcs(rawArcs, original, points) {
  const arcs = [];
  // Filtering an invalid vertex would move the arc to a different edge.
  if (!original.every(p => point(p))) return arcs;
  const seen = new Set();
  for (const arc of rawArcs) {
    const { edge, sweep } = arc ?? {};
    if (!Number.isInteger(edge) || edge < 0 || edge >= points.length || seen.has(edge)) continue;
    if (!arcGeometry(points[edge], points[(edge + 1) % points.length], sweep)) continue;
    seen.add(edge);
    arcs.push({ edge, sweep });
  }
  return arcs;
}

// The height resolver accepts the same rectangular or curved opening geometry as the editor.
function heightSpan(span){
  if (Array.isArray(span)) return {rect:span,kind:span[4],height:span[5]};
  const arc=arcGeometry(span.from,span.to,span.sweep);
  return {curve:{...arc,sweep:arc.angle,thickness:span.thickness},kind:span.kind,height:span.height};
}

export function growArcBounds(grow, from, to, sweep, thickness = 0) {
  const { cx, cy, radius, start, angle } = arcGeometry(from, to, sweep);
  const fullTurn = 2 * Math.PI;
  const spans = [start, start + angle];
  for (const bearing of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    const delta = (bearing - start) * Math.sign(angle);
    const progress = ((delta % fullTurn) + fullTurn) % fullTurn;
    if (progress <= Math.abs(angle)) spans.push(bearing);
  }
  for (const bearing of spans) {
    for (const distance of thickness ? [radius - thickness / 2, radius + thickness / 2] : [radius]) {
      grow(cx + distance * Math.cos(bearing), cy + distance * Math.sin(bearing));
    }
  }
}

/**
 * 校验并规整 Plan（契约 §1）。
 * 宽容：能修的字段就地修（矩形反序、缺 kind、缺材料），结构性错误返回 {ok:false,error}。
 * @returns {{ok:true, plan:object} | {ok:false, error:string}}
 */
export function validatePlan(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Plan 必须是 JSON 对象' };
  }

  const walls = [];
  if (Array.isArray(raw.walls)) {
    for (const w of raw.walls) {
      if (isArcBand(w)) {
        const arc = normalizeArcBand(w);
        if (!arc) continue;
        arc.kind = WALL_KINDS.has(w.kind) ? w.kind : 'n';
        if (isNum(w.height) && w.height > 0) arc.height = w.height;
        walls.push(arc);
        continue;
      }
      const tuple = Array.isArray(w);
      const rect = rect4(tuple ? w : w?.rect);
      if (!rect) continue;
      const kind = tuple ? w[4] : w.kind;
      const height = tuple ? w[5] : w.height;
      const wall = [...rect, WALL_KINDS.has(kind) ? kind : 'n'];
      if (isNum(height) && height > 0) wall.push(height);
      walls.push(wall);
    }
  }

  const wins = [], windowIndices = new Map();
  if (Array.isArray(raw.wins)) {
    for (const [index,w] of raw.wins.entries()) {
      const window = isArcBand(w) ? normalizeArcBand(w) : rect4(Array.isArray(w) ? w : w?.rect);
      if (window) {
        windowIndices.set(index,wins.length);
        wins.push(window);
      }
    }
  }

  // Skipping malformed geometry would change the meaning of every later indexed reference.
  if (raw.wallMountIds && walls.length !== (raw.walls?.length ?? 0)) {
    return {ok:false,error:'带安装关系的墙几何无效'};
  }
  const wallMountIds = heightModel.normalizeWallIds(raw.wallMountIds,walls.length);
  let windowHeights;
  try {
    const source = windowHeight.normalizeMap(raw.windowHeights,raw.wins?.length ?? 0);
    if (source) {
      windowHeights = {};
      const heightWalls=walls.map(heightSpan);
      for (const [key,values] of Object.entries(source)) {
        const index = windowIndices.get(Number(key.slice(3)));
        if (index === undefined) throw new Error('标高对应的窗轮廓无效');
        const limit=windowHeight.wallLimit(heightSpan(wins[index]),heightWalls,30000,true);
        if (values.head>limit) throw new Error(`窗 ${index+1} 的窗顶标高超过实测墙高 ${limit} mm`);
        windowHeights['win'+index] = values;
      }
    }
  }
  catch (error) { return {ok:false,error:error.message}; }

  const doors = [], doorIndices = new Map();
  if (Array.isArray(raw.doors)) {
    for (const [index,d] of raw.doors.entries()) {
      if (!d || typeof d !== 'object') continue;
      const rect = rect4(d.rect);
      if (!rect) continue;
      const hinge = point(d.h) ?? [rect[0], rect[1]];
      const close = point(d.c) ?? [0, -1];
      const open = point(d.o) ?? [1, 0];
      const len = isFiniteNumber(d.len) && d.len > 0 ? d.len : Math.max(rect[2] - rect[0], rect[3] - rect[1]);
      const door = {
        name: typeof d.name === 'string' && d.name ? d.name : '门',
        rect,
        h: hinge,
        c: close,
        o: open,
        len,
      };
      if (d.entry === true) door.entry = true;
      if (validDoorHead(d.head)) door.head = d.head;
      doorIndices.set(index,doors.length);
      doors.push(door);
    }
  }

  const slides = [], slideIndices = new Map();
  if (Array.isArray(raw.slides)) {
    for (const [index,s] of raw.slides.entries()) {
      if (!s || typeof s !== 'object') continue;
      const rect = rect4(s.rect);
      if (!rect) continue;
      slideIndices.set(index,slides.length);
      slides.push({rect, v:s.v === true, ...(validDoorHead(s.head) ? {head:s.head} : {})});
    }
  }

  let openingModels;
  if (raw.openingModels && typeof raw.openingModels === 'object' && !Array.isArray(raw.openingModels)) {
    openingModels = {};
    const indices = {win:windowIndices, door:doorIndices, slide:slideIndices};
    for (const [id, style] of Object.entries(raw.openingModels)) {
      const address = /^(win|door|slide)(0|[1-9]\d*)$/.exec(id);
      if (!address || typeof style?.modelId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,119}$/.test(style.modelId)) continue;
      const [, prefix, oldIndex] = address;
      const index = indices[prefix].get(Number(oldIndex));
      if (index !== undefined) openingModels[prefix + index] = {modelId:style.modelId, ...(style.cut === true ? {cut:true} : {})};
    }
  }

  const rooms = [];
  const usedIds = new Set();
  if (Array.isArray(raw.rooms)) {
    for (const r of raw.rooms) {
      if (!r || typeof r !== 'object') continue;
      const points = poly(r.poly);
      if (!points) continue;
      let id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `room${rooms.length + 1}`;
      while (usedIds.has(id)) id = `${id}_2`;
      usedIds.add(id);
      const mat = typeof r.mat === 'string' && r.mat ? r.mat : 'tile800';
      const room = {
        id,
        name: typeof r.name === 'string' && r.name ? r.name : `房间 ${rooms.length + 1}`,
        poly: points,
        mat,
        at: point(r.at) ?? centroid(points),
      };
      if (ROOM_TYPES.has(r.type)) {
        room.type = r.type;
        if (r.typeSource === 'user') room.typeSource = 'user';
      }
      if (Array.isArray(r.arcs)) room.arcs = normalizeRoomArcs(r.arcs, r.poly, points);
      if (!isCountedRoom(r)) room.counted = false;
      if (r.outdoor === true) {
        room.outdoor = true;
      } else if (r.bay && typeof r.bay === 'object' && !Array.isArray(r.bay)) {
        const { roomId, openingEdges } = r.bay;
        room.bay = {};
        room.counted = false;
        if (typeof roomId === 'string' && roomId.trim() && roomId.trim() !== id) room.bay.roomId = roomId.trim().slice(0, 120);
        if (Array.isArray(openingEdges) && r.poly.every(p => point(p))) {
          const valid = openingEdges.filter(edge => Number.isInteger(edge) && edge >= 0 && edge < points.length);
          if (valid.length) room.bay.openingEdges = [...new Set(valid)];
        }
        try { Object.assign(room.bay,windowHeight.normalizeBay(r.bay)); }
        catch (error) { return {ok:false,error:error.message}; }
      }
      rooms.push(room);
    }
  }

  // 与 index.html 的 sanitizePlan 口径一致：方案至少要有一个房间，墙体可以后续再补。
  if (rooms.length === 0) {
    return { ok: false, error: '没有识别到房间（no rooms found）：方案至少需要一个房间' };
  }

  const materials = {};
  if (raw.materials && typeof raw.materials === 'object' && !Array.isArray(raw.materials)) {
    for (const [key, value] of Object.entries(raw.materials)) {
      if (!key || !value || typeof value !== 'object') continue;
      materials[key] = {
        name: typeof value.name === 'string' && value.name ? value.name : key,
        price: isFiniteNumber(value.price) ? value.price : 0,
        sw: typeof value.sw === 'string' && value.sw ? value.sw : '#e5e0d6',
      };
    }
  }
  for (const [key, value] of Object.entries(DEFAULT_MATERIALS)) {
    if (!materials[key]) materials[key] = { ...value };
  }
  for (const room of rooms) {
    if (!materials[room.mat]) materials[room.mat] = { name: room.mat, price: 0, sw: '#e5e0d6' };
  }

  let bounds = null;
  if (raw.bounds && typeof raw.bounds === 'object') {
    const b = [raw.bounds.x, raw.bounds.y, raw.bounds.w, raw.bounds.h].map(Number);
    if (b.every(Number.isFinite) && b[2] > 0 && b[3] > 0) bounds = { x: b[0], y: b[1], w: b[2], h: b[3] };
  }
  if (!bounds) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const grow = (x, y) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    };
    for (const wall of walls) {
      if (Array.isArray(wall)) {
        grow(wall[0], wall[1]);
        grow(wall[2], wall[3]);
      } else {
        growArcBounds(grow, wall.from, wall.to, wall.sweep, wall.thickness);
      }
    }
    for (const window of wins) {
      if (!Array.isArray(window)) growArcBounds(grow, window.from, window.to, window.sweep, window.thickness);
    }
    for (const room of rooms) {
      for (const [x, y] of room.poly) grow(x, y);
      for (const { edge, sweep } of room.arcs ?? []) {
        growArcBounds(grow, room.poly[edge], room.poly[(edge + 1) % room.poly.length], sweep);
      }
    }
    const pad = 240;
    bounds = Number.isFinite(minX)
      ? { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
      : { x: 0, y: 0, w: 10000, h: 8000 };
  }

  return {
    ok: true,
    plan: {
      version: 1,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '导入方案',
      bounds,
      walls,
      wins,
      ...(wallMountIds ? {wallMountIds} : {}),
      ...(windowHeights ? {windowHeights} : {}),
      ...(openingModels ? {openingModels} : {}),
      doors,
      slides,
      rooms,
      materials,
    },
  };
}

/** Recognition may style established openings. Adding a wall cut remains an authored edit. */
export function validateRecognizedOpeningModels(plan, {previousPlan} = {}) {
  const {openingModels, ...geometry} = plan;
  const bindings = {};
  const shapes = {win:plan.wins, slide:plan.slides, door:plan.doors};
  const previousShapes = {win:previousPlan?.wins, slide:previousPlan?.slides, door:previousPlan?.doors};
  const swingGroups = new Map(groupSwingDoors(plan.doors).flatMap(group =>
    group.leaves.map(leaf => [leaf, group])));
  const address = /^(win|slide|door)(0|[1-9]\d*)$/;

  for (const [key, style] of Object.entries(previousPlan?.openingModels ?? {})) {
    const [, prefix, index] = address.exec(key) ?? [];
    const existing = shapes[prefix]?.[index];
    if (existing && JSON.stringify(existing) === JSON.stringify(previousShapes[prefix]?.[index])) {
      bindings[key] = style;
    }
  }

  for (const [key, style] of Object.entries(openingModels ?? {})) {
    const [, prefix, index] = address.exec(key) ?? [];
    const opening = shapes[prefix]?.[index];
    const asset = opening && getOpenRecognitionModel(style.modelId);
    if (!asset?.opening) continue;

    let use = 'sliding';
    if (prefix === 'win') {
      if (!Array.isArray(opening)) continue;
      use = 'rectangular';
    }
    if (prefix === 'door') {
      const group = swingGroups.get(opening);
      if (group.index !== Number(index) || group.leaves.some(leaf => leaf.head === undefined)) continue;
      use = group.leaves.length === 2 ? 'double' : 'swing';
    }
    if (asset.opening.use !== use) continue;
    bindings[key] = {modelId:asset.id, ...(bindings[key]?.cut === true ? {cut:true} : {})};
  }
  return Object.keys(bindings).length ? {...geometry, openingModels:bindings} : geometry;
}

function validWinderPoint(point) {
  return Array.isArray(point) && point.length === 2 && point.every(axis => isNum(axis) && Math.abs(axis) <= 0.5);
}

function validWinderFan({ steps, pivot, edges }) {
  if (!Number.isInteger(steps) || steps < 2 || steps > 32) return false;
  if (!validWinderPoint(pivot) || !Array.isArray(edges) || edges.length !== steps + 1 || !edges.every(validWinderPoint)) return false;

  let winding = 0;
  let sweep = 0;
  for (let index = 0; index < steps; index++) {
    const ax = edges[index][0] - pivot[0];
    const az = edges[index][1] - pivot[1];
    const bx = edges[index + 1][0] - pivot[0];
    const bz = edges[index + 1][1] - pivot[1];
    const cross = ax * bz - az * bx;
    if (Math.abs(cross) <= 1e-9) return false;
    const sign = Math.sign(cross);
    if (winding && winding !== sign) return false;
    winding = sign;
    sweep += Math.abs(Math.atan2(cross, ax * bx + az * bz));
  }
  // 同一方向的扇形也不能绕回原处并覆盖前面的踏步。
  return sweep < 2 * Math.PI - 1e-8;
}

function validateComponentParts(raw) {
  if (!Array.isArray(raw)) return [];

  const parts = [];
  for (const part of raw.slice(0, MAX_COMPONENT_PARTS)) {
    if (!part || !COMPONENT_PART_SHAPES.has(part.shape)) continue;
    const { shape, x, z, w, d, y, h, rot, color, steps } = part;
    if (![x, z, w, d, y, h].every(isNum)) continue;
    if (Math.abs(x) > 0.5 || Math.abs(z) > 0.5 || w <= 0 || w > 1 || d <= 0 || d > 1) continue;
    if (y < 0 || h <= 0 || y + h > MAX_COMPONENT_HEIGHT) continue;
    if (shape === 'stairs' && (!Number.isInteger(steps) || steps < 1 || steps > 32)) continue;
    if (shape === 'winder' && !validWinderFan(part)) continue;

    const clean = { shape, x, z, w, d, y, h };
    if (isNum(rot)) clean.rot = normalizeDegrees(rot);
    if (isFurnitureColor(color)) clean.color = color;
    if (shape === 'stairs' || shape === 'winder') clean.steps = steps;
    if (shape === 'winder') {
      clean.pivot = [...part.pivot];
      clean.edges = part.edges.map(edge => [...edge]);
    }
    parts.push(clean);
  }
  return parts;
}

function normalizeFurnitureGeometry(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const { type, w, d, rot } = item;
  if (!FURNITURE_TYPES.has(type) || ![w, d, rot].every(isNum)) return null;
  const width = Math.round(w), depth = Math.round(d);
  if (width <= 0 || depth <= 0) return null;

  const clean = {
    type,
    name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : type,
    w: width,
    d: depth,
    rot: normalizeDegrees(rot),
  };
  if (isFurnitureColor(item.color)) clean.color = item.color;
  if (!CEILING_FURNITURE_TYPES.includes(type)) Object.assign(clean,heightModel.normalize(item));
  // 与浏览器 geom.normalizeFurn 一致：落地灯、台灯、壁灯保留 light（色温、亮度）。
  const light = lampModel.isLightType(type) && lampModel.normalizeLight(item.light);
  if (light) clean.light = light;
  if (CEILING_FURNITURE_TYPES.includes(type) && item.ceiling && typeof item.ceiling==='object'){
    const mount = {};
    for (const key of ['roomId','zoneId']){
      const value = item.ceiling[key];
      if (typeof value==='string' && value.trim() && value.length<=120 && !UNSAFE_SCENE_KEYS.has(value)) mount[key] = value;
    }
    for (const [key,[min,max]] of Object.entries({hang:[0,30000],kelvin:[1800,10000],intensity:[0,100],tilt:[-85,85]})){
      const value = item.ceiling[key];
      if (isNum(value) && value>=min && value<=max) mount[key] = value;
    }
    if (Object.keys(mount).length) clean.ceiling = mount;
  }
  if (type === 'cornersofa' && (item.handedness === 'left' || item.handedness === 'right')) {
    clean.handedness = item.handedness;
  }
  if (type === 'coffeetable' || type === 'sidetable') {
    if (TABLE_TOP_SHAPES.has(item.topShape)) clean.topShape = item.topShape;
    if (isNum(item.height) && item.height >= 200 && item.height <= 800) clean.height = item.height;
  }
  if (type === 'component') {
    const parts = validateComponentParts(item.parts);
    if (!parts.length) return null;
    clean.parts = parts;
  }
  return clean;
}

/** 素材只有可重复使用的家具几何，不携带户型坐标、对象 ID 或远端资源。 */
function normalizeFurnitureAssets(raw) {
  if (!Array.isArray(raw) || raw.length > MAX_FURNITURE_ASSETS) {
    throw new Error(`一次最多生成 ${MAX_FURNITURE_ASSETS} 件家具素材，请缩小生成范围。`);
  }
  return raw.map((item, index) => {
    const asset = item && normalizeFurnitureGeometry({ ...item, rot: item.rot ?? 0 });
    if (!asset || asset.w > MAX_ASSET_SIDE || asset.d > MAX_ASSET_SIDE ||
        (item.bodyHeight !== undefined && asset.bodyHeight !== item.bodyHeight) ||
        (item.heightSource !== undefined && asset.heightSource !== item.heightSource) ||
        (asset.type === 'component' && asset.parts.length !== item.parts.length)) {
      throw new Error(`第 ${index + 1} 件家具的尺寸或部件数据无效，请重试。`);
    }
    asset.name = asset.name.slice(0, 120);
    heightModel.clearInstallation(asset);
    if (asset.type === 'tvstand') asset.cabinetOnly = true;
    if (asset.ceiling){
      delete asset.ceiling.roomId;
      delete asset.ceiling.zoneId;
      if (!Object.keys(asset.ceiling).length) delete asset.ceiling;
    }
    return asset;
  });
}

/** Drawings can refer to a supporting piece by temporary ID. The client remaps these IDs on insertion. */
export function validateImportedFurniture(raw, bounds) {
  if (!Array.isArray(raw)) return [];
  const maxDimension = Math.hypot(bounds.w, bounds.h);
  const furniture = [];
  const referenced = new Set(raw.filter(item => item?.placement?.kind === 'surface' && item.placement.surface === 'top')
    .map(item => item.placement.hostId).filter(heightModel.safeId));
  const referencedCounts = new Map();
  for (const item of raw) if (referenced.has(item?.id)) referencedCounts.set(item.id,(referencedCounts.get(item.id) || 0) + 1);
  for (const item of raw) {
    if (!item || ![item.cx, item.cy].every(isNum)) continue;
    const { cx, cy } = item;
    if (cx < bounds.x || cx > bounds.x + bounds.w || cy < bounds.y || cy > bounds.y + bounds.h) continue;
    const shape = normalizeFurnitureGeometry(item);
    if (!shape || shape.w > maxDimension || shape.d > maxDimension) continue;
    const { type, name, ...geometry } = shape;
    const model = typeof item.modelId === 'string' ? getOpenRecognitionModel(item.modelId) : undefined;
    const match = model?.type === type && !model.opening && !model.ceilingMount && type !== 'component';
    const id = referencedCounts.get(item.id) === 1 ? item.id : undefined;
    furniture.push({ type, name, cx: Math.round(cx), cy: Math.round(cy), ...geometry,
      ...(match ? {modelId:model.id} : {}),
      ...(item.nameCustomized === true || (match && model.legacyNames?.includes(name)) ? {nameCustomized:true} : {}),
      ...(id ? {id} : {}), ...(type === 'tvstand' ? {cabinetOnly:true} : {}) });
  }
  return furniture;
}

/** 生成一句中文摘要，codex 没给说明时兜底。 */
export const isCountedRoom = room => room.outdoor !== true && room.counted !== false;

export function summarizePlan(plan) {
  const rooms = plan?.rooms?.length ?? 0;
  const walls = plan?.walls?.length ?? 0;
  const wins = plan?.wins?.length ?? 0;
  const doors = plan?.doors?.length ?? 0;
  const area = (plan?.rooms ?? [])
    .filter(isCountedRoom)
    .reduce((sum, r) => sum + Math.abs(polyArea(r.poly, r.arcs)), 0);
  const areaText = area > 0 ? `，约 ${(area / 1_000_000).toFixed(1)} ㎡` : '';
  return `识别到 ${rooms} 个房间、${walls} 面墙、${wins} 扇窗、${doors} 扇门${areaText}。`;
}

/**
 * 房间多边形面积（mm²）；arcs 为 room.arcs，圆弧边按对应弓形面积修正。
 * 与 summarizePlan 共用同一口径，供复核的差异统计复用。
 */
export function polyArea(points, arcs = []) {
  const [ox, oy] = points[0] ?? [0, 0];
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += (x1 - ox) * (y2 - oy) - (x2 - ox) * (y1 - oy);
  }
  let area = sum / 2;
  for (const { edge, sweep } of arcs) {
    const arc = arcGeometry(points[edge], points[(edge + 1) % points.length], sweep);
    if (arc) area += arc.radius ** 2 * (arc.angle - Math.sin(arc.angle)) / 2;
  }
  return area;
}
