// 精细预览的窗外景色（示意）：每个外窗后放一张景色卡片，只在房间视角和漫游视角出现。
// 卡片不写深度、也不做深度测试，并最先绘制，所以只在原本露出背景的像素（透过玻璃）可见；
// 颜色只取决于视线方向，相当于无限远的景色，多张卡片重叠也不会错位。
// 卡片用 ShaderMaterial：不受房间裁剪面影响，接触阴影、窗洞补光和材质补丁都会自动忽略它。
// 景色为程序生成，不代表实际景观；不写入方案。

const W = 4096, H = 1024, SPAN = 60;         // 横向 360°，纵向仰角 ±60°
const CARD_DEPTH = 1, BORROWED_DEPTH = 3;
// 白天景色的增益：窗外应明显亮于室内墙面，否则窗洞发灰。
const DAY_GAIN = 1.08;

const VERTEX = `
varying vec3 vSceneryWorld;
void main(){
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vSceneryWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const FRAGMENT = `
uniform sampler2D dayMap;
uniform sampler2D nightMap;
uniform float yaw;
uniform float night;
uniform float intensity;
varying vec3 vSceneryWorld;
void main(){
  vec3 d = normalize( vSceneryWorld - cameraPosition );
  float u = fract( atan( d.z, d.x ) * 0.15915494 + 0.5 + yaw );
  float v = clamp( asin( clamp( d.y, -1.0, 1.0 ) ) * ${(90/SPAN/Math.PI).toFixed(6)} + 0.5, 0.002, 0.998 );
  vec3 day = texture2D( dayMap, vec2( u, v ) ).rgb * intensity;
  vec3 dark = texture2D( nightMap, vec2( u, v ) ).rgb;
  gl_FragColor = vec4( mix( day, dark, night ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// 固定种子，景色每次打开都一样。
function rng(seed){
  let s = seed >>> 0;
  return () => ((s = Math.imul(s ^ (s >>> 15), 1 | s) + 0x6d2b79f5 >>> 0) % 1e6)/1e6;
}

// 画布纵向只覆盖仰角 ±SPAN 度（窗外看到的范围），横向 360°。
const row = degrees => H/2 - degrees/(2*SPAN)*H;
const px = degrees => degrees/360*W;            // 水平角度 → 像素

// 首尾相接：跨过左右边界的图形在另一侧补画一次。
function wrapped(width, x, draw){
  draw(x);
  if (x < width) draw(x + W);
  if (x + width > W) draw(x - W);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v)*t));
const rgb = c => `rgb(${c[0]},${c[1]},${c[2]})`;

function hills(x){
  const a = x/W*Math.PI*2;
  return 1.1 + .7*Math.sin(a*2 + .7) + .45*Math.sin(a*5 + 2.1) + .25*Math.sin(a*11 + .4);
}

// 楼上看出去的城市：天空、远山、天际线，地平线以下由远到近一排排屋顶与树冠，最近处是街区绿地。
function paint(context, kind){
  const night = kind === 'night';
  const haze = night ? [38, 44, 70] : [214, 224, 231];
  const sky = context.createLinearGradient(0, 0, 0, H/2);
  for (const [stop, color] of night ? [[0, '#060b17'], [.6, '#121d35'], [.9, '#28304d'], [1, '#463c55']]
    : [[0, '#3f78bd'], [.45, '#7fa9d6'], [.85, '#c9dcea'], [1, '#e4ecf0']]) sky.addColorStop(stop, color);
  context.fillStyle = sky;
  context.fillRect(0, 0, W, H/2 + 1);
  const random = rng(20261214);
  if (!night){
    // 积云与薄云：仰角 4–40°，越低越扁越小。
    for (let i = 0; i < 70; i++){
      const elevation = 4 + random()**1.3*36, x = random()*W, y = row(elevation);
      const rx = px(3 + random()*9)*(.5 + elevation/40), ry = rx*(.16 + random()*.14), alpha = .22 + random()*.35;
      for (let k = 0; k < 4; k++){
        const ox = (random() - .5)*rx, oy = (random() - .5)*ry*.6, r = rx*(.45 + random()*.4);
        wrapped(r*2, x + ox - r, left => {
          const cx = left + r, g = context.createRadialGradient(cx, y + oy, 0, cx, y + oy, r);
          g.addColorStop(0, `rgba(255,255,255,${alpha})`); g.addColorStop(1, 'rgba(255,255,255,0)');
          context.save(); context.translate(cx, y + oy); context.scale(1, ry/rx); context.translate(-cx, -y - oy);
          context.fillStyle = g; context.fillRect(cx - r, y + oy - r, r*2, r*2); context.restore();
        });
      }
    }
  } else {
    for (let i = 0; i < 220; i++){
      context.fillStyle = `rgba(220,228,255,${.2 + random()*.5})`;
      context.fillRect(random()*W, row(10 + random()*48), 1.6, 1.6);
    }
  }
  // 远山
  context.fillStyle = night ? '#151c2e' : '#b4c2cd';
  context.beginPath(); context.moveTo(0, H/2 + 2);
  for (let x = 0; x <= W; x += 8) context.lineTo(x, row(hills(x)));
  context.lineTo(W, H/2 + 2); context.closePath(); context.fill();
  // 天际线：远处的高楼，偶有成簇的塔楼。
  const towers = rng(125);
  for (let x = 0; x < W;){
    const width = px(.5 + towers()*2.2), cluster = Math.sin(x/W*Math.PI*6) > .3;
    const height = (.4 + towers()**2*(cluster ? 7 : 2.6));
    const shade = towers();
    const tone = night ? mix([16, 20, 34], [26, 30, 48], shade) : mix([178, 186, 196], [222, 222, 218], shade);
    const top = row(height);
    wrapped(width, x, left => {
      context.fillStyle = rgb(tone);
      context.fillRect(left, top, width, H/2 - top + 1);
      if (!night){ context.fillStyle = 'rgba(255,255,255,.22)'; context.fillRect(left, top, width*.4, H/2 - top + 1); }
      else {
        const lights = rng(Math.floor(x*13 + 5));
        for (let y = top + 3; y < H/2 - 1; y += 3) for (let i = 1; i < width - 1; i += 3){
          if (lights() > .26) continue;
          context.fillStyle = lights() < .05 ? 'rgba(190,215,255,.8)' : 'rgba(255,212,150,.85)';
          context.fillRect(left + i, y, 1.5, 1.2);
        }
      }
    });
    x += width + (towers() < .3 ? px(.3 + towers()*1.6) : 1);
  }
  // 地平线以下：底色从地平线雾色过渡到近处的绿地。
  const ground = context.createLinearGradient(0, H/2, 0, H);
  for (const [stop, color] of night ? [[0, '#262b40'], [.2, '#141824'], [1, '#07090d']]
    : [[0, '#c9d2d4'], [.12, '#aab4a8'], [.35, '#8f9f7e'], [1, '#6f7f5f']]) ground.addColorStop(stop, color);
  context.fillStyle = ground;
  context.fillRect(0, H/2, W, H/2);
  // 一排排街区：远处小而发灰，近处大而清楚；后画的近排盖住远排的下半部分。
  const blocks = rng(4242), ROWS = 44;
  for (let k = 0; k < ROWS; k++){
    const t = k/(ROWS - 1), top = -.25 - 40*t**1.9, scale = .6 + 16*t**1.6, fade = (1 - t)**4*.75;
    for (let x = -blocks()*px(2); x < W;){
      const width = px((.9 + blocks()*2.2)*scale*.35);
      const tree = blocks() < .28 + .2*t;
      const elevation = top - blocks()*.15*scale;
      const y = row(elevation);
      if (tree){
        const r = width*.45, g = night ? mix([12, 16, 18], haze, fade*.6) : mix(mix([70, 96, 62], [118, 140, 92], blocks()), haze, fade);
        const dark = mix(g, [0, 0, 0], .28), light = mix(g, [255, 255, 230], night ? 0 : .12);
        // 树冠：底部阴影 + 三团叶簇，顶上略亮。
        wrapped(r*2, x, left => {
          context.fillStyle = rgb(dark);
          context.beginPath(); context.ellipse(left + r, y + r*.55, r, r*.5, 0, 0, Math.PI*2); context.fill();
          context.fillStyle = rgb(g);
          for (const [ox, oy, k] of [[.55, .35, .62], [1.45, .38, .6], [1, .05, .7]]){
            context.beginPath(); context.arc(left + r*ox, y + r*oy, r*k, 0, Math.PI*2); context.fill();
          }
          context.fillStyle = rgb(light);
          context.beginPath(); context.arc(left + r*.9, y - r*.1, r*.32, 0, Math.PI*2); context.fill();
        });
      } else {
        const tall = px((.25 + blocks()*.6)*scale*.3), shade = blocks();
        const palette = [[196, 186, 168], [178, 150, 128], [170, 178, 186], [214, 206, 192], [150, 154, 158]];
        const base = palette[Math.floor(shade*palette.length)];
        const roof = night ? mix([20, 22, 30], haze, fade*.5) : mix(mix(base, [120, 118, 114], .45), haze, fade);
        const wall = night ? mix([14, 16, 24], haze, fade*.5) : mix(base, haze, fade);
        const roofDepth = Math.max(1, tall*.35);
        wrapped(width, x, left => {
          context.fillStyle = rgb(roof); context.fillRect(left, y, width, roofDepth);
          context.fillStyle = rgb(wall); context.fillRect(left, y + roofDepth, width, tall);
          // 窗：白天淡淡的格子，夜间部分亮灯。
          if (t > .15){
            const lights = rng(Math.floor(x*7 + k*131));
            const step = Math.max(2.5, 3*scale*.4);
            for (let wy = y + roofDepth + step*.6; wy < y + roofDepth + tall - step*.4; wy += step)
              for (let wx = left + step*.5; wx < left + width - step*.5; wx += step*1.4){
                const v = lights();
                if (night ? v > .3 : v > .7) continue;
                context.fillStyle = night ? 'rgba(255,208,140,.8)' : `rgba(110,128,148,${.25*(1 - fade)})`;
                context.fillRect(wx, wy, Math.max(1, step*.5), Math.max(1, step*.4));
              }
          }
        });
      }
      x += width + px(blocks()*.25*scale);
    }
    if (night && k % 3 === 2){
      // 街道路灯
      const lamps = rng(k*17 + 3);
      context.fillStyle = 'rgba(255,196,120,.85)';
      for (let x = lamps()*20; x < W; x += px(.8 + lamps()*.8)*scale*.4) context.fillRect(x, row(top - .2), 1.5 + t*2, 1.5 + t*2);
    }
  }
  if (night){
    // 城市光晕
    const glow = context.createLinearGradient(0, row(9), 0, H/2 + 6);
    glow.addColorStop(0, 'rgba(255,165,105,0)'); glow.addColorStop(1, 'rgba(255,165,105,.18)');
    context.fillStyle = glow; context.fillRect(0, row(9), W, H/2 + 6 - row(9));
  } else {
    // 地平线上的薄雾
    const mist = context.createLinearGradient(0, row(2.5), 0, row(-2));
    mist.addColorStop(0, 'rgba(226,234,238,0)'); mist.addColorStop(.55, 'rgba(226,234,238,.55)'); mist.addColorStop(1, 'rgba(226,234,238,0)');
    context.fillStyle = mist; context.fillRect(0, row(2.5), W, row(-2) - row(2.5));
  }
}

export function sceneryCanvas(kind = 'day'){
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  paint(canvas.getContext('2d'), kind);
  return canvas;
}

export function createScenery(ctx){
  const {THREE, scene, renderer} = ctx;
  const group = new THREE.Group();
  group.name = 'fine-scenery';
  group.userData.scenery = true;
  group.visible = false;
  scene.add(group);

  const textures = {};
  const texture = kind => {
    if (!textures[kind]){
      const map = new THREE.CanvasTexture(sceneryCanvas(kind));
      Object.assign(map, {colorSpace:THREE.SRGBColorSpace, generateMipmaps:false, minFilter:THREE.LinearFilter,
        magFilter:THREE.LinearFilter, wrapS:THREE.RepeatWrapping});
      textures[kind] = map;
    }
    return textures[kind];
  };
  const material = new THREE.ShaderMaterial({
    uniforms:{dayMap:{value:null}, nightMap:{value:null}, yaw:{value:0}, night:{value:0}, intensity:{value:1}},
    vertexShader:VERTEX, fragmentShader:FRAGMENT, side:THREE.DoubleSide, depthTest:false, depthWrite:false, fog:false,
  });
  material.userData.scenery = true;
  const plane = new THREE.PlaneGeometry(1, 1);
  let cards = [], state = {fine:false, portals:[], roomId:null, mode:'orbit', hour:10}, nightLevel = 0, yawDeg = 0;
  let disposed = false;

  // 玻璃白天反射景色（房间内很淡），夜间反射暗色景色；离开时还原。
  const glass = ctx.glassMat, saved = glass ? {envMap:glass.envMap, envMapIntensity:glass.envMapIntensity} : null;
  const envs = {};
  let pmrem = null, glassOwned = false;
  const envFor = kind => {
    if (!envs[kind]){
      try {
        pmrem ??= new THREE.PMREMGenerator(renderer);
        const source = texture(kind);
        source.mapping = THREE.EquirectangularReflectionMapping;
        envs[kind] = pmrem.fromEquirectangular(source).texture;
        source.mapping = THREE.UVMapping;
      } catch { envs[kind] = null; }
    }
    return envs[kind];
  };
  function dressGlass(visible){
    if (!glass) return;
    if (!visible){
      if (!glassOwned) return;
      const flip = Boolean(glass.envMap) !== Boolean(saved.envMap);
      glass.envMap = saved.envMap; glass.envMapIntensity = saved.envMapIntensity;
      if (flip) glass.needsUpdate = true;
      glassOwned = false;
      return;
    }
    const env = envFor(nightLevel > .5 ? 'night' : 'day');
    if (!env) return;
    const flip = !glass.envMap;
    glass.envMap = env;
    glass.envMapIntensity = nightLevel > .5 ? .5 : state.roomId || state.mode === 'walk' ? .12 : .6;
    if (flip) glass.needsUpdate = true;
    glassOwned = true;
  }

  function wanted(){
    if (!state.fine) return [];
    const portals = state.portals ?? [];
    if (state.roomId) return portals.filter(p => p.roomId === state.roomId && p.exterior && p.glazed !== false);
    if (state.mode === 'walk') return portals.filter(p => p.exterior && p.glazed !== false && !p.borrowed);
    return [];
  }

  function layout(list){
    for (const card of cards) group.remove(card);
    cards = list.map(p => {
      const mesh = new THREE.Mesh(plane, material);
      const n = new THREE.Vector3(p.normal[0], 0, p.normal[1]).normalize();
      const center = p.center.clone ? p.center.clone() : new THREE.Vector3(...p.center);
      mesh.position.copy(center).addScaledVector(n, -(p.borrowed ? BORROWED_DEPTH : CARD_DEPTH));
      mesh.lookAt(center);
      mesh.scale.set(p.width + 3 + (p.borrowed ? 3 : 0), p.height + 2 + (p.borrowed ? 1 : 0), 1);
      mesh.renderOrder = -1;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = false;
      mesh.userData.scenery = true;
      mesh.userData.windowId = p.windowId ?? null;
      group.add(mesh);
      return mesh;
    });
    // 景色正面朝向房间主外窗的外侧（方案无朝向，与日照估算一致）。
    const main = list.find(p => !p.borrowed) ?? list[0];
    if (main){
      const ox = -main.normal[0], oz = -main.normal[1];
      material.uniforms.yaw.value = -Math.atan2(oz, ox)/(Math.PI*2);
      yawDeg = Math.round(Math.atan2(oz, ox)*180/Math.PI);
    }
  }

  function refresh(){
    if (disposed) return;
    const list = wanted();
    const visible = list.length > 0;
    const signature = list.map(p => [p.roomId, p.windowId, p.center.x ?? p.center[0], p.center.z ?? p.center[2]].join(':')).join('|');
    if (signature !== group.userData.signature){
      group.userData.signature = signature;
      layout(list);
    }
    if (visible){
      material.uniforms.dayMap.value = texture('day');
      material.uniforms.nightMap.value = nightLevel > 0 ? texture('night') : material.uniforms.dayMap.value;
    }
    const t = Math.max(0, Math.min(1, (state.hour - 6)/12));
    material.uniforms.intensity.value = DAY_GAIN*(.45 + .55*Math.sin(Math.PI*t));
    material.uniforms.night.value = nightLevel;
    group.visible = visible;
    dressGlass(visible);
    ctx.invalidate?.();
  }

  return {
    group,
    // portals：精细模块的候选窗洞；roomId 仅在房间视角到达后给出。
    update(next){
      if (disposed) return;
      state = {...state, ...next};
      if ('night' in next) nightLevel = typeof next.night === 'number' ? Math.max(0, Math.min(1, next.night)) : next.night ? 1 : 0;
      refresh();
    },
    // 夜景开关或黄昏渐变（0 白天 … 1 夜间），灯光模块可以单独调用。
    setNight(value){
      if (disposed) return;
      nightLevel = typeof value === 'number' ? Math.max(0, Math.min(1, value)) : value ? 1 : 0;
      refresh();
    },
    visible:() => group.visible,
    dispose(){
      if (disposed) return;
      dressGlass(false);
      disposed = true;
      scene.remove(group);
      plane.dispose();
      material.dispose();
      for (const map of Object.values(textures)) map.dispose();
      for (const env of Object.values(envs)) env?.dispose();
      pmrem?.dispose();
      ctx.invalidate?.();
    },
    diagnostics(){
      return {visible:group.visible, cards:cards.length, kind:'procedural', yawDeg, night:nightLevel, estimated:true,
        glassReflection:glassOwned};
    },
  };
}
