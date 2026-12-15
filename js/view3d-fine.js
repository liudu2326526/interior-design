// Fine preview lighting (spec §4.2): window portal fill and voxel contact shadows.
// Display only: it reads the built scene and never touches the design state.
// 体素化在 view3d-fine-worker.js 后台线程里完成；file:、无 Worker 或 Worker 未就绪时回到主线程分片计算。
import {buildField} from './view3d-voxel.js?v=1';
import {createScenery} from './view3d-scenery.js?v=1';

const MAX_PORTALS = 4;
// 夜间灯光反弹（示意）：每个有灯房间一份均匀暖色间接光，固定 12 个房间位，数组长度不变不触发重编译。
const MAX_BOUNCE_ROOMS = 12;
const DENSITY = 40, LOW_DENSITY = 20;                 // voxel cells per metre
const CAP = {room:12e6, building:8e6}, LOW_CAP = {room:3e6, building:2e6};
const MIN_3D_TEXTURE = 128;
const SLICE_MS = 12, REBUILD_MS = 250, SCOPE_MS = 60;
const WORKER_READY_MS = 5000;                         // 软件渲染且负载高时模块 Worker 启动较慢
// 按房间标定（只影响显示）：参考值取自 125-C 客厅，使它的观感与标定前一致。
const G_REF = .19, DEPTH_REF = 2;                     // 窗地比、进深/层高（客厅实测 .19、5.6 m / 2.8 m）
const SKY = [.86, .92, 1], NEIGHBOUR = [1, .95, .88];
// 夜间外窗的微弱深蓝天光（绝对值，约为白天补光的 2–4%）。
const NIGHT_SKY = [.05, .08, .2];
// Weights relative to an outdoor window: glazed balcony doors and doors to the next room let in less.
const WEIGHT = {window:1, glazedDoor:.9, borrowed:.8, door:.22};
// Sky fill strength, calibrated on 125-C between 8:00 and 17:00; the orbit view gets a gentler share.
const FILL = 8, ORBIT_FILL = .6;
// Share of the even ambient kept inside a daylit room when seen from inside.
const ROOM_AMBIENT = .45;

const VERTEX_MAIN = `#include <project_vertex>
{
  vec4 fineLocal = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
  fineLocal = batchingMatrix * fineLocal;
  #endif
  #ifdef USE_INSTANCING
  fineLocal = instanceMatrix * fineLocal;
  #endif
  fineWorld = ( modelMatrix * fineLocal ).xyz;
}`;

// Cone-traced occlusion follows the prototype (volume.js): each sample reads a mip level whose cell
// roughly matches its distance along the normal, and mip occupancy × 2^lod approximates occluder depth.
const AO_HEAD = `
uniform highp sampler3D fineVox;
uniform vec3 fineLo;
uniform vec3 fineSpan;
uniform vec3 fineFade;
uniform float fineCell;
uniform float fineAOStrength;
float fineOccupancy( vec3 p, float r ) {
  vec3 q = ( p - fineLo ) / fineSpan;
  if ( any( lessThan( q, vec3( 0.0 ) ) ) || any( greaterThan( q, vec3( 1.0 ) ) ) ) return 0.0;
  float lod = max( 0.0, log2( r / fineCell ) - 0.2 );
  return textureLod( fineVox, q, lod ).r * exp2( lod );
}
float fineOcclusion( vec3 P, vec3 N ) {
  vec3 q = ( P - fineLo ) / fineSpan;
  vec3 edge = smoothstep( vec3( 0.0 ), fineFade, q ) * smoothstep( vec3( 0.0 ), fineFade, 1.0 - q );
  float weight = fineAOStrength * edge.x * edge.y * edge.z;
  if ( weight <= 0.0 ) return 1.0;
  float s = max( 1.0, fineCell / 0.025 );
  vec4 near = vec4( fineOccupancy( P + N * ( 0.054 * s ), 0.054 * s ), fineOccupancy( P + N * ( 0.102 * s ), 0.102 * s ),
    fineOccupancy( P + N * ( 0.195 * s ), 0.195 * s ), fineOccupancy( P + N * ( 0.388 * s ), 0.388 * s ) );
  float far = fineOccupancy( P + N * ( 0.736 * s ), 0.736 * s );
  float depth = dot( min( vec4( 1.3 ), max( vec4( 0.0 ), near - 0.019 ) ), vec4( 0.56, 0.43, 0.47, 0.44 ) ) + 0.32 * min( far, 1.24 );
  return mix( 1.0, 0.12 + 0.88 * exp( -depth * 0.47 ), weight );
}`;

