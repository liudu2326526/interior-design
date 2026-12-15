import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const gzipAsync = promisify(gzip);
const immutable = 'public, max-age=31536000, immutable';
const revalidate = 'public, no-cache';
const short = 'public, max-age=300';
const editorScript = /^\/js\/[a-z][a-z0-9-]*\.js$/;
const releaseScript = /^\/js\/[a-z][a-z0-9-]*-toolbar-[a-f0-9]{12}\.js$/;
const vendorAsset = /^\/vendor\/three-\d+\.\d+\.\d+-[a-f0-9]{12}\/(?:LICENSE|build\/three\.module\.min\.js|examples\/jsm\/(?:controls|environments|geometries|loaders|renderers|utils)\/[A-Za-z0-9]+\.js)$/;
// 机位视频导出按需加载的 MP4 封装库，只公开许可证和 ES 模块本身。
const vendorMuxer = /^\/vendor\/mp4-muxer-\d+\.\d+\.\d+-[a-f0-9]{12}\/(?:LICENSE|build\/mp4-muxer\.mjs)$/;
const furnitureModel = /^\/assets\/open-furniture\/(?:(?:poly-haven|sweet-home-3d|quaternius|kenney|vinish-dev|mastjie|free-game-3d-assets|rileyb3d|mint|kimchistan|tiny-treats|khronos)\/)?[a-z0-9-]+\.glb$/;
const furniturePreview = /^\/assets\/open-furniture\/previews\/[a-z0-9-]+\.webp$/;
const materialMap = /^\/assets\/materials\/[a-z0-9][a-z0-9-]{0,63}\/(?:color|normal|rough)\.jpg$/;
const stableAssets = new Map([
  ['/data/empty-plan.json', 'application/json; charset=utf-8'],
  ['/data/125c-plan.json', 'application/json; charset=utf-8'],
  ['/assets/studio-icon.png', 'image/png'],
  ['/assets/studio-share.jpg', 'image/jpeg'],
]);
const scriptType = 'text/javascript; charset=utf-8';

export function publicStudioAsset(pathname, query = ''){
  if (vendorAsset.test(pathname)){
    return {type:pathname.endsWith('.js') ? scriptType : 'text/plain; charset=utf-8', cache:immutable};
  }
  if (vendorMuxer.test(pathname)){
    return {type:pathname.endsWith('.mjs') ? scriptType : 'text/plain; charset=utf-8', cache:immutable};
  }
  if (editorScript.test(pathname)){
    // Release aliases are installed once. Existing deploys compare bytes before reusing a name.
    if (releaseScript.test(pathname)) return {type:scriptType, cache:immutable};
    const version = new URLSearchParams(query).get('v');
    return {type:scriptType, cache:/^[a-zA-Z0-9._-]{1,48}$/.test(version ?? '') ? short : revalidate};
  }
  if (furnitureModel.test(pathname)) return {type:'model/gltf-binary', cache:short};
  if (furniturePreview.test(pathname)) return {type:'image/webp', cache:short};
  if (materialMap.test(pathname)) return {type:'image/jpeg', cache:short};
  const type = stableAssets.get(pathname);
  return type ? {type, cache:revalidate} : null;
}

function wantsGzip(value = ''){
  let gzipQuality, wildcardQuality;
  for (const entry of value.toLowerCase().split(',')){
    const [name, ...parameters] = entry.trim().split(';').map(value => value.trim());
    if (name !== 'gzip' && name !== '*') continue;
    const quality = parameters.find(parameter => parameter.startsWith('q='));
    const weight = quality === undefined ? 1 : Number(quality.slice(2));
    const accepted = Number.isFinite(weight) && weight > 0 && weight <= 1;
    if (name === 'gzip') gzipQuality = accepted;
    else wildcardQuality = accepted;
  }
  return gzipQuality ?? wildcardQuality ?? false;
}

export async function sendStudioAsset(req, res, body, {type, cache}){
  // A weak validator describes both the compressed and identity versions of the same bytes.
  const tag = createHash('sha256').update(body).digest('base64url');
  const etag = `W/"${tag}"`;
  const compressible = body.length >= 1024 && /^(?:text\/|application\/json\b)/i.test(type);
  const headers = {
    'Content-Type': type,
    'Cache-Control': cache,
    ETag: etag,
  };
  if (compressible) headers.Vary = 'Accept-Encoding';
  const validators = (req.headers['if-none-match'] ?? '').split(',').map(item => item.trim());
  if (validators.some(item => item === '*' || item.replace(/^W\//, '') === `"${tag}"`)){
    res.writeHead(304, headers);
    return res.end();
  }
  if (compressible && wantsGzip(req.headers['accept-encoding'])){
    body = await gzipAsync(body);
    headers['Content-Encoding'] = 'gzip';
  }
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}
