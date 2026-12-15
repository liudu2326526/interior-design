// 软装（窗帘、挂画、壁灯、台灯）的数据规范化与窗帘按窗洞取位。纯 Node，App 依赖用最小桩代替。
import assert from 'node:assert/strict';
import { test } from 'node:test';

const pointIn = (poly, p) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){
    const a = poly[i], b = poly[j];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len)));
    if (Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 1e-4) return true;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < dx * (p[1] - a[1]) / dy + a[0]) inside = !inside;
  }
  return inside;
};
const heights = {sill:900, head:2100, sillSource:'ai', headSource:'ai', limit:2800};
const App = globalThis.App = {
  core:{tr:zh => zh},
  geom:{curvePoint:(c, t) => [c.cx + c.radius * Math.cos(c.start + c.sweep * t), c.cy + c.radius * Math.sin(c.start + c.sweep * t)]},
  store:{WINS:[], ROOMS:[{id:'living', name:'客厅', poly:[[0,0],[4000,0],[4000,3000],[0,3000]]}], WALLS:[], PLAN:{}, state:{furniture:[], demolished:[]}},
  ceilingModel:{pointIn, baseHeight:() => 2800},
  plan:{validWallId:() => false},
};
await import('../js/furniture-catalog.js');
await import('../js/furniture-height.js');
await import('../js/window-furniture-review.js');
await import('../js/furniture-placement.js');
const { validateImportedFurniture } = await import('../lib/codex/plan.mjs');
// lib/codex/plan.mjs 也会载入 window-height.js；窗高改用桩，按测试需要给出来源。
App.windowHeight = {values:i => App.store.WINS[i] ? {...heights} : undefined, layout:() => ({bays:[]}), outdoors:() => false, isBay:() => false};
const H = globalThis.InteriorFurnitureHeight;
const catalog = globalThis.InteriorFurnitureCatalog;

const drape = (placement = {}) => ({id:'d1', type:'drape', name:'窗帘', cx:1800, cy:300, w:1800, d:180, rot:0, layer:'double',
  placement:{kind:'window', windowId:'win0', open:.85, overhang:150, drop:'floor', ...placement}});
const state = (...furniture) => ({furniture, demolished:[]});

test('catalog offers the four decor types and keeps the ceiling curtain pocket separate', () => {
  for (const type of ['drape', 'wallart', 'walllamp', 'tablelamp']) assert.ok(catalog.types.includes(type), type);
  assert.ok(!catalog.ceilingTypes.includes('drape'));
  assert.equal(catalog.typeNames.drape, '窗帘');
  assert.deepEqual(catalog.searchFurniture('纱帘').map(item => item.type), ['drape']);
  // 图纸识别用 catalog search：裸词「窗帘」与「窗帘轨道」仍取顶装窗帘盒，布艺窗帘用「窗帘布」「布帘」等词。
  assert.deepEqual(catalog.searchFurniture('窗帘').map(item => item.type), ['curtain']);
  assert.deepEqual(catalog.searchFurniture('窗帘轨道').map(item => item.type), ['curtain']);
  assert.deepEqual(catalog.searchFurniture('窗帘布').map(item => item.type), ['drape']);
  assert.deepEqual(catalog.searchFurniture('布帘').map(item => item.type), ['drape']);
  assert.deepEqual(catalog.searchFurniture('curtains').map(item => item.type), ['drape']);
  assert.deepEqual(catalog.searchFurniture('装饰画').map(item => item.type), ['wallart']);
  assert.deepEqual(catalog.searchFurniture('窗帘盒').map(item => item.type), ['curtain']);
});

test('placement normalisation: wall mounts for tv, wall art and sconces, window mounts only for drapes', () => {
  const wall = {kind:'wall', hostId:'wall-a1', side:1, along:600, centerHeight:1450};
  for (const type of ['tv', 'wallart', 'walllamp']) assert.deepEqual(H.normalize({type, placement:wall}).placement, wall, type);
  assert.equal(H.normalize({type:'sofa', placement:wall}).placement, undefined);
  assert.deepEqual(H.normalize({type:'drape', placement:{kind:'window', windowId:'win3'}}).placement,
    {kind:'window', windowId:'win3', open:.85, overhang:150, drop:'floor'});
  assert.deepEqual(H.normalize({type:'drape', placement:{kind:'window', windowId:'win0', open:2, overhang:-5, drop:'roof'}}).placement,
    {kind:'window', windowId:'win0', open:.85, overhang:150, drop:'floor'}, 'out-of-range settings fall back to defaults');
  assert.equal(H.normalize({type:'drape', placement:{kind:'window', windowId:'w3'}}).placement, undefined);
  assert.equal(H.normalize({type:'wallart', placement:{kind:'window', windowId:'win0'}}).placement, undefined);
  assert.equal(H.normalize({type:'drape', layer:'sheer'}).layer, 'sheer');
  assert.equal(H.normalize({type:'drape', layer:'velvet'}).layer, undefined);
  assert.equal(H.normalize({type:'sofa', layer:'sheer'}).layer, undefined);
  assert.equal(H.normalize({type:'drape', placementLost:true}).placementLost, true);
  assert.equal(H.defaults({type:'wallart', w:900, d:30}).base + H.defaults({type:'wallart', w:900, d:30}).height / 2, H.wallCenters.wallart);
});

