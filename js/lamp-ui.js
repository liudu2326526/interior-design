// 灯具面板：亮度（滑杆 + 数值）、色温（常用档位 + 数值）与色块。
// 拖动或输入时只在 3D 中实时预览（App.view3d.previewLamp），松手或确认（change）才写入方案，一次可撤销。
// 吊顶灯具写 f.ceiling.kelvin / intensity，落地灯、台灯、壁灯写 f.light。
(() => {
  'use strict';
  const App = globalThis.App;
  const model = () => App.lampModel;

  function section(f){
    if (!model()?.isLamp(f)) return '';
    const {tr} = App.core, s = model().settings(f), [kMin, kMax] = model().KELVIN;
    const presets = model().PRESETS.map(k => `<button type="button" class="btn" data-kelvin-preset="${k}" aria-pressed="${s.kelvin === k}">${k} K</button>`).join('');
    return `<section id="fLight" data-lamp-panel="${App.core.esc(f.id)}"><h3>${tr('灯光', 'Lighting')} <small>${tr('亮度为示意', 'Brightness is illustrative')}</small></h3>
      <div class="form">
        <label class="full">${tr('亮度', 'Brightness')} (%)
          <span style="display:flex;gap:8px;align-items:center">
            <input id="fIntensityRange" type="range" min="0" max="100" step="1" value="${s.intensity}" style="flex:1" aria-label="${tr('亮度', 'Brightness')}">
            <input id="fIntensity" type="number" min="0" max="100" step="any" value="${s.intensity}" style="width:72px">
          </span></label>
        <label class="full">${tr('色温', 'Color temperature')} (K)
          <span style="display:flex;gap:8px;align-items:center">
            <span id="fLightSwatch" aria-hidden="true" style="width:22px;height:22px;border-radius:50%;border:1px solid rgba(0,0,0,.18);flex:none;background:${model().kelvinToHex(s.kelvin)}"></span>
            <input id="fKelvin" type="number" min="${kMin}" max="${kMax}" step="any" value="${s.kelvin}" style="width:96px">
          </span></label>
        <div class="full" role="group" aria-label="${tr('常用色温', 'Common colour temperatures')}" style="display:flex;flex-wrap:wrap;gap:6px">${presets}</div>
      </div>
      <p class="muted" data-lamp-note style="margin:6px 0 0">${note(f, s)}</p></section>`;
  }

  function note(f, s){
    const {tr} = App.core, lm = model().lumens({...f, ...(s.ceiling ? {ceiling:{...f.ceiling, ...s}} : {light:s})});
    const tone = s.kelvin <= 3200 ? tr('暖光', 'warm') : s.kelvin < 4500 ? tr('中性光', 'neutral') : tr('冷白光', 'cool white');
    return s.intensity === 0 ? tr('已关闭（亮度 0）', 'Off (brightness 0)')
      : tr(`约 ${lm} lm（默认光通量按亮度折算，示意）· ${tone}`, `About ${lm} lm (default output × brightness, illustrative) · ${tone}`);
  }

  // commit(fn) 为面板的写入函数（家具面板的 upd），fn(g) 修改草稿。
  function bind(f, commit){
    const root = App.core.$('#fLight');
    if (!root || !model()?.isLamp(f)) return;
    const range = root.querySelector('#fIntensityRange'), intensity = root.querySelector('#fIntensity');
    const kelvin = root.querySelector('#fKelvin'), swatch = root.querySelector('#fLightSwatch'), noteEl = root.querySelector('[data-lamp-note]');
    const read = () => {
      const s = model().settings(App.store.getF(f.id) || f);
      const k = kelvin.valueAsNumber, i = intensity.valueAsNumber;
      return {
        kelvin: Number.isFinite(k) && k >= model().KELVIN[0] && k <= model().KELVIN[1] ? k : s.kelvin,
        intensity: Number.isFinite(i) && i >= 0 && i <= 100 ? i : s.intensity,
        ceiling: s.ceiling,
      };
    };
    const show = s => {
      swatch.style.background = model().kelvinToHex(s.kelvin);
      noteEl.textContent = note(f, s);
      root.querySelectorAll('[data-kelvin-preset]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.kelvinPreset === s.kelvin)));
    };
    const preview = () => {
      const s = read();
      show(s);
      if (App.io.is3D?.()) App.view3d?.previewLamp?.(f.id, {kelvin:s.kelvin, intensity:s.intensity});
    };
    const save = patch => {
      const s = {...read(), ...patch};
      commit(g => {
        if (s.ceiling){ g.ceiling.kelvin = s.kelvin; g.ceiling.intensity = s.intensity; }
        else g.light = model().normalizeLight({kelvin:s.kelvin, intensity:s.intensity}) || undefined;
      });
    };
    range.oninput = () => { intensity.value = range.value; preview(); };
    range.onchange = () => save({intensity:range.valueAsNumber});
    intensity.oninput = () => { if (Number.isFinite(intensity.valueAsNumber)) range.value = String(intensity.valueAsNumber); preview(); };
    intensity.onchange = () => intensity.reportValidity() ? save({}) : App.panel.renderPanel();
    kelvin.oninput = preview;
    kelvin.onchange = () => kelvin.reportValidity() ? save({}) : App.panel.renderPanel();
    root.querySelectorAll('[data-kelvin-preset]').forEach(button => {
      button.onclick = () => { kelvin.value = button.dataset.kelvinPreset; save({kelvin:+button.dataset.kelvinPreset}); };
    });
  }

  App.lampUI = {section, bind};
})();