// Each portal is a window-sized sky patch. Its light is gated to the room it opens into
// (xz box and floor-to-ceiling band) so it never leaks through walls into other rooms.
const FILL_HEAD = `
varying vec3 fineWorld;
uniform vec4 finePortalA[ ${MAX_PORTALS} ];
uniform vec4 finePortalN[ ${MAX_PORTALS} ];
uniform vec4 finePortalBox[ ${MAX_PORTALS} ];
uniform vec3 finePortalColor[ ${MAX_PORTALS} ];
// 每个窗洞所在房间保留的均匀环境光比例（按房间标定）；房间外为 1。
uniform float finePortalAmbient[ ${MAX_PORTALS} ];
float fineAmbientHere;
// 房间盒子 xz（x0, z0, x1, z1）；rgb 为灯光反弹辐照度（线性），a 为地面高度；fineRoomTop 为吊顶高度。
uniform vec4 fineRoomBox[ ${MAX_BOUNCE_ROOMS} ];
uniform vec4 fineRoomLight[ ${MAX_BOUNCE_ROOMS} ];
uniform float fineRoomTop[ ${MAX_BOUNCE_ROOMS} ];
// 只在房间盒子内（墙内表面外 2 cm 内渐变），相邻房间的墙背面不会被照到；盒子重叠处取较大值，不重复累加。
vec3 fineRoomBounce( vec3 P ) {
  vec3 sum = vec3( 0.0 );
  for ( int i = 0; i < ${MAX_BOUNCE_ROOMS}; i ++ ) {
    vec4 c = fineRoomLight[ i ];
    if ( c.r + c.g + c.b <= 0.0 ) continue;
    vec4 b = fineRoomBox[ i ];
    float m = smoothstep( b.x - 0.05, b.x + 0.02, P.x ) * smoothstep( - b.z - 0.05, - b.z + 0.02, - P.x )
      * smoothstep( b.y - 0.05, b.y + 0.02, P.z ) * smoothstep( - b.w - 0.05, - b.w + 0.02, - P.z )
      * step( c.a, P.y ) * step( P.y, fineRoomTop[ i ] );
    sum = max( sum, c.rgb * m );
  }
  return sum;
}
// rgb: sky irradiance through the portals; a: how much of the point lies in a lit room.
vec4 fineWindowFill( vec3 P, vec3 N ) {
  vec3 sum = vec3( 0.0 );
  float inside = 0.0;
  fineAmbientHere = 1.0;
  for ( int i = 0; i < ${MAX_PORTALS}; i ++ ) {
    vec3 color = finePortalColor[ i ];
    if ( color.r + color.g + color.b <= 0.0 ) continue;
    vec4 box = finePortalBox[ i ];
    vec4 nf = finePortalN[ i ];
    float room = smoothstep( box.x - 0.15, box.x + 0.05, P.x ) * smoothstep( - box.z - 0.15, - box.z + 0.05, - P.x )
      * smoothstep( box.y - 0.15, box.y + 0.05, P.z ) * smoothstep( - box.w - 0.15, - box.w + 0.05, - P.z )
      * step( nf.z, P.y ) * step( P.y, nf.w );
    if ( room <= 0.0 ) continue;
    inside = max( inside, room );
    fineAmbientHere = min( fineAmbientHere, mix( 1.0, finePortalAmbient[ i ], room ) );
    vec3 D = finePortalA[ i ].xyz - P;
    float area = finePortalA[ i ].w;
    float d2 = max( dot( D, D ), 1e-4 );
    vec3 L = D * inversesqrt( d2 );
    float depth = - dot( D, vec3( nf.x, 0.0, nf.y ) );
    // Half a metre of slack stands in for the window's own extent, so walls beside it still catch grazing light.
    float toward = clamp( ( depth + 0.5 ) * inversesqrt( d2 + 0.25 ), 0.0, 1.0 );
    float facing = 0.3 + 0.7 * max( dot( N, L ), 0.0 );
    float spill = 2.0 * area * toward * facing / ( area + 3.14159 * d2 );
    // Light bounced off a sunlit floor reaches the ceiling and the undersides of furniture, and light
    // returned by the opposite wall keeps the window wall from reading as a dark band.
    float bounce = ( 0.25 + 0.35 * max( - N.y, 0.0 ) + 0.3 * max( dot( N, vec3( nf.x, 0.0, nf.y ) ), 0.0 ) ) * area / ( area + 4.0 );
    sum += color * room * ( smoothstep( - 0.05, 0.3, depth ) * spill + bounce );
  }
  return vec4( sum, inside );
}`;

const FRAGMENT_MAIN = `#include <aomap_fragment>
{
  float fineAO = 1.0;
  #ifdef FINE_AO
  fineAO = fineOcclusion( fineWorld, normalize( inverseTransformDirection( nonPerturbedNormal, viewMatrix ) ) );
  #endif
  vec4 fineFill = fineWindowFill( fineWorld, normalize( inverseTransformDirection( normal, viewMatrix ) ) );
  // Inside a daylit room the even ambient gives way to light that falls off away from the windows.
  // 夜里亮灯房间加一份均匀暖色反弹（同样受接触阴影衰减），背光面不再只剩月光蓝。
  reflectedLight.indirectDiffuse = ( reflectedLight.indirectDiffuse * fineAmbientHere
    + ( fineFill.rgb + fineRoomBounce( fineWorld ) ) * BRDF_Lambert( material.diffuseColor ) ) * fineAO;
  // 环境反射与漫射一样随室内环境光和接触阴影衰减，否则布面在室内蒙上一层乳白光泽。
  reflectedLight.indirectSpecular *= ( 0.2 + 0.8 * fineAO ) * fineAmbientHere;
  #ifdef USE_SHEEN
  sheenSpecularIndirect *= fineAO * fineAmbientHere;
  #endif
  reflectedLight.directDiffuse *= 0.72 + 0.28 * fineAO;
}`;

const clamp01 = t => Math.max(0, Math.min(1, t));
const round = (v, k = 100) => Math.round(v*k)/k;

function inPoly(x, y, poly){
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi)*(y - yi)/(yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// One uniform set for the page. three.js keeps compiled programs per material and reuses a program's
// uniforms when the cache key repeats, so programs built in an earlier fine session, or while x-ray made a
// material transparent, must still point at the live values.
let uniforms = null;
function sharedUniforms(THREE){
  const vectors = Type => Array.from({length:MAX_PORTALS}, () => new Type());
  return uniforms ??= {
    fineVox:{value:null}, fineLo:{value:new THREE.Vector3()}, fineSpan:{value:new THREE.Vector3(1, 1, 1)},
    fineFade:{value:new THREE.Vector3(.1, .1, .1)}, fineCell:{value:.025}, fineAOStrength:{value:0},
    finePortalA:{value:vectors(THREE.Vector4)}, finePortalN:{value:vectors(THREE.Vector4)},
    finePortalBox:{value:vectors(THREE.Vector4)}, finePortalColor:{value:vectors(THREE.Vector3)}, fineAmbient:{value:1},
    finePortalAmbient:{value:Array(MAX_PORTALS).fill(1)},
    fineRoomBox:{value:Array.from({length:MAX_BOUNCE_ROOMS}, () => new THREE.Vector4())},
    fineRoomLight:{value:Array.from({length:MAX_BOUNCE_ROOMS}, () => new THREE.Vector4())},
    fineRoomTop:{value:Array(MAX_BOUNCE_ROOMS).fill(0)},
  };
}

function rendererName(gl){
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  } catch { return ''; }
}

const nextFrame = () => new Promise(resolve => document.hidden ? setTimeout(resolve, 16) : requestAnimationFrame(() => resolve()));