test('window cover follows layer opacity and the closed fraction', () => {
  const cover = (layer, open, extra = {}) => H.drapeCover({...drape({open}), layer, ...extra});
  assert.equal(cover('double', 1), 1);
  assert.ok(Math.abs(cover('blackout', 0) - .05) < 1e-9);
  assert.ok(Math.abs(cover('sheer', .5) - (1 - .45 * .5)) < 1e-9);
  assert.ok(Math.abs(cover('double', 0) - .05 * .55) < 1e-9);
  // 双层：纱帘开合度为 open×0.4，全开时与布帘一起收起。
  assert.deepEqual(H.drapeLayers({...drape({open:.5}), layer:'double'}), [{name:'sheer', open:.2}, {name:'blackout', open:.5}]);
  assert.ok(Math.abs(cover('double', .5) - (1 - .95 * .5) * (1 - .45 * .8)) < 1e-9);
  assert.equal(H.drapeCover({type:'drape', placementLost:true}), 1);
  assert.equal(H.drapeCover({type:'sofa'}), 1);
});

test('the server keeps drape layers and window mounts', () => {
  const [item] = validateImportedFurniture([{...drape({windowId:'win1'}), layer:'sheer'}], {x:0, y:0, w:9000, h:9000});
  assert.equal(item.layer, 'sheer');
  assert.deepEqual(item.placement, {kind:'window', windowId:'win1', open:.85, overhang:150, drop:'floor'});
  const [art] = validateImportedFurniture([{type:'wallart', cx:100, cy:100, w:900, d:30, rot:0,
    placement:{kind:'wall', hostId:'wall-x', side:-1, along:450, centerHeight:1450}}], {x:0, y:0, w:9000, h:9000});
  assert.equal(art.placement.kind, 'wall');
});

test('a drape fits a straight window on its interior side and marks estimated heights', () => {
  App.store.WINS = [[1000, -100, 2600, 100]];
  const f = drape(), s = state(f);
  App.placement.resolveAll(s);
  assert.deepEqual({cx:f.cx, cy:f.cy, w:f.w, d:f.d, rot:f.rot}, {cx:1800, cy:220, w:1900, d:180, rot:0});
  assert.equal(f.baseElevation, 15);
  assert.equal(f.bodyHeight, 2250 - 15);
  assert.equal(f.heightSource, 'ai', 'window head from an estimate');
  const frame = App.placement.drapeFrame(f, f.placement, s);
  assert.equal(frame.estimated, true);
  assert.deepEqual(frame.points, [[-950, 0], [950, 0]]);

  heights.headSource = 'drawing';
  App.placement.resolveAll(s);
  assert.equal(f.heightSource, 'spec');
  f.placement.drop = 'sill';
  App.placement.resolveAll(s);
  assert.equal(f.baseElevation, 880);
  assert.equal(f.heightSource, 'ai', 'the sill is still an estimate');
  heights.headSource = 'ai';
});

test('overhang stops at the room edge and a curtain pocket sets the track', () => {
  App.store.WINS = [[0, -100, 1600, 100]];
  const f = drape({windowId:'win0'}), s = state(f);
  App.placement.resolveAll(s);
  assert.equal(f.w, 1750);
  assert.equal(f.cx, 875);
  App.store.WINS = [[1000, -100, 2600, 100]];
  const pocket = {id:'pocket', type:'curtain', cx:1800, cy:260, w:2000, d:180, rot:0, ceiling:{}};
  const g = drape(), t = state(pocket, g);
  App.placement.resolveAll(t);
  assert.equal(g.cy, 260);
  assert.equal(g.baseElevation + g.bodyHeight, 2790);
  assert.equal(App.placement.drapeFrame(g, g.placement, t).pocketId, 'pocket');
});

