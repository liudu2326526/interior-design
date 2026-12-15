// 挂画画面缓存（js/view3d-models.js）：按最近使用保留 48 份，移出的画布贴图与材质立即释放，
// 场景销毁时 art.dispose() 释放全部。用桩替代 three.js 与画布，只检查缓存与释放。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../js/view3d-models.js', import.meta.url), 'utf8');

function load(){
  const disposed = {textures:0, materials:0};
  class CanvasTexture { constructor(canvas){ this.image = canvas; } dispose(){ disposed.textures++; this.gone = true; } }
  class MeshStandardMaterial {
    constructor(opts){ Object.assign(this, opts); this.userData = {}; }
    dispose(){ disposed.materials++; this.gone = true; }
  }
  const gradient = {addColorStop(){}};
  const context = new Proxy({}, {get:(target, key) => key in target ? target[key] :
    (key === 'createLinearGradient' ? () => gradient : () => {}), set:(target, key, value) => { target[key] = value; return true; }});
  const document = {createElement:() => ({getContext:() => context})};
  const App = {view3dModels:{}};
  const sandbox = {globalThis:null, document, Math, Object, Map, Set, Array, String, Number};
  sandbox.globalThis = sandbox;
  sandbox.App = App;
  vm.runInNewContext(source, sandbox);
  const THREE = {CanvasTexture, MeshStandardMaterial, SRGBColorSpace:'srgb'};
  const models = App.view3dModels.create({THREE, RoundedBoxGeometry:class {}, wx:x => x, wz:z => z, M:v => v / 1000,
    mat:() => new MeshStandardMaterial({}), rng:() => .5, materials:{}});
  return {art:models.art, disposed};
}

test('the wall-art cache keeps at most 48 pictures and frees evicted textures', () => {
  const {art, disposed} = load();
  const first = art.material('art-0', 1);
  assert.equal(art.material('art-0', 1), first, 'same id and shape reuse one material');
  for (let i = 1; i < 100; i++) art.material('art-' + i, 1);
  assert.equal(art.size(), 48);
  assert.equal(disposed.textures, 52, 'every evicted picture releases its canvas texture');
  assert.equal(disposed.materials, 52);
  assert.ok(first.gone && first.map.gone && first.userData.artEvicted, 'the oldest picture is released and marked');
});

test('a picture in use stays cached (least recently used is evicted)', () => {
  const {art, disposed} = load();
  const keep = art.material('keep', 1.5);
  for (let i = 0; i < 200; i++){
    art.material('try-on-' + i, 1);
    assert.equal(art.material('keep', 1.5), keep, 'touched picture is never evicted');
  }
  assert.ok(!keep.gone && !keep.userData.artEvicted);
  assert.equal(art.size(), 48);
  assert.equal(disposed.textures, 200 + 1 - 48);
});

test('art.dispose releases every cached picture on teardown', () => {
  const {art, disposed} = load();
  for (let i = 0; i < 10; i++) art.material('a' + i, 2);
  art.dispose();
  assert.equal(art.size(), 0);
  assert.equal(disposed.textures, 10);
  assert.equal(disposed.materials, 10);
});
