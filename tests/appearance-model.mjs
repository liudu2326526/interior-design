import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../js/appearance-model.js';

const M = globalThis.InteriorAppearanceModel;
const ctx = {
  roomIds:['living', 'bed1'],
  furniture:[{id:'sofa1', type:'sofa'}, {id:'sofa2', type:'sofa'}, {id:'tbl', type:'coffeetable'}, {id:'fridge', type:'fridge'}],
  wallMountIds:['wall-a', 'wall-b'],
};
const catalog = new Map([
  ['rough-linen', {id:'rough-linen', kind:'fabric', surfaces:['upholstery', 'pillows', 'bedding']}],
  ['walnut', {id:'walnut', kind:'wood', surfaces:['frame', 'legs', 'body', 'top']}],
  ['oak-floor', {id:'oak-floor', kind:'floor-wood', surfaces:['floor'], floorMat:'wood'}],
  ['white-plaster', {id:'white-plaster', kind:'plaster', surfaces:['wall']}],
  ['wool-carpet', {id:'wool-carpet', kind:'carpet', surfaces:['floor']}],
]);
const linen = {assetId:'rough-linen', tint:'#9aa58f'};
const sample = () => ({
  version:1,
  roomFloors:{living:{assetId:'oak-floor', rotationDeg:90}},
  furnitureSlots:{sofa1:{upholstery:linen, legs:{assetId:'walnut'}}, tbl:{top:{assetId:'walnut', scale:2}}},
  wallFaces:{'wall-a':{left:{assetId:'white-plaster'}}},
});

// 与 io.prepareSceneEdit 相同的路径语义：外观及中间容器按需预置，add / replace 写入，remove 删除。
function applyChanges(appearance, changes){
  const draft = {state:{appearance:structuredClone(appearance)}};
  for (const {action, path, value} of changes){
    let node = draft.state.appearance ??= {version:1};
    for (const key of path.slice(2, -1)) node = node[key] ??= {};
    const key = path.at(-1);
    if (action === 'remove'){
      assert.ok(Object.hasOwn(node, key), `remove target ${path.join('.')}`);
      delete node[key];
    } else node[key] = structuredClone(value);
  }
  return M.validate(draft.state.appearance, ctx, catalog);
}

test('slots are static per furniture type and labelled in Chinese', () => {
  assert.deepEqual(M.slotsFor('sofa'), ['upholstery', 'frame', 'legs', 'pillows']);
  assert.deepEqual(M.slotsFor('bed'), ['bedding', 'frame']);
  assert.deepEqual(M.slotsFor('island'), ['top', 'body']);
  assert.deepEqual(M.slotsFor('fridge'), []);
  assert.deepEqual(M.sidesFor(), ['left', 'right']);
  assert.equal(M.slotLabel('upholstery'), '布面');
  assert.equal(M.slotLabel('frame', 'bed'), '床架');
  assert.equal(M.surfaceOf('rug', 'body'), 'rug');
  assert.equal(M.fits({kind:'carpet'}, 'rug'), true);
  assert.equal(M.fits({kind:'carpet'}, 'body'), false);
  assert.equal(M.fits({kind:'stone', surfaces:['wall']}, 'wall'), true);
});

test('finishes are cleaned, keyed and compared with defaults applied', () => {
  assert.deepEqual(M.cleanFinish({assetId:'walnut', tint:'#AABBCC', rotationDeg:450, scale:9, extra:1}),
    {assetId:'walnut', tint:'#aabbcc', rotationDeg:90, scale:4});
  assert.deepEqual(M.cleanFinish({assetId:'walnut', tint:'red', rotationDeg:45, scale:'2'}), {assetId:'walnut'});
  assert.equal(M.cleanFinish({assetId:'Bad ID'}), null);
  assert.equal(M.cleanFinish(null), null);
  assert.ok(M.sameFinish({assetId:'walnut'}, {assetId:'walnut', rotationDeg:0, scale:1}));
  assert.ok(!M.sameFinish({assetId:'walnut'}, {assetId:'walnut', tint:'#000000'}));
  assert.ok(M.sameFinish(null, undefined));
  assert.ok(!M.sameFinish(null, {assetId:'walnut'}));
  assert.notEqual(M.finishKey({assetId:'walnut', scale:2}), M.finishKey({assetId:'walnut'}));
});

