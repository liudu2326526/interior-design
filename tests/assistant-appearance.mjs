import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.App = {assistant:{}, core:{tr:zh => zh}};
await import('../js/appearance-catalog.js');
await import('../js/appearance-model.js');
await import('../js/assistant.js');
const {appearanceReplyChanges, appearanceProposal, appearancePreviewOf} = App.assistant;

const plan = {
  rooms:[{id:'living'}, {id:'bed1'}],
  materials:{wood:{name:'橡木地板', price:180, sw:'#c8a27a'}, tile800:{name:'800 地砖', price:120, sw:'#d9d5cd'}},
  wallMountIds:{w3:'wall-a'},
};
const state = () => ({
  furniture:[{id:'f1', type:'sofa'}, {id:'f2', type:'coffeetable'}],
  rooms:{living:{name:'客厅', mat:'wood'}, bed1:{name:'主卧', mat:'wood'}},
  appearance:{version:1, furnitureSlots:{f2:{top:{assetId:'oak-veneer'}}}},
});
const editScene = changes => ({op:'editScene', changes});
const slot = (fid, name) => ['state', 'appearance', 'furnitureSlots', fid, name];

test('only replies whose edits all touch finishes are routed to the try-on list', () => {
  const fabric = {action:'add', path:slot('f1', 'upholstery'), value:{assetId:'velvet'}};
  const mat = {action:'replace', path:['state', 'rooms', 'living', 'mat'], value:'tile800'};
  assert.deepEqual(appearanceReplyChanges([editScene([fabric]), editScene([mat])]), [fabric, mat]);
  assert.equal(appearanceReplyChanges([editScene([mat])]), null, 'a budget material change alone keeps the direct path');
  assert.equal(appearanceReplyChanges([editScene([fabric, {action:'replace', path:['state', 'furniture', 0, 'cx'], value:10}])]), null);
  assert.equal(appearanceReplyChanges([editScene([fabric]), {op:'moveFurniture', id:'f1', dx:100, dy:0}]), null);
  assert.equal(appearanceReplyChanges([editScene([fabric, {action:'remove', path:['state', 'rooms', 'living', 'mat']}])]), null);
  assert.equal(appearanceReplyChanges([editScene([fabric, {action:'replace', path:['state', 'rooms', 'living', 'name'], value:'x'}])]), null);
  assert.equal(appearanceReplyChanges([]), null);
});

test('each finish difference becomes one row with its own scene changes', () => {
  const s = state();
  const rows = appearanceProposal(plan, s, [
    {action:'add', path:['state', 'appearance', 'furnitureSlots', 'f1'], value:{upholstery:{assetId:'velvet', tint:'#c9a77c'}, legs:{assetId:'walnut-veneer'}}},
    {action:'remove', path:slot('f2', 'top')},
  ]);
  assert.deepEqual(rows.map(row => [row.item.target, row.item.slot, row.item.after?.assetId ?? null, row.error]),
    [['f2', 'top', null, undefined], ['f1', 'upholstery', 'velvet', undefined], ['f1', 'legs', 'walnut-veneer', undefined]]);
  assert.deepEqual(rows[0].changes, [{action:'remove', path:slot('f2', 'top')}]);
  assert.deepEqual(rows[1].changes, [{action:'add', path:slot('f1', 'upholstery'), value:{assetId:'velvet', tint:'#c9a77c'}}]);
  assert.deepEqual(s, state(), 'the proposal works on copies');
});

test('floor rows carry the paired budget material and sync it from the catalog when missing', () => {
  const floor = id => ['state', 'appearance', 'roomFloors', id];
  const rows = appearanceProposal(plan, state(), [
    {action:'add', path:floor('living'), value:{assetId:'tile-800'}},
    {action:'replace', path:['state', 'rooms', 'living', 'mat'], value:'tile800'},
    {action:'add', path:floor('bed1'), value:{assetId:'tile-800', rotationDeg:90}},
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].mat, {before:'wood', after:'tile800', synced:false});
  assert.deepEqual(rows[1].mat, {before:'wood', after:'tile800', synced:true});
  assert.deepEqual(rows[1].changes.at(-1), {action:'replace', path:['state', 'rooms', 'bed1', 'mat'], value:'tile800'});
  const same = appearanceProposal(plan, state(), [{action:'add', path:floor('living'), value:{assetId:'oak-floor'}}]);
  assert.equal(same[0].mat, null, 'a texture with the current budget material adds no material change');
});

test('a budget material change without a floor finish gets its own row', () => {
  const rows = appearanceProposal(plan, state(), [
    {action:'add', path:slot('f1', 'upholstery'), value:{assetId:'velvet'}},
    {action:'replace', path:['state', 'rooms', 'bed1', 'mat'], value:'tile800'},
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].item, null);
  assert.equal(rows[1].room, 'bed1');
  assert.deepEqual(rows[1].changes, [{action:'replace', path:['state', 'rooms', 'bed1', 'mat'], value:'tile800'}]);
});

