// 灯具设置：吊顶灯具读 f.ceiling.kelvin / intensity，落地灯、台灯、壁灯读 f.light。
// 纯数据模块，浏览器、服务端（lib/codex/plan.mjs）和 Node 测试共用；亮度只用于显示，为示意值。
(() => {
  'use strict';
  const record = value => Object.prototype.toString.call(value) === '[object Object]';
  const KELVIN = [1800, 10000], INTENSITY = [0, 100];
  // 非吊顶灯具（f.light）与吊顶灯具（f.ceiling）。
  const LIGHT_TYPES = Object.freeze(['floorlamp', 'tablelamp', 'walllamp']);
  const CEILING_LIGHT_TYPES = Object.freeze(['downlight', 'spot', 'pendant', 'linear', 'track']);
  const DEFAULTS = Object.freeze({decor:{kelvin:2700, intensity:100}, ceiling:{kelvin:3000, intensity:100}});
  const PRESETS = Object.freeze([2700, 3000, 4000, 5000]);
  // 100% 时的默认光通量（lm），只作面板示意；线性灯按每米。
  const LUMENS = Object.freeze({downlight:600, spot:450, pendant:1200, linear:900, track:1200, floorlamp:1200, tablelamp:450, walllamp:400});

  const isLightType = type => LIGHT_TYPES.includes(type);
  const isCeilingLight = f => Boolean(f && CEILING_LIGHT_TYPES.includes(f.type));
  const isLamp = f => Boolean(f && (isLightType(f.type) || isCeilingLight(f)));
  const inRange = (value, [min, max]) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

  // 只保留合法字段；没有合法字段时返回 null（方案里省略 light）。
  function normalizeLight(raw){
    if (!record(raw)) return null;
    const light = {};
    if (inRange(raw.kelvin, KELVIN)) light.kelvin = Math.round(raw.kelvin);
    if (inRange(raw.intensity, INTENSITY)) light.intensity = Math.round(raw.intensity * 10) / 10;
    return Object.keys(light).length ? light : null;
  }

  function settings(f){
    if (!isLamp(f)) return null;
    const ceiling = isCeilingLight(f);
    const source = ceiling ? (record(f.ceiling) ? f.ceiling : f) : f.light;
    const base = ceiling ? DEFAULTS.ceiling : DEFAULTS.decor;
    const clean = normalizeLight(source) || {};
    return {kelvin:clean.kelvin ?? base.kelvin, intensity:clean.intensity ?? base.intensity, ceiling};
  }

  // Tanner Helland 黑体近似，再向白色混合约三成：2700–4000 K 与此前的暖白锚点相差不到约 5/255，
  // 高色温稍多混白，避免冷光发青。返回 0–255 的整数。
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  function kelvinToRGB(kelvin){
    const k = clamp(Number.isFinite(kelvin) ? kelvin : 3000, KELVIN[0], KELVIN[1]), t = k / 100;
    let r, g, b;
    if (t <= 66){
      r = 255;
      g = 99.4708025861 * Math.log(t) - 161.1195681661;
      b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    } else {
      r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
      g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
      b = 255;
    }
    const white = .3 + .15 * smooth(4000, 5500, k);
    const mix = v => Math.round(clamp(clamp(v, 0, 255) + (255 - clamp(v, 0, 255)) * white, 0, 255));
    return {r:mix(r), g:mix(g), b:mix(b)};
  }
  const hex = ({r, g, b}) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  const kelvinToHex = kelvin => hex(kelvinToRGB(kelvin));
  // 灯罩、灯泡等已有暖色按色温整体偏移：2700 K 时保持原色。
  function tint(baseHex, kelvin){
    const match = /^#?([0-9a-f]{6})$/i.exec(baseHex || '');
    if (!match) return kelvinToHex(kelvin);
    const n = parseInt(match[1], 16), at = kelvinToRGB(kelvin), ref = kelvinToRGB(DEFAULTS.decor.kelvin);
    return hex({r:Math.round(clamp((n >> 16 & 255) * at.r / ref.r, 0, 255)), g:Math.round(clamp((n >> 8 & 255) * at.g / ref.g, 0, 255)),
      b:Math.round(clamp((n & 255) * at.b / ref.b, 0, 255))});
  }

  // 默认光通量 × 亮度，示意值；线性灯按长度（mm）折算。
  function lumens(f){
    const s = settings(f);
    if (!s) return 0;
    const per = LUMENS[f.type] ?? 0, length = f.type === 'linear' ? Math.max(.1, (f.w ?? 1000) / 1000) : 1;
    return Math.round(per * length * s.intensity / 100);
  }

  const api = {LIGHT_TYPES, CEILING_LIGHT_TYPES, DEFAULTS, PRESETS, LUMENS, KELVIN, INTENSITY,
    isLamp, isLightType, isCeilingLight, normalizeLight, settings, kelvinToRGB, kelvinToHex, tint, lumens};
  globalThis.InteriorLampModel = api;
  if (globalThis.App) globalThis.App.lampModel = api;
})();