test('normalize prunes orphan targets, invalid slots and sides, and empties', () => {
  const raw = sample();
  raw.roomFloors.gone = {assetId:'oak-floor'};
  raw.roomFloors.bed1 = {assetId:'NOT VALID'};
  raw.furnitureSlots.sofa1.top = {assetId:'walnut'};
  raw.furnitureSlots.fridge = {body:{assetId:'walnut'}};
  raw.furnitureSlots.deleted = {upholstery:linen};
  raw.furnitureSlots.sofa2 = {};
  raw.wallFaces['wall-a'].front = {assetId:'white-plaster'};
  raw.wallFaces['wall-z'] = {left:{assetId:'white-plaster'}};
  raw.unknownField = 1;
  assert.deepEqual(M.normalize(raw, ctx), sample());
  assert.equal(M.normalize({version:1, roomFloors:{gone:{assetId:'oak-floor'}}}, ctx), undefined);
  assert.equal(M.normalize(undefined, ctx), undefined);
  assert.equal(M.normalize([], ctx), undefined);
  assert.equal(M.normalize(sample(), null), undefined);
});

test('normalize writes slots in a canonical order and is idempotent', () => {
  const raw = {furnitureSlots:{sofa1:{pillows:linen, upholstery:linen}}, roomFloors:{living:{scale:2, assetId:'oak-floor'}}};
  const once = M.normalize(raw, ctx);
  assert.equal(JSON.stringify(once), JSON.stringify({version:1,
    roomFloors:{living:{assetId:'oak-floor', scale:2}}, furnitureSlots:{sofa1:{upholstery:linen, pillows:linen}}}));
  assert.equal(JSON.stringify(M.normalize(once, ctx)), JSON.stringify(once));
});

test('unknown assets are kept when reading and rejected by strict validation', () => {
  const raw = {version:1, furnitureSlots:{sofa1:{upholstery:{assetId:'future-velvet'}}}};
  assert.deepEqual(M.normalize(raw, ctx), raw);
  assert.throws(() => M.validate(raw, ctx, catalog), /材质目录中没有 future-velvet/);
  assert.deepEqual(M.validate(raw, ctx), raw, 'without a catalog only the ID pattern is checked');
  assert.throws(() => M.validate({furnitureSlots:{sofa1:{upholstery:{assetId:'Bad'}}}}, ctx), /材质编号无效/);
  assert.deepEqual(M.validate(raw, {...ctx, previous:raw}, catalog), raw, 'an unchanged binding stays readable');
});

test('validate rejects every binding it cannot keep', () => {
  const bad = [
    [{roomFloors:{gone:{assetId:'oak-floor'}}}, /房间不存在/],
    [{furnitureSlots:{deleted:{upholstery:linen}}}, /家具不存在/],
    [{furnitureSlots:{fridge:{body:{assetId:'walnut'}}}}, /没有部位/],
    [{furnitureSlots:{sofa1:{top:{assetId:'walnut'}}}}, /没有部位/],
    [{wallFaces:{'wall-z':{left:{assetId:'white-plaster'}}}}, /墙面标识不存在/],
    [{wallFaces:{'wall-a':{front:{assetId:'white-plaster'}}}}, /left 和 right/],
    [{furnitureSlots:{sofa1:{upholstery:{assetId:'walnut'}}}}, /不适用于/],
    [{roomFloors:{living:{assetId:'rough-linen'}}}, /不适用于/],
    [{roomFloors:{living:{assetId:'oak-floor', tint:'#AABBCC'}}}, /小写/],
    [{roomFloors:{living:{assetId:'oak-floor', rotationDeg:45}}}, /纹理方向/],
    [{roomFloors:{living:{assetId:'oak-floor', scale:5}}}, /纹理尺度/],
    [{roomFloors:{living:{assetId:'oak-floor', name:'x'}}}, /未知字段/],
    [{roomFloors:{living:'oak-floor'}}, /必须是对象/],
    [{roomFloors:[]}, /必须是对象/],
    [{version:2}, /版本/],
    [{materials:{}}, /未知字段/],
    ['x', /必须是对象/],
  ];
  for (const [raw, message] of bad) assert.throws(() => M.validate(raw, ctx, catalog), message, JSON.stringify(raw));
});

