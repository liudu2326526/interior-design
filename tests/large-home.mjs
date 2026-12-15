import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { validatePlan } from '../lib/codex/plan.mjs';
import { largeHomePlan, largeHomeFurniture, largeHomeBuilding, largeHomeStats } from './fixtures/large-home.mjs';

const base = JSON.parse(await readFile(new URL('../data/125c-plan.json', import.meta.url), 'utf8'));

test('125-C tiled 2x2 is a valid plan with four times the rooms, walls and openings', () => {
  const plan = largeHomePlan(base, {cols:2, rows:2});
  const stats = largeHomeStats(plan);
  assert.deepEqual(stats, {rooms:base.rooms.length * 4, walls:base.walls.length * 4, wins:base.wins.length * 4,
    doors:base.doors.length * 4, slides:base.slides.length * 4, furniture:0});
  assert.equal(new Set(plan.rooms.map(room => room.id)).size, plan.rooms.length, 'room ids must stay unique');
  assert.equal(plan.doors.filter(door => door.entry).length, 1, 'only the first tile keeps its entry door');
  const result = validatePlan(plan);
  assert.equal(result.ok, true, result.error);
  // 每块整体平移且互不重叠：右下块的客厅与原客厅形状相同
  const living = base.rooms.find(room => room.id === 'living'), far = plan.rooms.find(room => room.id === 'living-11');
  const [dx, dy] = [far.poly[0][0] - living.poly[0][0], far.poly[0][1] - living.poly[0][1]];
  assert.ok(dx > 12000 && dy > 11000);
  assert.deepEqual(far.poly, living.poly.map(([x, y]) => [x + dx, y + dy]));
  for (const [x, y] of far.poly){
    assert.ok(x >= plan.bounds.x && x <= plan.bounds.x + plan.bounds.w && y >= plan.bounds.y && y <= plan.bounds.y + plan.bounds.h);
  }
  assert.deepEqual(base.rooms.find(room => room.id === 'living').poly, living.poly, 'the base plan is not mutated');
});

test('furniture and the two-floor building are deterministic', () => {
  const plan = largeHomePlan(base);
  const furniture = largeHomeFurniture(plan);
  assert.ok(furniture.length >= 120, 'about six pieces per sizeable room');
  assert.deepEqual(largeHomeFurniture(plan), furniture);
  assert.equal(new Set(furniture.map(item => item.id)).size, furniture.length);
  const building = largeHomeBuilding(plan, furniture, {floors:2});
  assert.equal(building.floors.length, 2);
  assert.equal(building.floors[1].elevation, 3200);
  const ids = building.floors.flatMap(floor => floor.state.furniture.map(item => item.id));
  assert.equal(new Set(ids).size, ids.length, 'furniture ids differ between floors');
});
