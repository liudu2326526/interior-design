import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { publicStudioAsset } from '../lib/studio-static-assets.mjs';

const bundle = 'three-0.160.0-f01d50594f24';
const bundleDir = new URL('../vendor/' + bundle + '/', import.meta.url);
const rawCore = new URL('../js/core.js', import.meta.url);
const mount = 'https://studio.test/interior-design';
const prefix = new URL(mount).pathname;

function get(port, pathname, options = {}){
  return new Promise((resolve, reject) => {
    const req = request({
      host:'127.0.0.1', port, path:prefix + pathname, method:options.method ?? 'GET',
      headers:{Host:'studio.test', ...options.headers},
    }, res => {
      const parts = [];
      res.on('data', part => parts.push(part));
      res.once('end', () => resolve({status:res.statusCode, headers:res.headers, data:Buffer.concat(parts)}));
      res.once('error', reject);
    });
    req.setTimeout(4000, () => req.destroy(new Error('Static request timed out')));
    req.once('error', reject);
    req.end();
  });
}

async function startGateway(t){
  const reserve = createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));

  const temp = await mkdtemp(join(tmpdir(), 'studio-asset-test-'));
  const keyHash = join(temp, 'key-hash');
  const bridge = join(temp, 'bridge');
  await writeFile(keyHash, 'a'.repeat(64), {mode:0o600});
  await writeFile(bridge, 'z'.repeat(40), {mode:0o600});
  const gateway = spawn(process.execPath, ['deploy/public-gateway.mjs'], {
    cwd:new URL('..', import.meta.url),
    env:{...process.env, STUDIO_PUBLIC_URL:mount, STUDIO_PUBLIC_PORT:String(port),
      STUDIO_PUBLIC_ACCESS_KEY_HASH_FILE:keyHash, STUDIO_PUBLIC_BRIDGE_TOKEN_FILE:bridge},
    stdio:['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (gateway.exitCode === null && gateway.signalCode === null){
      const exited = once(gateway, 'exit');
      gateway.kill();
      await exited;
    }
    await rm(temp, {recursive:true, force:true});
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Gateway did not start')), 4000);
    let stdout = '';
    gateway.stdout.on('data', chunk => {
      stdout += chunk;
      if (!stdout.includes('gateway listening')) return;
      clearTimeout(timeout);
      resolve();
    });
    gateway.once('error', error => { clearTimeout(timeout); reject(error); });
    gateway.once('exit', code => {
      clearTimeout(timeout);
      reject(new Error(`Gateway exited with code ${code}`));
    });
  });
  return port;
}

test('vendored Three.js files match the fingerprinted bundle and MIT license', async () => {
  const hashes = [];
  for (const relative of (await readdir(bundleDir, {recursive:true, withFileTypes:true}))
      .filter(entry => entry.isFile()).map(entry => {
        const root = fileURLToPath(bundleDir);
        return join(entry.parentPath ?? entry.path, entry.name).slice(root.length);
      }).sort()){
    const bytes = await readFile(new URL(relative, bundleDir));
    hashes.push(`${createHash('sha256').update(bytes).digest('hex')}  ${relative}\n`);
  }
  assert.equal(hashes.length,10);
  assert.equal(bundle.split('-').at(-1), createHash('sha256').update(hashes.join('')).digest('hex').slice(0,12));
  assert.match(await readFile(new URL('LICENSE', bundleDir),'utf8'), /The MIT License/);
  assert.match(publicStudioAsset('/js/mep-editor-toolbar-52473022a11d.js').cache, /immutable/);
  assert.equal(publicStudioAsset('/workdir/session.json'), null);
});

test('fine preview modules loaded by import() and new Worker() are public scripts', async () => {
  // view3d-fine.js 以相对路径导入体素化、窗外景色模块，并以 module worker 启动后台体素化线程。
  for (const name of ['view3d-fine', 'view3d-voxel', 'view3d-fine-worker', 'view3d-scenery']){
    const asset = publicStudioAsset(`/js/${name}.js`, 'v=1');
    assert.equal(asset?.type, 'text/javascript; charset=utf-8', name);
    await readFile(new URL(`../js/${name}.js`, import.meta.url));
  }
  const fine = await readFile(new URL('../js/view3d-fine.js', import.meta.url), 'utf8');
  assert.match(fine, /new URL\('\.\/view3d-fine-worker\.js\?v=\d+', import\.meta\.url\)/);
  const worker = await readFile(new URL('../js/view3d-fine-worker.js', import.meta.url), 'utf8');
  const version = fine.match(/from '\.\/view3d-voxel\.js\?v=(\d+)'/)?.[1];
  assert.ok(version && worker.includes(`from './view3d-voxel.js?v=${version}'`), 'Worker 与主线程应以同一版本号导入体素化模块');
});