test('a drape follows an arc window and loses its mount when the window is removed', () => {
  const curve = {cx:2000, cy:3000, radius:3000, start:-Math.PI / 2 - .3, sweep:.6, thickness:200};
  App.store.WINS = [[1113, -100, 2887, 234, curve]];
  const f = drape(), s = state(f);
  App.placement.resolveAll(s);
  const frame = App.placement.drapeFrame(f, f.placement, s);
  assert.ok(frame.curved && frame.points.length > 4, 'sampled along the arc');
  assert.ok(f.d > 180 && f.rot === 0 && f.cy > 0, `arc drape pose ${JSON.stringify(f)}`);
  for (const [, y] of frame.points) assert.ok(Math.abs(y) <= f.d / 2 + 1);

  App.store.WINS = [];
  const before = {cx:f.cx, cy:f.cy, w:f.w};
  App.placement.resolveAll(s);
  assert.equal(f.placement, undefined);
  assert.equal(f.placementLost, true);
  assert.deepEqual({cx:f.cx, cy:f.cy, w:f.w}, before, 'last geometry kept');
});

test('window covers combine every drape bound to the same window', () => {
  const a = drape({open:0}), b = {...drape({open:.5}), id:'d2', layer:'sheer'};
  const cover = App.placement.windowCover('win0', state(a, b));
  assert.ok(Math.abs(cover - H.drapeCover(a) * H.drapeCover(b)) < 1e-9);
  assert.equal(App.placement.windowCover('win7', state(a, b)), 1);
});

// ---- AI 试搭新增软装：addDecor 解析成带持久安装关系的家具（设计文档 §2） ----
await import('../js/furniture-surface-rules.js');
await import('../js/decor-placement.js');
const D = App.decorPlacement;
const livingPoly = [[0,0],[4000,0],[4000,3000],[0,3000]];
function decorScene(){
  App.store.WINS = [[1000, -100, 2600, 100]];
  App.store.WALLS = [[0, -120, 4000, 120]];
  App.store.DOORS = []; App.store.SLIDES = [];
  App.store.PLAN = {};
  App.store.ROOMS = [{id:'living', name:'客厅', poly:livingPoly}];
  App.plan = {validWallId:id => /^w\d+$/.test(id) && +id.slice(1) < App.store.WALLS.length,
    wallOf:id => App.plan.validWallId(id) ? App.store.WALLS[+id.slice(1)] : null, wallHeight:() => 2800, doorHead:() => 2100};
  App.geom.uid = (() => { let n = 0; return () => 'u' + (++n); })();
  App.ceilingFurniture = {is:item => item?.type === 'pendant', defaults:() => ({hang:600}),
    placeEdited:item => pointIn(livingPoly, [item.cx, item.cy]) ? {...item, ceiling:{...item.ceiling, roomId:'living', hang:Math.min(item.ceiling.hang, 2000)}} : null};
  const furniture = [{id:'side', type:'sidetable', name:'边几', cx:3500, cy:2500, w:500, d:500, rot:0}];
  App.store.state = {furniture, demolished:[], ceiling:{rooms:{}}};
  App.store.getF = id => App.store.state.furniture.find(item => item.id === id);
  return App.store.state;
}

test('addDecor resolves a curtain to a drape bound to its window with an estimated height', () => {
  const s = decorScene();
  const r = D.resolve({op:'addDecor', ref:'new-1', kind:'drape', name:'米白双层窗帘', mount:{window:'win0', overhang:200, drop:'floor'}});
  assert.equal(r.item.type, 'drape');
  assert.equal(r.item.id, 'new-1');
  assert.deepEqual(r.item.placement, {kind:'window', windowId:'win0', open:.85, overhang:200, drop:'floor'});
  assert.equal(r.item.layer, 'double');
  assert.equal(r.item.w, 2000, 'window run 1600 + 2×200 overhang');
  assert.deepEqual(r.estimated, ['h']);
  assert.equal(r.roomId, 'living');
  const text = D.describe(r);
  assert.match(text.size, /估算/);
  assert.match(text.mount, /窗 1（win0）/);
  assert.equal(s.furniture.length, 1, 'the state is not changed');

  s.furniture.push({id:'old', type:'drape', name:'旧窗帘', cx:1800, cy:200, w:1800, d:180, rot:0, placement:{kind:'window', windowId:'win0'}});
  assert.throws(() => D.resolve({ref:'new-2', kind:'drape', mount:{window:'win0'}}), /已挂窗帘/);
  assert.throws(() => D.resolve({ref:'new-2', kind:'drape', mount:{window:'win7'}}), /win7 不存在/);
  assert.throws(() => D.resolve({ref:'new-2', kind:'drape', mount:{floor:{cx:100, cy:100}}}), /挂到窗/);
  assert.throws(() => D.resolve({ref:'new-2', kind:'drape', mount:{window:'win0', drop:'roof'}}), /下沿/);
});

