/* Three.js 家具模型与几何构建。
 * 依赖 App.geom。
 */
(() => {
  'use strict';
  const App = globalThis.App;
  App.view3dModels.create = ({THREE, RoundedBoxGeometry, wx, wz, M, mat, rng, materials}) => {

    /* ======================= 几何小工具（y = 底面高度） ======================= */
    const asMat = m => typeof m === 'string' ? mat(m) : m;
    const sh = o => { o.castShadow = !o.material.userData?.lampGlow; o.receiveShadow = true; return o; };
    const mesh = (geo, m) => sh(new THREE.Mesh(geo, asMat(m)));
    const rot = (o, x = 0, y = 0, z = 0) => { o.rotation.set(x, y, z); return o; };
    function box(w, h, d, m, x = 0, y = 0, z = 0){
      const o = mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y + h/2, z); return o;
    }
    // 同尺寸的圆角盒、软包靠垫共用一份几何：大户型里成批的同款家具重建、切换精细预览时不再逐件生成，
    // 精细预览的接触阴影也只需向 Worker 发一份。缓存中的几何带 userData.cachedShape，清场时不释放；
    // 超出上限时最旧的一份移出缓存并释放显存（仍在用的网格下次绘制时自动重新上传）。
    const SHAPE_CACHE_MAX = 1500, shapeCache = new Map();
    const shapeKey = values => values.map(v => typeof v === 'number' ? v.toFixed(5) : v).join(',');
    function cachedShape(key, make){
      let geo = shapeCache.get(key);
      if (geo){ shapeCache.delete(key); shapeCache.set(key, geo); return geo; }
      geo = make();
      geo.userData.cachedShape = true;
      shapeCache.set(key, geo);
      if (shapeCache.size > SHAPE_CACHE_MAX){
        const [oldest, old] = shapeCache.entries().next().value;
        shapeCache.delete(oldest);
        old.userData.cachedShape = false;
        old.dispose();
      }
      return geo;
    }
    function rbox(w, h, d, m, x = 0, y = 0, z = 0, r = .04){
      const radius = Math.min(r, w/2-.001, h/2-.001, d/2-.001);
      const geo = cachedShape(shapeKey(['rbox', w, h, d, radius]), () => new RoundedBoxGeometry(w, h, d, 3, radius));
      const o = mesh(geo, m); o.position.set(x, y + h/2, z); return o;
    }
    function cyl(rt, rb, h, m, x = 0, y = 0, z = 0, seg = 28){
      const o = mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); o.position.set(x, y + h/2, z); return o;
    }
    // 旋转体：pts = [[半径, 高度], …] 自下而上，y = 底面
    function lathe(pts, m, x = 0, y = 0, z = 0, seg = 40){
      const o = mesh(new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(Math.max(r, 1e-4), h)), seg), m); o.position.set(x, y, z); return o;
    }
    // 两点之间的圆杆，r0 在 a 端、r1 在 b 端（收分椅腿、斜撑）
    function rod(a, b, r0, m, r1 = r0, seg = 12){
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), o = mesh(new THREE.CylinderGeometry(r1, r0, A.distanceTo(B), seg), m);
      o.position.copy(A).add(B).multiplyScalar(.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.sub(A).normalize()); return o;
    }
    // 沿曲线的圆管（水龙头、扶手、灯臂）
    const tube = (pts, r, m, seg = 40) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal'), seg, r, 10), m);
    // 椭球（靠垫、叶片、豆袋），y = 中心
    function blob(rx, ry, rz, m, x = 0, y = 0, z = 0, seg = 24){
      const o = mesh(new THREE.SphereGeometry(1, seg, Math.round(seg*.7)), m); o.scale.set(rx, ry, rz); o.position.set(x, y, z); return o;
    }
    // 水平圆环，y = 中心
    function ring(R, r, m, x = 0, y = 0, z = 0){ const o = mesh(new THREE.TorusGeometry(R, r, 10, 48), m); o.rotation.x = Math.PI/2; o.position.set(x, y, z); return o; }
    function rrect(w, d, r){
      const s = new THREE.Shape(), x = -w/2, y = -d/2; r = Math.min(r, w/2 - .001, d/2 - .001);
      s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
      s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
    }
    // 中空圆角框（浴缸、水槽沿、椅背框）：外 w×d、壁厚 t、高 h
    function shell(w, d, h, t, r, m, x = 0, y = 0, z = 0){
      const s = rrect(w, d, r); s.holes.push(rrect(w - 2*t, d - 2*t, Math.max(.004, r - t)));
      const geo = new THREE.ExtrudeGeometry(s, {depth:h, bevelEnabled:false, curveSegments:10}); geo.rotateX(-Math.PI/2);
      const o = mesh(geo, m); o.position.set(x, y, z); return o;
    }
    const darker = (hex, k = .8) => '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();
    const lighter = (hex, k = .2) => '#' + new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), k).getHexString();
    // 四条收分腿：inset 为距边距离，r 为腿底半径（顶部略粗）
    const legs = (g, w, d, h, m, inset = .05, r = .02) => [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([a, b]) => g.add(rod([a*(w/2-inset), 0, b*(d/2-inset)], [a*(w/2-inset), h, b*(d/2-inset)], r*.7, m, r)));
    const metal = () => mat('#cfd2d4', {metalness:.9, roughness:.25});
    const chrome = () => mat('#eef0f2', {metalness:1, roughness:.08});
    const hwMat = () => mat('#b9b3a8', {metalness:.85, roughness:.3});
    const blackMetal = () => mat('#2b2b2d', {metalness:.6, roughness:.4});
    const mirror = () => mat('#dfeaee', {metalness:.55, roughness:.06});
    const ceramic = (o = {}) => mat('#fbfbf9', {roughness:.12, ...o});
    const fabric = c => mat(c, {roughness:.96});
    const woodM = c => mat(c, {roughness:.55});
    const screenMat = (glow = '#1a2636') => mat('#0b0e13', {roughness:.1, metalness:.3, emissive:glow, emissiveIntensity:.35});
    function glowMat(c, e, brightness){
      const material = mat(c, {emissive:e, emissiveIntensity:brightness, roughness:.9, side:THREE.DoubleSide});
      material.userData.lampGlow = brightness;
      return material;
    }
    // The source is stored in furniture coordinates, alongside the geometry it lights from.
    function lampSource(group, xyz, color, power, range, direction=null, angle=1.05){
      (group.userData.emitters ??= []).push({position:new THREE.Vector3(...xyz), color, power, range, angle,
        direction:direction && new THREE.Vector3(...direction).normalize()});
    }

    // 拉手：y 为拉手中心，z 为门板正面
    function pull(g, len, vert, x, y, z){
      const m = hwMat(), o = new THREE.Group();
      o.add(vert ? box(.01, len, .01, m, 0, -len/2, .028) : box(len, .01, .01, m, 0, -.005, .028));
      [-1, 1].forEach(s => o.add(vert ? box(.008, .008, .028, m, 0, s*(len/2 - .015) - .004, .014) : box(.008, .008, .028, m, s*(len/2 - .015), -.004, .014)));
      o.position.set(x, y, z); g.add(o);
    }
    function knob(g, x, y, z){ const k = cyl(.011, .014, .02, hwMat(), x, y - .01, z + .01, 16); k.rotation.x = Math.PI/2; g.add(k, blob(.014, .014, .008, hwMat(), x, y, z + .022, 12)); }
    // 柜门 / 抽屉面板：x0..x0+w、y0..y0+h 区域内 nx 列 × ny 行，正面朝 +z（z = 柜体正面）
    // hd：'bar' 金属拉手 | 'knob' 圆钮 | 'edge' 顶部隐形拉槽 | 'none'；hy：门拉手中心高度（null = 面板中部）
    function fronts(g, x0, y0, w, h, z, nx, ny, m, hd = 'bar', hy = null){
      const gap = .005, pw = w/nx, ph = h/ny, fz = z + .018;
      g.add(box(w, h, .002, '#2a2724', x0 + w/2, y0, z + .001));                     // 缝隙里透出的暗色
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++){
        const cx = x0 + pw*(i + .5), yb = y0 + ph*j, drawer = ph < .4 && pw >= ph;
        g.add(rbox(pw - gap, ph - gap, .018, m, cx, yb + gap/2, z + .009, .003));
        if (hd === 'none') continue;
        if (hd === 'edge'){ g.add(box(pw - .05, .01, .006, '#3c3a37', cx, yb + ph - gap - .018, fz)); continue; }
        if (drawer){ hd === 'knob' ? knob(g, cx, yb + ph/2, fz) : pull(g, Math.min(.3, pw*.45), false, cx, yb + ph/2, fz); continue; }
        const len = Math.min(.45, ph*.35), hx = nx === 1 ? cx + pw/2 - .045 : (i % 2 ? cx - pw/2 + .04 : cx + pw/2 - .04);
        const y = Math.min(yb + ph - .05 - len/2, Math.max(yb + .05 + len/2, hy ?? yb + ph/2));
        hd === 'knob' ? knob(g, hx, y, fz) : pull(g, len, true, hx, y, fz);
      }
    }
    const vasePts = (r, h) => [[0, 0], [r*.65, 0], [r, h*.32], [r*.92, h*.62], [r*.42, h*.86], [r*.5, h]];
    function vase(g, x, y, z, r, h, c, R, flowers = true){
      g.add(lathe(vasePts(r, h), mat(c, {roughness:.35, side:THREE.DoubleSide}), x, y, z, 32));
      if (!flowers) return;
      const cols = ['#f3e6d8', '#e8b4a0', '#f6d27a', '#ffffff'];
      for (let k = 0; k < 5; k++){
        const a = k*1.26 + R()*.4, s = .03 + R()*.05, top = [x + Math.cos(a)*s, y + h + .12 + R()*.14, z + Math.sin(a)*s];
        g.add(rod([x, y + h*.6, z], top, .003, '#6f8f4a', .003, 6), blob(.022, .018, .022, cols[k % 4], ...top, 12));
      }
    }
    function tableLamp(g, x, y, z, s = 1){
      g.add(lathe([[0, 0], [.06*s, 0], [.075*s, .05*s], [.08*s, .12*s], [.055*s, .2*s], [.018*s, .25*s], [.012*s, .3*s]], ceramic({roughness:.3}), x, y, z, 32));
      g.add(lathe([[.13*s, 0], [.1*s, .18*s]], glowMat('#f6ecd9', '#ffdca0', .35), x, y + .26*s, z, 40), blob(.03*s, .03*s, .03*s, glowMat('#fff', '#ffe2b0', 1), x, y + .31*s, z, 12));
      lampSource(g,[x,y+.34*s,z],'#ffcf94',4,3.6);
    }
    // 软装灯具的光源（台灯、壁灯）：默认功率按 100%、暖白标定。灯光设置（f.light）接入时，
    // 灯光模块按 emitter.fid 找到对应家具，再按亮度与色温缩放 power 与 color。
    function decorLampSource(g, f, xyz, power, range, direction = null, angle = 1.05){
      lampSource(g, xyz, '#ffcf94', power, range, direction, angle);
      Object.assign(g.userData.emitters.at(-1), {fid:f.id, decor:f.type});
    }

    /* ---------- 窗帘：沿窗帘轨道生成褶皱帘片（局部 +z 指向室内，背面贴窗） ---------- */
    // 纱帘：视线越斜越不透，正对时更透；不写深度，也不投影（见原型 sheer.js）。
    function sheerMat(color){
      const m = mat(color, {transparent:true, opacity:.42, depthWrite:false, side:THREE.DoubleSide, roughness:.85,
        emissive:'#fff4e4', emissiveIntensity:.16}, 'sheer');
      if (!m.userData.sheer){
        m.userData.sheer = true;
        // 白天的透光感；夜景时灯光模块可按 userData.sheerGlow 调低自发光。
        m.userData.sheerGlow = .16;
        m.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
            float veil = abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
            outgoingLight *= .77 + .41 * veil;
            diffuseColor.a = mix( .335, .729, 1. - veil );
            #include <opaque_fragment>`);
        };
        m.customProgramCacheKey = () => 'drape-sheer';
      }
      return m;
    }
    function drapePanel(track, from, to, offset, amp, H, m, phase){
      const span = to - from;
      if (span < 20) return null;
      const n = Math.max(3, Math.round(span / 110)), nu = Math.min(420, n * 12), nv = 18;
      const geo = new THREE.PlaneGeometry(1, 1, nu, nv), pos = geo.attributes.position;
      for (let iy = 0; iy <= nv; iy++) for (let ix = 0; ix <= nu; ix++){
        const u = ix / nu, v = iy / nv, p = track.at(from + span * u);
        const theta = 2 * Math.PI * (n * u + .034 * Math.sin(6 * v + 19 * u + phase));
        const fold = Math.sin(theta) + .23 * Math.sin(2 * theta - .84) + .13 * Math.cos(3.26 * theta - 1.5 * v);
        const k = offset + (1 + .41 * v) * amp * fold;
        pos.setXYZ(iy * (nu + 1) + ix, M(p.x + p.nx * k), H - .012 - (H - .024) * v + .006 * v * v * Math.cos(.73 * theta), M(p.y + p.ny * k));
      }
      geo.computeVertexNormals();
      const o = new THREE.Mesh(geo, m);
      // 褶皱帘片双面、离灯近，自身投影在 512 点光阴影图上会整片发黑（夜景实测）；只投影、不接收。
      o.receiveShadow = false;
      o.castShadow = !m.transparent;
      o.userData.fineNoAO = true;
      if (m.transparent) o.renderOrder = 4;
      return o;
    }
    function buildDrape(g, f, height, c){
      const frame = f.placement?.kind === 'window' ? App.placement.drapeFrame?.(f) : null;
      const points = frame?.points?.length >= 2 ? frame.points : [[-f.w / 2, 0], [f.w / 2, 0]];
      const track = App.geom.pathSampler(points);
      if (!track) return {};
      const H = M(height), d = f.d, half = track.length / 2;
      const fabricMat = mat(c, {roughness:.95, side:THREE.DoubleSide});
      // 布帘在外侧（室内），纱帘贴近玻璃；各层开合度见 furnitureHeight.drapeLayers。
      const layers = App.furnitureHeight.drapeLayers(f);
      for (const {name, open} of layers){
        const sheer = name === 'sheer', offset = layers.length > 1 ? (sheer ? -d * .25 : d * .2) : 0;
        const stack = half * (.15 + .85 * (1 - open));
        // 收拢越紧褶皱越深。
        const depth = Math.min(d * .3, 28 + 32 * (1 - stack / half));
        const m = sheer ? sheerMat(layers.length > 1 ? '#f4efe6' : c) : fabricMat;
        const amp = sheer ? depth * .6 : depth;
        for (const [from, to, phase] of [[0, stack, 0], [track.length - stack, track.length, 2.1]]){
          const panel = drapePanel(track, from, to, offset, amp, H, m, phase);
          if (panel) g.add(panel);
        }
      }
      // 轨道或窗帘杆：沿同一折线，弧形窗随弧。
      const railCount = Math.max(2, Math.ceil(track.length / 250) + 1);
      const rail = Array.from({length:railCount}, (_, i) => {
        const p = track.at(track.length * i / (railCount - 1)); return [M(p.x), H - .006, M(p.y)];
      });
      const rodMat = mat('#5d4a3a', {roughness:.45, metalness:.4});
      const rodMesh = tube(rail, .011, rodMat, Math.max(8, rail.length * 4));
      rodMesh.userData.fineNoAO = true;
      g.add(rodMesh);
      for (const end of [rail[0], rail.at(-1)]){ const cap = blob(.018, .018, .018, rodMat, ...end, 12); cap.userData.fineNoAO = true; g.add(cap); }
      return {fabric:[fabricMat]};
    }

    /* ---------- 挂画：程序生成画面，种子取自家具编号 ---------- */
    // 每幅画面是一张 768 × (192–1536) 带 mipmap 的画布贴图，每个新挂画编号（含每次 AI 试搭）各一份。
    // 缓存按最近使用保留 ART_CACHE_MAX 份；移出的材质立即释放贴图与着色器（仍挂在场景里的网格下次绘制时自动重新上传），
    // 并标 artEvicted，view3d.js 清场时一并释放，显存不再随会话增长。
    const ART_CACHE_MAX = 48, artCache = new Map();
    function releaseArt(material){
      material.userData.artEvicted = true;
      material.map?.dispose();
      material.dispose();
    }
    function hashSeed(text){
      let h = 2166136261;
      for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
      return h >>> 0;
    }
    function artMaterial(id, aspect){
      const seed = hashSeed(id), shape = Math.round(Math.max(.25, Math.min(4, aspect)) * 8) / 8, key = seed + ':' + shape;
      const cached = artCache.get(key);
      if (cached){ artCache.delete(key); artCache.set(key, cached); return cached; }
      let state = seed || 1;
      const R = () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 4294967296;
      const W = 768, Hc = Math.max(192, Math.min(1536, Math.round(W / shape)));
      const cv = document.createElement('canvas'); cv.width = W; cv.height = Hc;
      const g = cv.getContext('2d');
      const palettes = [
        ['#dfd5c0', '#f4ebda', '#b1a78b', '#b86139', ['#a5a596', '#7e8877', '#4e6157', '#283e37']],
        ['#e9e1d3', '#f6efe4', '#cdbfa8', '#9c4f3a', ['#c9b49a', '#a8876a', '#7a5d48', '#3f3128']],
        ['#d9e0e2', '#eef1f0', '#aab7ba', '#c58b52', ['#9fb0b3', '#768b90', '#4f6469', '#2c3d42']],
      ];
      const [skyTop, skyMid, skyLow, sun, ridges] = palettes[seed % palettes.length];
      const sky = g.createLinearGradient(0, 0, 0, Hc);
      sky.addColorStop(0, skyTop); sky.addColorStop(.56, skyMid); sky.addColorStop(1, skyLow);
      g.fillStyle = sky; g.fillRect(0, 0, W, Hc);
      if (seed % 5 === 4){
        // 抽象弧线
        for (let i = 0; i < 7; i++){
          g.strokeStyle = ridges[i % ridges.length]; g.lineWidth = 8 + R() * 30; g.globalAlpha = .55 + R() * .4;
          g.beginPath(); g.arc(W * (.2 + R() * .6), Hc * (.3 + R() * .6), Math.min(W, Hc) * (.15 + R() * .45), Math.PI * (1 + R() * .3), Math.PI * (1.7 + R() * .3)); g.stroke();
        }
        g.globalAlpha = 1;
      } else {
        // 雾中山峦：中点位移生成山脊，由远到近加深
        g.fillStyle = sun; g.beginPath(); g.arc(W * (.55 + R() * .3), Hc * (.2 + R() * .15), Math.min(W, Hc) * .07, 0, Math.PI * 2); g.fill();
        ridges.forEach((tone, i) => {
          const base = Hc * (.42 + i * .13), rough = Hc * (.16 - i * .025);
          let points = [[0, base + (R() - .5) * rough], [W, base + (R() - .5) * rough]];
          for (let level = 0, r = rough; level < 7; level++, r *= .6){
            const next = [points[0]];
            for (let k = 1; k < points.length; k++){
              const [x0, y0] = points[k - 1], [x1, y1] = points[k];
              next.push([(x0 + x1) / 2, (y0 + y1) / 2 + (R() - .5) * r], points[k]);
            }
            points = next;
          }
          const wash = g.createLinearGradient(0, base - rough, 0, Hc);
          wash.addColorStop(0, tone); wash.addColorStop(1, skyMid);
          g.fillStyle = wash; g.beginPath(); g.moveTo(0, Hc);
          points.forEach(([x, y]) => g.lineTo(x, y)); g.lineTo(W, Hc); g.closePath(); g.fill();
        });
      }
      const texture = new THREE.CanvasTexture(cv);
      texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
      const material = new THREE.MeshStandardMaterial({map:texture, roughness:.87});
      material.userData.generatedArt = true;
      artCache.set(key, material);
      while (artCache.size > ART_CACHE_MAX){
        const [oldest, old] = artCache.entries().next().value;
        artCache.delete(oldest);
        releaseArt(old);
      }
      return material;
    }
    function buildWallArt(g, f, height, c){
      const w = M(f.w), H = M(height), d = Math.max(.015, M(f.d)), bz = -d / 2;
      const frame = mat(c, {roughness:.45}), matBoard = mat('#f6f0dd', {roughness:.93});
      const border = Math.min(.08, w * .07, H * .07), lip = Math.min(.014, w * .02);
      g.add(box(w, H, d * .55, frame, 0, 0, bz + d * .275));
      g.add(box(w - 2 * lip, H - 2 * lip, .004, matBoard, 0, lip, bz + d * .55 + .002));
      const print = new THREE.Mesh(new THREE.PlaneGeometry(w - 2 * border, H - 2 * border), artMaterial(f.id, (w - 2 * border) / Math.max(.05, H - 2 * border)));
      print.position.set(0, H / 2, bz + d * .55 + .0055); print.receiveShadow = true;
      g.add(print);
      for (const [bw, bh, x, y] of [[w, lip, 0, 0], [w, lip, 0, H - lip], [lip, H - 2 * lip, -w / 2 + lip / 2, lip], [lip, H - 2 * lip, w / 2 - lip / 2, lip]]){
        g.add(box(bw, bh, d * .45, frame, x, y, bz + d * .775));
      }
      g.traverse(o => { if (o.isMesh){ o.castShadow = false; o.userData.fineNoAO = true; } });
      return {frame:[frame]};
    }
    function buildWallLamp(g, f, height, c){
      const w = M(f.w), d = M(f.d), H = M(height), bz = -d / 2, brass = mat(c, {roughness:.32, metalness:.7});
      const plate = Math.min(.12, w * .5);
      g.add(rbox(plate * .8, Math.min(H * .5, .16), .014, brass, 0, H * .22, bz + .007, .006));
      g.add(rod([0, H * .35, bz + .014], [0, H * .45, bz + d * .55], .007, brass));
      const shadeR = Math.min(w, d * 1.4) * .42, y = H * .45, z = bz + d * .58;
      g.add(lathe([[shadeR * .55, 0], [shadeR, H * .42]], glowMat('#f6ecd9', '#ffdca0', .45), 0, y, z, 40));
      g.add(blob(.022, .022, .022, glowMat('#fff', '#ffe2b0', 1.1), 0, y + H * .12, z, 12));
      decorLampSource(g, f, [0, y + H * .18, z + .03], 3.2, 3.4);
      return {frame:[brass]};
    }
    function buildTableLamp(g, f, w, d, c){
      const r = Math.min(w, d) / 2, base = mat(c, {roughness:.32});
      g.add(lathe([[0, 0], [r * .42, 0], [r * .5, .04], [r * .5, .11], [r * .3, .22], [r * .1, .29], [.012, .31]], base, 0, 0, 0, 36));
      g.add(rod([0, .3, 0], [0, .36, 0], .006, mat('#b28d55', {roughness:.3, metalness:.75})));
      g.add(lathe([[r * .98, 0], [r * .62, .19]], glowMat('#f6ecd9', '#ffdca0', .4), 0, .34, 0, 44));
      g.add(blob(.026, .026, .026, glowMat('#fff', '#ffe2b0', 1.1), 0, .41, 0, 12));
      decorLampSource(g, f, [0, .43, 0], 4.5, 3.8);
      return {frame:[base]};
    }
    const plate = (g, r, x, y, z) => g.add(lathe([[0, 0], [r*.6, 0], [r*.72, .008], [r, .02]], ceramic({side:THREE.DoubleSide}), x, y, z, 32));

    // Upholstery for fine preview: a rounded box that bulges along its thinnest axis, fitted
    // back into the original w×h×d envelope. Coincident vertices share one normal so the
    // BoxGeometry face borders do not show as creases.
    function cushionGeometry(w, h, d, r, seed){
      const size = [w, h, d], half = size.map(s => s/2);
      const geo = new THREE.BoxGeometry(w, h, d, ...size.map(s => Math.max(4, Math.min(28, Math.ceil(s/.025)))));
      const pos = geo.attributes.position, thin = size.indexOf(Math.min(...size)), [ua, va] = [0, 1, 2].filter(k => k !== thin);
      const rad = Math.max(.002, Math.min(r, ...half.map(s => s - .001))), depth = Math.min(.035, size[thin]*.22);
      const p = new THREE.Vector3(), inner = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++){
        p.fromBufferAttribute(pos, i);
        inner.set(...[0, 1, 2].map(k => Math.max(-(half[k] - rad), Math.min(half[k] - rad, p.getComponent(k)))));
        p.sub(inner).normalize().multiplyScalar(rad).add(inner);
        const u = p.getComponent(ua)/half[ua], v = p.getComponent(va)/half[va], t = p.getComponent(thin)/half[thin];
        const wrinkle = .0012*Math.sin(u*17 + seed*2)*Math.sin(v*4 + u*6) + .0008*Math.cos(u*27 + seed + v*9);
        p.setComponent(thin, p.getComponent(thin) + ((1 - u*u)*(1 - v*v)*depth + wrinkle)*t);
        p.setComponent(ua, p.getComponent(ua) + (1 - v*v)*(1 - t*t)*u*depth*.3);
        p.setComponent(va, p.getComponent(va) + (1 - u*u)*(1 - t*t)*v*depth*.3);
        pos.setXYZ(i, p.x, p.y, p.z);
      }
      geo.computeBoundingBox();
      const box = geo.boundingBox, extent = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
      geo.translate(-center.x, -center.y, -center.z);
      geo.scale(w/extent.x, h/extent.y, d/extent.z);
      geo.computeVertexNormals();
      const normals = geo.attributes.normal, welded = new Map();
      const key = i => `${Math.round(pos.getX(i)*1e5)}#${Math.round(pos.getY(i)*1e5)}#${Math.round(pos.getZ(i)*1e5)}`;
      for (let i = 0; i < pos.count; i++){
        const k = key(i);
        if (!welded.has(k)) welded.set(k, new THREE.Vector3());
        welded.get(k).add(p.fromBufferAttribute(normals, i));
      }
      for (const n of welded.values()) n.normalize();
      for (let i = 0; i < pos.count; i++){ const n = welded.get(key(i)); normals.setXYZ(i, n.x, n.y, n.z); }
      return geo;
    }

    function buildShapedTable(group, item, w, d, color){
      const tabletop = mat(color, {roughness:.35}), support = woodM('#3a3027');
      const height = M(App.geom.tableHeight(item)), thickness = Math.min(.035, height / 5), underside = height - thickness;
      const slots = {top:[tabletop], legs:[support]};
      if (App.geom.tableTopShape(item) === 'rect'){
        legs(group, w, d, underside, support, Math.min(.075, w/5, d/5), Math.min(.024, w/12, d/12));
        group.add(rbox(w, thickness, d, tabletop, 0, underside, 0, .012));
        return slots;
      }
      const top = cyl(1, 1, thickness, tabletop, 0, underside, 0, 64);
      top.scale.set(w / 2, 1, d / 2);
      const radius = Math.min(w, d) / 2;
      group.add(top, cyl(Math.min(.04, radius*.24), Math.min(.05, radius*.28), underside, support),
        cyl(radius*.32, radius*.36, Math.min(.025, height / 5), support));
      return slots;
    }

    /* ======================= 家具模型（局部坐标：背面朝 -z） ======================= */
    // 这些类型直接按实际高度在本体坐标（y 自底面起）建模，不做旧的落地坐标换算。
    const bodyLocal = new Set(['tv', 'drape', 'wallart', 'walllamp']);
    // soft: fine preview replaces upholstery cushions with bulged geometry of the same envelope.
    function buildFurniture(f, hasPlacedItems=false, soft=false){
      const g = new THREE.Group(), w = M(f.w), d = M(f.d), c = f.color || '#ddd', bz = -d/2, R = rng(Math.round(f.w*7 + f.d*13 + f.cx + f.cy));
      const datum = App.furnitureHeight.defaults(f);
      const elevation = App.placement.elevation(f);
      let accessories = Infinity, accessoryLights = Infinity, seed = 0;
      // Appearance slots by material: {slot:[material | [material, shade]]}. shade is the
      // part's brightness relative to the slot colour, so two-tone parts stay two-tone.
      let slots = {}, tagAccessories = false;
      const onTop = () => {
        accessories = g.children.length;
        accessoryLights = g.userData.emitters?.length ?? 0;
      };
      const cushion = (cw, ch, cd, m, x, y, z, r) => {
        if (!soft) return rbox(cw, ch, cd, m, x, y, z, r);
        const k = ++seed;
        const o = mesh(cachedShape(shapeKey(['cushion', cw, ch, cd, r, k]), () => cushionGeometry(cw, ch, cd, r, k)), m);
        o.position.set(x, y + ch/2, z); return o;
      };
      switch (f.type){
        case 'component': {
          for (const part of f.parts || []){
            const width = part.w*w, depth = part.d*d, height = M(part.h);
            const color = part.color || c;
            const group = new THREE.Group();
            group.position.set(part.x*w, M(part.y), part.z*d);
            group.rotation.y = -(part.rot || 0) * Math.PI/180;
            if (part.shape === 'cylinder'){
              const cylinder = cyl(.5, .5, height, color);
              cylinder.scale.set(width, 1, depth);
              group.add(cylinder);
            } else if (part.shape === 'stairs'){
              const steps = part.steps;
              const tread = depth/steps, rise = height/steps;
              // 台阶从局部 -z 往 +z 逐级升高。
              for (let i = 0; i < steps; i++){
                group.add(box(width, rise*(i + 1), tread, color, 0, 0, -depth/2 + tread*(i + .5)));
              }
            } else if (part.shape === 'winder'){
              // 拉伸方向转到 +y，平面第二轴取反后与局部 +z 对齐。
              const toShapePoint = ([u, v]) => new THREE.Vector2(u*width, -v*depth);
              const pivot = toShapePoint(part.pivot), edges = part.edges.map(toShapePoint);
              const rise = height/part.steps;
              for (let i = 0; i < part.steps; i++){
                const shape = new THREE.Shape([pivot, edges[i], edges[i + 1]]);
                const geometry = new THREE.ExtrudeGeometry(shape, {depth:rise*(i + 1), bevelEnabled:false});
                geometry.rotateX(-Math.PI/2);
                group.add(mesh(geometry, color));
              }
            } else {
              group.add(box(width, height, depth, color));
            }
            g.add(group);
          }
          break;
        }
        case 'bed': {
          const fr = woodM('#8d7258'), fab = fabric(c), panel = fabric(darker(c, .8)), runner = fabric(darker(c, .62)), fh = .3, mt = .22, top = fh + mt, n = Math.max(3, Math.round(w/.28)), sw = (w - .04)/n;
          g.add(box(w - .12, .06, d - .14, '#4a3e33', 0, 0, .03), rbox(w, fh - .06, d - .08, fr, 0, .06, .04, .015));        // 内缩踢脚 + 床箱
          g.add(rbox(w, 1.08, .06, fr, 0, 0, bz + .03, .012));                                                                 // 床头板
          for (let i = 0; i < n; i++) g.add(rbox(sw - .006, .62, .06, panel, -w/2 + .02 + sw*(i + .5), .42, bz + .08, .025));   // 竖向软包
          const md = d - .13, dd = md*.66, dz = d/2 - .015 - dd/2;
          g.add(rbox(w - .06, mt, md, '#f6f3ee', 0, fh, bz + .11 + md/2, .07));                                              // 床垫
          g.add(rbox(w + .02, .27, dd, fab, 0, top - .2, dz, .04), rbox(w + .024, .06, .22, fabric('#fbfaf7'), 0, top + .025, dz - dd/2 + .11, .025));   // 被子 + 翻边
          g.add(rbox(w + .05, .285, .42, runner, 0, top - .205, d/2 - .35, .03));                               // 床尾巾
          const np = w >= 1.3 ? 2 : 1, pw = (w - .16 - (np-1)*.06)/np, accent = fabric(darker(c, .7)), ivory = fabric('#efe7da');
          for (let i = 0; i < np; i++){
            const x = -w/2 + .08 + pw/2 + i*(pw + .06);
            g.add(rot(cushion(pw, .15, .42, fabric('#ffffff'), x, top - .01, bz + .34, .07), -.28), rot(cushion(pw*.62, .3, .1, i ? ivory : accent, x, top, bz + .54, .045), -.3));
          }
          slots = {frame:[fr, [panel, .9]], bedding:[fab, [runner, .62], [accent, .7], ivory]};
          break;
        }
        case 'sofa': case 'armchair': {
          const fab = fabric(c), dk = fabric(darker(c, .88)), legM = woodM('#3a3027'), a = Math.min(.18, w*.14), n = App.geom.sofaCushions(f.type,f.w), cw = (w - 2*a)/n, bd = Math.min(.2, d*.24), lh = .12, sd = d - bd - .02;
          const light = fabric('#ece5d8'), deep = fabric(darker(c, .7));
          legs(g, w, d, lh, legM, .07, .018);
          g.add(rbox(w, .16, d, dk, 0, lh, 0, .03), rbox(w, .73, bd, dk, 0, lh, bz + bd/2, .06));
          [-1, 1].forEach(s => g.add(rbox(a, .5, d, dk, s*(w/2 - a/2), lh, 0, .07)));
          for (let i = 0; i < n; i++){
            const x = -w/2 + a + cw/2 + i*cw;
            g.add(cushion(cw - .012, .15, sd, fab, x, lh + .16, bz + bd + sd/2, .055), rot(cushion(cw - .03, .44, .16, fab, x, lh + .3, bz + bd + .08, .07), -.16));
          }
          if (n > 1) [-1, 1].forEach(s => g.add(rot(cushion(.42, .42, .12, s < 0 ? light : deep, s*(w/2 - a - .26), lh + .32, bz + bd + .22, .06), -.3, s*-.25)));
          else g.add(rot(cushion(.4, .26, .1, light, 0, lh + .33, bz + bd + .2, .05), -.25));
          slots = {upholstery:[fab, [dk, .88]], legs:[legM], pillows:[light, [deep, .7]]};
          break;
        }
        case 'cornersofa': {
          const k = Math.min(.95, d*.56, w*.4), b = .2, fab = fabric(c), dk = fabric(darker(c, .88)), legM = woodM('#3a3027'), lh = .1, sw = (w - b - .2)/2;
          const light = fabric('#ece5d8'), deep = fabric(darker(c, .7));
          [[-w/2+.07, bz+.07], [w/2-.07, bz+.07], [w/2-.07, bz+k-.07], [-w/2+.07, d/2-.07], [-w/2+k-.07, d/2-.07], [-w/2+k-.07, bz+k-.07]]
            .forEach(([x, z]) => g.add(rod([x, 0, z], [x, lh, z], .012, legM, .018)));
          g.add(rbox(w, .18, k, dk, 0, lh, bz + k/2, .03), rbox(k, .18, d - k + .02, dk, -w/2 + k/2, lh, bz + k + (d - k)/2 - .01, .03));
          g.add(rbox(w, .72, b, dk, 0, lh, bz + b/2, .06), rbox(b, .72, d, dk, -w/2 + b/2, lh, 0, .06), rbox(.2, .5, k, dk, w/2 - .1, lh, bz + k/2, .07), rbox(k, .5, .2, dk, -w/2 + k/2, lh, d/2 - .1, .07));
          for (let i = 0; i < 2; i++){
            const x = -w/2 + b + sw/2 + i*sw;
            g.add(cushion(sw - .012, .15, k - b - .02, fab, x, lh + .18, bz + b + (k - b)/2, .055), rot(cushion(sw - .04, .42, .16, fab, x, lh + .3, bz + b + .07, .07), -.16));
          }
          g.add(cushion(k - b - .02, .15, d - k - .22, fab, -w/2 + b + (k - b)/2, lh + .18, bz + k + (d - k - .2)/2, .055));
          const L = d - .2 - b - .18, nl = Math.max(1, Math.round(L/.75));
          for (let i = 0; i < nl; i++) g.add(rot(cushion(.16, .42, L/nl - .03, fab, -w/2 + b + .07, lh + .3, bz + b + .18 + L/nl*(i + .5), .07), 0, 0, .16));
          g.add(rot(cushion(.42, .42, .12, light, -w/2 + b + .3, lh + .34, bz + b + .24, .06), -.35, .6), rot(cushion(.4, .4, .12, deep, w/2 - .5, lh + .34, bz + b + .2, .06), -.3, -.25));
          if (f.handedness === 'right') g.scale.x = -1;
          slots = {upholstery:[fab, [dk, .88]], legs:[legM], pillows:[light, [deep, .7]]};
          break;
        }
        case 'nightstand': {
          const wm = woodM(c);
          legs(g, w, d, .1, woodM('#5a4a3b'), .04, .014);
          g.add(rbox(w, .4, d - .02, wm, 0, .1, -.01, .012));
          fronts(g, -w/2 + .02, .12, w - .04, .36, d/2 - .02, 1, 2, wm, 'bar');
          slots = {body:[wm]};
          onTop();
          if (hasPlacedItems) break;
          tableLamp(g, -w*.12, .5, -d*.12);
          g.add(box(.16, .025, .22, '#2f5d62', w*.24, .5, .04), box(.14, .02, .2, '#e6dccd', w*.24, .525, .04));
          break;
        }
        case 'wardrobe': case 'cabinet': case 'shoecab': {
          const cm = mat(c, {roughness:.55}), fz = d/2 - .02;
          if (f.type === 'wardrobe'){
            const h = 2.2, n = Math.max(1, Math.round(w/.5));
            g.add(box(w - .02, .08, d - .06, '#4a4641', 0, 0, -.03), box(w, h - .08, d - .02, cm, 0, .08, -.01));
            fronts(g, -w/2, .08, w, h - .1, fz, n, 1, cm, 'bar', 1.05);
            g.add(box(w, .02, d - .02, darker(c, .9), 0, h - .02, -.01));
            slots = {body:[cm, [darker(c, .9), .9]]};
          } else if (f.type === 'shoecab'){
            const h = 1.0, y0 = .16, n = Math.max(1, Math.round(w/.45));
            g.add(box(w, h - y0, d - .02, cm, 0, y0, -.01), box(w - .04, .01, .03, glowMat('#fff7e6', '#ffe9c4', .8), 0, y0 - .01, fz - .06));   // 悬空 + 底部灯带
            for (const side of [-1,1]) lampSource(g,[side*w*.27,y0-.028,fz-.055],'#ffdda8',.18,1.5,[0,-.9,.42],1.12);
            fronts(g, -w/2, y0, w, h - y0, fz, n, 1, cm, 'edge');
            g.add(rbox(w + .01, .025, d, woodM(darker(c, .8)), 0, h, 0, .006));
            slots = {body:[cm, [woodM(darker(c, .8)), .8]]};
            onTop();
            if (hasPlacedItems) break;
            g.add(rbox(.22, .015, .14, woodM('#6b543f'), -w*.25, h + .025, 0, .006));
            vase(g, w*.28, h + .025, -.03, .05, .2, '#d8cfc2', R);
          } else {
            const h = .85, n = Math.max(1, Math.round(w/.5));
            legs(g, w, d, .1, woodM('#3a3027'), .05, .016);
            g.add(box(w, h - .13, d - .02, cm, 0, .1, -.01));
            fronts(g, -w/2, .62, w, .2, fz, n, 1, cm, 'bar');
            fronts(g, -w/2, .1, w, .52, fz, n, 1, cm, 'bar', .52);
            g.add(rbox(w + .02, .03, d + .01, woodM(darker(c, .78)), 0, h - .03, 0, .008));
            slots = {body:[cm, [woodM(darker(c, .78)), .78]]};
            onTop();
            if (hasPlacedItems) break;
            vase(g, w*.3, h, 0, .07, .24, '#e9e2d6', R);
            g.add(rot(box(.3, .38, .02, woodM('#3a3027'), -w*.25, h, bz + .06), -.12), rot(box(.25, .33, .005, '#d9cfbf', -w*.25, h + .03, bz + .075), -.12));   // 靠墙画框
            g.add(lathe([[0, 0], [.05, 0], [.12, .06], [.13, .07]], mat('#b8a58c', {roughness:.5, side:THREE.DoubleSide}), 0, h, .02, 32));
            for (let k = 0; k < 3; k++) g.add(blob(.035, .035, .035, ['#d98c4a', '#c9ad4f', '#b5463a'][k], Math.cos(k*2.1)*.04, h + .045, .02 + Math.sin(k*2.1)*.04, 14));
          }
          break;
        }
        case 'dresser': {
          const wm = woodM(c), r = Math.min(.34, w*.3);
          [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([a, b]) => g.add(rod([a*(w/2 - .04), 0, b*(d/2 - .04)], [a*(w/2 - .05), .58, b*(d/2 - .05)], .012, wm, .02)));
          g.add(box(w - .04, .14, d - .04, wm, 0, .58), rbox(w, .03, d, wm, 0, .72, 0, .008));
          fronts(g, -w/2 + .03, .585, w - .06, .13, d/2 - .02, 2, 1, wm, 'knob');
          onTop();
          const mr = new THREE.Mesh(new THREE.TorusGeometry(r, .018, 12, 64), woodM(darker(c, .7))); mr.position.set(0, .77 + r, bz + .04); sh(mr);
          const mg = new THREE.Mesh(new THREE.CircleGeometry(r, 64), mirror()); mg.position.set(0, .77 + r, bz + .035);
          g.add(mr, mg, box(.08, .03, .06, woodM(darker(c, .7)), 0, .75, bz + .04));
          if (!hasPlacedItems){
            [['#e7c9b5', .03, .09], ['#b9d0d8', .025, .12], ['#f0e3cf', .02, .07]].forEach(([cc, rr, hh], i) => g.add(cyl(rr, rr, hh, mat(cc, {roughness:.15, transparent:true, opacity:.8}), w*.25 + i*.06, .75, .02)));
            g.add(rbox(.16, .06, .1, woodM('#6b543f'), -w*.28, .75, .03, .01));
          }
          const sz = d/2 + .25;
          [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([a, b]) => g.add(rod([a*.13, 0, sz + b*.13], [a*.12, .4, sz + b*.12], .01, wm, .014)));
          g.add(rbox(.34, .08, .34, fabric('#e8ddd0'), 0, .4, sz, .035));
          slots = {body:[wm, [woodM(darker(c, .7)), .7]]}; tagAccessories = true;
          break;
        }
        case 'desk': {
          const tm = woodM(c), bm = blackMetal();
          g.add(rbox(w, .025, d, tm, 0, .72, 0, .006));
          [-1, 1].forEach(s => {
            const x = s*(w/2 - .06);
            g.add(box(.03, .72, .03, bm, x, 0, d/2 - .06), box(.03, .72, .03, bm, x, 0, bz + .06), box(.03, .03, d - .1, bm, x, 0, 0), box(.03, .03, d - .1, bm, x, .69, 0));
          });
          g.add(box(w - .12, .04, .015, bm, 0, .66, bz + .06), box(.4, .09, d - .12, tm, w/2 - .32, .63, 0));
          pull(g, .16, false, w/2 - .32, .675, d/2 - .06);
          slots = {top:[tm], legs:[bm]};
          onTop();
          if (hasPlacedItems) break;
          const my = .745, mz = bz + .15;
          g.add(rbox(.22, .012, .16, bm, 0, my, mz, .004), rod([0, my, mz - .02], [0, my + .2, mz - .03], .012, bm));
          g.add(rbox(.62, .37, .02, '#1d1d1f', 0, my + .12, mz - .04, .006), box(.6, .33, .002, screenMat('#27405c'), 0, my + .15, mz - .029));
          g.add(rbox(.42, .015, .13, '#e8e8ea', 0, my, .06, .004), rbox(.4, .004, .11, '#d2d2d6', 0, my + .014, .06, .002), blob(.03, .015, .05, '#e8e8ea', .3, my + .012, .07, 16));
          const lx = -w/2 + .15, lz = bz + .12;
          g.add(cyl(.07, .075, .02, bm, lx, my, lz, 28), tube([[lx, my + .02, lz], [lx, my + .3, lz + .03], [lx + .12, my + .42, lz + .1]], .008, bm));
          const hd = cyl(.02, .06, .1, bm, lx + .14, my + .34, lz + .12, 24); hd.rotation.x = .5; g.add(hd);
          g.add(cyl(.04, .038, .09, ceramic({roughness:.3}), w/2 - .15, my, .05, 20), rbox(.2, .015, .28, '#3b5566', -w/2 + .3, my, .1, .004));
          break;
        }
        case 'chair': {
          const lw = woodM('#6b543f'), fab = fabric(c), sy = .44;
          [[-1, 1], [1, 1]].forEach(([s]) => g.add(rod([s*(w/2 - .04), 0, d/2 - .05], [s*(w/2 - .05), sy, d/2 - .07], .012, lw, .018)));
          [-1, 1].forEach(s => g.add(rod([s*(w/2 - .04), 0, bz + .03], [s*(w/2 - .05), .86, bz + .07], .012, lw, .018)));
          g.add(box(w - .08, .025, .02, lw, 0, .15, d/2 - .06), box(w - .08, .025, .02, lw, 0, .15, bz + .05));
          [-1, 1].forEach(s => g.add(box(.02, .025, d - .12, lw, s*(w/2 - .045), .18, 0)));
          g.add(box(w - .06, .04, d - .1, lw, 0, sy - .03, 0), rbox(w - .04, .05, d - .08, fab, 0, sy, .005, .022));
          g.add(rot(rbox(w - .08, .15, .025, lw, 0, .66, bz + .065, .012), -.12), rot(box(w - .08, .025, .02, lw, 0, .52, bz + .055), -.12));
          slots = {upholstery:[fab], frame:[lw]};
          break;
        }
        case 'bookshelf': {
          const h = 1.8, t = .022, ns = 5, wm = woodM(c), sh0 = (h - .06 - t)/ns, cols = ['#b88a6a','#6f8f8a','#d9c08c','#9aa58c','#a8675e','#e6dccd','#7d8ea3','#c9bfae'];
          slots = {body:[wm, [woodM(darker(c, .85)), .85]]};
          g.add(box(w, h, .012, woodM(darker(c, .85)), 0, 0, bz + .006), box(t, h, d, wm, -w/2 + t/2), box(t, h, d, wm, w/2 - t/2), box(w - 2*t, .06, d - .03, wm, 0, 0, .0));
          for (let s = 0; s <= ns; s++){
            const y = s < ns ? .06 + s*sh0 : h - t; g.add(box(w - 2*t, t, d - .012, wm, 0, y, .006));
            if (s === ns) break;
            const yb = y + t, end = w/2 - t - .01; let x = -w/2 + t + .01, deco = R() < .55 ? x + R()*(w - .45) : 99;
            while (x < end - .03){
              if (x >= deco){
                deco = 99;
                if (R() < .5) vase(g, x + .07, yb, 0, .045, .16, cols[Math.floor(R()*8)], R, false);
                else for (let k = 0; k < 3; k++) g.add(box(.2 - k*.02, .028, d*.7, mat(cols[Math.floor(R()*8)], {roughness:.8}), x + .1, yb + k*.028, .01));
                x += .2; continue;
              }
              if (R() < .07){ x += .03 + R()*.05; continue; }
              const bw = .018 + R()*.03, bh = Math.min(sh0 - t - .03, .17 + R()*.13), bd = d*(.62 + R()*.22);
              if (x + bw > end) break;
              g.add(box(bw, bh, bd, mat(cols[Math.floor(R()*8)], {roughness:.75}), x + bw/2, yb, d/2 - .015 - bd/2));
              x += bw + .002;
            }
          }
          break;
        }
        case 'baycushion':
          g.add(rbox(w, .08, d, fabric(c), 0, .45, 0, .03));
          slots = {upholstery:[fabric(c)]};
          onTop();
          g.add(rot(rbox(w - .1, .34, .14, fabric('#ffffff'), 0, .52, bz + .14, .06), .25), rot(rbox(w - .1, .34, .14, fabric('#f0e6d6'), 0, .52, d/2 - .14, .06), -.25));
          g.add(rbox(w*.8, .04, .3, fabric(darker(c, .7)), 0, .53, d*.12, .02), rbox(.28, .015, .2, woodM('#8d7258'), 0, .53, -d*.15, .006), cyl(.035, .03, .06, ceramic(), 0, .545, -d*.15, 20));
          break;
        case 'coffeetable': {
          if (f.topShape || f.height !== undefined){ slots = buildShapedTable(g, f, w, d, c); break; }
          const tm = mat(c, {roughness:.35}), lw = woodM('#3a3027');
          slots = {top:[tm, [woodM(darker(c, .85)), .85]], legs:[lw]};
          [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([a, b]) => g.add(rod([a*(w/2 - .05), 0, b*(d/2 - .05)], [a*(w/2 - .07), .365, b*(d/2 - .07)], .012, lw, .02)));
          g.add(rbox(w, .035, d, tm, 0, .365, 0, .015), rbox(w - .12, .02, d - .12, woodM(darker(c, .85)), 0, .12, 0, .006));
          g.add(box(.3, .03, .22, '#2f5d62', w*.2, .14, 0), box(.26, .025, .19, '#d9b36c', w*.2, .17, .01));
          onTop();
          if (hasPlacedItems) break;
          g.add(rbox(.38, .015, .24, woodM('#6b543f'), -w*.2, .4, 0, .006), box(.22, .025, .16, '#e6dccd', -w*.22, .415, 0));
          g.add(lathe([[0, 0], [.025, 0], [.035, .07], [.034, .08]], ceramic({side:THREE.DoubleSide}), -w*.12, .415, .06, 20));
          vase(g, w*.24, .4, -.05, .055, .18, '#e9e2d6', R);
          break;
        }
        case 'tvstand': {
          const sm = mat(c, {roughness:.5}), n = Math.max(2, Math.round(w/.6));
          legs(g, w, d, .1, blackMetal(), .08, .012);
          g.add(rbox(w, .4, d - .02, sm, 0, .1, -.01, .01));
          fronts(g, -w/2 + .005, .105, w - .01, .39, d/2 - .02, n, 1, sm, 'edge');
          slots = {body:[sm]};
          break;
        }
        case 'rug':
          [[w, d, .01, c, 0], [w - .16, d - .16, .002, darker(c, .82), .01], [w - .26, d - .26, .002, lighter(c, .12), .0115]].forEach(([a, b, h, cc, y]) => {
            const r = box(a, h, b, mat(cc, {roughness:1}), 0, y + .002); r.castShadow = false; g.add(r);
          });
          slots = {body:[mat(c, {roughness:1}), [mat(darker(c, .82), {roughness:1}), .82], [mat(lighter(c, .12), {roughness:1}), 1.1]]};
          break;
        case 'plant': {
          const r = Math.min(w, d)/2, H = .9 + r*1.6, pot = mat('#d9d2c5', {roughness:.6}), lm = [mat('#5f8f4e', {roughness:.6, side:THREE.DoubleSide}), mat('#79a862', {roughness:.6, side:THREE.DoubleSide})];
          g.add(lathe([[0, 0], [r*.4, 0], [r*.44, .02], [r*.54, .36], [r*.57, .4], [r*.52, .4], [r*.5, .37], [0, .37]], pot, 0, 0, 0, 36), cyl(r*.49, r*.49, .005, '#4a3a2c', 0, .368, 0, 28));
          g.add(rod([0, .37, 0], [.02, H*.62, -.01], .016, '#6b5540', .009));
          const N = 20 + Math.round(r*36), sc = Math.sqrt(r/.25);
          for (let k = 0; k < N; k++){
            const t = k/N, a = k*2.399 + R()*.3, len = (.14 + R()*.08)*(1.1 - t*.4)*sc, s0 = .03 + R()*.08*sc, p = new THREE.Group();
            p.position.set(0, H*(.42 + .58*t), 0); p.rotation.set(0, -a, .1 + t*.5 + R()*.3, 'YXZ');
            const lf = blob(len/2, .005, len*.27, lm[k % 2], s0 + len/2, 0, 0, 16); lf.rotation.z = -.3;
            p.add(box(s0, .005, .005, '#6f8f4a', s0/2, 0, 0), lf); g.add(p);
          }
          break;
        }
        case 'table': {
          const tm = mat(c, {roughness:.4}), lw = woodM(darker(c, .55)), ns = Math.max(1, Math.round(w/.62)), top = .75;
          [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([a, b]) => g.add(rod([a*(w/2 - .08), 0, b*(d/2 - .08)], [a*(w/2 - .1), .715, b*(d/2 - .1)], .016, lw, .026)));
          g.add(rbox(w, .035, d, tm, 0, .715, 0, .012), box(w - .22, .07, d - .22, lw, 0, .645));
          slots = {top:[tm], legs:[lw]};
          onTop();
          if (hasPlacedItems) break;
          g.add(box(w*.7, .003, .32, fabric('#b9a58c'), 0, top, 0));
          for (let i = 0; i < ns; i++) [-1, 1].forEach(s => {
            const x = -w/2 + w/ns*(i + .5), z = s*(d/2 - .17);
            g.add(box(.38, .003, .28, fabric('#e7dfd1'), x, top, z)); plate(g, .12, x, top + .003, z);
            g.add(cyl(.03, .026, .1, mat('#dfeef3', {transparent:true, opacity:.35, roughness:.05}), x + .15, top + .003, z - s*.1, 16));
          });
          vase(g, 0, top + .003, 0, .06, .2, '#e9e2d6', R);
          break;
        }
        case 'roundtable': {
          const b = Math.min(.25, w*.3, d*.3), lw = woodM('#4a3e33'), top = .75;
          const tabletop = cyl(1, 1, .035, mat(c, {roughness:.4}), 0, .715, 0, 64);
          tabletop.scale.set(w/2, 1, d/2);
          g.add(lathe([[b, 0], [b, .015], [b*.8, .035], [.06, .12], [.045, .35], [.05, .6], [.12, .69], [.18, .715]], lw, 0, 0, 0, 40), tabletop);
          slots = {top:[tabletop.material], legs:[lw]};
          onTop();
          if (hasPlacedItems) break;
          const places = App.geom.roundTablePlaces(f.w);
          for (let k = 0; k < places; k++){
            const a = k*Math.PI*2/places + .4;
            plate(g, .11, Math.cos(a)*Math.max(0,w/2-.17), top, Math.sin(a)*Math.max(0,d/2-.17));
          }
          vase(g, 0, top, 0, .05, .18, '#e9e2d6', R);
          break;
        }
        case 'counter': {
          const cm = mat(c, {roughness:.45}), stone = mat('#dcd7cf', {roughness:.22}), n = Math.max(1, Math.round(w/.6)), fz = d/2 - .04;
          g.add(box(w - .01, .1, d - .1, '#4a4641', 0, 0, -.05), box(w, .72, d - .04, cm, 0, .1, -.02));
          fronts(g, -w/2, .64, w, .18, fz, n, 1, cm, 'bar'); fronts(g, -w/2, .1, w, .54, fz, n, 1, cm, 'bar', .56);
          g.add(rbox(w + .01, .04, d, stone, 0, .82, 0, .004));
          onTop();
          g.add(box(w, .62, .01, mat('#efece6', {roughness:.3}), 0, .86, bz + .005));
          g.add(box(w, .7, .33, cm, 0, 1.48, bz + .165)); fronts(g, -w/2, 1.48, w, .7, bz + .33, n, 1, cm, 'bar', 1.56);
          g.add(box(w - .04, .01, .02, glowMat('#fff7e6', '#ffe9c4', .8), 0, 1.47, bz + .29));
          for (const side of [-1,1]) lampSource(g,[side*w*.26,1.448,bz+.29],'#ffe5bc',1.55,2.2,[0,-1,.12],1.06);
          if (!hasPlacedItems && w >= .8){
            g.add(rbox(.36, .018, .25, woodM('#c9a27a'), -w/2 + .3, .86, .0, .005));
            [.07, .06, .05].forEach((r, i) => g.add(cyl(r, r, .16 - i*.03, mat(['#e9e2d6', '#d6cfc3', '#bfb6a8'][i], {roughness:.4}), w/2 - .15 - i*.15, .86, bz + .1, 24)));
            g.add(cyl(.05, .045, .14, ceramic({roughness:.3}), w/2 - .6, .86, bz + .1, 20));
            for (let k = 0; k < 4; k++) g.add(rod([w/2 - .6, .9, bz + .1], [w/2 - .6 + (k - 1.5)*.018, 1.1, bz + .1 + (k % 2 - .5)*.02], .005, woodM('#8d7258'), .006, 6));
          }
          break;
        }
        case 'stove': {
          const sm = mat('#b9bec3', {metalness:.8, roughness:.3});
          g.add(rbox(w, .012, d, mat('#0d0d0e', {roughness:.06, metalness:.3}), 0, .862, 0, .004));
          (w/d > 1.4 ? [[-w/4, 0], [w/4, 0]] : [[-w/4,-d/4],[w/4,-d/4],[-w/4,d/4],[w/4,d/4]]).forEach(([x, z]) => {
            g.add(cyl(.085, .09, .008, '#2b2b2b', x, .874, z, 32), cyl(.045, .05, .014, mat('#6b5a45', {metalness:.7, roughness:.35}), x, .874, z, 28), cyl(.028, .028, .022, '#1a1a1a', x, .874, z, 20));
            for (let k = 0; k < 5; k++){ const a = k*Math.PI*2/5; g.add(rot(box(.07, .014, .012, '#1c1c1c', x + Math.cos(a)*.1, .874, z + Math.sin(a)*.1), 0, -a)); }
            g.add(cyl(.02, .022, .018, '#222', x, .874, d/2 - .04, 20));
          });
          onTop();
          g.add(rbox(w, .06, .5, sm, 0, 1.55, bz + .25, .01), box(.3, .72, .26, sm, 0, 1.61, bz + .13));
          g.add(rot(box(w - .02, .3, .008, mat('#15181b', {roughness:.05, metalness:.5}), 0, 1.58, bz + .38), -.9), box(.16, .012, .003, mat('#101214', {emissive:'#6fd0ff', emissiveIntensity:.6}), 0, 1.575, bz + .502));
          break;
        }
        case 'ksink': {
          const st = mat('#c7ccd1', {metalness:.85, roughness:.28}), inner = mat('#9aa1a8', {metalness:.8, roughness:.35}), two = App.geom.sinkBasins(f.w) === 2, bw = two ? w*.42 : w*.7, bd = d*.66;
          g.add(box(w, .008, d, st, 0, .862, 0));
          (two ? [-w*.23, w*.23] : [0]).forEach(x => g.add(shell(bw, bd, .02, .015, .04, st, x, .862, .03), box(bw - .03, .002, bd - .03, inner, x, .87, .03), cyl(.03, .03, .003, chrome(), x, .872, .03, 20)));
          const fx = two ? 0 : w*.3, cm = chrome();
          onTop();
          g.add(cyl(.025, .028, .03, cm, fx, .87, bz + .06, 20), tube([[fx, .9, bz + .06], [fx, 1.12, bz + .06], [fx, 1.17, bz + .1], [fx, 1.14, bz + .18], [fx, 1.08, bz + .2]], .012, cm));
          g.add(rot(box(.012, .012, .09, cm, fx + .035, .98, bz + .09), -.3));
          break;
        }
        case 'fridge': {
          const fm = mat(c, {metalness:.45, roughness:.28}), h = 1.8, fz = d/2 - .05;
          g.add(box(w - .02, .06, d - .06, '#2a2c2e', 0, 0, -.03), rbox(w, h - .06, d - .05, fm, 0, .06, -.025, .02), box(w - .01, h - .07, .003, '#2a2c2e', 0, .065, fz + .0015));
          if (w > .85){
            [-1, 1].forEach(s => { g.add(rbox(w/2 - .004, h - .08, .04, fm, s*w/4, .07, fz + .023, .012)); pull(g, .8, true, s*.035, 1.05, fz + .043); });
            g.add(box(.1, .14, .003, screenMat('#2a6f8f'), -w/4, 1.25, fz + .044));
          } else {
            g.add(rbox(w - .006, 1.06, .04, fm, 0, .72, fz + .023, .012), rbox(w - .006, .64, .04, fm, 0, .07, fz + .023, .012));
            pull(g, .5, true, -w/2 + .06, 1.05, fz + .043); pull(g, w*.5, false, 0, .64, fz + .043);
            g.add(box(.08, .1, .003, screenMat('#2a6f8f'), w*.22, 1.4, fz + .044));
          }
          break;
        }
        case 'toilet': {
          const cer = ceramic(), Rb = w*.45, zc = bz + d*.62, kz = (d*.37)/Rb, cm = chrome();
          g.add(rbox(w*.88, .4, d*.24, cer, 0, .36, bz + d*.12, .04), rbox(w*.92, .03, d*.27, cer, 0, .76, bz + d*.135, .012), cyl(.022, .022, .006, cm, 0, .79, bz + d*.135, 20));
          const ped = lathe([[0, 0], [Rb*.62, 0], [Rb*.66, .02], [Rb*.56, .12], [Rb*.62, .22], [Rb*.92, .33], [Rb, .37]], cer, 0, 0, zc, 40);
          const seat = cyl(Rb*1.01, Rb*1.01, .022, mat('#f4f4f2', {roughness:.2}), 0, .37, zc, 40), lid = cyl(Rb*.97, Rb*.99, .02, mat('#f4f4f2', {roughness:.2}), 0, .392, zc, 40);
          ped.scale.z = seat.scale.z = lid.scale.z = kz; g.add(ped, seat, lid);
          [-1, 1].forEach(s => g.add(box(.03, .02, .03, cm, s*w*.18, .39, zc - Rb*kz - .005)));
          break;
        }
        case 'vanity': {
          const vm = mat(c, {roughness:.5}), stone = mat('#fafafa', {roughness:.18}), nb = App.geom.vanityBasins(f.w), cd = d - .04, cm = chrome();
          g.add(rbox(w, .45, cd, vm, 0, .33, bz + cd/2, .008));
          fronts(g, -w/2 + .005, .335, w - .01, .44, d/2 - .04, nb, 2, vm, 'edge');
          slots = {body:[vm]};
          g.add(rbox(w, .03, d, stone, 0, .78, 0, .006));
          onTop();
          const rb = Math.min(.19, w/nb*.36);
          for (let i = 0; i < nb; i++){
            const x = nb === 1 ? 0 : (i ? w/4 : -w/4);
            g.add(lathe([[0, 0], [rb*.55, 0], [rb*.85, .03], [rb, .1], [rb*.97, .12]], ceramic({side:THREE.DoubleSide}), x, .81, .03, 40), cyl(.018, .018, .003, cm, x, .812, .03, 16));
            g.add(cyl(.02, .022, .02, cm, x, .81, bz + .06, 16), tube([[x, .83, bz + .06], [x, 1.03, bz + .06], [x, 1.07, bz + .11], [x, 1.03, bz + .15]], .01, cm), rot(box(.01, .01, .06, cm, x, 1.05, bz + .04), .4));
          }
          const mw = Math.min(w*.9, nb*.7);
          g.add(rbox(mw + .02, .82, .02, glowMat('#fff7e6', '#ffe9c4', .9), 0, 1.14, bz + .01, .01), box(mw, .8, .01, mirror(), 0, 1.15, bz + .025));
          lampSource(g,[0,1.58,bz+.05],'#ffe9cd',2.8,2.8,[0,-.22,1],1.2);
          g.add(cyl(.028, .028, .12, mat('#c8b8a6', {roughness:.3}), w/2 - .08, .81, bz + .1, 16), rbox(.18, .03, .12, fabric('#e9e2d6'), -w/2 + .12, .81, .05, .012));
          break;
        }
        case 'shower': {
          const cm = chrome(), x = -w/4;
          g.add(rbox(w, .05, d, mat('#f4f4f2', {roughness:.3}), 0, 0, 0, .01), box(w*.6, .003, .05, mat('#9aa1a8', {metalness:.8, roughness:.3}), 0, .05, bz + .08));
          [[w, .01, 0, d/2 - .005], [.01, d, w/2 - .005, 0]].forEach(([gw, gd, px, pz]) => { const p = box(gw, 1.95, gd, materials.glassMat, px, .05, pz); p.castShadow = false; g.add(p); });
          g.add(box(.02, 1.95, .02, materials.frameMat, w/2 - .01, .05, d/2 - .01), box(.02, 1.95, .03, materials.frameMat, -w/2 + .01, .05, d/2 - .005), box(.03, 1.95, .02, materials.frameMat, w/2 - .005, .05, bz + .01));
          g.add(box(w, .015, .02, materials.frameMat, 0, 1.985, d/2 - .005), box(.02, .015, d, materials.frameMat, w/2 - .005, 1.985, 0));
          g.add(rbox(.14, .1, .04, cm, x, 1.0, bz + .02, .01), rod([x, 1.1, bz + .03], [x, 1.95, bz + .03], .012, cm));
          g.add(tube([[x, 1.95, bz + .03], [x, 2.02, bz + .06], [x, 2.03, bz + .22]], .01, cm), rbox(.24, .012, .24, cm, x, 2.02, bz + .25, .004));
          g.add(rot(cyl(.015, .02, .2, cm, x + .1, 1.25, bz + .05, 16), .25), blob(.03, .012, .03, cm, x + .1, 1.47, bz + .08, 16));
          g.add(box(.26, .012, .1, ceramic(), w/2 - .2, 1.2, bz + .05));
          [['#e6dccd', .03, .18], ['#2f5d62', .025, .15], ['#f4f4f2', .028, .12]].forEach(([cc, r, hh], i) => g.add(cyl(r, r, hh, mat(cc, {roughness:.3}), w/2 - .28 + i*.07, 1.212, bz + .05, 16)));
          break;
        }
        case 'bathtub': {
          const cer = ceramic(), h = .56, t = .07, cm = chrome();
          g.add(shell(w, d, h, t, .14, cer), box(w - .1, .12, d - .1, cer, 0, 0, 0), box(w - 2*t + .004, .004, d - 2*t + .004, mat('#bfe0ea', {roughness:.03, transparent:true, opacity:.6}), 0, .4, 0));
          const fx = w/2 - t/2;
          onTop();
          g.add(tube([[fx, h - .02, 0], [fx, h + .1, 0], [fx - .06, h + .13, 0], [fx - .13, h + .09, 0]], .014, cm));
          [-1, 1].forEach(s => g.add(cyl(.02, .02, .04, cm, fx, h, s*.1, 16)));
          g.add(rot(rbox(.08, .16, .3, cer, -w/2 + t + .06, h - .12, 0, .04), 0, 0, -.5), rbox(.22, .05, .16, fabric('#e9e2d6'), fx - .05, h, d/2 - .1, .02));
          break;
        }
        case 'washer': case 'dryer': {
          const bm = mat(c, {roughness:.35}), R0 = Math.min(w, d)*.25, fz = d/2 - .02;
          g.add(box(w - .02, .04, d - .04, '#8f969b', 0, 0, -.02), rbox(w, .81, d - .02, bm, 0, .04, -.01, .025));
          g.add(box(w - .04, .1, .006, lighter(c, .3), 0, .72, fz + .003), rbox(.18, .07, .01, bm, -w/2 + .12, .735, fz + .006, .004));
          g.add(box(.12, .035, .003, screenMat('#1f6f6a'), w*.14, .745, fz + .007));
          const kn = cyl(.03, .03, .02, chrome(), -w*.02, .75, fz + .016, 28); kn.rotation.x = Math.PI/2; g.add(kn);
          const dr = new THREE.Mesh(new THREE.CircleGeometry(R0, 40), mat('#1b1f22', {roughness:.6})); dr.position.set(0, .4, fz + .004); g.add(dr);
          const rg = new THREE.Mesh(new THREE.TorusGeometry(R0 + .02, .022, 14, 48), mat('#c7cfd5', {metalness:.7, roughness:.25})); rg.position.set(0, .4, fz + .016); sh(rg); g.add(rg);
          const Rs = R0*1.42, cap = new THREE.Mesh(new THREE.SphereGeometry(Rs, 32, 12, 0, Math.PI*2, 0, .78), mat(f.type === 'dryer' ? '#4a4038' : '#26343d', {roughness:.04, metalness:.2, transparent:true, opacity:.8}));
          cap.rotation.x = Math.PI/2; cap.position.set(0, .4, fz + .012 - Rs*Math.cos(.78)); g.add(cap);
          g.add(box(w - .06, .004, .003, '#b9c3ca', 0, .08, fz + .002));
          break;
        }
        case 'crib': {
          const wm = woodM(c);
          g.add(rbox(w - .09, .12, d - .09, fabric('#ffffff'), 0, .3, 0, .04), box(w - .06, .025, d - .06, wm, 0, .28));
          [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([a, b]) => g.add(rbox(.045, .95, .045, wm, a*(w/2 - .022), 0, b*(d/2 - .022), .008), blob(.028, .028, .028, wm, a*(w/2 - .022), .97, b*(d/2 - .022), 14)));
          [-1, 1].forEach(s => {
            const z = s*(d/2 - .022), x = s*(w/2 - .022);
            g.add(rbox(w - .05, .035, .03, wm, 0, .88, z, .008), rbox(w - .05, .035, .03, wm, 0, .25, z, .008), rbox(.03, .035, d - .05, wm, x, .88, 0, .008), rbox(.03, .035, d - .05, wm, x, .25, 0, .008));
            for (let p = -w/2 + .09; p < w/2 - .05; p += .075) g.add(rod([p, .28, z], [p, .88, z], .009, wm, .009, 8));
            for (let p = -d/2 + .09; p < d/2 - .05; p += .075) g.add(rod([x, .28, p], [x, .88, p], .009, wm, .009, 8));
          });
          g.add(rbox(w*.5, .03, d - .14, fabric('#f3d9c9'), w*.12, .42, 0, .015), rbox(.3, .06, .2, fabric('#fbfaf7'), -w/2 + .22, .42, 0, .03));
          const bx = -w*.3 + .1, bear = '#c9a27a';
          g.add(blob(.05, .06, .045, bear, bx, .5, .12), blob(.045, .042, .04, bear, bx, .59, .12), blob(.016, .016, .01, bear, bx - .032, .625, .12), blob(.016, .016, .01, bear, bx + .032, .625, .12));
          slots = {frame:[wm]};
          break;
        }
        case 'beanbag': {
          const fab = mat(c, {roughness:.95});
          g.add(blob(w*.5, .3, d*.5, fab, 0, .3, 0, 40), blob(w*.42, .22, d*.22, fab, 0, .5, bz + d*.26, 32));
          slots = {upholstery:[fab]};
          break;
        }
        case 'sidetable': {
          if (f.topShape || f.height !== undefined){ slots = buildShapedTable(g, f, w, d, c); break; }
          const r = Math.min(w, d)/2, bm = blackMetal();
          const tabletop = cyl(1, .98, .025, mat(c, {roughness:.35}), 0, .52, 0, 64);
          tabletop.scale.set(w/2, 1, d/2);
          g.add(lathe([[r*.55, 0], [r*.55, .012], [.03, .035], [.018, .3], [.025, .5], [.08, .52]], bm, 0, 0, 0, 40), tabletop);
          slots = {top:[tabletop.material], legs:[bm]};
          onTop();
          if (hasPlacedItems) break;
          g.add(box(.16, .02, .12, '#4f6b8a', -r*.25, .545, 0));
          vase(g, r*.35, .545, -r*.1, .035, .12, '#e9e2d6', R, false);
          break;
        }
        case 'drape': slots = buildDrape(g, f, elevation.height, c); break;
        case 'wallart': slots = buildWallArt(g, f, elevation.height, c); break;
        case 'walllamp': slots = buildWallLamp(g, f, elevation.height, c); break;
        case 'tablelamp': slots = buildTableLamp(g, f, w, d, c); break;
        case 'floorlamp': {
          const r = Math.min(w, d)/2, lm = mat(c, {roughness:.35, metalness:.5});
          g.add(lathe([[0, 0], [r*.55, 0], [r*.58, .012], [r*.5, .03], [.02, .035]], lm, 0, 0, 0, 40), rod([0, .03, 0], [0, 1.36, 0], .011, lm));
          g.add(lathe([[r*.85, 0], [r*.55, .36]], glowMat('#f6ecd9', '#ffdca0', .45), 0, 1.22, 0, 48), blob(.035, .035, .035, glowMat('#fff', '#ffe2b0', 1.2), 0, 1.36, 0, 12));
          // The shade diffuses the bulb. Its thin rim must not project a hard circle across the room.
          for (const [radius, y] of [[r*.85,1.22],[r*.55,1.58]]){
            const rim=ring(radius,.004,lm,0,y,0); rim.castShadow=false; g.add(rim);
          }
          lampSource(g,[0,1.415,0],'#ffd19a',9.5,5.2);
          break;
        }
        case 'island': {
          const cm = mat(c, {roughness:.45}), stone = mat('#dcd7cf', {roughness:.2}), cd = d - .3, n = Math.max(1, Math.round((w - .1)/.6)), cab = new THREE.Group(), fz = cd/2 - .03;
          cab.add(box(w - .12, .1, cd - .08, '#4a4641', 0, 0, -.04), box(w - .1, .74, cd - .03, cm, 0, .1, -.015));
          fronts(cab, -w/2 + .05, .64, w - .1, .2, fz, n, 1, cm, 'bar'); fronts(cab, -w/2 + .05, .1, w - .1, .54, fz, n, 1, cm, 'bar', .56);
          cab.rotation.y = Math.PI; cab.position.z = bz + cd/2; g.add(cab);                    // 柜门朝 -z，+z 侧留出吧台挑空
          g.add(rbox(w, .05, d, stone, 0, .84, 0, .006));
          [-1, 1].forEach(s => g.add(box(.04, .84, d, stone, s*(w/2 - .02), 0, 0)));             // 瀑布式侧板
          slots = {top:[stone], body:[cm]};
          onTop();
          if (hasPlacedItems) break;
          g.add(lathe([[0, 0], [.06, 0], [.14, .06], [.15, .07]], mat('#6b543f', {roughness:.5, side:THREE.DoubleSide}), w*.22, .89, 0, 32));
          for (let k = 0; k < 4; k++) g.add(blob(.04, .04, .04, ['#d98c4a', '#9fbf5a', '#b5463a', '#e6c14f'][k], w*.22 + Math.cos(k*1.6)*.05, .935 + (k === 3 ? .04 : 0), Math.sin(k*1.6)*.05, 14));
          vase(g, -w*.25, .89, -.05, .05, .22, '#e9e2d6', R);
          break;
        }
        case 'barstool': {
          const r = Math.min(w, d)/2, bm = blackMetal(), sy = .7;
          [[1,1],[1,-1],[-1,1],[-1,-1]].forEach(([a, b]) => g.add(rod([a*r*.72, 0, b*r*.72], [a*r*.4, sy, b*r*.4], .011, bm)));
          g.add(ring(Math.SQRT2*r*(.72 - .32*.4), .008, bm, 0, .28, 0), cyl(r*.55, r*.55, .02, bm, 0, sy - .01, 0, 32));
          g.add(lathe([[0, 0], [r*.85, 0], [r*.95, .02], [r*.97, .045], [r*.9, .07], [0, .075]], mat(c, {roughness:.6}), 0, sy, 0, 40));
          slots = {upholstery:[mat(c, {roughness:.6})], frame:[bm]};
          break;
        }
        case 'waterheater': {
          const r = Math.min(d/2, .23), L = w - .06, yc = 1.95, zc = bz + r + .02, tm = mat(c, {roughness:.35}), cp = mat('#cfd4d8', {roughness:.4});
          const tank = mesh(new THREE.CylinderGeometry(r, r, L, 40), tm); tank.rotation.z = Math.PI/2; tank.position.set(0, yc, zc); g.add(tank);
          [-1, 1].forEach(s => g.add(blob(.035, r*.99, r*.99, cp, s*L/2, yc, zc, 32), box(.05, r*1.1, .02, '#9a9ea3', s*L*.3, yc - r*.55, bz + .01)));
          g.add(rbox(.2, .09, .02, '#e7eaec', L*.18, yc - .05, zc + r*.93, .008), box(.07, .03, .002, screenMat('#2f8f7a'), L*.18 - .04, yc - .02, zc + r*.93 + .011));
          [[-L*.3, '#3b7bbf'], [-L*.18, '#c0463a']].forEach(([x, cc]) => g.add(rod([x, yc - r*.8, zc], [x, 1.3, zc], .012, metal()), cyl(.02, .02, .03, cc, x, 1.5, zc, 12)));
          break;
        }
        case 'tv': {
          const th = M(elevation.height), standing = f.placement?.kind === 'surface';
          const yb = standing ? M(App.furnitureHeight.standHeight) : 0, z = standing ? 0 : bz + .04;
          if (standing){
            const foot = App.furnitureHeight.standFootprint(f);
            g.add(box(M(foot.w), .012, M(foot.d), '#303030'), box(Math.min(w*.18,.22), yb-.012, .032, '#262626', 0, .012));
          } else {
            g.add(rbox(w*.6, th*.6, .03, '#222', 0, th*.2, bz + .015, .01));
          }
          const trim = Math.min(th*.9 / .022, w*.9 / .016, 1);
          g.add(rbox(w, th, .025, mat('#18181a', {roughness:.4, metalness:.3}), 0, yb, z, .004),
            box(w-.016*trim, th-.022*trim, .002, screenMat('#1f2b3a'), 0, yb+.014*trim, z+.0135),
            box(Math.min(w*.1,.04), .006*trim, .002, '#8a8a8e', 0, yb+.004*trim, z+.0135));
          break;
        }
        case 'aircon': {
          const am = mat(c, {roughness:.3}), h = 1.8, fz = d/2 - .005;
          g.add(rbox(w, .06, d, '#cfd3d6', 0, 0, 0, .015), rbox(w - .01, h - .06, d - .01, am, 0, .06, 0, .06));
          g.add(rbox(w - .06, 1.0, .01, mat(lighter(c, .4), {roughness:.12}), 0, .22, fz, .005), box(w - .1, .42, .01, '#3d4145', 0, 1.28, fz));
          for (let i = 0; i < 8; i++) g.add(rot(box(w - .11, .012, .03, '#e4e7ea', 0, 1.3 + i*.05, fz + .008), -.35));
          g.add(box(.1, .035, .003, mat('#101214', {emissive:'#4fb3a5', emissiveIntensity:.7}), 0, 1.12, fz + .006));
          for (let i = 0; i < 8; i++) g.add(box(w - .12, .005, .004, '#b9bfc4', 0, .09 + i*.015, fz + .002));
          break;
        }
        case 'acwall': {
          const h = .3, am = mat(c, {roughness:.3}), s = new THREE.Shape();
          s.moveTo(0, .02); s.lineTo(0, h); s.lineTo(d*.75, h); s.quadraticCurveTo(d, h, d, h*.55); s.quadraticCurveTo(d, 0, d*.55, 0); s.lineTo(.02, 0); s.lineTo(0, .02);
          const geo = new THREE.ExtrudeGeometry(s, {depth:w - .02, bevelEnabled:true, bevelThickness:.01, bevelSize:.006, bevelSegments:3, curveSegments:16});
          geo.rotateY(-Math.PI/2); geo.translate((w - .02)/2, 2.2, bz); g.add(mesh(geo, am));
          g.add(box(w - .12, .004, .07, '#3a3d40', 0, 2.19, bz + d*.55), rot(box(w - .12, .008, .06, am, 0, 2.18, bz + d*.72), .35));
          g.add(box(.06, .018, .002, mat('#101214', {emissive:'#4fb3a5', emissiveIntensity:.7}), w*.3, 2.2 + h*.5, bz + d + .007));
          for (let i = 0; i < 6; i++) g.add(box(w - .12, .003, .008, '#d5d9dc', 0, 2.2 + h + .006, bz + .03 + i*.022));
          break;
        }
        case 'dishwasher': {
          const dm = mat(c, {metalness:.55, roughness:.28}), fz = d/2 - .02;
          g.add(box(w - .01, .08, d - .07, '#3a3834', 0, 0, -.035), box(w - .005, .76, d - .03, '#8b9095', 0, .08, -.015));
          g.add(rbox(w - .006, .7, .02, dm, 0, .085, fz, .004), box(w - .006, .055, .02, '#26282a', 0, .785, fz));
          for (let i = 0; i < 4; i++) g.add(box(.012, .006, .002, mat('#101214', {emissive:i ? '#6fd0ff' : '#7fe08a', emissiveIntensity:.8}), w*.1 + i*.03, .81, fz + .011));
          pull(g, w*.6, false, 0, .74, fz + .01);
          break;
        }
        case 'ovencol': {
          const cm = mat(c, {roughness:.5}), h = 2.1, fz = d/2 - .02, frm = mat('#1c1d1f', {roughness:.3, metalness:.5}), gl = mat('#0b0c0d', {roughness:.03, metalness:.6});
          g.add(box(w - .02, .08, d - .06, '#4a4641', 0, 0, -.03), box(w, h - .08, d - .02, cm, 0, .08, -.01));
          fronts(g, -w/2, .08, w, .6, fz, 1, 2, cm, 'bar'); fronts(g, -w/2, 1.78, w, h - 1.8, fz, 1, 1, cm, 'bar', 1.84);
          [[.7, .58], [1.3, .46]].forEach(([y, ah]) => {
            g.add(box(w - .02, ah - .01, .02, frm, 0, y, fz + .01), box(w - .1, ah*.52, .003, gl, 0, y + ah*.1, fz + .021), box(w - .04, .06, .003, '#2a2c2e', 0, y + ah - .075, fz + .021));
            g.add(box(.08, .022, .002, mat('#101214', {emissive:'#ff9a3c', emissiveIntensity:.7}), 0, y + ah - .056, fz + .023));
            pull(g, w*.7, false, 0, y + ah*.72, fz + .02);
          });
          break;
        }
        case 'purifier': {
          const pm = mat(c, {roughness:.45}), h = .72;
          g.add(rbox(w, h, d, pm, 0, 0, 0, Math.min(w, d)*.2), rbox(w - .05, .006, d - .05, '#8d959b', 0, h - .002, 0, .02));
          for (let i = 0; i < 7; i++) g.add(box(w - .07, .004, .006, '#6f777d', 0, h + .002, -d/2 + .05 + i*(d - .1)/6));
          g.add(rbox(w - .06, .42, .006, fabric('#c8ccd0'), 0, .06, d/2 - .001, .01));
          const rg = new THREE.Mesh(new THREE.TorusGeometry(.03, .004, 8, 32), mat('#101214', {emissive:'#4fb3a5', emissiveIntensity:.8})); rg.position.set(0, .6, d/2 + .002); g.add(rg);
          break;
        }
        case 'officechair': {
          const r = Math.min(w, d)*.46, dk = darker(c, .75), bm = mat('#2b2b2d', {roughness:.45}), cm = chrome();
          for (let k = 0; k < 5; k++){
            const a = k*Math.PI*2/5, tx = Math.sin(a)*r*.95, tz = Math.cos(a)*r*.95;
            g.add(rod([0, .1, 0], [tx, .07, tz], .022, bm, .014, 10), cyl(.008, .008, .03, bm, tx, .04, tz, 8), rot(cyl(.026, .026, .03, '#111', tx, .026 - .015, tz, 16), 0, a, Math.PI/2));
          }
          g.add(cyl(.05, .06, .05, bm, 0, .08, 0, 20), cyl(.025, .025, .22, cm, 0, .12, 0, 16), cyl(.036, .036, .12, bm, 0, .12, 0, 16), rbox(.22, .05, .22, bm, 0, .34, .02, .01));
          g.add(rbox(w*.78, .03, d*.72, bm, 0, .38, .04, .01), rbox(w*.8, .08, d*.74, fabric(c), 0, .4, .05, .035));
          g.add(tube([[0, .36, 0], [0, .38, bz + .12], [0, .6, bz + .07]], .02, bm));
          const bf = shell(w*.72, .6, .03, .025, .08, bm); bf.rotation.x = Math.PI/2 - .12; bf.position.set(0, .88, bz + .06); g.add(bf);
          g.add(rot(box(w*.68, .56, .006, mat(dk, {roughness:.85, transparent:true, opacity:.88, side:THREE.DoubleSide}), 0, .6, bz + .085), -.12), rot(rbox(w*.5, .08, .03, fabric(c), 0, .66, bz + .11, .015), -.12));
          g.add(rod([-.05, 1.14, bz + .025], [-.05, 1.22, bz + .015], .008, bm), rod([.05, 1.14, bz + .025], [.05, 1.22, bz + .015], .008, bm), rbox(w*.45, .12, .05, fabric(dk), 0, 1.2, bz + .02, .025));
          [-1, 1].forEach(s => g.add(box(.035, .22, .035, bm, s*w*.4, .42, .04), rbox(.07, .03, d*.4, bm, s*w*.4, .63, .04, .012)));
          slots = {upholstery:[fabric(c), [fabric(dk), .75]], frame:[bm]};
          break;
        }
        case 'piano': {
          const pk = mat(c, {roughness:.12, metalness:.1}), bd = d*.5, kz = bz + bd, h = 1.25, kd = d*.22 - .03, iv = mat('#faf8f3', {roughness:.3}), eb = mat('#111', {roughness:.25}), kw = (w - .12)/52;
          g.add(box(w, h, bd, pk, 0, 0, bz + bd/2), rbox(w + .02, .03, bd + .03, pk, 0, h, bz + bd/2 + .01, .008));
          [-1, 1].forEach(s => g.add(rbox(.06, .13, kd + .06, pk, s*(w/2 - .03), .6, kz + (kd + .06)/2, .01), box(.05, .6, .05, pk, s*(w/2 - .08), 0, kz + kd + .01), box(.06, .04, d - bd, pk, s*(w/2 - .08), 0, kz + (d - bd)/2)));
          g.add(box(w - .12, .08, kd + .05, pk, 0, .6, kz + (kd + .05)/2), box(w - .12, .1, .03, pk, 0, .68, kz + .015));
          for (let i = 0; i < 52; i++){
            const x = -w/2 + .06 + kw*(i + .5); g.add(box(kw - .0015, .022, kd, iv, x, .68, kz + .03 + kd/2));
            if (i < 51 && 'ACDFG'.includes('ABCDEFG'[i % 7])) g.add(box(kw*.58, .02, kd*.62, eb, x + kw/2, .7, kz + .03 + kd*.31));
          }
          g.add(rot(box(w*.42, .18, .012, pk, 0, .84, kz + .012), -.25));
          [-.06, 0, .06].forEach(x => g.add(box(.025, .012, .07, mat('#c9a35a', {metalness:.9, roughness:.3}), x, .05, kz + .03)));
          onTop();
          const mt = cyl(.0, .05, .2, woodM('#5a3e2b'), w*.3, h + .03, bz + bd/2, 4); mt.rotation.y = Math.PI/4; g.add(mt);
          g.add(rot(box(.14, .18, .015, woodM('#c9a27a'), -w*.3, h + .03, bz + .06), -.15), rot(box(.11, .14, .002, '#9fb3c2', -w*.3, h + .05, bz + .07), -.15));
          break;
        }
        case 'treadmill': {
          const tm = mat(c, {roughness:.55}), bm = mat('#2a2a2c', {roughness:.5}), al = mat('#9a9ea3', {metalness:.6, roughness:.4});
          g.add(rbox(w, .14, d - .25, tm, 0, .03, .125, .03), box(w - .16, .006, d - .5, '#141414', 0, .17, .15));
          [-1, 1].forEach(s => g.add(box(.07, .008, d - .45, al, s*(w/2 - .05), .17, .15)));
          [bz + .06, d/2 - .06].forEach(z => [-1, 1].forEach(s => g.add(box(.06, .03, .06, bm, s*(w/2 - .06), 0, z))));
          g.add(rbox(w, .22, .32, tm, 0, 0, bz + .16, .05));
          [-1, 1].forEach(s => g.add(rod([s*(w/2 - .06), .15, bz + .2], [s*(w/2 - .06), 1.15, bz + .3], .025, bm, .022), tube([[s*(w/2 - .06), 1.0, bz + .28], [s*(w/2 - .06), 1.0, bz + .5], [s*(w/2 - .07), .97, bz + .62]], .018, bm)));
          const cg = new THREE.Group(); cg.position.set(0, 1.2, bz + .31); cg.rotation.x = -.5;
          cg.add(rbox(w*.8, .2, .08, bm, 0, -.1, 0, .02), box(w*.4, .11, .004, screenMat('#2a5d8f'), 0, -.055, .041)); g.add(cg);
          break;
        }
        default: g.add(box(w, .8, d, c));
      }
      const tagged = new Map(Object.entries(slots).flatMap(([slot, list]) => list.map(entry => {
        const [m, shade = 1] = Array.isArray(entry) ? entry : [entry];
        return [asMat(m), {slot, shade}];
      })));
      for (const child of tagAccessories ? g.children : g.children.slice(0, accessories)) child.traverse(o => {
        const part = o.isMesh && tagged.get(o.material);
        if (!part) return;
        o.userData.slot = part.slot;
        if (part.shade !== 1) o.userData.shade = part.shade;
        // The catalogue lists rug finishes under their own surface.
        if (f.type === 'rug') o.userData.surface = 'rug';
      });
      // Convert legacy floor-referenced geometry into body-local coordinates once.
      // Surface-mounted decorations translate with the top but keep their own dimensions.
      if (!bodyLocal.has(f.type) && (datum.base !== 0 || elevation.height !== datum.height)){
        const base = M(datum.base), ratio = elevation.height / datum.height;
        const topShift = M(elevation.height - datum.height) - base;
        const body = new THREE.Group();
        for (const [i,child] of [...g.children].entries()){
          if (i < accessories) body.add(child);
          else child.position.y += topShift;
        }
        body.scale.y = ratio;
        body.position.y = -base*ratio;
        g.add(body);
        for (const [i,source] of (g.userData.emitters ?? []).entries()){
          source.position.y = i < accessoryLights ? (source.position.y-base)*ratio : source.position.y+topShift;
        }
      }
      g.position.set(wx(f.cx), M(elevation.base), wz(f.cy));
      g.rotation.y = -f.rot * Math.PI/180;       // 平面顺时针旋转 → 绕 Y 轴负向
      g.userData.fid = f.id;
      return g;
    }
    // art：挂画缓存的检查与释放（size 供自测；dispose 释放全部缓存画面，场景销毁时调用）。
    const art = {material:artMaterial, size:() => artCache.size,
      dispose(){ for (const material of artCache.values()) releaseArt(material); artCache.clear(); }};
    return {box, metal, buildFurniture, art};
  };
})();
