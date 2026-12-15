// 精细预览接触阴影的体素化（纯函数，无 DOM、无 THREE）。
// Worker、主线程回退路径和 Node 测试共用同一份实现，所以三处算出的体素场逐字节一致。
//
// 输入：
//   geoms  Map<id, {positions:Float32Array(xyz…), index:Uint16Array|Uint32Array|null}>
//   items  [{id, matrices:Float32Array(16*k), layer:'static'|'dynamic'}]  矩阵为列主序（同 Matrix4.elements）
//   dims   [W, H, D] 体素格数，lo 为网格原点（米），inv = 1/cell
// 生成器每处理一批顶点或三角形就 yield 一次，调用方自己决定如何让出（rAF 或 MessageChannel）。

export const VERTEX_BATCH = 8192, TRIANGLE_BATCH = 256;

// 重心步进的表面体素化；1.32 让采样比格子更密，不会漏格。
export function rasterize(vox, W, H, D, p, a, b, c){
  const x0 = p[a], y0 = p[a+1], z0 = p[a+2], x1 = p[b], y1 = p[b+1], z1 = p[b+2], x2 = p[c], y2 = p[c+1], z2 = p[c+2];
  if (Math.max(x0, x1, x2) < 0 || Math.min(x0, x1, x2) >= W || Math.max(y0, y1, y2) < 0 || Math.min(y0, y1, y2) >= H ||
    Math.max(z0, z1, z2) < 0 || Math.min(z0, z1, z2) >= D) return;
  const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0, vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
  const n = Math.ceil(1.32*Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz))) || 1;
  const A = W*H, step = 1/n;
  for (let i = 0; i <= n; i++){
    const s = i*step, bx = x0 + s*ux, by = y0 + s*uy, bz = z0 + s*uz;
    for (let j = 0; j <= n - i; j++){
      const t = j*step, X = Math.floor(bx + t*vx), Y = Math.floor(by + t*vy), Z = Math.floor(bz + t*vz);
      if (X >= 0 && X < W && Y >= 0 && Y < H && Z >= 0 && Z < D) vox[X + Y*W + Z*A] = 255;
    }
  }
}

// 把 items 光栅化进 vox；stats.triangles 累计三角形数。缺失的几何记入 stats.missing，不中断。
export function* voxelizeSteps({dims, lo, inv, geoms, items}, vox, stats = {triangles:0, missing:[]}){
  const [W, H, D] = dims;
  let buffer = new Float32Array(0), counter = 0;
  stats.triangles ??= 0;
  stats.missing ??= [];
  for (const item of items){
    const geometry = geoms.get(item.id);
    if (!geometry){ stats.missing.push(item.id); continue; }
    const {positions, index} = geometry, vertices = positions.length/3, count = index ? index.length : vertices;
    if (buffer.length < positions.length) buffer = new Float32Array(positions.length);
    const m = item.matrices;
    for (let k = 0; k + 15 < m.length; k += 16){
      const m0 = m[k], m1 = m[k+1], m2 = m[k+2], m4 = m[k+4], m5 = m[k+5], m6 = m[k+6],
        m8 = m[k+8], m9 = m[k+9], m10 = m[k+10], m12 = m[k+12], m13 = m[k+13], m14 = m[k+14];
      // 只支持仿射矩阵（场景里的网格都是）；顶点直接换到网格坐标。
      for (let i = 0; i < vertices; i++){
        const x = positions[i*3], y = positions[i*3 + 1], z = positions[i*3 + 2];
        buffer[i*3] = (m0*x + m4*y + m8*z + m12 - lo[0])*inv;
        buffer[i*3 + 1] = (m1*x + m5*y + m9*z + m13 - lo[1])*inv;
        buffer[i*3 + 2] = (m2*x + m6*y + m10*z + m14 - lo[2])*inv;
        if (++counter >= VERTEX_BATCH){ counter = 0; yield; }
      }
      for (let i = 0; i + 2 < count; i += 3){
        rasterize(vox, W, H, D, buffer, (index ? index[i] : i)*3, (index ? index[i + 1] : i + 1)*3, (index ? index[i + 2] : i + 2)*3);
        if ((++stats.triangles % TRIANGLE_BATCH) === 0) yield;
      }
    }
  }
  return stats;
}

// FNV-1a：静态层（墙、地面、门窗、吊顶）的身份，用来复用缓存的静态体素场。
export function staticKey(items, dims, lo, inv){
  let h = 0x811c9dc5;
  const mix = value => { h ^= value; h = Math.imul(h, 0x01000193) >>> 0; };
  const text = value => { for (let i = 0; i < value.length; i++) mix(value.charCodeAt(i)); mix(0); };
  text([...dims, ...lo, inv].join(','));
  for (const item of items){
    if (item.layer === 'dynamic') continue;
    text(item.id);
    const words = new Uint32Array(item.matrices.buffer, item.matrices.byteOffset, item.matrices.length);
    for (let i = 0; i < words.length; i++) mix(words[i]);
  }
  return h.toString(16).padStart(8, '0');
}

// 静态 + 动态两层：静态层命中缓存时只复制缓存再画家具，拖动家具后重建很快。
// cache 是调用方持有的 {key, vox}；staticOnly 只要静态层（拖动期间保留墙角的接触阴影）。
// 返回 {vox, triangles, staticHit, missing}。
export function* buildField(job, cache = null){
  const {dims, lo, inv, geoms, items, staticOnly = false} = job;
  const size = dims[0]*dims[1]*dims[2];
  const stats = {triangles:0, missing:[]};
  const fixed = items.filter(item => item.layer !== 'dynamic'), moving = staticOnly ? [] : items.filter(item => item.layer === 'dynamic');
  const key = staticKey(fixed, dims, lo, inv);
  let vox, staticHit = false;
  if (cache && cache.key === key && cache.vox?.length === size){
    vox = cache.vox.slice();
    staticHit = true;
  } else {
    vox = new Uint8Array(size);
    yield* voxelizeSteps({dims, lo, inv, geoms, items:fixed}, vox, stats);
    if (stats.missing.length) return {vox:null, triangles:stats.triangles, staticHit, missing:stats.missing};
    if (cache){ cache.key = key; cache.vox = vox.slice(); }
  }
  yield* voxelizeSteps({dims, lo, inv, geoms, items:moving}, vox, stats);
  if (stats.missing.length) return {vox:null, triangles:stats.triangles, staticHit, missing:stats.missing};
  return {vox, triangles:stats.triangles, staticHit, missing:[]};
}

// 同步跑完一个生成器（测试与 Worker 用不着让出时）。
export function runSync(steps){
  for (;;){
    const next = steps.next();
    if (next.done) return next.value;
  }
}