test('vendored mp4-muxer files match the fingerprinted bundle and MIT license', async () => {
  const muxer = 'mp4-muxer-5.2.2-2e8d5746e145';
  const dir = new URL('../vendor/' + muxer + '/', import.meta.url);
  const files = (await readdir(dir, {recursive:true, withFileTypes:true})).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath ?? entry.path, entry.name).slice(fileURLToPath(dir).length)).sort();
  assert.deepEqual(files, ['LICENSE', 'build/mp4-muxer.mjs']);
  const rows = [];
  for (const relative of files){
    rows.push(`${createHash('sha256').update(await readFile(new URL(relative, dir))).digest('hex')}  ${relative}\n`);
  }
  assert.equal(muxer.split('-').at(-1), createHash('sha256').update(rows.join('')).digest('hex').slice(0,12));
  assert.match(await readFile(new URL('LICENSE', dir),'utf8'), /MIT License/);
  assert.deepEqual(publicStudioAsset(`/vendor/${muxer}/build/mp4-muxer.mjs`), {type:'text/javascript; charset=utf-8', cache:'public, max-age=31536000, immutable'});
  assert.equal(publicStudioAsset(`/vendor/${muxer}/LICENSE`).type, 'text/plain; charset=utf-8');
  for (const path of [`/vendor/${muxer}/build/mp4-muxer.js`, `/vendor/${muxer}/build/mp4-muxer.d.ts`, `/vendor/${muxer}/package.json`,
    `/vendor/${muxer}/README.md`, '/vendor/mp4-muxer-5.2.2/build/mp4-muxer.mjs', `/vendor/${muxer}/../three-0.160.0-f01d50594f24/LICENSE`]){
    assert.equal(publicStudioAsset(path), null, path);
  }
});

test('material texture maps are public JPEGs and nothing else under assets/materials is', () => {
  for (const map of ['color', 'normal', 'rough']){
    assert.deepEqual(publicStudioAsset(`/assets/materials/rough-linen/${map}.jpg`, 'v=1'), {type:'image/jpeg', cache:'public, max-age=300'});
  }
  for (const path of ['/assets/materials/README.md', '/assets/materials/rough-linen/ao.jpg', '/assets/materials/rough-linen/color.png',
    '/assets/materials/Rough-Linen/color.jpg', '/assets/materials/-linen/color.jpg', '/assets/materials/../js/color.jpg',
    '/assets/materials/a/b/color.jpg', '/assets/materials/color.jpg']){
    assert.equal(publicStudioAsset(path), null, path);
  }
});

test('gateway compresses and caches public assets whilst retaining no-store on HTML and protected responses', async t => {
  const port = await startGateway(t);
  const raw = await readFile(rawCore);
  const plain = await get(port, '/js/core.js?v=7');
  assert.equal(plain.status, 200);
  assert.equal(plain.headers['cache-control'], 'public, max-age=300');
  assert.equal(plain.headers.vary,'Accept-Encoding');
  assert.deepEqual(plain.data,raw);

  const compressed = await get(port,'/js/core.js?v=7',{headers:{'Accept-Encoding':'br, gzip'}});
  assert.equal(compressed.headers['content-encoding'],'gzip');
  assert.equal(compressed.headers.etag,plain.headers.etag);
  assert.deepEqual(gunzipSync(compressed.data),raw);
  assert.ok(compressed.data.length < raw.length);

  const excluded = await get(port,'/js/core.js?v=7',{headers:{'Accept-Encoding':'*;q=1, gzip;q=0'}});
  assert.equal(excluded.headers['content-encoding'],undefined);

  const base = await get(port,'/js/core.js');
  assert.equal(base.headers['cache-control'],'public, no-cache');
  const revalidated = await get(port,'/js/core.js',{headers:{'If-None-Match':base.headers.etag, 'Accept-Encoding':'gzip'}});
  assert.equal(revalidated.status,304);
  assert.equal(revalidated.headers.vary,'Accept-Encoding');
  assert.equal(revalidated.data.length,0);

  const library = await get(port,`/vendor/${bundle}/build/three.module.min.js`,{method:'HEAD',headers:{'Accept-Encoding':'gzip'}});
  assert.equal(library.status,200);
  assert.equal(library.headers['cache-control'],'public, max-age=31536000, immutable');
  assert.equal(library.headers['content-encoding'],'gzip');
  assert.equal(library.data.length,0);

  const texture = await get(port,'/assets/materials/oak-floor/color.jpg?v=1',{headers:{'Accept-Encoding':'gzip'}});
  assert.equal(texture.status,200);
  assert.equal(texture.headers['content-type'],'image/jpeg');
  assert.equal(texture.headers['cache-control'],'public, max-age=300');
  assert.equal(texture.headers['content-encoding'],undefined);
  assert.deepEqual(texture.data,await readFile(new URL('../assets/materials/oak-floor/color.jpg', import.meta.url)));
  assert.equal((await get(port,'/assets/materials/no-such-finish/color.jpg')).status,404);

  const pages = await Promise.all([get(port,'/'),get(port,'/auth/login'),get(port,'/api/health'),get(port,'/js/not-present.js')]);
  assert.deepEqual(pages.map(page => page.status),[200,200,401,404]);
  assert.ok(pages.every(page => page.headers['cache-control'] === 'no-store' && !page.headers['content-encoding']));
});
