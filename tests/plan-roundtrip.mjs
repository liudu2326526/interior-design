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
