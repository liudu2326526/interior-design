import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../js/camera-model.js';

const M = globalThis.InteriorCameraModel;
const pose = (x = 1000, y = 2000, extra = {}) => ({x, y, height:1.5, yaw:.4, pitch:-.1, roomId:'living', ...extra});

test('normalize drops invalid shots, dedupes ids and omits empty cameras', () => {
  assert.equal(M.normalize(null), null);
  assert.equal(M.normalize({version:1, shots:[], routes:[]}), null);
  const cameras = M.normalize({version:1, shots:[
    {id:'shot-a', name:'  客厅 1  ', pose:pose()},
    {id:'shot-a', name:'dup', pose:pose()},
    {id:'bad id', name:'x', pose:pose()},
    {id:'shot-b', name:'too high', pose:pose(0, 0, {height:3.4})},
    {id:'shot-c', name:'', pose:pose(0, 0, {yaw:7, fov:200, roomId:''}), scene:{hour:30, night:false, fine:true}},
    {id:'shot-d', name:'nan', pose:{...pose(), x:NaN}},
  ], routes:[]});
  assert.deepEqual(cameras.shots.map(shot => shot.id), ['shot-a', 'shot-c']);
  assert.equal(cameras.shots[0].name, '客厅 1');
  assert.equal(cameras.shots[0].pose.fov, 45);
  const c = cameras.shots[1];
  assert.ok(c.name.length > 0);
  assert.equal(c.pose.fov, 90);
  assert.equal(c.pose.roomId, null);
  assert.ok(Math.abs(c.pose.yaw - M.wrapAngle(7)) < 1e-4);
  assert.deepEqual(c.scene, {hour:22, night:false, fine:true});
});

test('routes keep 2 to 12 existing shots and clamp speed and hold', () => {
  const shots = Array.from({length:14}, (_, i) => ({id:`shot-${i}`, name:`S${i}`, pose:pose(i * 100)}));
  const cameras = M.normalize({version:1, shots, routes:[
    {id:'route-a', name:'A', shotIds:['shot-0', 'shot-missing', 'shot-0', 'shot-1', 'shot-0'], speed:9, hold:-1, output:{size:'1080p', fps:24}},
    {id:'route-b', name:'B', shotIds:['shot-0', 'shot-missing']},
    {id:'route-c', name:'C', shotIds:shots.map(shot => shot.id), output:{size:'4k', fps:60}},
  ]});
  assert.deepEqual(cameras.routes.map(route => route.id), ['route-a', 'route-c']);
  assert.deepEqual(cameras.routes[0].shotIds, ['shot-0', 'shot-1', 'shot-0']);
  assert.equal(cameras.routes[0].speed, 1.5);
  assert.equal(cameras.routes[0].hold, 0);
  assert.deepEqual(cameras.routes[0].output, {size:'1080p', fps:24});
  assert.equal(cameras.routes[1].shotIds.length, 12);
  assert.equal(cameras.routes[1].speed, .8);
  assert.equal(cameras.routes[1].hold, 1.2);
  assert.equal(cameras.routes[1].output, undefined);
  assert.equal(M.normalize({shots:Array.from({length:50}, (_, i) => ({id:`shot-${i}`, name:'s', pose:pose()}))}).shots.length, 40);
});

test('adopt migrates legacy walk.views once and keeps existing cameras', () => {
  const state = {walk:{recent:[], views:[{id:'v1', name:'沙发前', pose:pose(), scene:{hour:9, night:false, furn:true}},
    {id:'v1', name:'重复编号', pose:pose(500)}, {id:'x', name:'坏', pose:{}}]}};
  M.adopt(state);
  assert.deepEqual(state.walk.views, []);
  assert.deepEqual(state.cameras.shots.map(shot => shot.name), ['沙发前', '重复编号']);
  assert.equal(new Set(state.cameras.shots.map(shot => shot.id)).size, 2);
  assert.deepEqual(state.cameras.shots[0].scene, {hour:9, night:false, fine:false});
  assert.equal(state.cameras.shots[0].pose.fov, 45);
  const kept = {cameras:{version:1, shots:[{id:'shot-k', name:'K', pose:pose()}], routes:[]}, walk:{recent:[], views:[{id:'v', name:'v', pose:pose()}]}};
  M.adopt(kept);
  assert.deepEqual(kept.cameras.shots.map(shot => shot.id), ['shot-k']);
  assert.equal(kept.walk.views.length, 1);
  const none = {walk:{recent:[], views:[]}};
  M.adopt(none);
  assert.equal('cameras' in none, false);
});