test('wall art finds a clear stretch of wall beside the window and reports the mount id to create', () => {
  decorScene();
  const r = D.resolve({ref:'new-art', kind:'wallart', mount:{wall:'w0', room:'living'}});
  assert.equal(r.item.placement.kind, 'wall');
  assert.equal(r.item.placement.side, 1);
  assert.equal(r.item.placement.centerHeight, 1450);
  assert.equal(r.item.placement.along, 3050, 'nearest position to the wall centre that clears the window');
  assert.equal(r.item.cy, (240 + 30) / 2);
  assert.deepEqual(r.wallMount, {key:'w0', id:r.item.placement.hostId});
  assert.match(r.item.placement.hostId, /^wall-/);
  assert.equal(App.store.PLAN.wallMountIds, undefined, 'the plan is not changed');
  assert.deepEqual(r.estimated, ['w', 'd', 'h', 'centerHeight'], 'the default centre height is listed as an estimate');
  assert.match(D.describe(r).mount, /挂墙 w0（朝客厅）.*中心离地 1450 mm（默认，待确认）/);
  assert.equal(r.item.baseSource, undefined, 'a defaulted centre height has no source');
  const given = D.resolve({ref:'new-art', kind:'wallart', mount:{wall:'w0', room:'living', centerHeight:1500}});
  assert.deepEqual(given.estimated, ['w', 'd', 'h']);
  assert.doesNotMatch(D.describe(given).mount, /默认/);
  assert.equal(given.item.baseSource, 'ai');

  App.store.PLAN.wallMountIds = {w0:'wall-known'};
  assert.equal(D.resolve({ref:'new-art', kind:'walllamp', mount:{wall:'w0', room:'living', along:500}}).wallMount, null);
  assert.throws(() => D.resolve({ref:'new-art', kind:'wallart', mount:{wall:'w0', room:'living', along:1800}}), /窗洞相交/);
  assert.throws(() => D.resolve({ref:'new-art', kind:'wallart', mount:{wall:'w0', room:'study'}}), /study 不存在/);
  assert.throws(() => D.resolve({ref:'new-art', kind:'wallart', mount:{wall:'w9', room:'living'}}), /w9 不存在/);
  assert.throws(() => D.resolve({ref:'new-art', kind:'wallart', mount:{wall:'w0', room:'living', centerHeight:5000}}), /中心离地/);
});

test('floor lamps, plants and table lamps stand in a room or on a support surface', () => {
  decorScene();
  const lamp = D.resolve({ref:'new-lamp', kind:'floorlamp', w:400, d:400, h:1600, mount:{floor:{cx:500, cy:2500}}});
  assert.deepEqual([lamp.item.type, lamp.item.cx, lamp.item.cy, lamp.item.bodyHeight, lamp.item.heightSource], ['floorlamp', 500, 2500, 1600, 'ai']);
  assert.equal(lamp.roomId, 'living');
  assert.equal(lamp.light.kelvin, 2700);
  assert.equal(lamp.light.defaulted, true);
  assert.match(D.describe(lamp).light, /亮度为示意/);
  assert.match(D.describe(lamp).size, /估算/);
  assert.throws(() => D.resolve({ref:'new-lamp', kind:'floorlamp', mount:{floor:{cx:9000, cy:9000}}}), /不在任何房间/);
  assert.throws(() => D.resolve({ref:'new-lamp', kind:'floorlamp', w:9000, mount:{floor:{cx:500, cy:500}}}), /超出范围/);
  const overlap = D.resolve({ref:'new-plant', kind:'plant', mount:{floor:{cx:3500, cy:2500}}});
  assert.ok(overlap.notes.some(note => note.includes('边几')), 'overlap with furniture is noted');

  const table = D.resolve({ref:'new-tl', kind:'tablelamp', mount:{surface:'side'}});
  assert.equal(table.item.placement.kind, 'surface');
  assert.equal(table.item.placement.hostId, 'side');
  assert.match(D.describe(table).mount, /放在「边几」上/);
  assert.throws(() => D.resolve({ref:'new-tl', kind:'tablelamp', mount:{surface:'nope'}}), /nope 不存在/);

  // 小边几放不下默认 350 底座：未给尺寸时缩小并注明估算；明确给出的尺寸不改。
  App.store.state.furniture.push({id:'small', type:'sidetable', name:'小边几', cx:1000, cy:2500, w:300, d:300, rot:0});
  const shrunk = D.resolve({ref:'new-tl2', kind:'tablelamp', mount:{surface:'small'}});
  assert.ok(shrunk.item.w < 350 && shrunk.item.w === shrunk.item.d, `shrunk to ${shrunk.item.w}`);
  assert.equal(shrunk.item.placement.hostId, 'small');
  assert.ok(shrunk.notes.some(note => /已缩小为 \d+×\d+ mm（估算）/.test(note)));
  assert.throws(() => D.resolve({ref:'new-tl2', kind:'tablelamp', w:350, d:350, mount:{surface:'small'}}), /台面|支承/);
});

