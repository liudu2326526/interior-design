import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import '../js/room-framing.js';

const F = globalThis.InteriorRoomFraming;
const plan = JSON.parse(readFileSync(new URL('../data/125c-plan.json', import.meta.url), 'utf8'));
const bays = {bay1:'master', bay2:'child'};
const polysOf = id => plan.rooms.filter(room => (bays[room.id] ?? room.id) === id).map(room => room.poly);
const inside = id => (x, y) => polysOf(id).some(poly => F.pointInPoly(x, y, poly));
const roomAt = (x, y) => {
  const room = plan.rooms.find(item => F.pointInPoly(x, y, item.poly));
  return room ? {id:bays[room.id] ?? room.id, outdoors:false} : null;
};
const openingsOf = id => F.roomOpenings({windows:plan.wins, slides:plan.slides, doors:plan.doors, inRoom:inside(id), roomAt});
const daylit = id => openingsOf(id).some(o => o.exterior);
const frameRoom = (id, extra = {}) => F.frame({poly:plan.rooms.find(room => room.id === id).poly, openings:openingsOf(id), daylit, inside:inside(id), ...extra});
const angle = (eye, target, point) => {
  const a = [target[0] - eye[0], target[1] - eye[1]], b = [point[0] - eye[0], point[1] - eye[1]];
  return Math.acos((a[0] * b[0] + a[1] * b[1]) / Math.hypot(...a) / Math.hypot(...b)) * 180 / Math.PI;
};

test('openings are classified per room side, including bay windows and borrowed light', () => {
  const kid = openingsOf('kid');
  assert.deepEqual(kid.map(o => [o.kind, o.exterior]), [['window', true], ['door', false]]);
  assert.deepEqual(kid[0].inward, [1, 0]);
  // 飘窗里的三扇窗归主卧，主窗为最宽的一扇
  const master = openingsOf('master');
  assert.equal(master.filter(o => o.kind === 'window' && o.exterior).length, 3);
  assert.equal(F.mainOpening(master, daylit).width, 1890);
  // 客厅只有通往阳台的推拉门：阳台有对外窗，按借光计入
  const living = F.mainOpening(openingsOf('living'), daylit);
  assert.equal(living.kind, 'slide');
  assert.equal(living.exterior, false);
  assert.equal(F.mainOpening(openingsOf('living'), () => false), null);
});

test('the kid room looks across the diagonal at its window, with the door behind', () => {
  const r = frameRoom('kid');
  assert.equal(r.basis, 'window');
  const window = [1820, 1835], door = [4580, 2840];
  assert.ok(r.eye[0] > 3400, 'stands on the door side: ' + r.eye);
  // 视线与窗面法线约成 32°，窗中点仍在画面里（半视角约 30°）
  const off = angle(r.eye, r.target, [r.eye[0] - 1000, r.eye[1]]);
  assert.ok(off > 25 && off < 40, 'diagonal, not square-on: ' + off);
  assert.ok(angle(r.eye, r.target, window) < 25);
  assert.ok(angle(r.eye, r.target, door) > 120);
});

test('every 125-C room gets a pose inside the room; windowless rooms use the longest diagonal', () => {
  for (const room of plan.rooms.filter(item => !bays[item.id])){
    const r = frameRoom(room.id);
    assert.ok(r, room.id);
    assert.ok(F.pointInPoly(r.eye[0], r.eye[1], room.poly), room.id + ' eye');
    assert.ok(F.edgeClearance(r.eye[0], r.eye[1], room.poly) >= 250, room.id + ' clearance');
  }
  const dining = frameRoom('dining');
  assert.equal(dining.basis, 'diagonal');
  const [x0, y0, x1, y1] = [2420, 5190, 4820, 7960];
  assert.ok(Math.hypot(dining.target[0] - dining.eye[0], dining.target[1] - dining.eye[1]) > .6 * Math.hypot(x1 - x0, y1 - y0));
});

test('open passages behind the sight line are avoided', () => {
  // 餐厅东侧、西侧没有墙（通往过道 / 厨房）：视线尽头应落在墙上
  const solid = (x, y) => plan.walls.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  const free = frameRoom('dining');
  const walled = frameRoom('dining', {backdrop:solid});
  assert.equal(walled.basis, 'diagonal');
  const dir = [walled.target[0] - walled.eye[0], walled.target[1] - walled.eye[1]];
  // 看向南北墙（|dy| 占优），而不是穿过东侧敞口
  assert.ok(Math.abs(dir[1]) > Math.abs(dir[0]), 'faces a wall: ' + walled.eye + ' -> ' + walled.target);
  assert.notDeepEqual(walled.target, free.target);
});

test('blocked spots and tall furniture in the sight line move the camera', () => {
  const free = frameRoom('kid');
  // 衣柜占住原站位：换一个站位
  const [ex, ey] = free.eye;
  const moved = frameRoom('kid', {blocked:(x, y) => Math.abs(x - ex) < 600 && Math.abs(y - ey) < 600});
  assert.ok(Math.hypot(moved.eye[0] - ex, moved.eye[1] - ey) >= 400);
  // 视线中段被高柜挡住时扣分，结果不同于无遮挡
  const mx = (free.eye[0] + free.target[0]) / 2, my = (free.eye[1] + free.target[1]) / 2;
  const around = frameRoom('kid', {occluded:(x, y) => Math.hypot(x - mx, y - my) < 500});
  assert.ok(around.score <= free.score);
  assert.equal(F.frame({poly:[[0, 0], [10, 0], [10, 10]]}), null);
});