test('invalid rows are flagged without blocking the valid ones', () => {
  const rows = appearanceProposal(plan, state(), [
    {action:'add', path:slot('f1', 'upholstery'), value:{assetId:'velvet'}},
    {action:'add', path:slot('f1', 'top'), value:{assetId:'velvet'}},
    {action:'add', path:slot('f2', 'legs'), value:{assetId:'no-such-finish'}},
    {action:'add', path:slot('f2', 'top'), value:{assetId:'velvet'}},
    {action:'replace', path:['state', 'rooms', 'living', 'mat'], value:'gold'},
  ]);
  // 格式或目录不对的饰面单列为失效行（row.target 指明对象），不会混进 diffItems 生成的可勾选行。
  const label = row => (row.item ?? row.target) ? `${(row.item ?? row.target).target}.${(row.item ?? row.target).slot}` : `${row.room}.mat`;
  assert.deepEqual(Object.fromEntries(rows.map(row => [label(row), Boolean(row.error)])),
    {'f1.upholstery':false, 'f1.top':true, 'f2.legs':true, 'f2.top':true, 'living.mat':true});
  const missing = appearanceProposal(plan, state(), [{action:'replace', path:slot('f1', 'upholstery'), value:{assetId:'velvet'}}]);
  assert.equal(missing.length, 1);
  assert.match(missing[0].error, /目标不存在/, 'replace needs an existing binding, as in editScene; the row is flagged');
  assert.throws(() => appearanceProposal(plan, state(), [{action:'replace', path:['state', 'rooms', 'kitchen', 'mat'], value:'wood'}]), /目标不存在/);
});

test('the preview of the selected rows uses null for removals', () => {
  const rows = appearanceProposal(plan, state(), [
    {action:'add', path:slot('f1', 'upholstery'), value:{assetId:'velvet'}},
    {action:'remove', path:slot('f2', 'top')},
    {action:'add', path:['state', 'appearance', 'wallFaces', 'wall-a', 'right'], value:{assetId:'white-paint'}},
    {action:'add', path:['state', 'appearance', 'roomFloors', 'living'], value:{assetId:'oak-floor'}},
  ]);
  assert.equal(rows.every(row => !row.error), true);
  const preview = appearancePreviewOf(rows);
  assert.deepEqual(preview, {
    furnitureSlots:{f1:{upholstery:{assetId:'velvet'}}, f2:{top:null}},
    wallFaces:{'wall-a':{right:{assetId:'white-paint'}}},
    roomFloors:{living:{assetId:'oak-floor'}},
  });
  const shown = App.appearanceModel.effective(state().appearance, preview);
  assert.deepEqual(shown.furnitureSlots, {f1:{upholstery:{assetId:'velvet'}}});
  const sofa = rows.filter(row => row.item.target === 'f1');
  assert.deepEqual(appearancePreviewOf(sofa), {furnitureSlots:{f1:{upholstery:{assetId:'velvet'}}}});
});

test('a malformed finish becomes an invalid row instead of a silent removal', () => {
  const rows = appearanceProposal(plan, state(), [
    {action:'replace', path:slot('f1', 'upholstery'), value:{assetId:'velvet', tint:'#ZZZ'}},
    {action:'add', path:slot('f1', 'pillows'), value:{assetId:'velvet', rotationDeg:45}},
  ]);
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.error && row.item === null), 'both rows are flagged and cannot be ticked');
  assert.deepEqual(rows.map(row => `${row.target.target}.${row.target.slot}`), ['f1.upholstery', 'f1.pillows']);
});

// ---- AI 试搭新增软装（设计文档 §2） ----
const {tryonReply, decorPreviewOf, decorSceneChanges} = App.assistant;
const addDecor = (ref, kind, mount, extra = {}) => ({op:'addDecor', ref, kind, mount, ...extra});
const drapeItem = {id:'new-1', type:'drape', name:'米白窗帘', cx:1940, cy:1800, w:3220, d:180, rot:270, layer:'double',
  placement:{kind:'window', windowId:'win1', open:.85, overhang:150, drop:'floor'}};
const artItem = {id:'new-2', type:'wallart', name:'挂画', cx:3000, cy:10545, w:900, d:30, rot:180,
  placement:{kind:'wall', hostId:'wall-new', side:-1, along:3000, centerHeight:1450}};
const pendantItem = {id:'new-3', type:'pendant', name:'吊灯', cx:3600, cy:2400, w:400, d:400, rot:0, ceiling:{hang:700, roomId:'living'}};
const resolved = (item, extra = {}) => ({ref:item.id, op:addDecor(item.id, item.type, {}), result:{ref:item.id, kind:item.type, item, roomId:'living',
  mount:{kind:'floor'}, notes:[], estimated:['w', 'd', 'h'], wallMount:null, light:null, ...extra}, error:null});

