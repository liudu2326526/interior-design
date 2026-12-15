import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../js/lamp-model.js';

const L = globalThis.InteriorLampModel;
const { validateImportedFurniture } = await import('../lib/codex/plan.mjs');

test('isLamp covers decor and ceiling light types only', () => {
  for (const type of ['floorlamp', 'tablelamp', 'walllamp', 'downlight', 'spot', 'pendant', 'linear', 'track']) assert.ok(L.isLamp({type}), type);
  for (const type of ['sofa', 'curtain', 'vent', 'nightstand', 'box', 'drape', 'wallart']) assert.ok(!L.isLamp({type}), type);
  assert.ok(L.isLightType('tablelamp') && !L.isLightType('downlight'));
  assert.ok(!L.isLamp(null));
});

test('normalizeLight keeps valid kelvin and intensity, drops everything else', () => {
  assert.deepEqual(L.normalizeLight({kelvin:3000.4, intensity:55.55, on:true, extra:1}), {kelvin:3000, intensity:55.6});
  assert.deepEqual(L.normalizeLight({kelvin:1799, intensity:0}), {intensity:0});
  assert.deepEqual(L.normalizeLight({kelvin:10000, intensity:101}), {kelvin:10000});
  assert.equal(L.normalizeLight({kelvin:'3000'}), null);
  assert.equal(L.normalizeLight([]), null);
  assert.equal(L.normalizeLight(null), null);
  assert.equal(L.normalizeLight({kelvin:NaN, intensity:Infinity}), null);
});

test('settings reads f.ceiling for ceiling lamps and f.light otherwise, with defaults', () => {
  assert.deepEqual(L.settings({type:'floorlamp'}), {kelvin:2700, intensity:100, ceiling:false});
  assert.deepEqual(L.settings({type:'tablelamp', light:{intensity:40}}), {kelvin:2700, intensity:40, ceiling:false});
  assert.deepEqual(L.settings({type:'walllamp', light:{kelvin:4000, intensity:0}}), {kelvin:4000, intensity:0, ceiling:false});
  assert.deepEqual(L.settings({type:'downlight', ceiling:{roomId:'a'}}), {kelvin:3000, intensity:100, ceiling:true});
  assert.deepEqual(L.settings({type:'pendant', ceiling:{kelvin:2200, intensity:30}}), {kelvin:2200, intensity:30, ceiling:true});
  // 已转成 fixture 的吊顶灯（kelvin 平铺在对象上）也能读。
  assert.deepEqual(L.settings({type:'spot', kelvin:5000, intensity:70}), {kelvin:5000, intensity:70, ceiling:true});
  // 非吊顶灯不读 ceiling 字段，吊顶灯不读 light。
  assert.equal(L.settings({type:'floorlamp', ceiling:{kelvin:5000}}).kelvin, 2700);
  assert.equal(L.settings({type:'downlight', light:{kelvin:5000}, ceiling:{}}).kelvin, 3000);
  assert.equal(L.settings({type:'sofa'}), null);
});

test('kelvinToRGB is a warm-to-cool ramp close to the previous warm white anchors', () => {
  const ratio = k => { const c = L.kelvinToRGB(k); return c.b / c.r; };
  let last = -1;
  for (let k = 1800; k <= 10000; k += 100){
    const value = ratio(k);
    assert.ok(value >= last - 1e-9, `blue/red not monotone at ${k}`);
    last = value;
    const c = L.kelvinToRGB(k);
    for (const v of [c.r, c.g, c.b]) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255);
  }
  // 此前 warmLight 的线性插值在 2700–4000 K 的取值。
  const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const warm = k => lerp([255, 172, 97], [255, 246, 232], (k - 1800) / 3200);
  for (const k of [2700, 3000, 3500, 4000]){
    const c = L.kelvinToRGB(k), w = warm(k);
    assert.ok(Math.abs(c.r - w[0]) <= 6 && Math.abs(c.g - w[1]) <= 6 && Math.abs(c.b - w[2]) <= 8, `${k} K drifted: ${JSON.stringify(c)} vs ${w}`);
  }
  assert.equal(L.kelvinToHex(2700), '#ffc18a');
  assert.ok(L.kelvinToRGB(10000).b > L.kelvinToRGB(10000).r);
  assert.deepEqual(L.kelvinToRGB(500), L.kelvinToRGB(1800));
});

test('tint keeps the base colour at 2700 K and shifts it with kelvin', () => {
  assert.equal(L.tint('#ffdca0', 2700), '#ffdca0');
  const cool = L.tint('#ffdca0', 5000), warm = L.tint('#ffdca0', 1800);
  assert.ok(parseInt(cool.slice(5), 16) > 0xa0 && parseInt(warm.slice(5), 16) < 0xa0);
  assert.equal(L.tint('nope', 3000), L.kelvinToHex(3000));
});

test('lumens scales the default luminous flux by intensity (illustrative)', () => {
  assert.equal(L.lumens({type:'tablelamp'}), 450);
  assert.equal(L.lumens({type:'floorlamp', light:{intensity:50}}), 600);
  assert.equal(L.lumens({type:'downlight', ceiling:{intensity:0}}), 0);
  assert.equal(L.lumens({type:'linear', w:2000, ceiling:{}}), 1800);
  assert.equal(L.lumens({type:'sofa'}), 0);
});

test('server keeps f.light only on decor lamps', () => {
  const bounds = {x:0, y:0, w:9000, h:9000};
  const [lamp, table, sofa] = validateImportedFurniture([
    {type:'floorlamp', cx:500, cy:500, w:450, d:450, rot:0, light:{kelvin:3500, intensity:60, bogus:1}},
    {type:'tablelamp', cx:900, cy:500, w:350, d:350, rot:0, light:{kelvin:99999}},
    {type:'sofa', cx:2000, cy:2000, w:2000, d:900, rot:0, light:{kelvin:3000, intensity:50}},
  ], bounds);
  assert.deepEqual(lamp.light, {kelvin:3500, intensity:60});
  assert.equal(table.light, undefined);
  assert.equal(sofa.light, undefined);
});
