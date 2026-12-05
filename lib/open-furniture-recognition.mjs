import { existsSync, readFileSync } from 'node:fs';
import { copyFile, readlink, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = new URL('../', import.meta.url);
const previewsDirectory = new URL('assets/open-furniture/previews/', root);
const previewLink = 'open-model-previews';
const modelIdPattern = /^[a-z0-9][a-z0-9-]{0,119}$/;
const catalogSources = [
  'js/furniture-catalog.js',
  'js/open-furniture-catalog-data.js',
  'js/open-furniture-models.js',
];
let catalog;

function openCatalog() {
  if (catalog) return catalog;
  const context = createContext({App:{}});
  // Evaluate the shipped catalog in its own global scope, just like the editor.
  const run = file => runInContext(readFileSync(new URL(file,root), 'utf8'), context, {filename:file});
  run(catalogSources[0]);
  run(catalogSources[1]);
  const supplied = Object.values(context.StudioOpenFurnitureCatalog).flat();
  run(catalogSources[2]);

  const {get,category} = context.App.openFurnitureModels;
  const builtIn = context.InteriorFurnitureCatalog;
  const supported = new Set(builtIn.types);
  const byId = new Map();
  const entries = [];
  for (const group of category.groups) {
    for (const item of group.items) {
      const asset = get(item[5].modelId);
      if (!asset.opening && !asset.ceilingMount && !supported.has(asset.type)) continue;
      byId.set(asset.id,asset);
      if (asset.recognitionEligible !== false) entries.push(asset);
    }
  }
  for (const {id} of supplied) {
    const asset = get(id);
    if (asset && byId.has(asset.id)) byId.set(id,asset);
  }
  catalog = {byId,entries,typeNames:builtIn.typeNames};
  return catalog;
}

export function getOpenRecognitionModel(id) {
  return typeof id === 'string' && modelIdPattern.test(id) ? openCatalog().byId.get(id) : undefined;
}

const typeAliases = {
  bathtub:'浴缸', chair:'餐椅 单椅', coffeetable:'咖啡桌', ksink:'厨房水槽 洗菜盆',
  pendant:'吊灯', rectangular:'窗 矩形窗 window', sliding:'移门 推拉门 glass slider',
  double:'双开门 双扇门', swing:'平开门 单扇门', toilet:'坐便器 座厕',
  vanity:'浴室柜 台盆柜 洗手台 洗面盆',
};

async function linkPreviews(directory) {
  if (!existsSync(previewsDirectory)) return false;
  const target = fileURLToPath(previewsDirectory);
  const link = join(directory,previewLink);
  try {
    await symlink(target,link,'dir');
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return await readlink(link).catch(()=>null) === target;
    if (error.code === 'EPERM' || error.code === 'ENOTSUP') return false;
    throw error;
  }
}

export async function prepareRecognitionOpenModels(directory) {
  const {byId,entries,typeNames} = openCatalog();
  const withPreviews = await linkPreviews(directory);
  const records = entries.map(asset => {
    const kind = asset.opening ? 'opening' : asset.ceilingMount ? 'ceiling' : 'furniture';
    const type = asset.opening?.use || asset.ceilingMount || asset.type;
    const candidate = {
      modelId:asset.id, type, name:asset.name, en:asset.en, kind, source:asset.source,
      referenceSizeMm:{width:asset.w, depth:asset.d, height:asset.h},
      ...(asset.opening && {opening:asset.opening}),
      ...(asset.ceilingMount && {ceilingMount:asset.ceilingMount}),
      ...(asset.surfacePlacement && {surfacePlacement:asset.surfacePlacement}),
      ...(asset.surfaceShape && {surfaceShape:asset.surfaceShape}),
      ...(withPreviews && asset.previewUrl && {preview:'.recognition/' + previewLink + '/' + asset.id + '.webp'}),
    };
    const genericNames = [type,typeNames[type],...(typeAliases[type]?.split(/\s+/) ?? [])].filter(Boolean);
    return {candidate, genericNames, labels:[asset.typeLabel,typeNames[type],typeAliases[type],...(asset.legacyNames || [])].filter(Boolean)};
  });
  const aliases = Object.fromEntries([...byId].filter(([id,asset])=>id !== asset.id).map(([id,asset])=>[id,asset.id]));
  await Promise.all([
    writeFile(join(directory,'open-models.json'),JSON.stringify({records,aliases}),{mode:0o600}),
    copyFile(new URL('./open-furniture-search.cjs',import.meta.url),join(directory,'open-models.cjs')),
  ]);
}
