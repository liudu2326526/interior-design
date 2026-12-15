import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../js/camera-route.js';

const R = globalThis.InteriorCameraRoute;
const RADIUS = 220;
// 两个 4 m × 3 m 房间，中间隔墙 x=3950..4050，门洞 y=1000..1900。
function twoRooms({door = true, wallLength = 3000} = {}){
  const rects = [[3950, 0, 4050, door ? 1000 : wallLength], ...(door ? [[3950, 1900, 4050, wallLength]] : [])];
  return (x, y) => {
    if (x < RADIUS || y < RADIUS || x > 8000 - RADIUS || y > 3000 - RADIUS) return false;
    return !rects.some(([x0, y0, x1, y1]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)) < RADIUS);
  };
}
const shot = (id, x, y, yaw = 0, extra = {}) => ({id, name:id.toUpperCase(), pose:{x, y, height:1.5, yaw, pitch:0, fov:45, roomId:null, ...extra}});
const bounds = {x0:0, y0:0, x1:8000, y1:3000};

test('a straight leg inside one room stays straight', () => {
  const plan = R.planRoute([shot('a', 800, 800), shot('b', 3000, 2200)], {passable:twoRooms(), bounds});
  assert.equal(plan.ok, true);
  assert.equal(plan.legs[0].route, 'straight');
  assert.ok(Math.abs(plan.length - Math.hypot(2200, 1400)) < 1);
});

test('a leg through the doorway detours around the wall and every sample is passable', () => {
  const passable = twoRooms();
  const plan = R.planRoute([shot('a', 1000, 500), shot('b', 7000, 500)], {passable, bounds, speed:1, hold:1});
  assert.equal(plan.ok, true, JSON.stringify(plan.problems));
  const leg = plan.legs[0];
  assert.equal(leg.route, 'detour');
  assert.equal(leg.blockedSamples, 0);
  assert.ok(leg.points.every(point => passable(point.x, point.y)));
  const crossing = leg.points.filter(point => point.x > 3900 && point.x < 4100);
  assert.ok(crossing.length && crossing.every(point => point.y > 1000 && point.y < 1900), 'crosses through the door');
  assert.ok(leg.length > 6000 && leg.length < 8500, String(leg.length));
  assert.ok(plan.duration > 2 + leg.length / 1000 - .01);
  for (let i = 1; i < leg.points.length; i++){
    assert.ok(R.segmentClear(leg.points[i - 1], leg.points[i], passable, 25), 'segment between samples is clear');
  }
});

test('walled-off shots are unreachable and the route cannot be exported', () => {
  const plan = R.planRoute([shot('a', 1000, 500), shot('b', 7000, 500)], {passable:twoRooms({door:false}), bounds});
  assert.equal(plan.ok, false);
  assert.equal(plan.problems[0].code, 'unreachable');
  assert.match(plan.problems[0].message, /A → B/);
  const blockedShot = R.planRoute([shot('a', 4000, 500), shot('b', 7000, 500)], {passable:twoRooms(), bounds});
  assert.equal(blockedShot.problems[0].code, 'shotBlocked');
});

test('soft obstacles steer the path and are reported when unavoidable', () => {
  const passable = twoRooms();
  const sofa = (x, y) => x > 1800 && x < 2200 && y > 800 && y < 2200 ? '沙发' : null;
  const around = R.planRoute([shot('a', 800, 1500), shot('b', 3400, 1500)], {passable, soft:sofa, bounds});
  assert.equal(around.ok, true);
  assert.deepEqual(around.warnings, [], 'routes around the sofa end');
  const wall = (x, y) => x > 1800 && x < 2200 ? '餐边柜' : null;
  const through = R.planRoute([shot('a', 800, 1500), shot('b', 3400, 1500)], {passable, soft:wall, bounds});
  assert.equal(through.ok, true, 'furniture never blocks');
  assert.match(through.warnings[0].message, /餐边柜/);
});

test('poseAt holds exact shots, wraps yaw the short way and is deterministic', () => {
  const plan = R.planRoute([shot('a', 800, 800, 3.0), shot('b', 1800, 800, -3.0, {height:1.2, fov:60})], {passable:twoRooms(), bounds, speed:.5, hold:1});
  const start = R.poseAt(plan, 0), end = R.poseAt(plan, plan.duration);
  assert.deepEqual([start.x, start.y, start.yaw, start.fov], [800, 800, 3.0, 45]);
  assert.deepEqual([end.x, end.y, end.height, end.fov], [1800, 800, 1.2, 60]);
  const travel = plan.timeline.find(item => item.kind === 'travel');
  const mid = R.poseAt(plan, travel.start + travel.duration / 2);
  assert.ok(Math.abs(Math.abs(mid.yaw) - Math.PI) < .05, 'yaw passes through ±π instead of 0: ' + mid.yaw);
  assert.ok(mid.x > 800 && mid.x < 1800);
  assert.deepEqual(R.poseAt(plan, 1.7), R.poseAt(plan, 1.7));
  assert.equal(R.frameCount(plan, 30), Math.round(plan.duration * 30));
  let previous = -Infinity;
  for (let i = 0; i <= 40; i++){
    const x = R.poseAt(plan, travel.start + travel.duration * i / 40).x;
    assert.ok(x >= previous - 1e-6, 'moves forward monotonically');
    previous = x;
  }
});

test('catmullRom passes through its control points and lerpAngle takes the short arc', () => {
  const points = [{x:0, y:0}, {x:1000, y:0}, {x:1000, y:1000}];
  const curve = R.catmullRom(points, 50);
  assert.deepEqual(curve[0], points[0]);
  assert.ok(curve.some(point => Math.hypot(point.x - 1000, point.y) < 1e-6));
  assert.ok(Math.hypot(curve.at(-1).x - 1000, curve.at(-1).y - 1000) < 1e-6);
  assert.ok(Math.abs(R.lerpAngle(3, -3, .5) - (3 + (2 * Math.PI - 6) / 2)) < 1e-9);
  assert.equal(R.headingOf(0, -1) + 0, 0, 'looking toward -y is yaw 0');
});