test('pendants mount on the ceiling with their light settings', () => {
  decorScene();
  const r = D.resolve({ref:'new-p', kind:'pendant', light:{kelvin:2700, intensity:70}, mount:{ceiling:{cx:2000, cy:1500, hang:700}}});
  assert.deepEqual(r.item.ceiling, {hang:700, kelvin:2700, intensity:70, roomId:'living'});
  assert.deepEqual([r.light.kelvin, r.light.intensity, r.light.defaulted], [2700, 70, false]);
  assert.match(D.describe(r).mount, /吊线 700 mm$/);
  const plain = D.resolve({ref:'new-p', kind:'pendant', mount:{ceiling:{cx:2000, cy:1500}}});
  assert.ok(plain.estimated.includes('hang'));
  assert.match(D.describe(plain).mount, /吊线 600 mm（默认，待确认）/);
  assert.equal(D.describe(r).size, '宽 400 × 深 400 mm（估算）');
  assert.throws(() => D.resolve({ref:'new-p', kind:'pendant', mount:{ceiling:{cx:9000, cy:1500}}}), /顶面/);
  assert.throws(() => D.resolve({ref:'new-p', kind:'pendant', light:{kelvin:900}, mount:{ceiling:{cx:2000, cy:1500}}}), /色温/);
});

test('addDecor rejects malformed requests with Chinese messages', () => {
  decorScene();
  assert.throws(() => D.resolve({ref:'x1', kind:'plant', mount:{floor:{cx:1, cy:1}}}), /new-/);
  assert.throws(() => D.resolve({ref:'new-a', kind:'sofa', mount:{floor:{cx:1, cy:1}}}), /不支持/);
  assert.throws(() => D.resolve({ref:'new-a', kind:'plant'}), /mount/);
  assert.throws(() => D.resolve({ref:'new-a', kind:'plant', mount:{floor:{cx:1, cy:1}, wall:'w0'}}), /一种/);
  assert.throws(() => D.resolve({ref:'new-a', kind:'plant', light:{kelvin:3000}, mount:{floor:{cx:500, cy:500}}}), /不是灯具/);
  assert.throws(() => D.resolve({ref:'side', kind:'plant', mount:{floor:{cx:500, cy:500}}}), /new-/);
  assert.throws(() => D.resolve({ref:'new-a', kind:'plant', color:'red', mount:{floor:{cx:500, cy:500}}}), /颜色/);
});

test('a server-flagged addDecor fails only its own row in the try-on batch', async () => {
  decorScene();
  const { parsePatch } = await import('../lib/codex/plan.mjs');
  const {ops} = parsePatch(JSON.stringify({reply:'试搭', ops:[
    {op:'addDecor', ref:'new-1', kind:'floorlamp', light:{intensity:120}, mount:{floor:{cx:500, cy:500}}},
    {op:'addDecor', ref:'new-2', kind:'plant', mount:{floor:{cx:500, cy:500}}},
  ]}));
  assert.throws(() => D.resolve(ops[0]), /灯光参数无效/);
  const rows = D.resolveBatch(ops);
  assert.deepEqual(rows.map(row => [row.ref, Boolean(row.error)]), [['new-1', true], ['new-2', false]]);
  assert.match(rows[0].error, /灯光参数无效/);
});

test('a batch keeps refs unique, one curtain per window and one new mount id per wall', () => {
  decorScene();
  const rows = D.resolveBatch([
    {ref:'new-1', kind:'drape', mount:{window:'win0'}},
    {ref:'new-2', kind:'drape', mount:{window:'win0'}},
    {ref:'new-1', kind:'plant', mount:{floor:{cx:500, cy:500}}},
    {ref:'new-3', kind:'wallart', mount:{wall:'w0', room:'living', along:500}},
    {ref:'new-4', kind:'walllamp', mount:{wall:'w0', room:'living', along:3500}},
  ]);
  assert.deepEqual(rows.map(row => Boolean(row.error)), [false, true, true, false, false]);
  assert.match(rows[1].error, /new-1/);
  assert.match(rows[2].error, /重复/);
  assert.equal(rows[3].result.item.placement.hostId, rows[4].result.item.placement.hostId);
  assert.equal(rows[3].result.wallMount.id, rows[4].result.wallMount.id);
});

