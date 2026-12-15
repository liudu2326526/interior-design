import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parsePatch, validatePlan, validateRecognizedOpeningModels } from '../lib/codex/plan.mjs';

const App = globalThis.App = {
  geom:{}, plan:{}, store:{ui:{}, state:{demolished:[]}}, draw2d:{},
  core:{tr:zh=>zh, deepCopy:structuredClone, numOr:value=>Number(value)||0},
};
await import('../js/plan.js');
await import('../js/geom.js');
await import('../js/ceiling-model.js');
await import('../js/window-height.js?browser');

const sample = JSON.parse(await readFile(new URL('../data/125c-plan.json', import.meta.url), 'utf8'));

test('recognized opening assets keep measured geometry and leave wall cuts to the authored plan', () => {
  const single = 'sweet-home-3d-contributions-frontdoordark';
  const double = 'sweet-home-3d-contributions-double-door';
  const sliding = 'sweet-home-3d-contributions-frenchdoors';
  const modelWindow = 'sweet-home-3d-contributions-rectangularfivepaneswindow';
  const door = {rect:[100,0,900,240],h:[100,240],c:[1,0],o:[0,1],len:800,head:2040};
  const left = {...door,rect:[1000,0,1800,240],h:[1000,240]};
  const right = {...door,rect:[1800,0,2600,240],h:[2600,240],c:[-1,0]};
  const noHead = {...door,rect:[2700,0,3500,240],h:[2700,240],head:undefined};
  const original = validatePlan({
    ...sample, doors:[door,left,right,noHead], slides:[{rect:[3600,0,5100,240]}],
    wins:[[5200,0,6200,240],{from:[6300,0],to:[6900,600],sweep:90,thickness:80}],
    openingModels:{
      door0:{modelId:single,cut:true}, door1:{modelId:double,cut:true}, door2:{modelId:double},
      door3:{modelId:single}, slide0:{modelId:sliding}, win0:{modelId:modelWindow}, win1:{modelId:modelWindow},
    },
  });
  assert.equal(original.ok,true,original.error);
  const recognized = validateRecognizedOpeningModels(original.plan);
  assert.deepEqual(recognized.openingModels,{
    door0:{modelId:single}, door1:{modelId:double}, slide0:{modelId:sliding}, win0:{modelId:modelWindow},
  });
  for (const key of ['doors','wins','slides','walls']) assert.equal(recognized[key],original.plan[key]);
  assert.equal(original.plan.openingModels.door0.cut,true);
  const wrong = validateRecognizedOpeningModels({...recognized,openingModels:{door0:{modelId:double},door1:{modelId:single}}});
  assert.equal(wrong.openingModels,undefined);
  const previousPlan = {...original.plan, openingModels:{door0:{modelId:single,cut:true}}};
  const fixed = validateRecognizedOpeningModels({...recognized,openingModels:{}},{previousPlan});
  assert.deepEqual(fixed.openingModels,previousPlan.openingModels);
});

test('both plan readers preserve supported room types and user confirmation', () => {
  const withTypes = structuredClone(sample);
  const reference = withTypes.rooms.slice(0, 3);
  Object.assign(reference[0], {type:'kitchen', typeSource:'user'});
  Object.assign(reference[1], {type:'bathroom'});
  Object.assign(reference[2], {type:'unsupported', typeSource:'user'});
  const server = validatePlan(withTypes);
  assert.equal(server.ok, true, server.error);
  const browser = App.plan.sanitizePlan(server.plan);
  assert.equal(browser.ok, true, browser.errors.join(' / '));
  const reopened = validatePlan(browser.plan);
  assert.equal(reopened.ok, true, reopened.error);
  for (const plan of [server.plan, browser.plan, reopened.plan]){
    const rooms = reference.map(room => plan.rooms.find(item => item.id === room.id));
    assert.deepEqual(rooms.map(({type, typeSource}) => [type, typeSource]), [
      ['kitchen', 'user'],
      ['bathroom', undefined],
      [undefined, undefined],
    ]);
  }
  assert.equal(App.plan.sanitizePlan(sample).plan.rooms[0].type, undefined);
});

