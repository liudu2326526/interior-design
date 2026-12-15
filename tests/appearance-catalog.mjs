import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { publicStudioAsset } from '../lib/studio-static-assets.mjs';
import '../js/appearance-catalog.js';
import '../js/appearance-model.js';

const C = globalThis.InteriorAppearanceCatalog;
const M = globalThis.InteriorAppearanceModel;
const root = new URL('../', import.meta.url);
const HEX = /^#[0-9a-f]{6}$/;
const KINDS = ['fabric', 'leather', 'wood', 'stone', 'metal', 'paint', 'plaster', 'floor-wood', 'floor-tile', 'floor-stone', 'carpet'];
const SURFACES = ['upholstery', 'pillows', 'bedding', 'frame', 'legs', 'body', 'top', 'rug', 'floor', 'wall', 'fabric'];
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;

// Width, height and colour components from the first JPEG frame header.
function jpegFrame(bytes){
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'JPEG start marker');
  for (let i = 2; i + 9 < bytes.length;){
    assert.equal(bytes[i], 0xff, 'JPEG marker');
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)){
      return {height:bytes.readUInt16BE(i + 5), width:bytes.readUInt16BE(i + 7), components:bytes[i + 9]};
    }
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  throw new Error('No JPEG frame header');
}

test('every catalog entry is well formed', async () => {
  const plan = JSON.parse(await readFile(new URL('data/125c-plan.json', root), 'utf8'));
  const floorKeys = Object.keys(plan.materials);
  const entries = C.list();
  assert.ok(entries.length >= 25);
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length, 'unique IDs');
  for (const entry of entries){
    const at = entry.id;
    assert.match(entry.id, /^[a-z0-9][a-z0-9-]{0,63}$/, at);
    assert.equal(C.get(entry.id), entry, at);
    assert.match(entry.name, /\p{Script=Han}/u, at);
    assert.ok(entry.en.trim(), at);
    assert.ok(KINDS.includes(entry.kind), at);
    assert.ok(entry.surfaces.length && entry.surfaces.every(surface => SURFACES.includes(surface)), at);
    assert.equal(new Set(entry.surfaces).size, entry.surfaces.length, at);
    assert.match(entry.swatch, HEX, at);
    assert.ok(entry.tints.length && entry.tints.every(tint => HEX.test(tint)), at);
    assert.equal(entry.tints[0], entry.swatch, `${at}: the first recommended colour is the default`);
    assert.equal(typeof entry.tintable, 'boolean', at);
    if (!entry.tintable) assert.equal(entry.tints.length, 1, `${at}: a fixed-colour finish offers only its own colour`);
    assert.ok(unit(entry.roughness) && unit(entry.metalness), at);
    assert.ok(Number.isFinite(entry.normalScale) && entry.normalScale >= 0, at);
    assert.equal(entry.price, null, `${at}: no reliable price, shown as awaiting a quote`);
    assert.equal(Object.isFrozen(entry) && Object.isFrozen(entry.surfaces), true, at);
    if (entry.surfaces.includes('floor')) assert.ok(floorKeys.includes(entry.floorMat), `${at}: floor finishes name a pricing key`);
    else assert.equal(entry.floorMat, undefined, at);
    for (const surface of entry.surfaces) assert.ok(M.fits(entry, surface), `${at} fits ${surface}`);
  }
  for (const surface of SURFACES){
    const options = C.forSurface(surface);
    assert.ok(options.length, `${surface} has finishes`);
    assert.deepEqual(options, C.list({surface}));
    assert.ok(options.every(entry => M.fits(entry, surface)), surface);
  }
  assert.deepEqual(C.list({kind:'metal'}).map(entry => entry.id), ['black-metal', 'brushed-steel', 'brushed-brass']);
  assert.equal(C.get('missing'), null);
});