test('the chat context lists windows with their room and walls with the rooms they face', () => {
  const s = decorScene();
  const ctx = D.context(s);
  assert.deepEqual(ctx.windows, [{id:'win0', room:'living', width:1600, sill:900, head:2100, heightEstimated:true}]);
  assert.deepEqual(ctx.walls, [{id:'w0', length:4000, rooms:['living']}]);
  assert.ok(ctx.kinds.includes('drape') && ctx.kinds.includes('pendant'));
});

test('lamp light settings are kept on the new item once the lamp model is loaded', async () => {
  decorScene();
  await import('../js/lamp-model.js');
  const r = D.resolve({ref:'new-l', kind:'walllamp', light:{kelvin:3000, intensity:60}, mount:{wall:'w0', room:'living', along:500}});
  assert.deepEqual(r.item.light, {kelvin:3000, intensity:60});
  assert.deepEqual([r.light.kelvin, r.light.intensity, r.light.defaulted], [3000, 60, false]);
  assert.ok(!r.notes.some(note => note.includes('待灯光')));
});

// ---- 推拉门挂窗帘：客厅通阳台的推拉门（windowId 为 slideN） ----
function slideScene(){
  const s = decorScene();
  App.store.WINS = [];
  App.store.SLIDES = [{rect:[4000, 500, 4240, 2900], v:true}];
  App.store.ROOMS = [{id:'living', name:'客厅', poly:livingPoly},
    {id:'balcony', name:'休闲阳台', poly:[[4240,0],[5600,0],[5600,3000],[4240,3000]]}];
  App.plan.doorHead = opening => opening.head ?? 2100;
  return s;
}

test('a drape hangs full height at a sliding door on the larger room side, clipped to the room', () => {
  const s = slideScene();
  const f = {...drape({windowId:'slide0'}), cx:4120, cy:1700};
  s.furniture.push(f);
  App.placement.resolveAll(s);
  assert.equal(f.placement.windowId, 'slide0');
  const frame = App.placement.drapeFrame(f, f.placement, s);
  assert.equal(frame.roomId, 'living', 'a curtain sitting on the opening goes to the living room, not the balcony');
  assert.equal(frame.slide, true);
  assert.equal(f.cx, 3880, 'track 30 mm inside the door frame');
  assert.equal(f.rot, 90);
  assert.equal(f.w, 2400 + 150 + 100, 'overhang past the room corner is shortened');
  assert.equal(f.baseElevation, 15);
  assert.equal(f.bodyHeight, 2100 + 150 - 15, 'rail 150 mm above the door head');
  assert.equal(f.heightSource, 'ai', 'door head without a drawing value is an estimate');
  f.placement.drop = 'sill';
  App.placement.resolveAll(s);
  assert.equal(f.baseElevation, 15, 'a sliding door has no sill: always to the floor');
  App.store.SLIDES[0].head = 2400;
  App.placement.resolveAll(s);
  assert.equal(f.baseElevation + f.bodyHeight, 2550);
  assert.equal(f.heightSource, 'spec');
  // 推拉门移动后窗帘跟随；推拉门删除后解除绑定。
  App.store.SLIDES[0].rect = [4000, 300, 4240, 2300];
  App.placement.resolveAll(s);
  assert.equal(f.cy, 1300 - (150 - 150) / 2);
  assert.equal(App.placement.windowCover('slide0', s) < 1, true, 'the curtain dims the sliding door portal');
  assert.equal(App.placement.windowCover('win0', s), 1);
  App.store.SLIDES = [];
  App.placement.resolveAll(s);
  assert.equal(f.placementLost, true);
});

test('library drops and the panel see sliding doors as curtain openings', () => {
  const s = slideScene();
  App.store.WINS = [[1000, -100, 2600, 100]];
  assert.deepEqual(App.placement.openingIds(), ['win0', 'slide0']);
  assert.equal(App.placement.openingName('slide0'), '推拉门 1');
  assert.equal(App.placement.openingName('win0'), '窗 1');
  const f = {id:'d9', type:'drape', name:'窗帘', cx:3700, cy:1600, w:1800, d:180, rot:0, layer:'double'};
  App.store.state = s;
  assert.equal(App.placement.nearestWindow(f), 'slide0');
  assert.equal(App.placement.autoMount(f), true);
  assert.equal(f.placement.windowId, 'slide0');
  const g = {...f, id:'d10', cx:1800, cy:400};
  delete g.placement;
  App.placement.onWindow(g);
  assert.equal(g.placement.windowId, 'win0');
});