test('validate output is canonical and stable under normalize', () => {
  const raw = sample();
  raw.furnitureSlots.sofa2 = {};
  delete raw.version;
  const valid = M.validate(raw, ctx, catalog);
  assert.deepEqual(valid, sample());
  assert.equal(JSON.stringify(M.normalize(valid, ctx)), JSON.stringify(valid));
  assert.equal(JSON.stringify(M.validate(valid, ctx, catalog)), JSON.stringify(valid));
  assert.equal(M.validate({version:1, furnitureSlots:{sofa1:{}}}, ctx, catalog), undefined);
  assert.equal(M.validate(undefined, ctx, catalog), undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(valid)), valid, 'appearance is plain JSON');
});

test('validate drops unchanged bindings whose target the same edit removed', () => {
  const previous = sample();
  const after = {...ctx, furniture:ctx.furniture.filter(item => item.id !== 'tbl'), roomIds:['bed1'], wallMountIds:[], previous};
  const expected = {version:1, furnitureSlots:{sofa1:previous.furnitureSlots.sofa1}};
  assert.deepEqual(M.validate(sample(), after, catalog), expected);
  const changed = sample();
  changed.furnitureSlots.tbl.top = {assetId:'walnut'};
  assert.throws(() => M.validate(changed, after, catalog), /家具不存在：tbl/);
  const retyped = {...ctx, furniture:ctx.furniture.map(item => item.id === 'sofa1' ? {id:'sofa1', type:'chair'} : item), previous};
  assert.deepEqual(M.validate(sample(), retyped, catalog).furnitureSlots.sofa1, {upholstery:linen});
});

test('set helpers edit in place, keep canonical order and remove empty containers', () => {
  const state = {furniture:[]};
  M.setFurnitureSlot(state, 'sofa1', 'legs', {assetId:'walnut'});
  M.setWallFace(state, 'wall-a', 'right', {assetId:'white-plaster'});
  M.setFurnitureSlot(state, 'sofa1', 'upholstery', {...linen, tint:'#9AA58F'});
  M.setRoomFloor(state, 'living', {assetId:'oak-floor'});
  assert.equal(JSON.stringify(state.appearance), JSON.stringify({version:1,
    roomFloors:{living:{assetId:'oak-floor'}},
    furnitureSlots:{sofa1:{upholstery:linen, legs:{assetId:'walnut'}}},
    wallFaces:{'wall-a':{right:{assetId:'white-plaster'}}}}));
  assert.equal(JSON.stringify(M.normalize(state.appearance, ctx)), JSON.stringify(state.appearance));
  M.setFurnitureSlot(state, 'sofa1', 'legs', null);
  M.setFurnitureSlot(state, 'sofa1', 'upholstery', null);
  M.setWallFace(state, 'wall-a', 'right', null);
  assert.deepEqual(state.appearance, {version:1, roomFloors:{living:{assetId:'oak-floor'}}});
  M.setRoomFloor(state, 'living', null);
  assert.equal(Object.hasOwn(state, 'appearance'), false);
  M.setRoomFloor(state, 'living', null);
  assert.equal(Object.hasOwn(state, 'appearance'), false, 'clearing a missing binding adds nothing');
  assert.throws(() => M.setWallFace(state, 'wall-a', 'front', {assetId:'white-plaster'}), /目标无效/);
  assert.throws(() => M.setFurnitureSlot(state, 'sofa1', 'left', {assetId:'walnut'}), /目标无效/);
  assert.throws(() => M.setFurnitureSlot(state, 'sofa1', 'legs', {assetId:'Bad'}), /饰面数据无效/);
  assert.throws(() => M.setRoomFloor(state, '__proto__', {assetId:'oak-floor'}), /目标无效/);
});