test('texture maps exist, carry CC0 sources and are greyscale exactly when tintable', async () => {
  const textured = C.list().filter(entry => entry.maps);
  assert.ok(textured.length >= 18);
  let total = 0;
  for (const entry of textured){
    const at = entry.id;
    assert.deepEqual(Object.keys(entry.maps), ['color', 'normal', 'rough'], at);
    assert.match(entry.source.url, /^https:\/\/polyhaven\.com\/a\/[a-z0-9_]+$/, at);
    assert.ok(entry.source.title && entry.source.author, at);
    assert.equal(entry.source.license, 'CC0-1.0', at);
    assert.ok(entry.sizeMm.length === 2 && entry.sizeMm.every(mm => Number.isFinite(mm) && mm >= 50 && mm <= 5000), at);
    assert.match(entry.average, HEX, at);
    assert.ok(entry.roughAverage > 0 && entry.roughAverage <= 1, at);
    if (!entry.tintable) assert.equal(entry.swatch, entry.average, `${at}: a fixed-colour swatch is the texture average`);
    for (const [map, path] of Object.entries(entry.maps)){
      assert.equal(path, `assets/materials/${entry.id}/${map}.jpg`, at);
      assert.deepEqual(publicStudioAsset('/' + path), {type:'image/jpeg', cache:'public, max-age=300'}, path);
      const bytes = await readFile(new URL(path, root));
      total += bytes.length;
      const frame = jpegFrame(bytes);
      // Poly Haven 1k maps are 1024 px wide; non-square fabric scans keep their aspect ratio.
      assert.ok(map === 'rough' ? Math.max(frame.width, frame.height) <= 512 : frame.width <= 1024 && frame.height <= 1280, path);
      // Tintable colour maps are greyscale so the tint alone decides the hue.
      if (map !== 'rough') assert.equal(frame.components, map === 'color' && entry.tintable ? 1 : 3, `${path} colour components`);
    }
  }
  assert.ok(total <= 30 * 1048576, `material library is ${(total / 1048576).toFixed(1)} MB`);
  const readme = await readFile(new URL('assets/materials/README.md', root), 'utf8');
  for (const entry of textured){
    assert.ok(readme.includes(`\`${entry.id}\``) && readme.includes(entry.source.url), `README lists ${entry.id}`);
  }
});

test('defaultFine dresses soft furnishings, floors and walls while keeping cases and tops', async () => {
  const plan = JSON.parse(await readFile(new URL('data/125c-plan.json', root), 'utf8'));
  for (const floorKind of Object.keys(plan.materials)){
    const finish = C.defaultFine({surface:'floor', floorKind});
    if (!['wood', 'walnut', 'carpet'].includes(floorKind)){
      assert.equal(finish, null, `${floorKind}: tiled floors keep the procedural joints`);
      continue;
    }
    const entry = C.get(finish?.assetId);
    assert.equal(entry?.floorMat, floorKind, floorKind);
    assert.deepEqual(finish, {assetId:entry.id}, `${floorKind}: no tint, the swatch is shown`);
    assert.ok(M.fits(entry, 'floor'));
  }
  assert.equal(C.defaultFine({surface:'floor', floorKind:'unknown'}), null);
  assert.equal(C.defaultFine({surface:'floor'}), null);
  assert.deepEqual(C.defaultFine({surface:'upholstery', color:'#B7C4B0'}), {assetId:'rough-linen', tint:'#b7c4b0'});
  assert.deepEqual(C.defaultFine({surface:'pillows', color:0xd6b99a}), {assetId:'velvet', tint:'#d6b99a'});
  assert.deepEqual(C.defaultFine({surface:'bedding', color:'#abc'}), {assetId:'rough-linen', tint:'#aabbcc'});
  assert.deepEqual(C.defaultFine({surface:'bedding', color:{isColor:true, getHexString:() => 'c9d6df'}}), {assetId:'rough-linen', tint:'#c9d6df'});
  assert.deepEqual(C.defaultFine({surface:'upholstery', color:'tomato'}), {assetId:'rough-linen'});
  assert.deepEqual(C.defaultFine({surface:'wall', color:'#ffffff'}), {assetId:'white-stucco', tint:'#ffffff'});
  assert.equal(C.get('white-stucco').normalScale <= 0.25, true, 'walls keep a subtle relief');
  for (const surface of ['frame', 'legs', 'body', 'top', 'ceiling', undefined]) assert.equal(C.defaultFine({surface, color:'#ffffff'}), null, surface);
  assert.equal(C.defaultFine(), null);
  for (const surface of ['upholstery', 'pillows', 'bedding', 'rug', 'wall']){
    const finish = C.defaultFine({surface, color:'#808080'});
    assert.deepEqual(M.cleanFinish(finish), finish, surface);
    assert.ok(M.fits(C.get(finish.assetId), surface), surface);
  }
});

test('url adds the catalog version for cache busting', () => {
  assert.equal(C.url('assets/materials/velvet/color.jpg'), `assets/materials/velvet/color.jpg?v=${C.version}`);
  assert.equal(C.url('a.jpg?x=1'), `a.jpg?x=1&v=${C.version}`);
});