export function createFine(ctx){
  const {THREE, renderer, scene, camera} = ctx;
  const App = globalThis.App;
  const tr = (zh, en) => App?.core?.tr ? App.core.tr(zh, en) : zh;
  const gl = renderer.getContext();
  const webgl2 = renderer.capabilities.isWebGL2;
  const max3d = webgl2 ? gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) : 0;
  const lowEnd = /swiftshader|llvmpipe|software|basic render/i.test(rendererName(gl)) || Boolean(App?.core?.COARSE);
  const aoSkipped = !webgl2 ? tr('浏览器仅支持 WebGL1', 'the browser only supports WebGL1')
    : max3d < MIN_3D_TEXTURE ? tr('显卡三维纹理尺寸不足', 'the GPU 3D texture size is too small') : null;
  const fragmentHead = (aoSkipped ? '' : '#define FINE_AO\n' + AO_HEAD) + FILL_HEAD;

  const voxelTexture = (data, [W, H, D]) => {
    const texture = new THREE.Data3DTexture(data, W, H, D);
    Object.assign(texture, {format:THREE.RedFormat, type:THREE.UnsignedByteType, generateMipmaps:true,
      minFilter:THREE.LinearMipmapLinearFilter, magFilter:THREE.LinearFilter, unpackAlignment:1, needsUpdate:true});
    return texture;
  };
  const placeholder = voxelTexture(new Uint8Array(1), [1, 1, 1]);
  const U = sharedUniforms(THREE);
  const nightSky = new THREE.Vector3(...NIGHT_SKY);
  U.fineVox.value = placeholder;
  U.fineAOStrength.value = 0;
  U.fineAmbient.value = 1;
  U.finePortalAmbient.value.fill(1);
  U.finePortalColor.value.forEach(color => color.set(0, 0, 0));
  U.fineRoomLight.value.forEach(light => light.set(0, 0, 0, 0));

  let live = {fine:true, night:false, hour:10, mode:'orbit', roomId:null};
  let disposed = false, dragging = false, stale = false, dragField = false;
  let candidates = [], portals = [], anchor = null, calibration = new Map();
  let gen = 0, timer = 0, running = 0, targetKey = null, builtKey = null, lastStatus = '';
  const patched = new Map();
  // engine：worker 或 main；fallback 记录未用 Worker 的原因；ms 为体素化耗时，mainMs 为主线程收集与上传耗时。
  const ao = {state:aoSkipped ? 'skipped' : 'off', reason:aoSkipped, dims:null, bytes:0, ms:0, mainMs:0, scope:null,
    cell:null, meshes:0, triangles:0, builds:0, lowEnd, engine:null, worker:false, fallback:null, staticHit:false};
  const scenery = createScenery(ctx);

  /* ---------- material patch ---------- */
  function inject(shader){
    const {vertexShader:vertex, fragmentShader:fragment} = shader;
    if (![vertex.includes('#include <common>'), vertex.includes('#include <project_vertex>'),
      fragment.includes('#include <common>'), fragment.includes('#include <aomap_fragment>')].every(Boolean)) return;
    shader.vertexShader = vertex.replace('#include <common>', '#include <common>\nvarying vec3 fineWorld;').replace('#include <project_vertex>', VERTEX_MAIN);
    shader.fragmentShader = fragment.replace('#include <common>', '#include <common>\n' + fragmentHead).replace('#include <aomap_fragment>', FRAGMENT_MAIN);
  }

  const eligible = m => m?.isMeshStandardMaterial && m !== ctx.glassMat && !m.userData.lampGlow &&
    !(m.emissive && m.emissive.getHex() !== 0 && m.emissiveIntensity > 0);

  // Wraps any existing hooks; x-ray makes materials transparent at runtime, and those compile without the patch.
  function patch(m){
    const own = {onBeforeCompile:Object.hasOwn(m, 'onBeforeCompile') ? m.onBeforeCompile : null,
      customProgramCacheKey:Object.hasOwn(m, 'customProgramCacheKey') ? m.customProgramCacheKey : null};
    const before = m.onBeforeCompile;
    const baseKey = own.customProgramCacheKey ? () => own.customProgramCacheKey.call(m) : () => before.toString();
    m.onBeforeCompile = function(shader, target){
      before.call(this, shader, target);
      // Every build carries the uniforms: a cached opaque program may later run with this build's set.
      Object.assign(shader.uniforms, U);
      if (!this.transparent) inject(shader);
    };
    m.customProgramCacheKey = () => baseKey() + (m.transparent ? '|fine-t' : '|fine-light-3');
    patched.set(m, own);
    m.needsUpdate = true;
  }

  function restore(m){
    const own = patched.get(m);
    for (const key of ['onBeforeCompile', 'customProgramCacheKey']){
      if (own[key]) m[key] = own[key];
      else delete m[key];
    }
    patched.delete(m);
    m.needsUpdate = true;
  }

  function patchMaterials(){
    const seen = new Set();
    scene.traverse(object => {
      if (!object.isMesh) return;
      for (const m of Array.isArray(object.material) ? object.material : [object.material]){
        if (seen.has(m) || !eligible(m)) continue;
        seen.add(m);
        if (!patched.has(m)) patch(m);
      }
    });
    for (const m of [...patched.keys()]) if (!seen.has(m)) restore(m);
  }

  /* ---------- window portals ---------- */
  const ceilingHeight = id => ctx.ceilingG.children.find(group => group.userData.room === id)?.userData.height ?? 2.8;

  function floorLevel(id){
    const box = new THREE.Box3();
    for (const group of [ctx.archFloor, ctx.archUp]){
      const floor = group.children.find(mesh => mesh.isMesh && mesh.userData.room === id);
      if (floor){
        if (!floor.geometry.boundingBox) floor.geometry.computeBoundingBox();
        return box.copy(floor.geometry.boundingBox).applyMatrix4(floor.matrixWorld).max.y;
      }
    }
    return 0;
  }

  // Candidate portals for every interior room of the active floor, from the glazing and door leaves actually built.
  function findPortals(){
    const rooms = App?.store?.ROOMS ?? [], heights = App?.windowHeight;
    if (!rooms.length) return [];
    const outdoors = room => Boolean(heights?.outdoors?.(room)), bay = room => Boolean(heights?.isBay?.(room));
    const interior = rooms.filter(room => !outdoors(room) && !bay(room));
    const origin = ctx.PC(), boxes = new Map(interior.map(room => [room.id, ctx.roomClipBox(room.id)]));
    const roomAt = (x, z) => {
      const hit = rooms.find(room => inPoly(origin.x + x*1000, origin.y + z*1000, room.poly));
      if (!hit || !bay(hit)) return hit ?? null;
      // A bay belongs to the room whose interior box takes it in.
      return interior.find(room => {
        const b = boxes.get(room.id);
        return b && x >= b.X0 - .05 && x <= b.X1 + .05 && z >= b.Z0 - .05 && z <= b.Z1 + .05;
      }) ?? hit;
    };
    const levels = new Map();
    const level = id => {
      if (!levels.has(id)) levels.set(id, floorLevel(id));
      return levels.get(id);
    };
    const out = [];
    const add = (room, portal) => {
      const b = boxes.get(room.id);
      if (!b || portal.weight <= 0) return;
      const floor = level(room.id);
      // 窗帘按开合度遮挡该窗洞的补光（纱帘、布帘系数见 furniture-height.js drapeCover）。
      const cover = portal.windowId && ctx.windowCover ? ctx.windowCover(portal.windowId) : 1;
      out.push({...portal, weight:portal.weight*cover, ...(cover < 1 ? {cover} : {}), roomId:room.id, center:portal.center.clone(),
        box:[b.X0 - .1, b.Z0 - .1, b.X1 + .1, b.Z1 + .1], floor:floor - .05, ceiling:floor + ceilingHeight(room.id) + .1});
    };
    // Classify both sides of a planar opening; light enters the interior side.
    const opening = (kind, center, axis, width, height, glazed, weight, windowId = null) => {
      const probe = s => roomAt(center.x + axis[0]*s*.4, center.z + axis[1]*s*.4);
      const sides = [probe(1), probe(-1)];
      sides.forEach((room, i) => {
        if (!room || !interior.includes(room)) return;
        const other = sides[1 - i];
        if (other === room) return;
        const open = !other || outdoors(other);
        if (open && !glazed && kind === 'door') return;   // entrance doors face a corridor, not daylight
        const sign = i ? -1 : 1;
        add(room, {kind, windowId, exterior:open && glazed, glazed, through:other?.id, center, normal:[axis[0]*sign, axis[1]*sign], width, height, weight});
      });
    };

    ctx.archUp.updateMatrixWorld(true);
    const glass = new Map(), doors = new Set(), box = new THREE.Box3();
    ctx.archUp.traverse(object => {
      if (!object.isMesh) return;
      if (object.userData.door) doors.add(object.userData.door);
      else if (object.material === ctx.glassMat && object.userData.windowId){
        if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
        box.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld);
        const merged = glass.get(object.userData.windowId);
        if (merged) merged.union(box); else glass.set(object.userData.windowId, box.clone());
      }
    });
    const size = new THREE.Vector3(), center = new THREE.Vector3();
    for (const [windowId, bounds] of glass){
      bounds.getSize(size); bounds.getCenter(center);
      if (size.y < .2) continue;
      if (Math.min(size.x, size.z) < .12){
        opening('window', center, size.x < size.z ? [1, 0] : [0, 1], Math.max(size.x, size.z), size.y, true, WEIGHT.window, windowId);
        continue;
      }
      // Curved glazing: light comes in towards the middle of the room it bounds.
      const room = roomAt(center.x, center.z), b = room && boxes.get(room.id);
      if (!b) continue;
      const dx = (b.X0 + b.X1)/2 - center.x, dz = (b.Z0 + b.Z1)/2 - center.z, length = Math.hypot(dx, dz) || 1;
      add(room, {kind:'window', windowId, exterior:true, glazed:true, center, normal:[dx/length, dz/length], width:Math.max(size.x, size.z), height:size.y, weight:WEIGHT.window});
    }
    for (const door of doors){
      const {horizontal, start, end, across, height, base} = door.opening ?? {};
      if (!Number.isFinite(start) || height < .3) continue;
      const along = (start + end)/2, glazed = String(door.key).startsWith('slide-');
      center.set(horizontal ? along : across, base + height/2, horizontal ? across : along);
      // A closed swing leaf blocks the light; a glazed slide still lets it through.
      const weight = glazed ? WEIGHT.glazedDoor : clamp01(door.progress);
      // 推拉门的补光同样受所挂窗帘遮挡：门键 slide-N 对应窗帘的 windowId slideN。
      const slideId = glazed ? 'slide' + String(door.key).slice(6) : null;
      opening('door', center, horizontal ? [0, 1] : [1, 0], end - start, height, glazed, weight, slideId);
    }
    // Glass into a sunlit neighbour such as an enclosed balcony borrows its daylight; other openings pass only a little.
    const daylit = new Set(out.filter(p => p.exterior).map(p => p.roomId));
    for (const p of out){
      if (p.exterior) continue;
      p.exterior = p.glazed && daylit.has(p.through);
      p.borrowed = p.exterior;
      p.weight *= p.exterior ? WEIGHT.borrowed : WEIGHT.door;
    }
    calibration = calibrate(out, interior);
    for (const p of out) Object.assign(p, calibration.get(p.roomId) ?? {gain:1, ambient:ROOM_AMBIENT});
    return out;
  }

  // 按房间标定（只影响显示，不进方案）：窗地比越大补光越弱、进深越大补光越强，环境光随窗地比微调，
  // 让阳台卧室不过曝、深客厅后部不发黑。参考值取自 125-C 客厅（增益约为 1）。
  function calibrate(list, interior){
    const out = new Map();
    for (const room of interior){
      const own = list.filter(p => p.roomId === room.id && p.exterior);
      if (!own.length) continue;
      const poly = room.poly ?? [];
      let area = 0;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) area += (poly[j][0] + poly[i][0])*(poly[j][1] - poly[i][1]);
      const floorArea = Math.abs(area)/2e6;
      if (!(floorArea > .5)) continue;
      // 按未挂窗帘时的采光标定，窗帘的遮挡才不会被增益抵消。
      const glazing = own.reduce((sum, p) => sum + p.weight/(p.cover ?? 1)*p.width*p.height, 0)/floorArea;
      // 进深：主外窗中心沿入射方向到房间对边的距离。
      const main = [...own].sort((a, b) => Number(Boolean(a.borrowed)) - Number(Boolean(b.borrowed)) ||
        b.weight*b.width*b.height - a.weight*a.width*a.height)[0];
      const b = ctx.roomClipBox(room.id), h = ceilingHeight(room.id);
      const [nx, nz] = main.normal;
      const depth = b ? Math.max(.5, (nx > 0 ? b.X1 - main.center.x : nx < 0 ? main.center.x - b.X0 : 0)*Math.abs(nx) +
        (nz > 0 ? b.Z1 - main.center.z : nz < 0 ? main.center.z - b.Z0 : 0)*Math.abs(nz)) : 4;
      const ratio = depth/Math.max(2, h);
      const gain = Math.min(1.45, Math.max(.7, Math.sqrt(G_REF/Math.max(glazing, .02)))) *
        Math.min(1.15, Math.max(.9, 1 + .15*(ratio - DEPTH_REF)/DEPTH_REF));
      const ambient = Math.min(.6, Math.max(.35, ROOM_AMBIENT*Math.pow(G_REF/Math.max(glazing, .02), .15)));
      out.set(room.id, {roomId:room.id, floorArea, glazing, depth, gain, ambient});
    }
    return out;
  }

  /* ---------- 夜间灯光反弹（按房间） ---------- */
  // view3d.js 给出每个有灯房间的反弹辐照度（线性 RGB，已按优先级排序）；这里补上房间盒子与地面、吊顶高度。
  let bounceRooms = [], bounceInput = [];
  const roomBands = new Map();
  function roomBand(id){
    if (!roomBands.has(id)){
      const b = ctx.roomClipBox(id), floor = floorLevel(id);
      roomBands.set(id, b ? {box:[b.X0, b.Z0, b.X1, b.Z1], floor:floor - .05, top:floor + ceilingHeight(id) + .1} : null);
    }
    return roomBands.get(id);
  }
  function writeBounce(){
    bounceRooms = [];
    for (const item of bounceInput){
      if (bounceRooms.length >= MAX_BOUNCE_ROOMS) break;
      const band = item?.roomId && roomBand(item.roomId);
      const [r, g, b] = item?.rgb ?? [];
      if (!band || !(r + g + b > 0)) continue;
      const i = bounceRooms.length;
      U.fineRoomBox.value[i].set(...band.box);
      U.fineRoomLight.value[i].set(r, g, b, band.floor);
      U.fineRoomTop.value[i] = band.top;
      bounceRooms.push({roomId:item.roomId, rgb:[r, g, b].map(v => round(v, 1000))});
    }
    for (let i = bounceRooms.length; i < MAX_BOUNCE_ROOMS; i++) U.fineRoomLight.value[i].set(0, 0, 0, 0);
    ctx.invalidate();
  }

  function anchorPoint(){
    const position = camera.position;
    if (live.mode === 'walk') return position.clone();
    const direction = camera.getWorldDirection(new THREE.Vector3());
    if (direction.y > -.05) return position.clone();
    return position.clone().addScaledVector(direction, -position.y/direction.y);
  }

  function selectPortals(){
    let list;
    if (live.roomId){
      list = candidates.filter(p => p.roomId === live.roomId)
        .sort((a, b) => Number(b.exterior) - Number(a.exterior) || b.weight*b.width*b.height - a.weight*a.width*a.height);
    } else {
      anchor = anchorPoint();
      const origin = ctx.PC(), x = origin.x + anchor.x*1000, y = origin.y + anchor.z*1000;
      const here = (App?.store?.ROOMS ?? []).find(room => inPoly(x, y, room.poly))?.id;
      const score = p => (p.roomId === here ? 0 : 100) + (p.exterior ? 0 : 50) + p.center.distanceTo(anchor);
      list = candidates.filter(p => p.exterior || p.roomId === here).sort((a, b) => score(a) - score(b));
    }
    portals = list.slice(0, MAX_PORTALS);
    writePortals();
  }

  function writePortals(){
    const t = clamp01((live.hour - 6)/12);
    const inside = live.roomId || live.mode === 'walk';
    // night 为 0…1（黄昏渐变）：日光随之淡出，夜里外窗只留一点深蓝天光。
    const night = typeof live.night === 'number' ? clamp01(live.night) : live.night ? 1 : 0;
    const daylight = (1 - night)*(.35 + .65*Math.sin(Math.PI*t))*(inside ? FILL : FILL*ORBIT_FILL);
    const dusk = night*(inside ? 1 : ORBIT_FILL);
    U.fineAmbient.value = inside ? ROOM_AMBIENT + (1 - ROOM_AMBIENT)*night : 1;
    const {finePortalA:A, finePortalN:N, finePortalBox:B, finePortalColor:C} = U;
    for (let i = 0; i < MAX_PORTALS; i++){
      const p = portals[i];
      if (!p){ C.value[i].set(0, 0, 0); continue; }
      A.value[i].set(p.center.x, p.center.y, p.center.z, p.width*p.height);
      N.value[i].set(p.normal[0], p.normal[1], p.floor, p.ceiling);
      B.value[i].set(...p.box);
      C.value[i].fromArray(p.exterior ? SKY : NEIGHBOUR).multiplyScalar(daylight*p.weight*(p.gain ?? 1));
      if (p.exterior && dusk) C.value[i].addScaledVector(nightSky, dusk*p.weight);
      const ambient = p.ambient ?? ROOM_AMBIENT;
      U.finePortalAmbient.value[i] = inside ? ambient + (1 - ambient)*night : 1;
    }
  }

  // Outside a room view the portals follow the camera, checked cheaply as frames are drawn.
  const sceneHook = Object.hasOwn(scene, 'onBeforeRender') ? scene.onBeforeRender : null;
  const sceneBefore = scene.onBeforeRender;
  scene.onBeforeRender = function(...args){
    sceneBefore.apply(this, args);
    if (!disposed && !live.roomId && candidates.length && (!anchor || anchorPoint().distanceTo(anchor) > .75)) selectPortals();
  };

  /* ---------- voxel occlusion ---------- */
  function scopeFor(){
    const id = live.roomId, b = id && ctx.roomClipBox(id);
    if (b){
      const planes = ctx.roomView.id === id ? ctx.roomView.planes : null, floor = floorLevel(id);
      const top = planes?.[5] ? planes[5].constant - .05 : floor + ceilingHeight(id);
      return {key:'room:' + id, kind:'room', lo:[b.X0 - .5, floor - .3, b.Z0 - .5], hi:[b.X1 + .5, top + .3, b.Z1 + .5]};
    }
    const {cx, cy, cz, halfWidth, halfHeight, halfDepth} = ctx.buildingBounds();
    const lo = [cx - halfWidth - .3, cy - halfHeight - .3, cz - halfDepth - .3], hi = [cx + halfWidth + .3, cy + halfHeight + .3, cz + halfDepth + .3];
    // Walking shows the ceilings that the orbit view hides, so each mode gets its own field.
    return {key:['building', live.mode, ...lo.map(v => round(v, 10)), ...hi.map(v => round(v, 10))].join(':'), kind:'building', lo, hi};
  }

  function grid(scope){
    const extent = scope.hi.map((h, i) => h - scope.lo[i]);
    const cap = (lowEnd ? LOW_CAP : CAP)[scope.kind];
    const cell = Math.max(1/(lowEnd ? LOW_DENSITY : DENSITY), Math.cbrt(extent[0]*extent[1]*extent[2]/cap), ...extent.map(e => e/max3d));
    return {cell, dims:extent.map(e => Math.max(2, Math.ceil(e/cell)))};
  }

  // Alpha-tested cards such as plant leaves would occlude as solid sheets, so they are left out.
  // 窗帘、挂画等薄软装标 userData.fineNoAO，不参与接触阴影体素化，避免在窗前形成实心墙。
  const occluder = mesh => !mesh.userData.walkOnly && !mesh.userData.fineNoAO && mesh !== ctx.ground && mesh.geometry?.attributes?.position &&
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material])
      .some(m => m && m.visible !== false && !m.transparent && !m.isShaderMaterial && !(m.alphaTest > 0));

  // Visible opaque meshes in scope; room views also drop meshes entirely outside the clipping box.
  // 家具（furnG 之下）记为 dynamic，其余为 static：拖动家具时只重画家具层，墙角的接触阴影保留。
  function collect(scope){
    scene.updateMatrixWorld();
    const study = new THREE.Box3(new THREE.Vector3(...scope.lo), new THREE.Vector3(...scope.hi));
    const planes = scope.kind === 'room' && Array.isArray(renderer.clippingPlanes) ? renderer.clippingPlanes : [];
    const box = new THREE.Box3(), corner = new THREE.Vector3(), instance = new THREE.Matrix4(), out = [];
    let bounds = null;
    const keep = matrix => {
      box.copy(bounds).applyMatrix4(matrix);
      if (!study.intersectsBox(box)) return false;
      return planes.every(({normal:n, constant}) => corner.set(n.x > 0 ? box.max.x : box.min.x,
        n.y > 0 ? box.max.y : box.min.y, n.z > 0 ? box.max.z : box.min.z).dot(n) + constant >= 0);
    };
    const visit = (object, dynamic) => {
      if (!object.visible || object.userData.scenery) return;
      dynamic ||= object === ctx.furnG;
      // 不在第 0 层的网格（其他楼层家具合批后的原件）不绘制，也不参与接触阴影
      if (object.isMesh && occluder(object) && object.layers.isEnabled(0)){
        const geometry = object.geometry;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        bounds = geometry.boundingBox;
        const matrices = object.isInstancedMesh
          ? Array.from({length:object.count}, (_, i) => (object.getMatrixAt(i, instance), instance.clone().premultiply(object.matrixWorld)))
          : [object.matrixWorld.clone()];
        const kept = matrices.filter(keep);
        if (kept.length) out.push({geometry, matrices:kept, layer:dynamic ? 'dynamic' : 'static'});
      }
      for (const child of object.children) visit(child, dynamic);
    };
    visit(scene, false);
    return out;
  }

  /* ---------- 体素化：Worker 优先，主线程回退 ---------- */
  const geometryId = geometry => geometry.uuid + ':' + geometry.attributes.position.version + ':' + (geometry.index ? geometry.index.version : -1);

  // getX 能读交错与量化（normalized）属性；发给 Worker 的一律复制，绝不转移场景里正在用的数组。
  function positionsOf(geometry, copy){
    const a = geometry.attributes.position;
    if (!a.isInterleavedBufferAttribute && !a.normalized && a.itemSize === 3 && a.array instanceof Float32Array)
      return copy ? a.array.slice(0, a.count*3) : a.array;                 // 连续 Float32 直接整段复制，比逐点 getX 快一个数量级
    const out = new Float32Array(a.count*3);
    for (let i = 0; i < a.count; i++){ out[i*3] = a.getX(i); out[i*3 + 1] = a.getY(i); out[i*3 + 2] = a.getZ(i); }
    return out;
  }

  function payload(meshes, copy, known){
    const geoms = [], items = [];
    for (const {geometry, matrices, layer} of meshes){
      const id = geometryId(geometry);
      if (!known.has(id)){
        known.add(id);
        const index = geometry.index ? (copy ? geometry.index.array.slice() : geometry.index.array) : null;
        geoms.push({id, positions:positionsOf(geometry, copy), index});
      }
      const m = new Float32Array(16*matrices.length);
      matrices.forEach((matrix, k) => m.set(matrix.elements, 16*k));
      items.push({id, matrices:m, layer});
    }
    return {geoms, items};
  }

  const sent = new Set();                 // Worker 已缓存的几何
  const mainCache = {key:null, vox:null};  // 主线程回退路径的静态层缓存
  let worker = null, workerReady = null, pendingJob = null;

  function workerFail(reason){
    if (!ao.fallback) ao.fallback = reason;
    ao.worker = false;
    try { worker?.terminate(); } catch {}
    worker = null;
    sent.clear();
    workerReady = Promise.resolve(false);
    if (pendingJob){ const {resolve} = pendingJob; pendingJob = null; resolve('fallback'); }
    return false;
  }

  function startWorker(){
    if (workerReady) return workerReady;
    const reason = typeof Worker !== 'function' ? 'unsupported' : location.protocol === 'file:' ? 'file' : null;
    if (reason) return workerReady = Promise.resolve(workerFail(reason));
    workerReady = new Promise(resolve => {
      let settled = false, timeout = 0;
      const settle = ok => { if (!settled){ settled = true; clearTimeout(timeout); resolve(ok); } };
      try {
        worker = new Worker(new URL('./view3d-fine-worker.js?v=2', import.meta.url), {type:'module', name:'fine-ao'});
      } catch { settle(workerFail('blocked')); return; }
      timeout = setTimeout(() => settle(workerFail('timeout')), WORKER_READY_MS);
      worker.onmessage = ({data}) => {
        if (data?.type === 'ready'){ ao.worker = true; settle(true); }
        else receive(data);
      };
      worker.onerror = event => { event?.preventDefault?.(); settle(workerFail('error')); workerFail('error'); };
      worker.onmessageerror = () => workerFail('error');
    });
    return workerReady;
  }

  // 新几何分批复制、分批发给 Worker（每批约 POST_CHUNK_BYTES），批间让出一帧：整屋首次构建不再一次性
  // 复制并序列化上百 MB 顶点而卡住主线程。中途换了任务就停下，未发出的几何不记入 sent，下次照常补发。
  const POST_CHUNK_BYTES = 4 << 20;
  let lastPostMs = 0;
  async function post(request, meshes){
    let busy = 0, slice = performance.now(), batch = [], bytes = 0;
    const items = [], queued = new Set();
    const flush = () => {
      if (!batch.length) return;
      worker.postMessage({type:'geoms', geoms:batch}, batch.flatMap(g => g.index ? [g.positions.buffer, g.index.buffer] : [g.positions.buffer]));
      for (const g of batch) sent.add(g.id);
      batch = []; bytes = 0;
    };
    for (const {geometry, matrices, layer} of meshes){
      const id = geometryId(geometry);
      if (!sent.has(id) && !queued.has(id)){
        queued.add(id);
        const index = geometry.index ? geometry.index.array.slice() : null, positions = positionsOf(geometry, true);
        batch.push({id, positions, index});
        bytes += positions.byteLength + (index?.byteLength ?? 0);
        if (bytes >= POST_CHUNK_BYTES){
          flush();
          busy += performance.now() - slice;
          await nextFrame();
          if (!worker || pendingJob?.job !== request.job) return;
          slice = performance.now();
        }
      }
      const m = new Float32Array(16*matrices.length);
      matrices.forEach((matrix, k) => m.set(matrix.elements, 16*k));
      items.push({id, matrices:m, layer});
    }
    flush();
    worker.postMessage({type:'build', ...request, geoms:[], items}, items.map(item => item.matrices.buffer));
    lastPostMs = busy + performance.now() - slice;
  }

  function receive(data){
    if (!data || !pendingJob || data.job !== pendingJob.job) return;
    if (data.type === 'done'){
      const {resolve} = pendingJob;
      pendingJob = null;
      resolve({vox:new Uint8Array(data.vox), triangles:data.triangles, staticHit:data.staticHit, ms:data.ms, engine:'worker'});
    } else if (data.type === 'missing'){
      // Worker 淘汰了部分几何：补发后重跑同一任务。
      for (const id of data.ids) sent.delete(id);
      post(pendingJob.request, pendingJob.meshes).catch(() => workerFail('error'));
    } else if (data.type === 'error'){
      workerFail('error');
    }
  }

  function viaWorker(request, meshes){
    return new Promise(resolve => {
      pendingJob?.resolve(null);
      pendingJob = {job:request.job, request, meshes, resolve};
      post(request, meshes).catch(() => workerFail('error'));
    });
  }

  function cancelJob(){
    if (pendingJob){ const {resolve} = pendingJob; pendingJob = null; resolve(null); }
    worker?.postMessage({type:'cancel'});
  }

  // Time-sliced so a large room never freezes the page; a newer job makes this one stale.
  async function viaMain(request, meshes){
    const {geoms, items} = payload(meshes, false, new Set());
    const steps = buildField({...request, geoms:new Map(geoms.map(g => [g.id, g])), items}, mainCache);
    let busy = 0, slice = performance.now();
    for (;;){
      const next = steps.next();
      if (next.done) return {...next.value, ms:busy + performance.now() - slice, engine:'main'};
      if (performance.now() - slice > SLICE_MS){
        busy += performance.now() - slice;
        await nextFrame();
        if (request.job !== gen || disposed) return null;
        slice = performance.now();
      }
    }
  }

  async function voxelize(scope, {cell, dims}, job, staticOnly = false){
    const started = performance.now(), meshes = collect(scope);
    const request = {job, dims, lo:scope.lo, inv:1/cell, staticOnly};
    const collectMs = performance.now() - started;
    let result = null, mainMs = collectMs, postMs = 0;
    if (await startWorker()){
      if (job !== gen || disposed) return null;
      lastPostMs = 0;
      result = await viaWorker(request, meshes);
      postMs = lastPostMs;                                   // 分批发送的主线程累计耗时
      mainMs += postMs;
    } else result = 'fallback';
    if (result === 'fallback'){
      if (job !== gen || disposed) return null;
      result = await viaMain(request, meshes);
    }
    if (!result?.vox) return null;
    return {...result, meshes:meshes.length, mainMs, collectMs, postMs};
  }

  function upload(scope, layout, vox){
    const previous = U.fineVox.value, span = layout.dims.map(d => d*layout.cell);
    U.fineVox.value = voxelTexture(vox, layout.dims);
    U.fineLo.value.fromArray(scope.lo);
    U.fineSpan.value.fromArray(span);
    U.fineFade.value.fromArray(span.map(s => Math.min(.5, .3/s)));
    U.fineCell.value = layout.cell;
    if (previous !== placeholder) previous.dispose();
  }

  async function build(){
    timer = 0;
    if (disposed || dragging || aoSkipped) return;
    const job = ++gen, scope = scopeFor(), layout = grid(scope);
    targetKey = scope.key;
    ao.state = 'building';
    refresh();
    running++;
    try {
      const result = await voxelize(scope, layout, job);
      if (!result || job !== gen || disposed) return;
      const uploadStart = performance.now();
      upload(scope, layout, result.vox);
      const uploadMs = performance.now() - uploadStart;
      builtKey = scope.key;
      stale = false;
      dragField = false;
      Object.assign(ao, {state:'ready', dims:layout.dims, bytes:result.vox.length, ms:round(result.ms, 10),
        mainMs:round(result.mainMs + uploadMs, 10), collectMs:round(result.collectMs ?? 0, 10), postMs:round(result.postMs ?? 0, 10),
        uploadMs:round(uploadMs, 10),
        scope:{kind:scope.kind, key:scope.key, lo:scope.lo.map(v => round(v)), hi:scope.hi.map(v => round(v))},
        cell:round(layout.cell, 1e4), meshes:result.meshes, triangles:result.triangles, builds:ao.builds + 1,
        engine:result.engine, staticHit:Boolean(result.staticHit)});
      strength();
      refresh();
      ctx.invalidate();
    } finally { running--; }
  }

  // 拖动家具期间只上传静态层（墙、地面、门窗）：家具的旧阴影立即消失，墙角的接触阴影保留。不计入 builds。
  async function buildDragField(){
    if (disposed || aoSkipped || !builtKey) return;
    const job = ++gen, scope = scopeFor(), layout = grid(scope);
    if (scope.key !== builtKey) return;
    running++;
    try {
      const result = await voxelize(scope, layout, job, true);
      if (!result || job !== gen || disposed || !dragging) return;
      upload(scope, layout, result.vox);
      dragField = true;
      strength();
      ctx.invalidate();
    } finally { running--; }
  }

  function schedule(delay){
    if (disposed || aoSkipped) return;
    gen++;
    clearTimeout(timer);
    timer = 0;
    cancelJob();
    if (!dragging) timer = setTimeout(build, delay);
  }

  // A stale field would shade furniture at its old place, so occlusion waits for the rebuild,
  // unless the static-only field (no furniture) is current.
  function strength(){
    U.fineAOStrength.value = builtKey && (dragField || (!stale && !dragging)) ? 1 : 0;
  }

  function status(){
    if (aoSkipped) return tr(`接触阴影未启用（${aoSkipped}），只显示普通阴影`, `Contact shadows are off (${aoSkipped}); regular shadows are shown`);
    if (ao.state === 'building') return tr('接触阴影计算中…', 'Computing contact shadows…');
    if (lowEnd && ao.state === 'ready') return tr('低性能显卡：接触阴影已降低精度', 'Low-power graphics: contact shadows use a coarser grid');
    return '';
  }

  // 状态条说明：可同时显示多条。
  function notes(){
    const out = [];
    const text = status();
    if (text) out.push(text);
    if (scenery.visible()) out.push(tr('窗外景色为示意，不代表实际景观', 'The view outside the windows is illustrative, not the real surroundings'));
    return out;
  }

  function refresh(){
    const next = notes().join('\n');
    if (next === lastStatus) return;
    lastStatus = next;
    ctx.refreshStatus();
  }

  const isPending = () => !disposed && !aoSkipped && (Boolean(timer) || running > 0);

  function updateScenery(){
    scenery.update({fine:live.fine !== false, portals:candidates, roomId:live.roomId, mode:live.mode, hour:live.hour, night:live.night});
  }

  return {
    apply(state){
      if (disposed) return;
      live = {...state};
      patchMaterials();
      if (!candidates.length) candidates = findPortals();
      selectPortals();
      updateScenery();
      const {key} = scopeFor();
      if (key !== targetKey){
        targetKey = key;
        schedule(builtKey ? SCOPE_MS : 0);
      }
      strength();
      refresh();
    },
    invalidateGeometry(){
      if (disposed) return;
      patchMaterials();
      roomBands.clear();
      writeBounce();
      candidates = findPortals();
      selectPortals();
      updateScenery();
      schedule(REBUILD_MS);
      refresh();
    },
    setDragging(on){
      if (disposed || dragging === Boolean(on)) return;
      dragging = Boolean(on);
      if (dragging){
        stale = true; gen++; clearTimeout(timer); timer = 0; cancelJob();
        buildDragField();
      } else schedule(REBUILD_MS);
      strength();
      ctx.invalidate();
    },
    // 有重建计时器或体素化任务未完成时为 true；导出视频等可等它变为 false。
    pending:isPending,
    // 夜景或黄昏渐变（0…1），供灯光模块直接调用。
    // 夜间每个有灯房间的灯光反弹：[{roomId, rgb:[r,g,b]}]（线性辐照度，按优先级排序，最多 12 个房间）。
    setRoomBounce(list){
      if (disposed) return;
      bounceInput = Array.isArray(list) ? list : [];
      writeBounce();
    },
    setNight(value){
      if (disposed) return;
      scenery.setNight(value);
      refresh();
    },
    dispose(){
      if (disposed) return;
      disposed = true;
      gen++;
      clearTimeout(timer);
      timer = 0;
      if (pendingJob){ const {resolve} = pendingJob; pendingJob = null; resolve(null); }
      try { worker?.terminate(); } catch {}
      worker = null;
      sent.clear();
      mainCache.vox = null;
      scenery.dispose();
      for (const m of [...patched.keys()]) restore(m);
      if (sceneHook) scene.onBeforeRender = sceneHook;
      else delete scene.onBeforeRender;
      if (U.fineVox.value !== placeholder) U.fineVox.value.dispose();
      placeholder.dispose();
      U.fineAOStrength.value = 0;
      U.finePortalColor.value.forEach(color => color.set(0, 0, 0));
      U.finePortalAmbient.value.fill(1);
      U.fineRoomLight.value.forEach(light => light.set(0, 0, 0, 0));
      ctx.invalidate();
    },
    diagnostics(){
      return {
        status:status(),
        notes:notes(),
        pending:isPending(),
        ao:{...ao, scope:ao.scope && {...ao.scope}, dims:ao.dims && [...ao.dims], strength:U.fineAOStrength.value, dragField},
        portals:portals.map(p => ({roomId:p.roomId, windowId:p.windowId ?? null, kind:p.kind, exterior:p.exterior, estimated:true,
          position:p.center.toArray().map(v => round(v)), normal:[round(p.normal[0]), 0, round(p.normal[1])],
          width:round(p.width), height:round(p.height), weight:round(p.weight), gain:round(p.gain ?? 1),
          ...(p.cover !== undefined ? {cover:round(p.cover)} : {})})),
        calibration:[...calibration.values()].map(c => ({roomId:c.roomId, floorArea:round(c.floorArea, 10), glazing:round(c.glazing, 1000),
          depth:round(c.depth), gain:round(c.gain), ambient:round(c.ambient), estimated:true})),
        scenery:scenery.diagnostics(),
        bounce:bounceRooms.map(b => ({...b, rgb:[...b.rgb], estimated:true})),
        patchedMaterials:patched.size,
      };
    },
  };
}
