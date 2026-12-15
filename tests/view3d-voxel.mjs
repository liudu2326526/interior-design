import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rasterize, voxelizeSteps, staticKey, buildField, runSync } from '../js/view3d-voxel.js';

// 边长 1 的立方体（12 个三角形），顶点从 0 到 1。
function cube(){
  const positions = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1]);
  const index = new Uint16Array([0,1,2, 0,2,3, 4,6,5, 4,7,6, 0,4,5, 0,5,1, 3,2,6, 3,6,7, 0,3,7, 0,7,4, 1,5,6, 1,6,2]);
  return {positions, index};
}
const identity = () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const translate = (x, y, z) => { const m = identity(); m[12] = x; m[13] = y; m[14] = z; return m; };
const at = (vox, W, H, x, y, z) => vox[x + y*W + z*W*H];

test('rasterize fills a triangle footprint and skips triangles outside the grid', () => {
  const vox = new Uint8Array(8*8*8);
  rasterize(vox, 8, 8, 8, new Float32Array([0.5,0.5,0.5, 6.5,0.5,0.5, 0.5,6.5,0.5]), 0, 3, 6);
  assert.equal(at(vox, 8, 8, 0, 0, 0), 255);
  assert.equal(at(vox, 8, 8, 6, 0, 0), 255);
  assert.equal(at(vox, 8, 8, 3, 3, 0), 255);
  assert.equal(at(vox, 8, 8, 6, 6, 0), 0, '斜边外侧不应被填充');
  const empty = new Uint8Array(8*8*8);
  rasterize(empty, 8, 8, 8, new Float32Array([-5,-5,-5, -4,-5,-5, -5,-4,-5]), 0, 3, 6);
  assert.ok(empty.every(v => v === 0));
});

test('voxelizeSteps makes a hollow shell and yields while it works', () => {
  const geoms = new Map([['cube', cube()]]);
  // 1 m 立方体放在 8 格（每格 .2 m）网格中间：外壳占格，内部为空。
  const dims = [8, 8, 8], lo = [-0.3, -0.3, -0.3], inv = 5;
  const vox = new Uint8Array(512), stats = {triangles:0, missing:[]};
  let yields = 0;
  for (const _ of voxelizeSteps({dims, lo, inv, geoms, items:[{id:'cube', matrices:identity()}]}, vox, stats)) yields++;
  assert.equal(stats.triangles, 12);
  assert.equal(at(vox, 8, 8, 1, 4, 4), 255, '左面应占格');
  assert.equal(at(vox, 8, 8, 6, 4, 4), 255, '右面应占格');
  assert.equal(at(vox, 8, 8, 4, 4, 4), 0, '立方体内部应为空');
  assert.equal(at(vox, 8, 8, 0, 0, 0), 0, '外部应为空');
  // 足够多的顶点会触发让出。
  const many = {positions:new Float32Array(3*20000), index:null};
  let manyYields = 0;
  for (const _ of voxelizeSteps({dims, lo, inv, geoms:new Map([['many', many]]), items:[{id:'many', matrices:identity()}]}, new Uint8Array(512))) manyYields++;
  assert.ok(manyYields >= 2, '大量顶点应分批让出，实际 ' + manyYields);
  assert.ok(yields >= 0);
});

test('instance matrices move occupancy and missing geometry is reported', () => {
  const geoms = new Map([['cube', cube()]]);
  const dims = [16, 8, 8], lo = [0, 0, 0], inv = 4;
  const matrices = new Float32Array(32);
  matrices.set(translate(0.25, 0.25, 0.25), 0);
  matrices.set(translate(2.25, 0.25, 0.25), 16);
  const vox = new Uint8Array(16*8*8), stats = {triangles:0, missing:[]};
  runSync(voxelizeSteps({dims, lo, inv, geoms, items:[{id:'cube', matrices}, {id:'gone', matrices:identity()}]}, vox, stats));
  assert.equal(stats.triangles, 24, '两个实例各 12 个三角形');
  assert.equal(at(vox, 16, 8, 1, 3, 3), 255, '第一个实例的左面');
  assert.equal(at(vox, 16, 8, 9, 3, 3), 255, '第二个实例的左面');
  assert.equal(at(vox, 16, 8, 7, 3, 3), 0, '两个实例之间为空');
  assert.deepEqual(stats.missing, ['gone']);
});

test('static layer cache reuses walls and gives the same field as a full build', () => {
  const geoms = new Map([['wall', cube()], ['sofa', cube()]]);
  const dims = [24, 8, 8], lo = [0, 0, 0], inv = 4;
  const wall = {id:'wall', matrices:translate(0.25, 0.25, 0.25), layer:'static'};
  const sofa = x => ({id:'sofa', matrices:translate(x, 0.25, 0.25), layer:'dynamic'});
  const cache = {key:null, vox:null};
  const first = runSync(buildField({dims, lo, inv, geoms, items:[wall, sofa(2.25)]}, cache));
  assert.equal(first.staticHit, false);
  assert.ok(cache.vox && cache.key);
  const moved = runSync(buildField({dims, lo, inv, geoms, items:[wall, sofa(4.25)]}, cache));
  assert.equal(moved.staticHit, true, '只动家具时应复用静态层');
  assert.equal(moved.triangles, 12, '命中缓存后只画家具');
  const full = runSync(buildField({dims, lo, inv, geoms, items:[wall, sofa(4.25)]}, null));
  assert.deepEqual(moved.vox, full.vox, '缓存路径与完整重建结果一致');
  assert.equal(at(moved.vox, 24, 8, 9, 3, 3), 0, '家具旧位置已清除');
  const only = runSync(buildField({dims, lo, inv, geoms, items:[wall, sofa(4.25)], staticOnly:true}, cache));
  assert.equal(at(only.vox, 24, 8, 17, 3, 3), 0, '仅静态层时不含家具');
  assert.equal(at(only.vox, 24, 8, 1, 3, 3), 255, '仅静态层保留墙体');
  // 墙体移动后静态键改变。
  const key = staticKey([wall], dims, lo, inv);
  assert.notEqual(key, staticKey([{...wall, matrices:translate(0.5, 0.25, 0.25)}], dims, lo, inv));
  assert.equal(key, staticKey([wall, sofa(9)], dims, lo, inv), '家具不影响静态键');
});