test('addDecor hangs a curtain at a sliding door and the chat context lists it', () => {
  const s = slideScene();
  const r = D.resolve({ref:'new-s', kind:'drape', layer:'double', mount:{window:'slide0', room:'living', drop:'sill'}});
  assert.equal(r.item.placement.windowId, 'slide0');
  assert.equal(r.roomId, 'living');
  assert.equal(r.mount.slide, true);
  assert.equal(r.mount.drop, 'floor');
  assert.ok(r.notes.some(note => /没有窗台/.test(note)));
  const text = D.describe(r);
  assert.match(text.mount, /挂到推拉门 1（slide0）· 两侧外延 150 mm · 落地/);
  assert.match(text.size, /推拉门洞.*门高待确认/);
  // 推拉门两侧都是室内（阳台未封为室外）时，room 决定挂在哪一侧。
  assert.equal(D.resolve({ref:'new-s', kind:'drape', mount:{window:'slide0', room:'balcony'}}).roomId, 'balcony');
  assert.throws(() => D.resolve({ref:'new-s', kind:'drape', mount:{window:'slide4'}}), /slide4 不存在/);
  // 没有 room 时取面积较大的一侧（客厅）。
  assert.equal(D.resolve({ref:'new-t', kind:'drape', mount:{window:'slide0'}}).roomId, 'living');
  s.furniture.push({...r.item, id:'hung'});
  assert.throws(() => D.resolve({ref:'new-u', kind:'drape', mount:{window:'slide0'}}), /推拉门 1 已挂窗帘/);
  const ctx = D.context(s);
  assert.deepEqual(ctx.windows, [{id:'slide0', slide:true, room:'living', width:2400, sill:0, head:2100, heightEstimated:true, drape:'hung'}]);
  const rows = D.resolveBatch([{ref:'new-a', kind:'drape', mount:{window:'slide0'}}]);
  assert.match(rows[0].error, /已挂窗帘/);
});

// ---- 同批新物件互相可见（评审 data#4）：后解析的把先解析成功的当作已有物件 ----
test('a batch keeps wall items on the same wall apart and reports explicit overlaps', () => {
  decorScene();
  const span = r => [r.item.placement.along - r.item.w / 2, r.item.placement.along + r.item.w / 2];
  const vertical = r => { const e = App.placement.elevation(r.item); return [e.base, e.top]; };
  const cross = ([a0, a1], [b0, b1]) => Math.min(a1, b1) - Math.max(a0, b0) > .01;
  const alone = D.resolve({ref:'new-2', kind:'walllamp', mount:{wall:'w0', room:'living'}});
  const rows = D.resolveBatch([
    {ref:'new-1', kind:'wallart', mount:{wall:'w0', room:'living'}},
    {ref:'new-2', kind:'walllamp', mount:{wall:'w0', room:'living'}},
  ]);
  assert.deepEqual(rows.map(row => row.error), [null, null]);
  const [art, lamp] = rows.map(row => row.result);
  assert.ok(cross(span(art), span(alone)) && cross(vertical(art), vertical(alone)), 'on its own the lamp would pick a spot inside the art');
  assert.ok(!(cross(span(art), span(lamp)) && cross(vertical(art), vertical(lamp))), `the lamp avoids the art: ${span(art)} / ${span(lamp)}`);
  assert.equal(lamp.item.placement.hostId, art.item.placement.hostId);
  const clash = D.resolveBatch([
    {ref:'new-1', kind:'wallart', mount:{wall:'w0', room:'living', along:3050}},
    {ref:'new-2', kind:'walllamp', mount:{wall:'w0', room:'living', along:3050, centerHeight:1450}},
  ]);
  assert.equal(clash[0].error, null);
  assert.match(clash[1].error, /与墙上的「挂画」重叠/);
  // 已有挂墙物件同样避让（挂装标识已建）。
  App.store.PLAN.wallMountIds = {w0:'wall-known'};
  App.store.state.furniture.push({...art.item, id:'old-art', placement:{...art.item.placement, hostId:'wall-known'}});
  assert.throws(() => D.resolve({ref:'new-3', kind:'wallart', mount:{wall:'w0', room:'living', along:art.item.placement.along}}), /重叠/);
});