test('try-on replies may add decor through addDecor alongside finish edits', () => {
  const fabric = {action:'add', path:slot('new-1', 'fabric'), value:{assetId:'rough-linen'}};
  const curtain = addDecor('new-1', 'drape', {window:'win1'});
  assert.deepEqual(tryonReply([curtain, editScene([fabric])]), {changes:[fabric], decor:[curtain]});
  assert.deepEqual(tryonReply([curtain]), {changes:[], decor:[curtain]}, 'decor alone is a try-on');
  assert.equal(tryonReply([curtain, {op:'moveFurniture', id:'f1', dx:100, dy:0}]), null);
  assert.equal(tryonReply([curtain, editScene([{action:'replace', path:['state', 'furniture', 0, 'cx'], value:10}])]), null);
  assert.equal(appearanceReplyChanges([curtain, editScene([fabric])]), null, 'the finish-only helper keeps its meaning');
});

test('each new object is one row and finishes on its ref fold into that row', () => {
  const s = state();
  const decor = [resolved(drapeItem), resolved(artItem, {wallMount:{key:'w18', id:'wall-new'}}),
    {ref:'new-9', op:addDecor('new-9', 'pendant', {ceiling:{cx:0, cy:0}}), result:null, error:'吊灯位置不在可安装的室内顶面'}];
  const rows = appearanceProposal(plan, s, [
    {action:'add', path:slot('new-1', 'fabric'), value:{assetId:'rough-linen'}},
    {action:'add', path:slot('new-2', 'frame'), value:{assetId:'no-such-finish'}},
    {action:'add', path:slot('new-9', 'frame'), value:{assetId:'walnut-veneer'}},
    {action:'add', path:slot('new-7', 'frame'), value:{assetId:'walnut-veneer'}},
    {action:'add', path:slot('f1', 'upholstery'), value:{assetId:'velvet'}},
  ], decor);
  assert.deepEqual(rows.map(row => row.ref ?? (row.item ?? row.target).target), ['new-1', 'new-2', 'new-9', 'f1', 'new-7']);
  const [curtain, art, pendant] = rows;
  assert.deepEqual(curtain.changes, [{action:'add', path:['state', 'furniture', '-'], value:drapeItem},
    {action:'add', path:slot('new-1', 'fabric'), value:{assetId:'rough-linen'}}]);
  assert.equal(curtain.linked.length, 1);
  assert.equal(curtain.error, undefined);
  assert.equal(art.linked.length, 0);
  assert.equal(art.linkedErrors.length, 1, 'an invalid finish on a new object is listed on its row, not applied');
  assert.equal(art.error, undefined);
  assert.match(pendant.error, /顶面/);
  assert.equal(pendant.linkedErrors.length, 1);
  assert.ok(rows[4].error, 'a finish on an unknown new- ref is an invalid row');
  assert.deepEqual(s, state(), 'the proposal works on copies');

  assert.deepEqual(appearancePreviewOf([curtain]), {furnitureSlots:{'new-1':{fabric:{assetId:'rough-linen'}}}});
  assert.deepEqual(decorPreviewOf([curtain, art, rows[3]]), {floor:[drapeItem, artItem], ceiling:[]});
  assert.equal(decorPreviewOf([rows[3]]), null);
  assert.deepEqual(decorPreviewOf(appearanceProposal(plan, s, [], [resolved(pendantItem)])), {floor:[], ceiling:[pendantItem]});
});

test('applying replaces new- refs with real ids in one ordered edit: mount ids, objects, finishes, materials', () => {
  const rows = appearanceProposal(plan, state(), [
    {action:'add', path:slot('new-1', 'fabric'), value:{assetId:'rough-linen'}},
    {action:'replace', path:['state', 'rooms', 'bed1', 'mat'], value:'tile800'},
    {action:'add', path:slot('f1', 'upholstery'), value:{assetId:'velvet'}},
  ], [resolved(drapeItem), resolved(artItem, {wallMount:{key:'w18', id:'wall-new'}})]);
  App.store = {PLAN:{wallMountIds:{w3:'wall-a'}}};
  try {
    const ids = {'new-1':'fA', 'new-2':'fB'};
    const changes = decorSceneChanges([...rows].reverse(), ref => ids[ref] ?? ref);
    assert.deepEqual(changes.map(change => change.path.join('.')), [
      'plan.wallMountIds', 'state.furniture.-', 'state.furniture.-',
      'state.appearance.furnitureSlots.f1.upholstery', 'state.appearance.furnitureSlots.fA.fabric', 'state.rooms.bed1.mat']);
    assert.deepEqual(changes[0].value, {w3:'wall-a', w18:'wall-new'});
    assert.deepEqual(changes.slice(1, 3).map(change => change.value.id), ['fB', 'fA']);
    assert.equal(changes[1].value.placement.hostId, 'wall-new');
    assert.ok(!JSON.stringify(changes).includes('new-'), 'no temporary id survives');
    App.store.PLAN.wallMountIds.w18 = 'wall-new';
    assert.equal(decorSceneChanges(rows, ref => ids[ref] ?? ref)[0].path[1], 'furniture', 'an existing mount id is not rewritten');
  } finally { delete App.store; }
});
