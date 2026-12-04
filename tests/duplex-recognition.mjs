import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { duplexRecognitionNotes, requestsDuplexRecognition, validateDuplexBuilding } from '../lib/duplex-recognition.mjs';

const source = JSON.parse(await readFile(new URL('./fixtures/duplex-sample.json', import.meta.url), 'utf8'));
const sample = () => structuredClone(source);

test('one combined duplex drawing and separate labeled floor files require a complete building', () => {
  assert.equal(requestsDuplexRecognition(['复试户型-上层下层.dwg'], ''), true);
  assert.equal(requestsDuplexRecognition(['一层.png', '二层.png'], ''), true);
  assert.equal(requestsDuplexRecognition(['一层.png', '一层灯位.png'], ''), false);
  assert.equal(requestsDuplexRecognition(['复式公寓-下层单张.jpg'], ''), false);
  assert.equal(requestsDuplexRecognition(['复试户型-上层下层.dwg'], '只识别一层'), false);
  assert.equal(requestsDuplexRecognition(['floor.png'], '请识别同一户的上下两层'), true);
});

test('valid duplex recognition keeps independently editable floor plans and a connected stair', () => {
  const candidate = sample();
  const [lower, upper] = candidate.floors;
  delete candidate.activeFloorId;
  candidate.floors.reverse();
  upper.elevationSource = 'estimated';
  const furniture = {type: 'chair', name: '两层家具示例', cx: 1200, cy: 2100, rot: 0, w: 400, d: 420};
  delete upper.state;
  upper.furniture = [furniture];
  const result = validateDuplexBuilding(candidate);

  assert.ok(result.ok, result.error);
  assert.equal(result.building.activeFloorId, lower.id);
  assert.deepEqual(result.building.floors.map(floor => floor.id), [lower.id, upper.id]);
  assert.deepEqual(result.building.floors[1].state.furniture, [furniture]);
  assert.deepEqual(result.building.floors[1].voids, upper.voids);
  assert.deepEqual(result.building.stairs, candidate.stairs);
  assert.match(duplexRecognitionNotes(result.building)[0], new RegExp(String(upper.elevation)));
});

test('duplex recognition rejects incomplete plans, shifted level drawings, and bad stair anchors', () => {
  const incomplete = sample();
  incomplete.floors[1].plan.rooms = [];
  assert.match(validateDuplexBuilding(incomplete).error, /缺少有效的平面图/);

  const shifted = sample();
  const upper = shifted.floors[1];
  upper.plan.rooms[0].poly = upper.plan.rooms[0].poly.map(([x, y]) => [x + 100_000, y]);
  upper.voids = [];
  assert.match(validateDuplexBuilding(shifted).error, /没有对齐/);

  const mistakenStair = sample();
  mistakenStair.stairs[0].path.at(-1)[2] -= 650;
  assert.match(validateDuplexBuilding(mistakenStair).error, /平台标高不一致/);
});