test('setRoomFloor updates the priced floor material in the same edit', () => {
  const materials = {wood:{}, tile800:{}};
  const state = {rooms:{living:{name:'客厅', mat:'tile800'}}};
  M.setRoomFloor(state, 'living', {assetId:'oak-floor', rotationDeg:90}, {catalog, materials});
  assert.deepEqual(state.rooms.living, {name:'客厅', mat:'wood'});
  M.setRoomFloor(state, 'bed1', {assetId:'wool-carpet'}, {catalog, materials});
  assert.equal(state.rooms.bed1, undefined, 'a finish without floorMat leaves the budget key alone');
  M.setRoomFloor(state, 'living', null, {catalog, materials});
  assert.equal(state.rooms.living.mat, 'wood', 'removing the texture keeps the chosen material');
});

test('copyFurniture duplicates slots without linking the two items', () => {
  const state = {appearance:sample()};
  M.copyFurniture(state, 'sofa1', 'sofa2');
  assert.deepEqual(state.appearance.furnitureSlots.sofa2, state.appearance.furnitureSlots.sofa1);
  M.setFurnitureSlot(state, 'sofa2', 'upholstery', {assetId:'rough-linen', tint:'#a2735a'});
  assert.deepEqual(state.appearance.furnitureSlots.sofa1.upholstery, linen);
  const empty = {};
  M.copyFurniture(empty, 'sofa1', 'sofa2');
  assert.deepEqual(empty, {});
});

test('flipWallFaces swaps sides in place and twice restores the original', () => {
  const appearance = sample();
  appearance.wallFaces['wall-a'].right = {assetId:'white-plaster', tint:'#eeeeee'};
  const original = structuredClone(appearance);
  M.flipWallFaces(appearance, 'wall-a');
  assert.deepEqual(appearance.wallFaces['wall-a'], {left:original.wallFaces['wall-a'].right, right:original.wallFaces['wall-a'].left});
  M.flipWallFaces(appearance, 'wall-a');
  assert.equal(JSON.stringify(appearance), JSON.stringify(original));
  const single = {wallFaces:{'wall-b':{left:{assetId:'white-plaster'}}}};
  M.flipWallFaces(single, 'wall-b');
  assert.deepEqual(single.wallFaces['wall-b'], {right:{assetId:'white-plaster'}});
  assert.equal(M.flipWallFaces(undefined, 'wall-a'), undefined);
});

test('effective merges a preview over the scheme, with null meaning removal', () => {
  const base = sample();
  const view = M.effective(base, {
    roomFloors:{living:null, bed1:{assetId:'wool-carpet'}},
    furnitureSlots:{sofa1:{legs:null, pillows:linen}, tbl:null, sofa2:{upholstery:linen}},
    wallFaces:{'wall-a':{left:null}},
  });
  assert.deepEqual(view, {version:1,
    roomFloors:{bed1:{assetId:'wool-carpet'}},
    furnitureSlots:{sofa1:{upholstery:linen, pillows:linen}, sofa2:{upholstery:linen}},
    wallFaces:{}});
  assert.deepEqual(base, sample(), 'the scheme is not modified');
  assert.deepEqual(M.effective(undefined, null), {version:1, roomFloors:{}, furnitureSlots:{}, wallFaces:{}});
  assert.deepEqual(M.effective(base), {...sample()});
});

test('diffItems lists each changed binding and toSceneChanges reproduces the target', () => {
  const before = sample();
  const after = sample();
  after.roomFloors.living = {assetId:'oak-floor'};
  after.roomFloors.bed1 = {assetId:'wool-carpet'};
  delete after.furnitureSlots.sofa1.legs;
  after.furnitureSlots.sofa2 = {upholstery:{assetId:'rough-linen', tint:'#8b9bb0'}};
  delete after.furnitureSlots.tbl;
  after.wallFaces['wall-b'] = {right:{assetId:'white-plaster'}};
  const items = M.diffItems(before, after);
  assert.deepEqual(items.map(item => [item.kind, item.target, item.slot ?? item.side ?? null, Boolean(item.before), Boolean(item.after)]), [
    ['roomFloor', 'living', null, true, true],
    ['roomFloor', 'bed1', null, false, true],
    ['furnitureSlot', 'sofa1', 'legs', true, false],
    ['furnitureSlot', 'tbl', 'top', true, false],
    ['furnitureSlot', 'sofa2', 'upholstery', false, true],
    ['wallFace', 'wall-b', 'right', false, true],
  ]);
  assert.deepEqual(items[0].path, ['state', 'appearance', 'roomFloors', 'living']);
  assert.deepEqual(items[5].path, ['state', 'appearance', 'wallFaces', 'wall-b', 'right']);
  const changes = M.toSceneChanges(items);
  assert.deepEqual(changes.map(change => change.action), ['replace', 'add', 'remove', 'remove', 'add', 'add']);
  assert.deepEqual(applyChanges(before, changes), M.validate(after, ctx, catalog));
  assert.deepEqual(M.diffItems(after, applyChanges(before, changes)), [], 'applying the changes leaves no difference');
  assert.deepEqual(M.diffItems(before, structuredClone(before)), []);
  assert.deepEqual(M.diffItems(before, {...before, roomFloors:{living:{assetId:'oak-floor', rotationDeg:90, scale:1}}}), []);
});

