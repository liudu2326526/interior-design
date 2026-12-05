import assert from 'node:assert/strict';
import {readFile, readdir, stat, writeFile, rename} from 'node:fs/promises';
import {classifyOpenFurniturePlacement, classifyOpenFurnitureSurfaceShape} from './classify-open-furniture-placement.mjs';

const root = new URL('../', import.meta.url);
const sources = new Map([
  ['poly-haven',522], ['sweet-home-3d',1602], ['quaternius',123], ['kenney',140],
  ['vinish-dev',37], ['mastjie',25], ['free-game-3d-assets',121], ['rileyb3d',77], ['mint',261], ['kimchistan',360], ['tiny-treats',118], ['khronos',17],
]);
const partial = process.argv.includes('--allow-partial');
const legacyNames = JSON.parse(await readFile(new URL('data/open-furniture/legacy-names.json',root),'utf8').catch(error => {
  if (error.code === 'ENOENT') return '{}';
  throw error;
}));
const typeLabels = JSON.parse(await readFile(new URL('data/open-furniture/type-labels-zh.json',root),'utf8'));
const openings = JSON.parse(await readFile(new URL('data/open-furniture/wall-openings.json',root),'utf8'));
const ceilingMounts = JSON.parse(await readFile(new URL('data/open-furniture/ceiling-mounts.json',root),'utf8'));
const previews = (await readdir(new URL('assets/open-furniture/previews/',root)).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
})).filter(name => /^[a-z0-9-]+\.webp$/.test(name)).map(name => name.slice(0,-5)).sort();
const catalog = {};
const ids = new Set();
const files = new Set();
await import('../js/furniture-catalog.js');
const {types,ceilingTypes} = globalThis.InteriorFurnitureCatalog;
const renderable = new Set(['box',...types.filter(type => type !== 'component' && !ceilingTypes.includes(type))]);
const mountedTypes = new Set(ceilingTypes);

for (const [source,expected] of sources){
  const input = new URL(`data/open-furniture/${source}.json`,root);
  const content = await readFile(input,'utf8').catch(error => {
    if (partial && error.code === 'ENOENT') return '[]';
    throw error;
  });
  const models = JSON.parse(content);
  assert(Array.isArray(models), `${source}: expected a model array`);
  if (!partial) assert.equal(models.length,expected,`${source}: unexpected number of models`);
  for (const model of models){
    const {id, type, file, name, en, sourceUrl, license, w, d, h} = model;
    assert(typeof id === 'string' && id.startsWith(source+'-') && /^[a-z0-9-]+$/.test(id) && !ids.has(id), `${source}: invalid or duplicate ID ${id}`);
    assert(typeof file === 'string' && file.startsWith(source+'/') && /^[a-z0-9-]+\/[a-z0-9-]+\.glb$/.test(file) && !files.has(file),`${id}: invalid or duplicate file ${file}`);
    assert(renderable.has(type),`${id}: unsupported fallback type ${type}`);
    assert([name,en,license].every(value => typeof value === 'string' && value.trim()),`${id}: missing name or license`);
    if (!partial) assert(/\p{Script=Han}/u.test(name) && !/\p{Script=Latin}/u.test(name),`${id}: expected a Chinese catalog name`);
    if (model.yaw !== undefined) assert([90,180,270].includes(model.yaw),`${id}: invalid model orientation`);
    if (model.baseElevation !== undefined) assert(Number.isInteger(model.baseElevation)
      && model.baseElevation >= 0 && model.baseElevation <= 30000,`${id}: invalid reference elevation`);
    if (model.handedness !== undefined) assert(type === 'cornersofa'
      && ['left','right'].includes(model.handedness),`${id}: invalid corner sofa handedness`);
    if (model.revision !== undefined) assert(Number.isSafeInteger(model.revision) && model.revision > 0,`${id}: invalid asset revision`);
    assert(new URL(sourceUrl).protocol === 'https:',`${id}: missing HTTPS source`);
    if (model.licenseUrl) assert(new URL(model.licenseUrl).protocol === 'https:',`${id}: invalid license URL`);
    if (!license.startsWith('CC0')) assert(model.author && model.licenseUrl,`${id}: missing required author or license link`);
    assert([w,d].every(value => Number.isFinite(value) && value > 0 && value <= 1e6)
      && Number.isFinite(h) && h > 0 && h <= 30000,`${id}: invalid reference dimensions`);
    const modelFile = await stat(new URL('assets/open-furniture/'+file,root));
    assert(modelFile.isFile() && modelFile.size > 20,`${id}: missing or empty GLB`);
    ids.add(id); files.add(file);
  }
  catalog[source] = models.map(model => {
    const asset = {...model,
      ...(legacyNames[model.id] ? {legacyNames:legacyNames[model.id]} : {}),
      ...(openings[model.id] ? {opening:openings[model.id]} : {}),
      ...(ceilingMounts[model.id] ? {ceilingMount:ceilingMounts[model.id]} : {}),
    };
    const surfacePlacement = classifyOpenFurniturePlacement(asset);
    const surfaceShape = surfacePlacement === 'host' && classifyOpenFurnitureSurfaceShape(asset);
    return {...asset,...(surfacePlacement ? {surfacePlacement} : {}),...(surfaceShape ? {surfaceShape} : {})};
  });
  console.log(`${source}: ${models.length}/${expected}`);
}

if (!partial){
  for (const [id,{use,width,height,sill}] of Object.entries(openings)){
    assert(ids.has(id) && ['swing','double','sliding','rectangular'].includes(use)
      && [width,height,sill].every(Number.isInteger) && width > 0 && height > 0 && sill >= 0,`${id}: invalid opening preset`);
  }
  for (const [id,type] of Object.entries(ceilingMounts)){
    assert(ids.has(id) && mountedTypes.has(type) && !Object.hasOwn(openings,id),`${id}: invalid ceiling light preset`);
  }
  globalThis.App = {};
  globalThis.StudioOpenFurnitureCatalog = catalog;
  globalThis.StudioOpenFurnitureTypeLabels = typeLabels;
  await import('../js/open-furniture-models.js');
  for (const {id,items} of globalThis.App.openFurnitureModels.category.groups){
    assert.equal(items.length,sources.get(id),`${id}: browser catalog differs from source`);
  }
}

const output = new URL('js/open-furniture-catalog-data.js',root);
const temporary = new URL(output.href+'.tmp');
const script = `/* Generated by tooling/build-open-furniture-catalog.mjs. */\nglobalThis.StudioOpenFurnitureCatalog = ${JSON.stringify(catalog).replace(/</g,'\\u003c')};\nglobalThis.StudioOpenFurniturePreviews = ${JSON.stringify(previews)};\nglobalThis.StudioOpenFurnitureTypeLabels = ${JSON.stringify(typeLabels).replace(/</g,'\\u003c')};\n`;
await writeFile(temporary,script);
await rename(temporary,output);
