import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parsePatch, validateImportedFurniture } from '../lib/codex/plan.mjs';

const seat = {shape:'cylinder', x:0, z:0, w:1, d:1, y:425, h:35};
const asset = {type:'component', name:' 浅木圆凳 ', w:420, d:410, color:'#cfad84', parts:[seat]};

test('chat returns validated furniture geometry without placement or identifiers', () => {
  const result = parsePatch(JSON.stringify({
    reply:'已生成浅木圆凳素材。', ops:[], furniture:[{...asset, id:'model-id', cx:3000, cy:1200, url:'https://example.invalid/a'}],
  }));
  assert.deepEqual(result, {
    reply:'已生成浅木圆凳素材。', ops:[],
    furniture:[{...asset, name:'浅木圆凳', rot:0}],
  });
});

test('ordinary scene operations and standard furniture options pass through', () => {
  const ops = [{op:'moveFurniture', id:'f12', dx:200, dy:0}];
  assert.deepEqual(parsePatch(JSON.stringify({reply:'已移动。', ops})), {reply:'已移动。', ops});
  const table = {type:'coffeetable', name:'圆茶几', w:600, d:600, rot:-45, topShape:'round', height:430};
  const generated = parsePatch(JSON.stringify({reply:'已生成。', ops, furniture:[table]}));
  assert.deepEqual(generated.ops, ops);
  assert.deepEqual(generated.furniture, [{...table, rot:315}]);
});

test('invalid furniture geometry does not pass through as a partial result', () => {
  const generate = furniture => parsePatch(JSON.stringify({ops:[], furniture}));
  assert.throws(() => generate([{...asset, parts:[]}]), /部件数据无效/);
  assert.throws(() => generate([{...asset, parts:[seat,{...seat,h:-1}]}]), /部件数据无效/);
  assert.throws(() => generate([{...asset, w:10001}]), /尺寸/);
  assert.throws(() => generate(Array(9).fill(asset)), /最多生成 8 件/);
});

test('drawing import still validates placement and preserves supported geometry', () => {
  const bounds = {x:0, y:0, w:5000, h:5000};
  const placed = {...asset, cx:399.5, cy:500, rot:90};
  assert.deepEqual(validateImportedFurniture([placed, {...placed, cx:5001}], bounds), [
    {...placed, name:'浅木圆凳', cx:400},
  ]);
});

test('catalog types accepted in the browser are supported by the import validator', () => {
  const {FURNITURE_CATALOG, ceilingTypes} = globalThis.InteriorFurnitureCatalog;
  const catalogTypes = [...new Set(FURNITURE_CATALOG.flatMap(category =>
    category.groups.flatMap(group => group.items.map(([type]) => type))))];
  const furniture = catalogTypes.map(type => ({
    type, cx:1000, cy:1000, w:300, d:400, rot:0, ceiling:{roomId:'room1'},
  }));
  const bounds = {x:0, y:0, w:5000, h:5000};
  const imported = validateImportedFurniture([...furniture, {...furniture[0], type:'not-a-catalog-type'}], bounds);
  assert.deepEqual(imported.map(item => item.type), catalogTypes);
  assert.deepEqual(imported.filter(item => item.ceiling).map(item => item.type), ceilingTypes);
});

test('a job-local copy of the catalog can look up furniture types and exact variants', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'interior-catalog-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const cli = join(directory, 'catalog.cjs');
  await copyFile(new URL('../js/furniture-catalog.js', import.meta.url), cli);
  const search = query => JSON.parse(execFileSync(process.execPath, [cli, 'search', query], {encoding:'utf8'}));

  assert.deepEqual(search('餐椅').map(item => item.type), ['chair']);
  assert.deepEqual(search('洗手台').map(item => item.type), ['vanity']);
  assert.deepEqual(search('六人餐桌'), [{
    type:'table', name:'六人餐桌', catalogId:'table-1800', category:'dining', group:'dining-tables',
    defaultSizeMm:{width:1800, depth:900},
  }]);
  assert.equal(search('right corner sofa')[0].handedness, 'right');
  assert.deepEqual(search('未入库的异型楼梯'), []);
});