test('edit helpers are pure and keep routes consistent', () => {
  let {cameras, shot:a} = M.addShot(null, {name:'', pose:pose()});
  assert.match(a.id, /^shot-/);
  assert.ok(a.name);
  let b; ({cameras, shot:b} = M.addShot(cameras, {name:'卧室', pose:pose(3000), scene:{hour:16, night:false, fine:true}}));
  const c = M.addShot(cameras, {name:'阳台', pose:pose(5000)});
  const before = JSON.stringify(cameras);
  cameras = c.cameras;
  assert.equal(JSON.stringify(M.normalize(JSON.parse(before))), before, 'earlier value unchanged');
  assert.throws(() => M.addShot(cameras, {pose:pose(0, 0, {height:9})}), /站立点/);
  let route; ({cameras, route} = M.addRoute(cameras, {name:'看房', shotIds:[a.id, b.id, c.shot.id], speed:1, hold:2}));
  assert.deepEqual(route.shotIds, [a.id, b.id, c.shot.id]);
  assert.throws(() => M.addRoute(cameras, {shotIds:[a.id]}), /2/);
  cameras = M.moveRouteShot(cameras, route.id, 2, -1);
  assert.deepEqual(cameras.routes[0].shotIds, [a.id, c.shot.id, b.id]);
  cameras = M.updateRoute(cameras, route.id, {speed:.5, hold:0, output:{size:'1080p', fps:30}, shotIds:[a.id]});
  assert.equal(cameras.routes[0].speed, .5);
  assert.deepEqual(cameras.routes[0].shotIds, [a.id, c.shot.id, b.id], 'too short an order is refused, other fields still apply');
  cameras = M.renameShot(cameras, b.id, '  主卧  ');
  assert.equal(cameras.shots.find(shot => shot.id === b.id).name, '主卧');
  assert.deepEqual(M.routesUsing(cameras, b.id).map(item => item.id), [route.id]);
  cameras = M.removeShot(cameras, b.id);
  assert.deepEqual(cameras.routes[0].shotIds, [a.id, c.shot.id]);
  cameras = M.removeShot(cameras, c.shot.id);
  assert.equal(cameras.routes.length, 0, 'route below two shots leaves with the shot');
  assert.equal(M.removeShot(cameras, a.id), null);
  assert.equal(M.defaultShotName({shots:[{name:'客厅 1'}]}, '客厅'), '客厅 2');
});

test('out-and-back routes keep repeated stops; edits that would make two consecutive stops equal are refused', () => {
  let cameras = null;
  const ids = [];
  for (const x of [0, 3000, 6000]){
    const added = M.addShot(cameras, {pose:pose(x)});
    cameras = added.cameras; ids.push(added.shot.id);
  }
  const [a, b, c] = ids;
  let route; ({cameras, route} = M.addRoute(cameras, {shotIds:[a, b]}));
  cameras = M.addRouteShot(cameras, route.id, a);
  assert.deepEqual(cameras.routes[0].shotIds, [a, b, a], 'adding the first stop again makes an out-and-back route');
  assert.throws(() => M.addRouteShot(cameras, route.id, a), /相邻两站/, 'repeating the last stop is refused');
  const before = JSON.stringify(cameras);
  assert.throws(() => M.moveRouteShot(cameras, route.id, 1, -1), /相邻两站/, 'moving b up would give [b,a,a]');
  assert.throws(() => M.moveRouteShot(cameras, route.id, 1, 1), /相邻两站/, 'moving b down would give [a,a,b]');
  assert.throws(() => M.removeRouteShot(cameras, route.id, 1), /相邻两站/, 'dropping b would give [a,a]');
  assert.equal(JSON.stringify(cameras), before, 'refused edits leave the input unchanged');
  assert.deepEqual(M.updateRoute(cameras, route.id, {shotIds:[a, a, b]}).routes[0].shotIds, [a, b, a], 'updateRoute keeps the order instead of merging');
  cameras = M.addRouteShot(cameras, route.id, c);
  cameras = M.moveRouteShot(cameras, route.id, 3, -1);
  assert.deepEqual(cameras.routes[0].shotIds, [a, b, c, a], 'a legal move keeps every stop');
  cameras = M.removeRouteShot(cameras, route.id, 2);
  assert.deepEqual(cameras.routes[0].shotIds, [a, b, a], 'a legal drop removes exactly one stop');
  assert.throws(() => M.removeRouteShot(M.updateRoute(cameras, route.id, {shotIds:[a, b]}), route.id, 0), /至少/);
  assert.deepEqual(M.movedOrder(cameras.routes[0], 0, 1), [b, a, a]);
  assert.equal(M.repeatsAdjacent([a, b, a]), false);
  assert.deepEqual(M.normalize(JSON.parse(JSON.stringify(cameras))).routes[0].shotIds, [a, b, a], 'reading keeps non-adjacent repeats');
});

test('shot problems flag a missing room without dropping the shot', () => {
  const shot = {id:'shot-a', name:'A', pose:pose()};
  assert.deepEqual(M.shotProblems(shot, {roomIds:['living']}), []);
  assert.equal(M.shotProblems(shot, {roomIds:['bed']})[0].code, 'roomMissing');
  assert.deepEqual(M.outputSize({output:{size:'1080p', fps:24}}), [1920, 1080]);
  assert.deepEqual(M.outputSize({}), [1280, 720]);
});
