import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parsePatch, validatePlan } from '../lib/codex/plan.mjs';

const App = globalThis.App = {
  geom:{}, plan:{}, store:{ui:{}, state:{demolished:[]}}, draw2d:{},
  core:{tr:zh=>zh, deepCopy:structuredClone, numOr:value=>Number(value)||0},
};
await import('../js/plan.js');
await import('../js/geom.js');
await import('../js/ceiling-model.js');
await import('../js/window-height.js?browser');

const sample = JSON.parse(await readFile(new URL('../data/125c-plan.json', import.meta.url), 'utf8'));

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