test('partial application applies only the selected items', () => {
  const after = sample();
  after.furnitureSlots.sofa1.upholstery = {assetId:'rough-linen', tint:'#a2735a'};
  after.furnitureSlots.sofa1.pillows = linen;
  const items = M.diffItems(undefined, after);
  const chosen = items.filter(item => item.target === 'sofa1' && item.slot === 'upholstery');
  const applied = applyChanges(undefined, M.toSceneChanges(chosen));
  assert.deepEqual(applied, {version:1, furnitureSlots:{sofa1:{upholstery:after.furnitureSlots.sofa1.upholstery}}});
  const removeAll = M.toSceneChanges(M.diffItems(sample(), undefined));
  assert.equal(applyChanges(sample(), removeAll), undefined);
});

test('ensureWallMountId reuses existing identifiers and creates unique new ones', () => {
  const plan = {wallMountIds:{w0:'wall-x1'}};
  let n = 0;
  const make = () => ['x1', 'x1', 'x2'][n++];
  assert.equal(M.ensureWallMountId(plan, 'w0', make), 'wall-x1');
  assert.equal(n, 0);
  assert.equal(M.ensureWallMountId(plan, 'w3', make), 'wall-x2');
  assert.deepEqual(plan.wallMountIds, {w0:'wall-x1', w3:'wall-x2'});
  const bare = {};
  assert.equal(M.ensureWallMountId(bare, 'w1', () => 'a'), 'wall-a');
  assert.deepEqual(bare.wallMountIds, {w1:'wall-a'});
});

test('contextFor reads rooms, furniture and wall identifiers from a plan', () => {
  const plan = {rooms:[{id:'living'}, {id:'bed1'}], wallMountIds:{w0:'wall-a', w4:'wall-b'}};
  assert.deepEqual(M.contextFor(plan, ctx.furniture), ctx);
  assert.deepEqual(M.contextFor({rooms:[]}), {roomIds:[], furniture:[], wallMountIds:[]});
});

test('alignFloors keeps a floor texture and its priced material together, favouring the side that changed', () => {
  const opts = {catalog, materials:{wood:{}, walnut:{}, tile800:{}}};
  const state = mat => ({rooms:{living:{name:'客厅', mat}}, appearance:{version:1, roomFloors:{living:{assetId:'oak-floor'}}}});
  const bare = mat => ({rooms:{living:{name:'客厅', mat}}});

  // 只换了贴图：计价材料跟随贴图。
  const finishOnly = M.alignFloors(state('tile800'), bare('tile800'), opts);
  assert.equal(finishOnly.rooms.living.mat, 'wood');
  assert.deepEqual(finishOnly.appearance.roomFloors.living, {assetId:'oak-floor'});

  // 只换了计价材料（例如 AI 的 setRoom）：旧贴图移除，3D 回到计价材料。
  const matOnly = M.alignFloors(state('walnut'), state('wood'), opts);
  assert.equal(matOnly.rooms.living.mat, 'walnut');
  assert.equal(matOnly.appearance, undefined);

  // 一致时不动；计价表里没有该材料时不强行同步。
  assert.deepEqual(M.alignFloors(state('wood'), bare('tile800'), opts), state('wood'));
  assert.deepEqual(M.alignFloors(state('tile800'), bare('tile800'), {catalog, materials:{tile800:{}}}), state('tile800'));
  // 没有目录时不做判断。
  assert.deepEqual(M.alignFloors(state('tile800'), bare('tile800'), {materials:opts.materials}), state('tile800'));
});
