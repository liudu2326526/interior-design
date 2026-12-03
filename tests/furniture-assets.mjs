import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parsePatch, validateImportedFurniture } from '../lib/codex/plan.mjs';
import { parseReviewReply } from '../lib/plan-review.mjs';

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

test('drawing import attaches a compatible open model without replacing measured furniture geometry', () => {
  const bounds = {x:0,y:0,w:5000,h:5000};
  const table = {type:'coffeetable',name:'图上方几',cx:1710,cy:2400,w:720,d:565,rot:90,
    bodyHeight:415,heightSource:'drawing',color:'#793713',topShape:'rect'};
  const input = [
    {...table, modelId:'kenney-table-coffee-square'},
    {...table, modelId:'quaternius-toilet'},
    {...table, modelId:'https://example.invalid/some-model.glb'},
    {...table, modelId:'not-a-library-id'},
  ];
  assert.deepEqual(validateImportedFurniture(input,bounds),[
    {...table, modelId:'kenney-square-coffee-table'},table,table,table,
  ]);

  const toilet = {...table,type:'toilet',name:'马桶',modelId:'quaternius-toilet'};
  const [recognized] = validateImportedFurniture([toilet],bounds);
  assert.equal(recognized.name,'马桶');
  assert.equal(recognized.nameCustomized,true,'drawing name would otherwise be rewritten by its model alias');
});

test('drawing review copies open model bindings while reusable generated furniture stays standalone', () => {
  const chair = {type:'chair',name:'圆背餐椅',cx:1310,cy:2150,w:431,d:405,rot:270,modelId:'kenney-chair-rounded'};
  const plan = {version:1,name:'识图',bounds:{x:0,y:0,w:5000,h:5000},walls:[],wins:[],doors:[],slides:[],
    rooms:[{id:'room1',name:'房间 1',poly:[[0,0],[5000,0],[5000,5000],[0,5000]],mat:'tile800'}]};
  const accepted = validateImportedFurniture([chair],plan.bounds);
  const review = parseReviewReply(JSON.stringify({verdict:'differ',summary:'更正室内轮廓。',
    fixed:{plan,furniture:accepted}}),{plan,furniture:accepted});
  assert.deepEqual(review.fixed.furniture,accepted);
  assert.equal(review.fixed.furniture[0].modelId,'kenney-chair-rounded');
  assert.equal(Object.hasOwn(parsePatch(JSON.stringify({ops:[],furniture:[chair]})).furniture[0],'modelId'),false);
});

test('drawings preserve relative mounting and reusable assets carry only body dimensions', () => {
  const bounds = {x:0,y:0,w:4000,h:4000};
  const cabinet = {type:'tvstand',id:'support',cx:2000,cy:450,w:1800,d:400,rot:0};
  const placement = {kind:'surface',hostId:cabinet.id,surface:'top',x:0,y:0,rotation:0};
  const originalHeight = {value:null,source:'ai'};
  const tv = {type:'tv',name:'TV',cx:2000,cy:450,w:1100,d:70,rot:0,bodyHeight:620,heightSource:'spec',
    placement,baseElevation:600,baseSource:'drawing',elevationOrigin:{height:originalHeight,base:{value:460,source:'drawing'}}};
  const imported = validateImportedFurniture([tv,cabinet],bounds);
  assert.deepEqual(imported[0],tv);
  assert.equal(imported[1].id,'support');
  assert.equal(imported[1].cabinetOnly,true);
  const generated = parsePatch(JSON.stringify({ops:[],furniture:[tv]}));
  assert.deepEqual(generated.furniture,[{type:'tv',name:'TV',w:1100,d:70,rot:0,bodyHeight:620,heightSource:'spec',
    elevationOrigin:{height:originalHeight}}]);
  const invalid = validateImportedFurniture([{...tv,elevationOrigin:{height:{value:0},base:{value:null,source:'unknown'}}}],bounds);
  assert.deepEqual(invalid[0].elevationOrigin,{base:{value:null}});
  assert.throws(() => parsePatch(JSON.stringify({ops:[],furniture:[{...tv,bodyHeight:-1}]})), /尺寸/);
});

test('legacy TV consoles migrate once with the original screen geometry and stable unique IDs', () => {
  const {migrateLegacyTVStands:migrate}=globalThis.InteriorFurnitureHeight;
  const old={id:'console',type:'tvstand',cx:1000,cy:2000,w:2000,d:400,rot:90,baseElevation:90,bodyHeight:640};
  const occupied={id:'tv-console',type:'chair'};
  const input=[old,occupied], result=migrate(input), [cabinet,tv]=result;
  assert.deepEqual(cabinet,{...old,cabinetOnly:true});
  assert.equal(old.cabinetOnly,undefined);
  assert.deepEqual([tv.type,tv.cx,tv.cy,tv.rot,tv.w,tv.d,tv.bodyHeight,tv.baseElevation],
    ['tv',1170,2000,90,1450,80,840,1180]);
  assert.notEqual(tv.id,occupied.id);
  assert.deepEqual(migrate(input),result);
  assert.equal(migrate(result),result);
  assert.equal(result[2],occupied);

  const snapshot=[{type:'tvstand',cx:3590,cy:4430,w:3025,d:215}];
  const [rawCabinet,rawTV]=migrate(snapshot);
  assert.ok(rawCabinet.id && rawTV.id && rawCabinet.id!==rawTV.id);
  assert.deepEqual([rawTV.cx,rawTV.cy,rawTV.baseElevation],[3590,4352.5,950]);
  assert.deepEqual(migrate(snapshot),[rawCabinet,rawTV]);
  const fresh=validateImportedFurniture([{...snapshot[0],rot:0}],{x:0,y:0,w:5000,h:5000});
  assert.equal(migrate(fresh),fresh);
});

test('legacy screen matching preserves an existing TV and distinguishes separate displays', () => {
  const {migrateLegacyTVStands:migrate}=globalThis.InteriorFurnitureHeight;
  const cabinet={id:'c',type:'tvstand',cx:2000,cy:500,w:2400,d:400,rot:0};
  const tv={id:'display',name:'用户电视',type:'tv',cx:2000,cy:330,w:1450,d:80,rot:0};
  const mounted={...tv,placement:{kind:'wall',hostId:'wall-123',side:1,along:1000,centerHeight:1200}};
  const seated={...tv,cy:500,baseElevation:500,placement:{kind:'surface',surface:'top',hostId:'c',x:0,y:0,rotation:0}};
  for (const existing of [tv,mounted,seated]){
    const result=migrate([existing,cabinet]);
    assert.equal(result.length,2);
    assert.equal(result[0],existing);
    assert.equal(result[1].cabinetOnly,true);
  }
  for (const distinct of [{rot:180},{baseElevation:2000},{cy:1200},{cx:3200}]){
    const other={...tv,...distinct};
    const result=migrate([cabinet,other]);
    assert.equal(result.filter(item=>item.type==='tv').length,2);
    assert.equal(result[2],other);
  }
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