test('a batch spreads items on one support surface and notes overlapping pendants and floor items', () => {
  decorScene();
  App.store.state.furniture.push({id:'long', type:'sidetable', name:'长边几', cx:2000, cy:2500, w:1400, d:450, rot:0});
  const rows = D.resolveBatch([
    {ref:'new-1', kind:'tablelamp', mount:{surface:'long'}},
    {ref:'new-2', kind:'tablelamp', mount:{surface:'long'}},
    {ref:'new-3', kind:'pendant', mount:{ceiling:{cx:2000, cy:1500}}},
    {ref:'new-4', kind:'pendant', mount:{ceiling:{cx:2100, cy:1500}}},
    {ref:'new-5', kind:'floorlamp', mount:{floor:{cx:600, cy:600}}},
    {ref:'new-6', kind:'plant', mount:{floor:{cx:700, cy:600}}},
  ]);
  assert.deepEqual(rows.map(row => row.error), [null, null, null, null, null, null]);
  const [a, b] = rows.map(row => row.result.item);
  assert.equal(b.placement.hostId, 'long');
  assert.ok(!App.placement.overlaps(a, b), `table lamps do not share a spot: ${a.cx},${a.cy} / ${b.cx},${b.cy}`);
  assert.ok(!rows[2].result.notes.some(note => note.includes('重叠')));
  assert.ok(rows[3].result.notes.some(note => /与顶面的「吊灯」位置重叠/.test(note)), rows[3].result.notes.join());
  assert.ok(rows[5].result.notes.some(note => note.includes('落地灯')), rows[5].result.notes.join());
  // 新增物件不能作台面。
  const host = D.resolveBatch([{ref:'new-1', kind:'plant', mount:{floor:{cx:600, cy:600}}}, {ref:'new-2', kind:'tablelamp', mount:{surface:'new-1'}}]);
  assert.match(host[1].error, /new-1 不存在/);
});

// ---- 洞口列表重排时窗帘的编号（评审 data#0）：editScene、墙面设计删洞、setPlan 共用 ----
test('drape window ids follow their opening when the window list is renumbered', () => {
  const s = decorScene();
  const A = [0, -100, 800, 100], B = [1000, -100, 2600, 100], C = [3000, -100, 3800, 100];
  App.store.WINS = [A, B, C];
  const onB = {...drape({windowId:'win1'}), id:'b'}, onC = {...drape({windowId:'win2'}), id:'c'}, onA = {...drape({windowId:'win0'}), id:'a'};
  s.furniture.push(onA, onB, onC);
  App.placement.resolveAll(s);
  const onSlide = {...drape({windowId:'slide0'}), id:'s'};
  s.furniture.push(onSlide);
  const poseB = {cx:onB.cx, cy:onB.cy, w:onB.w};
  // 墙面设计删除 win0：后面的窗前移，被删窗上的窗帘解除绑定。
  const shift = App.placement.openingShift('win', [0]);
  assert.deepEqual(['win0', 'win1', 'win2', 'slide0', 'door1'].map(shift), [null, 'win0', 'win1', undefined, undefined]);
  assert.equal(App.placement.remapWindowMounts(s.furniture, shift), 3);
  assert.equal(onSlide.placement.windowId, 'slide0', 'sliding doors keep their numbers');
  s.furniture.pop();
  App.store.WINS = [B, C];
  App.placement.resolveAll(s);
  assert.equal(onB.placement.windowId, 'win0');
  assert.equal(onC.placement.windowId, 'win1');
  assert.deepEqual({cx:onB.cx, cy:onB.cy, w:onB.w}, poseB, 'the curtain stays on its own window');
  assert.ok(!onA.placement && onA.placementLost, 'the curtain on the removed window waits to be rebound');
  // setPlan：按轮廓对应；改了轮廓或删除的洞口上的窗帘解除绑定。
  const remap = App.placement.openingRemap({wins:[B, C], slides:[{rect:[0, 0, 240, 2000], v:true}]},
    {wins:[[3000, -100, 3900, 100], B], slides:[{rect:[0, 0, 240, 2000], v:true, head:2300}]});
  assert.deepEqual(['win0', 'win1', 'win5', 'slide0', 'slide1'].map(remap), ['win1', null, null, 'slide0', null]);
  const duplicate = App.placement.openingRemap({wins:[B, B]}, {wins:[B, B]});
  assert.equal(duplicate('win0'), null, 'ambiguous duplicates are not guessed');
});
