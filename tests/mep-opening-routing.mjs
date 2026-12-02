import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../js/ceiling-model.js';
import '../js/mep-catalog.js';
import '../js/mep-placement.js';
import '../js/mep-model.js';
import '../js/mep-network.js';

const rect = [1900,900,2100,1500];
const rooms = [
  {id:'left',poly:[[0,0],[1900,0],[1900,3000],[0,3000]]},
  {id:'right',poly:[[2100,0],[4000,0],[4000,3000],[2100,3000]]},
];
const mep = {settings:{floorScreed:120},devices:[],runs:[]};
const run = z => ({
  id:'crossing',kind:'conduit',system:'power',source:'user',routeMode:'wall',diameter:20,
  nodes:[{x:1400,y:1200,z},{x:2700,y:1200,z}],
});

function validate(plan,z) {
  return globalThis.MepNetwork.validateRoute(run(z),plan,{},mep);
}

test('crossing a model-backed swing door uses its installed head including the conduit radius', () => {
  const plan = {rooms,walls:[[1900,0,2100,3000,'n']],doors:[{rect,head:2050}],
    openingModels:{door0:{modelId:'sweet-home-3d-contributions-frontdoordark',cut:true}}};
  const blocked = validate(plan,2070);
  assert.deepEqual(blocked.map(finding=>finding.code),['E-DOOR-HEAD']);
  assert.deepEqual(validate(plan,2040).map(finding=>finding.code),['I-PENDING']);
});

test('crossing a model-backed sliding door allows its authored height above the preset', () => {
  const plan = {rooms,walls:[[1900,0,2100,3000,'n']],slides:[{rect,v:true,head:2600}],
    openingModels:{slide0:{modelId:'custom-sliding-door',cut:true}}};
  assert.deepEqual(validate(plan,2520).map(finding=>finding.code),['I-PENDING']);
  assert.deepEqual(validate(plan,2600).map(finding=>finding.code),['E-DOOR-HEAD']);
});

test('legacy sliding doors follow the architectural height fallback', () => {
  const walls = [[1900,0,2100,3000,'b']];
  assert.deepEqual(validate({rooms,walls,slides:[{rect,v:false}]},2200).map(finding=>finding.code),['E-DOOR-HEAD']);
  assert.deepEqual(validate({rooms,walls,slides:[{rect,v:true}]},2200).map(finding=>finding.code),['I-PENDING']);
});

test('a window crossing checks the authored sill and head', () => {
  const plan = {rooms,walls:[[1900,0,2100,3000,'b']],wins:[rect],windowHeights:{win0:{sill:1200,head:2350}}};
  assert.deepEqual(validate(plan,1205).map(finding=>finding.code),['E-WALL-PENETRATION']);
  assert.deepEqual(validate(plan,1210).map(finding=>finding.code),['I-PENDING']);
  assert.deepEqual(validate(plan,2350).map(finding=>finding.code),['E-DOOR-HEAD']);
});
