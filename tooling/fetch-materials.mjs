#!/usr/bin/env node
// Downloads the Poly Haven textures listed in js/appearance-catalog.js into assets/materials/<id>/.
// Usage: node tooling/fetch-materials.mjs [--force] [id ...]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../js/appearance-catalog.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.polyhaven.com';
const HEADERS = {'User-Agent':'studio-asset-fetch'};
// Poly Haven map names; normals use the OpenGL convention that three.js expects.
const MAPS = {color:'Diffuse', normal:'nor_gl', rough:'Rough'};
const RESOLUTION = '1k';
// Roughness carries little detail, so it is stored at half size. Colour and normal maps are re-encoded
// because the source JPEGs are near-lossless and would push the library past its 30 MB budget.
const ROUGH_SIZE = 512;
const QUALITY = 82;
// Tintable colour maps keep only their luminance, so a tint reproduces the chosen colour without the
// scan's own hue leaking through. Gamma 2.2 stays close to sRGB if a viewer ignores the profile.
const GRAY = '/System/Library/ColorSync/Profiles/Generic Gray Gamma 2.2 Profile.icc';

const args = process.argv.slice(2);
const force = args.includes('--force');
const only = new Set(args.filter(arg => !arg.startsWith('--')));
const catalog = globalThis.InteriorAppearanceCatalog;
const targets = catalog.list().filter(entry => entry.maps && (!only.size || only.has(entry.id)));
for (const id of only) if (!catalog.get(id)?.maps) throw new Error(`No textured catalog entry: ${id}`);

async function fetchOk(url){
  const response = await fetch(url, {headers:HEADERS});
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
  return response;
}

const slugOf = entry => new URL(entry.source.url).pathname.split('/').pop();
const processed = process.platform === 'darwin';
const sips = (...options) => execFileSync('sips', options, {stdio:'ignore'});

async function fetchEntry(entry){
  const dir = join(ROOT, 'assets', 'materials', entry.id);
  const files = Object.keys(MAPS).map(map => join(dir, map + '.jpg'));
  if (!force && files.every(file => existsSync(file))) return 'kept';
  const slug = slugOf(entry);
  const listing = await (await fetchOk(`${API}/files/${slug}`)).json();
  await mkdir(dir, {recursive:true});
  for (const [map, name] of Object.entries(MAPS)){
    const file = listing[name]?.[RESOLUTION]?.jpg;
    if (!file) throw new Error(`${slug} has no ${RESOLUTION} ${name} JPEG`);
    const bytes = Buffer.from(await (await fetchOk(file.url)).arrayBuffer());
    const md5 = createHash('md5').update(bytes).digest('hex');
    if (md5 !== file.md5) throw new Error(`${slug} ${name}: md5 ${md5} does not match ${file.md5}`);
    const target = join(dir, map + '.jpg'), partial = target + '.part';
    try {
      await writeFile(partial, bytes);
      if (processed){
        const adjust = map === 'rough' ? ['-Z', String(ROUGH_SIZE)] : map === 'color' && entry.tintable ? ['-m', GRAY] : [];
        sips(...adjust, '-s', 'format', 'jpeg', '-s', 'formatOptions', String(QUALITY), partial, '--out', partial);
      }
      await rename(partial, target);
    } finally {
      await rm(partial, {force:true});
    }
  }
  return 'fetched';
}

let total = 0;
for (const entry of targets){
  const status = await fetchEntry(entry);
  const sizes = await Promise.all(Object.keys(MAPS).map(map => stat(join(ROOT, 'assets', 'materials', entry.id, map + '.jpg'))));
  const bytes = sizes.reduce((sum, item) => sum + item.size, 0);
  total += bytes;
  console.log(`${status.padEnd(8)}${entry.id.padEnd(22)}${(bytes / 1048576).toFixed(2)} MB`);
}
console.log(`${targets.length} materials, ${(total / 1048576).toFixed(2)} MB`);
if (!processed) console.log('Maps were stored as downloaded: re-encoding, greyscale conversion and resizing use sips, which is macOS only.');