test('the server accepts the same mixed MEP and room-type edit paths as the browser', () => {
  const ops = [{op:'editScene', changes:[
    {action:'add', path:['plan','rooms',0,'type'], value:'kitchen'},
    {action:'replace', path:['state','mep','devices',0,'placement','centerHeight'], value:1150},
  ]}];
  assert.deepEqual(parsePatch(JSON.stringify({reply:'预览', ops})).ops, ops);
  ops[0].changes.push({action:'add', path:['state','mep','__proto__'], value:{}});
  assert.throws(() => parsePatch(JSON.stringify({reply:'预览', ops})), /路径无效/);
});

test('the server accepts every editScene field the browser accepts, including state.appearance', async () => {
  const source = await readFile(new URL('../js/io.js', import.meta.url), 'utf8');
  const block = source.match(/const sceneFields = \{([\s\S]*?)\n  \};/)?.[1];
  assert.ok(block, 'io.js sceneFields not found');
  const fields = Object.fromEntries([...block.matchAll(/(plan|state): new Set\(\[([^\]]*)\]\)/g)]
    .map(([, root, list]) => [root, [...list.matchAll(/'([^']+)'/g)].map(match => match[1])]));
  assert.ok(fields.state.includes('appearance'));
  for (const [root, names] of Object.entries(fields)){
    for (const name of names){
      const ops = [{op:'editScene', changes:[{action:'replace', path:[root, name], value:{}}]}];
      assert.deepEqual(parsePatch(JSON.stringify({reply:'预览', ops})).ops, ops, `${root}.${name}`);
    }
  }
  const ops = [{op:'editScene', changes:[
    {action:'add', path:['state','appearance','furnitureSlots','f1','upholstery'], value:{assetId:'rough-linen', tint:'#9aa58f'}},
    {action:'add', path:['state','appearance','roomFloors','living'], value:{assetId:'oak-floor', rotationDeg:90}},
    {action:'remove', path:['state','appearance','wallFaces','wall-a','left']},
    {action:'replace', path:['state','rooms','living','mat'], value:'wood'},
  ]}];
  assert.deepEqual(parsePatch(JSON.stringify({reply:'试搭', ops})).ops, ops);
  for (const path of [['state','appearanceX'], ['state','appearance','constructor'], ['state','walk']]){
    const bad = [{op:'editScene', changes:[{action:'add', path, value:{}}]}];
    assert.throws(() => parsePatch(JSON.stringify({reply:'预览', ops:bad})), /路径无效/, path.join('.'));
  }
});

test('addDecor passes the server with unknown keys stripped and malformed requests flagged per item', () => {
  const ops = [
    {op:'addDecor', ref:'new-1', kind:'drape', name:'米白双层窗帘', layer:'double', mount:{window:'win3', room:'living', drop:'floor', overhang:150, extra:1}, price:999},
    {op:'addDecor', ref:'new-2', kind:'floorlamp', w:450, d:450, light:{kelvin:2700, intensity:80}, mount:{floor:{cx:4200, cy:3100, rot:0}}},
    {op:'addDecor', ref:'new-3', kind:'pendant', mount:{ceiling:{cx:3600, cy:2400, hang:700}}},
    {op:'addDecor', ref:'new-4', kind:'tablelamp', mount:{surface:'f-side'}},
    {op:'editScene', changes:[{action:'add', path:['state','appearance','furnitureSlots','new-1','fabric'], value:{assetId:'rough-linen'}}]},
  ];
  const parsed = parsePatch(JSON.stringify({reply:'试搭', ops})).ops;
  assert.deepEqual(parsed[0], {op:'addDecor', ref:'new-1', kind:'drape', mount:{window:'win3', room:'living', drop:'floor', overhang:150}, name:'米白双层窗帘', layer:'double'});
  assert.deepEqual(parsed[1].light, {kelvin:2700, intensity:80});
  assert.deepEqual(parsed[2].mount, {ceiling:{cx:3600, cy:2400, hang:700}});
  assert.deepEqual(parsed[3].mount, {surface:'f-side'});
  assert.equal(parsed.length, 5);
  // 结构无效的单项不拒绝整条回复：该项只保留 ref/kind/name 并带 invalid 原因，其余操作和文字照常。
  const bad = extra => parsePatch(JSON.stringify({reply:'x', ops:[{op:'addDecor', ref:'new-1', kind:'plant', mount:{floor:{cx:1, cy:1}}, ...extra}]})).ops[0];
  assert.match(bad({ref:'New_1'}).invalid, /ref/);
  assert.match(bad({kind:'sofa'}).invalid, /类型/);
  assert.match(bad({mount:{floor:{cx:1, cy:1}, wall:'w1'}}).invalid, /一种/);
  assert.match(bad({mount:{floor:{cx:'1', cy:1}}}).invalid, /坐标/);
  assert.match(bad({light:{kelvin:20000}}).invalid, /灯光/);
  assert.match(bad({mount:{window:'win1', drop:'ceiling'}, kind:'drape'}).invalid, /drop/);
  assert.deepEqual(bad({light:{intensity:120}, kind:'floorlamp', name:'落地灯', price:1}), {op:'addDecor', invalid:'灯光参数无效', ref:'new-1', kind:'floorlamp', name:'落地灯'});
  // 窗帘可挂到推拉门 slideN；其他编号格式在服务端就被标为无效。
  const slide = {op:'addDecor', ref:'new-9', kind:'drape', mount:{window:'slide0', room:'living'}};
  assert.deepEqual(parsePatch(JSON.stringify({reply:'x', ops:[slide]})).ops[0].mount, {window:'slide0', room:'living'});
  assert.match(parsePatch(JSON.stringify({reply:'x', ops:[{...slide, mount:{window:'door1'}}]})).ops[0].invalid, /推拉门编号/);
  // 重复 ref：第一件照常，第二件标为无效；同一回复的饰面与文字不丢。
  const dup = parsePatch(JSON.stringify({reply:'客厅试搭', ops:[ops[3], ops[3], ops[4]]}));
  assert.equal(dup.reply, '客厅试搭');
  assert.equal(dup.ops.length, 3);
  assert.equal(dup.ops[0].invalid, undefined);
  assert.match(dup.ops[1].invalid, /new-4 重复/);
  assert.deepEqual(dup.ops[2], ops[4]);
  // 无效的 editScene 仍拒绝整条回复。
  assert.throws(() => parsePatch(JSON.stringify({reply:'x', ops:[ops[0], {op:'editScene', changes:[]}]})), /方案编辑/);
});

test('editScene may only add plan.wallMountIds entries, never remove or reassign them', () => {
  const edit = change => parsePatch(JSON.stringify({reply:'x', ops:[{op:'editScene', changes:[change]}]})).ops;
  const table = {action:'add', path:['plan','wallMountIds'], value:{w0:'wall-a', w3:'wall-b'}};
  assert.deepEqual(edit(table), [{op:'editScene', changes:[table]}]);
  const single = {action:'add', path:['plan','wallMountIds','w5'], value:'wall-c'};
  assert.deepEqual(edit(single), [{op:'editScene', changes:[single]}]);
  for (const change of [
    {action:'remove', path:['plan','wallMountIds']},
    {action:'remove', path:['plan','wallMountIds','w0']},
    {action:'replace', path:['plan','wallMountIds','w0'], value:'wall-z'},
    {action:'add', path:['plan','wallMountIds','w0','x'], value:'wall-z'},
    {action:'add', path:['plan','wallMountIds','x0'], value:'wall-z'},
    {action:'add', path:['plan','wallMountIds','w1'], value:'not-a-wall-id'},
    {action:'replace', path:['plan','wallMountIds'], value:{w0:'wall-a', w1:'wall-a'}},
    {action:'replace', path:['plan','wallMountIds'], value:['wall-a']},
  ]){
    assert.throws(() => edit(change), /挂装标识只能/, JSON.stringify(change));
  }
});
