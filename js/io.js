/* 导入导出、视图切换与 Studio 公开接口。
 * 依赖 App.core、App.store、App.plan、App.geom、App.dimensions、App.draw2d、App.panel、App.interact、App.importer、App.assistant、App.projects、App.tour。
 */
(() => {
  'use strict';
  const App = globalThis.App;

  /* ======================= 导入导出 ======================= */
  function download(name, blob){ const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
  function projectFileName(label, extension, includeScheme = true){
    const {tr} = App.core;
    const project = App.projects.getActiveProject?.();
    const scheme = includeScheme && project?.schemes?.find(item => item.id === App.projects.activeSchemeId);
    const clean = (value, length) => [...String(value || '').replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_')
      .replace(/^[.\s]+|[.\s]+$/g, '')].slice(0, length).join('').trimEnd();
    const projectName = clean(project?.name || App.store.PLAN.name, 56) || tr('未命名项目', 'Untitled project');
    const schemeName = clean(scheme?.name, 24);
    const name = schemeName && schemeName !== projectName
      ? `${clean(projectName, 53 - [...schemeName].length)} - ${schemeName}` : projectName;
    return `${name} - ${clean(label, 55)}.${extension}`;
  }
  function dataURLBlob(url){
    const [head, b64] = url.split(',');
    const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/png';
    const bin = atob(b64), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], {type:mime});
  }

  function paintMepDraftBadge(context){
    const {width,height} = context.canvas;
    const text = App.core.tr('水电草案 · 含未保存建议', 'MEP draft · Includes unsaved proposals');
    const fontSize = Math.max(14, Math.min(50, Math.round(Math.min(width,height) / 65)));
    const pad = fontSize * .55;
    context.save();
    context.font = `600 ${fontSize}px -apple-system, "PingFang SC", system-ui, sans-serif`;
    context.textBaseline = 'middle';
    const badgeWidth = context.measureText(text).width + pad * 2;
    const badgeHeight = fontSize * 1.6;
    const y = height - pad - badgeHeight;
    context.fillStyle = '#4d3626';
    context.fillRect(pad, y, badgeWidth, badgeHeight);
    context.fillStyle = '#fff9f2';
    context.fillText(text, pad * 2, y + badgeHeight / 2);
    context.restore();
  }

  // 2D 平面图快照：克隆 SVG 离屏画到 canvas；clean 时去掉房间名 / 测量 / 尺寸 / 选中框
  function planSnapshotURL(opts = {}){
    const scale = Math.max(.25, Math.min(6, App.core.numOr(opts.scale, 1)));
    const clean = !!opts.clean;
    const preserveView = !!opts.preserveView;
    return new Promise(resolve => {
      try {
        // 长宽比极端（超出 1:6）或画布像素超过浏览器上限时压低倍率，避免 toDataURL 返回空串
        const b = preserveView ? App.dimensions.frameBounds() : App.store.BOUNDS;
        const ratio = Math.max(.05, b.h/b.w);
        const MAXPX = 24e6, k = Math.min(1, Math.sqrt(MAXPX / (3200*scale * (3200*scale*ratio))));
        const W = Math.round(3200*scale*k), H = Math.max(1, Math.round(W*ratio));
        const clone = App.core.svg.cloneNode(true);
        clone.setAttribute('viewBox', `${b.x} ${b.y} ${b.w} ${b.h}`);
        clone.setAttribute('width', W); clone.setAttribute('height', H);
        const q = s => clone.querySelector(s);
        if (preserveView){
          const dimensionStyle = document.createElementNS(clone.namespaceURI, 'style');
          dimensionStyle.textContent = App.dimensions.standaloneStyles;
          clone.prepend(dimensionStyle);
        }
        const includesDraft = preserveView && (q('#gMep [data-mep-candidate]') ||
          App.store.ui.mepPreview && q('#gMep')?.childElementCount > 0);
        if (q('#gSel')) q('#gSel').innerHTML = '';
        if (clean) ['#gLabels', '#gMeasure', '#gDims', '#gSel'].forEach(s => { const el = q(s); if (el) el.innerHTML = ''; });
        if (q('#gGrid')) q('#gGrid').innerHTML = `<rect x="${b.x-8000}" y="${b.y-8000}" width="${b.w+16000}" height="${b.h+16000}" fill="${App.store.ui.layers.grid && !clean ? 'url(#grid)' : 'transparent'}"/>`;
        const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        Object.entries({x:b.x, y:b.y, width:b.w, height:b.h, fill:'#f7f4ee'}).forEach(([k,v]) => bg.setAttribute(k,v));
        clone.insertBefore(bg, clone.querySelector('#gGrid'));
        const img = new Image();
        img.onload = () => {
          try {
            const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
            const context = cv.getContext('2d');
            context.drawImage(img, 0, 0, W, H);
            if (includesDraft) paintMepDraftBadge(context);
            resolve(cv.toDataURL('image/png'));
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
      } catch(e){ resolve(null); }
    });
  }

  // 统一截图入口（契约 §3 shot）：2D 走 SVG 快照，3D 走 WebGL 离屏放大
  async function studioShot(opts = {}){
    if (is3D()) return App.view3d?.shotURL(opts) || null;
    return planSnapshotURL(opts);
  }

  async function exportPNG(){
    const {tr, toast} = App.core;
    const scene = is3D();
    const ceiling = App.ceilingEditor?.active() || App.ceilingEditor?.overlayVisible();
    const label = scene ? tr('3D 场景', '3D view') : ceiling ? tr('顶面视图', 'Ceiling view') : tr('户型平面', 'Floor plan');
    const floor = App.duplex?.active();
    const whole = scene && (App.view3d?.walking?.() || App.duplex?.displayMode?.() === 'building');
    const scope = floor && (whole ? tr('整栋', 'Whole building') : floor.name);
    const name = projectFileName(scope ? label + ' - ' + scope : label, 'png');
    try {
      const url = await studioShot({scale:scene ? 2 : 1, preserveView:true});
      if (!url || url === 'data:,') throw new Error('Empty snapshot');
      download(name, dataURLBlob(url));
    } catch {
      toast(tr('图片导出失败。', 'Could not export the image.'));
    }
  }

  const dwgButton = App.core.$('#exportDwg');
  const dwgLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  dwgButton.hidden = !/^https?:$/.test(location.protocol) || App.core.PUBLIC_ACCESS === 'guest' ||
    !(dwgLoopback || App.core.PUBLIC_ACCESS === 'owner');
  async function exportDWG(){
    if (dwgButton.hidden || dwgButton.disabled) return;
    const {tr, toast, studioPath} = App.core;
    dwgButton.disabled = true;
    toast(tr('正在生成户型平面 DWG…', 'Generating the floor plan DWG…'));
    try {
      const plan = App.store.PLAN;
      const {furniture, rooms, demolished} = App.store.state;
      const floorFurniture = furniture.filter(item => !App.ceilingFurniture.is(item));
      const isCeilingView = App.ceilingEditor?.active() || App.ceilingEditor?.overlayVisible();
      const floor = App.duplex?.active();
      const label = tr('户型平面', 'Floor plan');
      const name = projectFileName(floor ? label + ' - ' + floor.name : label, 'dwg');
      const response = await fetch(studioPath('/api/export/dwg'), {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        signal:AbortSignal.timeout(30_000),
        body:JSON.stringify({plan, state:{furniture:floorFurniture, rooms, demolished}, dimensions:App.dimensions.forCad()}),
      });
      if (response.status === 503) return toast(tr('DWG 转换服务暂不可用。', 'The DWG converter is unavailable.'));
      if (response.status === 401) return toast(tr('请重新登录后导出 DWG。', 'Sign in again to export DWG.'));
      if (!response.ok){
        const details = response.status === 422 ? await response.json().catch(() => null) : null;
        return toast(typeof details?.error === 'string' ? details.error.slice(0, 160) :
          tr('DWG 生成失败，请稍后重试。', 'Could not generate DWG. Try again.'));
      }
      const file = await response.blob();
      if (!/^AC10\d{2}$/.test(await file.slice(0, 6).text())){
        return toast(tr('服务返回的文件无法识别为 DWG。', 'The server response is not a DWG file.'));
      }
      download(name, file);
      toast(isCeilingView
        ? tr('户型平面 DWG 开始下载。天花请导出设计 JSON 或当前视图 PNG。', 'Floor plan DWG download started. For ceiling design, export design JSON or the current view as PNG.')
        : tr('户型平面 DWG 开始下载。', 'Floor plan DWG download started.'));
    } catch (error) {
      toast(tr('DWG 导出中断，请检查服务连接后重试。', 'DWG export was interrupted. Check the server and try again.'));
    } finally {
      dwgButton.disabled = false;
    }
  }
  dwgButton.onclick = exportDWG;

  /* ======================= 2D / 3D 切换 ======================= */
  let viewMode = '2d', requestedView = '2d', viewTransition = null, ceilingReturn = null;
  let interruptEngineWait = null;
  const is3D = () => viewMode === '3d';
  const viewSeg = App.core.$('#viewSeg');
  const viewLoadStatus = App.core.$('#viewLoadStatus');
  const viewButtons = [...viewSeg.querySelectorAll('[data-view]')];
  const workspaceButtons = {plan:App.core.$('#layoutMode'), ceiling:App.core.$('#ceilingMode'), mep:App.core.$('#mepMode')};
  function setWorkspaceMode(workspace){
    App.store.ui.mode = workspace;
    document.body.dataset.workspace = workspace;
    for (const [mode, button] of Object.entries(workspaceButtons)){
      button.classList.toggle('on', workspace === mode);
      button.setAttribute('aria-pressed', String(workspace === mode));
    }
  }
  function syncViewButtons(){
    for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === viewMode));
    App.core.svg.setAttribute('aria-hidden', String(is3D()));
    App.core.$('#view3d').setAttribute('aria-hidden', String(!is3D()));
    App.duplex?.renderPicker();
  }
  function syncViewLoading(){
    const waiting = requestedView === '3d' && !App.view3d;
    viewSeg.setAttribute('aria-busy', String(waiting));
    if (viewLoadStatus) viewLoadStatus.textContent = waiting
      ? App.core.tr('正在加载 3D…', 'Loading 3D…') : '';
  }
  async function waitForViewEngine(){
    let timer;
    const stopped = new Promise((resolve, reject) => {
      interruptEngineWait = () => resolve(false);
      timer = setTimeout(() => reject(new Error('3D engine request timed out')), 18000);
    });
    try {
      return await Promise.race([App.loadView3d(), stopped]);
    } finally {
      clearTimeout(timer);
      interruptEngineWait = null;
    }
  }
  function closeToolbarMenus(){
    App.core.closeToolbarPopovers();
    App.core.setToolbarOptions(false);
  }
  const TIPS = () => App.core.COARSE
    ? {'2d':App.core.tr('点或拖动家具库添加 · 单指拖动平移 · 双指缩放 · 选中家具后底部工具条可旋转 / 复制 / 删除', 'Tap or drag from the library · 1 finger pans · pinch zooms · bottom bar rotates / duplicates / deletes'),
       '3d':App.core.tr('单指旋转 · 双指缩放 / 平移 · 点家具或地面编辑 · 点按门扇', '1 finger orbits · 2 fingers zoom / pan · tap furniture or floor to edit · tap a door leaf')}
    : {'2d':App.core.tr('拖动左侧家具到平面图 · 滚轮缩放 · 拖动空白处平移 · T 切换 3D', 'Drag furniture onto the plan · scroll to zoom · drag empty space to pan · T for 3D'),
       '3d':App.core.tr('3D 场景与平面方案实时同步 · 右侧面板修改会立即生效 · T 返回 2D', '3D stays in sync with the plan · panel edits apply instantly · T for 2D')};
  async function transitionView(m){
    closeToolbarMenus();
    if (m === '3d' && !App.view3d){
      const sceneKey = App.projects.activeSceneKey;
      try {
        if (!await waitForViewEngine() || requestedView !== m) return;
        if (sceneKey !== App.projects.activeSceneKey){ requestedView = '2d'; return; }
      } catch (error){
        if (requestedView === m){
          requestedView = '2d';
          App.core.toast(App.core.tr('3D 加载失败。可以继续编辑平面，联网后再点 3D 试一次。',
            '3D could not load. Keep working in 2D and try 3D again when you are online.'));
          console.warn('Could not load the 3D engine', error);
        }
        return;
      } finally {
        syncViewLoading();
      }
    }
    document.body.classList.add('busy');
    viewMode = m;
    syncViewButtons();
    try {
      if (m === '3d'){
        if (App.store.ui.mode === 'ceiling') ceilingReturn = {sceneKey:App.projects.activeSceneKey, selection:App.store.ui.sel};
        if (App.store.ui.tool !== 'select') App.interact.setTool('select');
        App.store.ui.mA = null;
        document.body.classList.add('m3d');
        await App.view3d.enter();
      }
      else { App.ceilingShowcase?.close(false); document.body.classList.remove('m3d'); await App.view3d.exit(); App.interact.applyView(); }
    } catch (error) {
      document.body.classList.remove('m3d');
      viewMode = requestedView = '2d';
      try { App.view3d?.abandonView?.(); }
      catch (cleanupError){ console.warn('Could not release the 3D scene', cleanupError); }
      App.interact.applyView();
      App.core.toast(App.core.tr('3D 场景无法运行，已返回平面编辑。请检查浏览器的 WebGL 支持。',
        '3D could not run. You can keep working in 2D. Check your browser’s WebGL support.'));
      console.warn('Could not display the 3D scene', error);
    }
    if (viewMode === '2d' && ceilingReturn){
      const {sceneKey, selection} = ceilingReturn;
      ceilingReturn = null;
      if (sceneKey === App.projects.activeSceneKey && App.store.ui.mode === 'ceiling'){
        App.store.ui.sel = App.store.selOk(selection) ? selection : null;
        App.store.ui.dimensionRoomPoint = null;
      }
    }
    App.core.$('#tip').textContent = TIPS()[viewMode];
    syncViewButtons();
    App.ceilingEditor?.syncView();
    App.mepEditor?.render();
    App.assistant.renderViewSync();
  }
  async function settleView(){
    try {
      while (viewMode !== requestedView) await transitionView(requestedView);
    } finally {
      document.body.classList.remove('busy');
      viewTransition = null;
    }
  }
  function setView(m){
    if (requestedView === m) return viewTransition;
    requestedView = m;
    if (m === '2d') interruptEngineWait?.();
    syncViewLoading();
    viewTransition ||= settleView();
    return viewTransition;
  }
  const toggleView = () => setView(requestedView === '3d' ? '2d' : '3d');

  function setWorkspace(workspace){
    if (workspace === App.store.ui.mode) return;
    closeToolbarMenus();
    ceilingReturn = null;
    if (App.store.ui.mode === 'ceiling') App.ceilingShowcase?.close(false);
    if (workspace === 'ceiling'){
      App.ceilingEditor.enterWorkspace();
      App.assistant.chatPane('props');
      if (!is3D() && App.core.narrow()) App.panel.drawer('lib', true);
    } else if (workspace === 'mep') App.mepEditor.enterWorkspace();
    else {
      App.ceilingEditor.close();
      App.mepEditor.close();
    }
  }
  // 2D 房间面板 / 房间列表的「进入房间」：必要时先切 3D，再飞到室内机位
  async function studioEnterRoom(id, options){
    if (!App.plan.roomDef(id)) return;
    const sceneKey = App.projects.activeSceneKey;
    if (!is3D()){
      await setView('3d');
      if (!is3D()) return;                       // WebGL 不可用，setView 已提示
    }
    if (sceneKey !== App.projects.activeSceneKey || (options?.ceiling && App.store.ui.mode !== 'ceiling')) return;
    App.view3d?.enterRoom?.(id, options);
  }
  const fileActions = App.core.$('#fileActions');
  const fileMenu = fileActions.closest('details');
  fileActions.querySelectorAll('.btn').forEach(b => b.addEventListener('click', () => fileMenu.open = false));
  for (const button of viewButtons) button.onclick = () => setView(button.dataset.view);
  for (const [workspace, button] of Object.entries(workspaceButtons)) button.onclick = () => setWorkspace(workspace);
  syncViewButtons();
  setWorkspaceMode('plan');

  document.querySelectorAll('#tools [data-tool]').forEach(b => b.onclick = () => App.interact.setTool(b.dataset.tool));
  document.querySelectorAll('#layers [data-layer]').forEach(b => b.onclick = () => {
    const k = b.dataset.layer; App.store.ui.layers[k] = !App.store.ui.layers[k]; b.classList.toggle('on', App.store.ui.layers[k]);
    if (k === 'dims'){
      if (!App.store.ui.layers.dims && App.store.ui.tool === 'dimension') App.interact.setTool('select');
      App.draw2d.renderDims();
    }
    else if (k !== 'wallSnap') App.draw2d.renderAll();
  });
  App.core.$('#zoomIn').onclick = () => App.interact.zoomCenter(1.25);
  App.core.$('#zoomOut').onclick = () => App.interact.zoomCenter(.8);
  App.core.$('#fit').onclick = App.interact.fitView;
  App.core.$('#s60').onclick = () => { App.interact.setRatio(60); App.core.toast(App.core.tr('屏幕显示比例约为 1:60', 'Approximate display scale 1:60')); };
  App.core.$('#s100').onclick = () => App.interact.setRatio(100);
  App.core.$('#undo').onclick = App.store.undo; App.core.$('#redo').onclick = App.store.redo;
  App.core.$('#clearAll').onclick = event => {
    const menu = event.currentTarget.closest('details');
    if (menu){
      menu.open = false;
      menu.querySelector('summary').focus({preventScroll:true});
    }
    App.panel.clearLayout();
  };

  /* 全屏：标准 API + Safari（iPad）的 webkit 前缀版本 */
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  function toggleFullscreen(){
    const de = document.documentElement;
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else {
      const req = de.requestFullscreen || de.webkitRequestFullscreen;
      if (!req) return App.core.toast(App.core.tr('当前浏览器不支持网页全屏，可在 Safari 中「添加到主屏幕」后以全屏方式打开', 'Fullscreen is not supported here — in Safari, use "Add to Home Screen" to open it fullscreen'));
      Promise.resolve(req.call(de)).catch(() => App.core.toast(App.core.tr('无法进入全屏', 'Could not enter fullscreen')));
    }
  }
  function syncFullscreen(){
    const on = !!fsEl(), b = App.core.$('#fullscreen');
    b.textContent = '⛶ ' + (on ? App.core.tr('退出全屏', 'Exit fullscreen') : App.core.tr('全屏', 'Fullscreen'));
    b.title = (on ? App.core.tr('退出全屏', 'Exit fullscreen') : App.core.tr('全屏', 'Fullscreen')) + ' (Shift+F)';
  }
  App.core.$('#fullscreen').onclick = toggleFullscreen;
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(t => document.addEventListener(t, syncFullscreen));
  // 已从主屏幕以独立 App 方式打开时本就是全屏，隐藏按钮
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) App.core.$('#fullscreen').hidden = true;
  App.core.$('#tgLib').onclick = () => App.panel.drawer('lib');
  App.core.$('#tgPanel').onclick = () => App.panel.drawer('panel');
  // 触屏上点菜单以外的地方收起「文件」菜单
  document.addEventListener('pointerdown', e => { if (fileMenu.open && !fileMenu.contains(e.target)) fileMenu.open = false; });
  matchMedia('(max-width:1100px)').addEventListener('change', () => App.panel.drawer(null));
  App.panel.drawer(null);                                  // 恢复上次的面板收起状态
  App.core.$('#exportPng').onclick = exportPNG;
  App.core.$('#exportPrint')?.addEventListener('click', () => App.printReport.print());
  // 完整项目备份包含确认底稿、所有设计方案和上次打开的方案。
  App.core.$('#exportProj').onclick = () => {
    const doc = App.projects.projectSchemesJSON();
    if (!doc) return App.core.toast(App.core.tr('项目正在打开，请稍后导出。', 'The project is opening. Export it in a moment.'));
    download(projectFileName(App.core.tr('完整项目', 'Full project'), 'json', false),
      new Blob([JSON.stringify(doc, null, 2)], {type:'application/json'}));
  };
  App.core.$('#importProj').onclick = () => App.core.$('#fileIn').click();
  App.core.$('#exportJson').onclick = () => {
    const current = studio.projectJSON();
    const designState = ({renders, walk, ...design}) => design;
    const doc = {...current, state:designState(current.state)};
    if (doc.building){
      for (const floor of doc.building.floors) floor.state = designState(floor.state);
    }
    download(projectFileName(App.core.tr('设计', 'Design'), 'json'),
      new Blob([JSON.stringify(doc, null, 2)], {type:'application/json'}));
  };
  App.core.$('#fileIn').onchange = e => {
    const file = e.target.files[0]; if (!file) return;
    file.text().then(importProject).catch(() => App.core.toast(App.core.tr('读取文件失败', 'Could not read the file')));
    e.target.value = '';
  };
  App.core.$('#reset').onclick = () => {
    if (confirm(App.core.tr('恢复为默认空方案？（清空户型与家具，可撤销）', 'Reset to the default empty plan? (clears plan and furniture, undoable)'))) resetProject();
  };
  App.core.$('#load125c').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await loadSamplePlan(); }
    finally { button.disabled = false; }
  };
  // 手机布局切换时重新框住图纸，普通面板开合只保持画面中心。
  let lastW = 0, lastH = 0, lastPhone = null;
  const phoneViewport = matchMedia('(max-width:480px)');
  new ResizeObserver(() => {
    const w = App.core.svg.clientWidth, h = App.core.svg.clientHeight;
    if (!w || !h) return;
    const phone = phoneViewport.matches;
    if (!lastW || phone !== lastPhone || phone && Math.abs(w - lastW) > 72){
      App.interact.fitView();
    } else {
      App.store.view.x0 -= (w - lastW)/2/App.store.view.s;
      App.store.view.y0 -= (h - lastH)/2/App.store.view.s;
      App.interact.applyView();
    }
    lastW = w; lastH = h; lastPhone = phone;
  }).observe(App.core.svg);

  function setLang(l){
    App.core.LANG = l; try { localStorage.setItem(App.core.LANG_KEY, l); } catch(e) {}
    App.core.applyStaticLang(); syncFullscreen(); App.interact.syncModeHint(); App.panel.syncPaneBtns();
    App.interact.buildLib(); App.draw2d.renderOpenings(); App.draw2d.renderAll();
    App.core.$('#tip').textContent = TIPS()[viewMode];
    App.assistant.chatRelang();
    App.assistant.renderRelang();
    App.importer.impRelang();
    App.tour.tourRelang();
    App.projects.renderProjects();
    App.projects.renderSaveStatus();
    App.schemesUI?.render();
    App.view3d?.relang();
  }
  App.core.$('#langSel').onclick = e => { const l = e.target.closest('[data-lang]')?.dataset.lang; if (l && l !== App.core.LANG) setLang(l); };

  /* ======================= 方案切换 / 项目文件 ======================= */
  function drawingFurniture(list){
    return Array.isArray(list) ? list.filter(f => (App.geom.drawingItemTypes.has(f?.type) || App.ceilingFurniture.is(f)) &&
      [f.cx, f.cy, f.w, f.d, f.rot].every(Number.isFinite) && f.w > 0 && f.d > 0 &&
      (f.type !== 'component' || App.geom.normalizeComponentParts(f.parts).length > 0)) : [];
  }

  function mergeDrawingFurniture(recognized, current = []){
    const ids = new Set(current.map(f => f.id));
    const remappedIds = new Map();
    const imported = recognized.map(f => {
      let id = App.geom.uid();
      while (ids.has(id)) id = App.geom.uid();
      ids.add(id);
      if (f.id) remappedIds.set(f.id,id);
      return {...f, id};
    });
    for (const f of imported){
      const mount = f.placement;
      if (mount?.kind === 'surface' && mount.surface === 'top' && remappedIds.has(mount.hostId))
        f.placement = {...mount,hostId:remappedIds.get(mount.hostId)};
    }
    // 旧识别结果曾由电视柜代画屏幕，新识别结果里的柜体已有独立标记。
    const separated = App.furnitureHeight.migrateLegacyTVStands(imported);
    // 图纸位置不做避让，二维图先绘制地毯和构件，再绘制家具。
    return [
      ...separated.filter(f => f.type === 'rug'),
      ...separated.filter(f => f.type === 'component'),
      ...current,
      ...separated.filter(f => f.type !== 'rug' && f.type !== 'component'),
    ];
  }

  function drawingCeilingMeta(meta){
    if (!meta || typeof meta !== 'object') return undefined;
    const result = {warnings:[]};
    if (['drawing','generated','project','unavailable'].includes(meta.source)) result.source = meta.source;
    if (['match','differ','unavailable'].includes(meta.reviewState)) result.reviewState = meta.reviewState;
    const text = value => typeof value === 'string' ? value.trim().slice(0, 800) : '';
    for (const key of ['alignment','reviewSummary','reason']){
      const value = text(meta[key]);
      if (value) result[key] = value;
    }
    if (typeof meta.estimated === 'boolean') result.estimated = meta.estimated;
    if (Array.isArray(meta.warnings)) result.warnings = meta.warnings.map(text).filter(Boolean).slice(0, 24);
    if (Array.isArray(meta.coveredOutdoorRooms)){
      result.coveredOutdoorRooms = meta.coveredOutdoorRooms.map(room => ({roomId:text(room?.roomId), evidence:text(room?.evidence)}))
        .filter(room => room.roomId && room.evidence);
    }
    return Object.keys(result).length > 1 || result.warnings.length ? result : undefined;
  }

  function fitExistingCeiling(snapshot, plan){
    const source = snapshot?.state;
    if (!source) return null;
    const model = App.ceilingModel, mounted = App.ceilingFurniture;
    const original = model.normalize(source.ceiling, snapshot.plan?.rooms);
    const existing = mounted.split(original, Array.isArray(source.furniture) ? source.furniture : []);
    const ceiling = model.normalize(existing.ceiling, plan.rooms);
    const furniture = existing.furniture.filter(mounted.is).flatMap(item => {
      const fit = mounted.placeEdited(item, {ceiling, roomDefs:plan.rooms});
      if (!fit || (item.ceiling?.roomId && fit.ceiling.roomId !== item.ceiling.roomId) ||
          (item.ceiling?.zoneId && fit.ceiling.zoneId !== item.ceiling.zoneId)) return [];
      return [fit];
    });
    return {ceiling, furniture, ceilingMeta:drawingCeilingMeta(source.ceilingMeta)};
  }

  function preserveConfirmedRoomTypes(plan, previous, sameRoom = () => true){
    const confirmed = new Map((previous?.rooms || []).filter(room => room.typeSource === 'user' && room.type)
      .map(room => [room.id, room]));
    for (const room of plan.rooms){
      const prior = confirmed.get(room.id);
      if (prior && sameRoom(prior, room)) Object.assign(room, {type:prior.type, typeSource:'user'});
    }
  }

  // 跨识别版本只继承唯一且几何相同的墙。未能匹配的设备保留为待复核。
  function preserveWallMountIds(plan, previous, preferExisting = false){
    if (!previous?.wallMountIds) return;
    const before = uniqueWallValues(previous.walls), after = uniqueWallValues(plan.walls);
    const priorAddresses = Object.entries(previous.wallMountIds);
    const priorIds = new Set(priorAddresses.map(([, id]) => id));
    const addresses = Object.fromEntries(Object.entries(plan.wallMountIds || {}).filter(([, id]) => !preferExisting || !priorIds.has(id)));
    const assigned = new Set(Object.values(addresses));
    for (const [address, id] of priorAddresses){
      const wall = previous.walls[Number(address.slice(1))];
      const key = spanKey(wall), next = after.get(key);
      if (!wall || before.get(key) !== wall || !next || JSON.stringify(next) !== JSON.stringify(wall) || assigned.has(id)) continue;
      const newAddress = 'w' + plan.walls.indexOf(next);
      if (addresses[newAddress] && !preferExisting) continue;
      assigned.delete(addresses[newAddress]);
      addresses[newAddress] = id;
      assigned.add(id);
    }
    if (Object.keys(addresses).length) plan.wallMountIds = addresses;
    else if (preferExisting) delete plan.wallMountIds;
  }

  function hasExistingMep({plan, state}){
    if (['drawing','generated'].includes(state.mepMeta?.source)) return true;
    const model = App.mepModel;
    const current = model.normalize(state.mep, plan, state);
    // Run the automatic light links through the same reader before comparing persisted data.
    const defaults = model.normalize(model.normalize(undefined, plan, state), plan, state);
    return JSON.stringify(current) !== JSON.stringify(defaults);
  }

  function snapshotFromRecognition(plan, furniture, {ceiling, ceilingMeta, mep, mepMeta, sourceValidation, fallbackSnapshot, building} = {}){
    if (building){
      const snapshot = App.duplex.projectSnapshot(building);
      if (!snapshot) return null;
      for (const floor of snapshot.building.floors){
        floor.state.furniture = mergeDrawingFurniture(drawingFurniture(floor.state.furniture));
      }
      if (sourceValidation) snapshot.state.sourceValidation = App.core.deepCopy(sourceValidation);
      snapshot.plan = {...snapshot.plan, name:plan?.name || snapshot.plan.name};
      return snapshot;
    }
    const result = App.plan.sanitizePlan(plan);
    if (!result.ok) return null;
    const currentMep = fallbackSnapshot?.state?.mep;
    const retainMep = Boolean(currentMep && (!mep || hasExistingMep(fallbackSnapshot)));
    preserveConfirmedRoomTypes(result.plan, fallbackSnapshot?.plan);
    preserveWallMountIds(result.plan, fallbackSnapshot?.plan, retainMep);
    const recognized = drawingFurniture(furniture);
    const mounted = App.ceilingFurniture;
    let projected;
    if (ceiling != null){
      try { projected = App.ceilingModel.validate(ceiling, result.plan.rooms); }
      catch {
        ceilingMeta = {source:'unavailable', warnings:[App.core.tr('天花识别结果无法应用到此户型。', 'The ceiling result could not be applied to this floor plan.')]};
      }
    }
    const previous = projected ? null : fitExistingCeiling(fallbackSnapshot, result.plan);
    // 顶装件由天花结果提供。同一盏灯也可能出现在普通户型识别的家具列表中。
    const items = projected || previous ? recognized.filter(item => !mounted.is(item)) : recognized;
    const merged = mergeDrawingFurniture(items, previous?.furniture);
    const state = {renders:[], ...(projected ? mounted.split(projected, merged) : {furniture:merged})};
    if (previous) state.ceiling = previous.ceiling;
    const meta = previous ? previous.ceilingMeta : drawingCeilingMeta(ceilingMeta);
    if (meta) state.ceilingMeta = meta;
    if (retainMep){
      state.mep = App.mepModel.reconcile(fallbackSnapshot, result.plan, {...state, mep:currentMep});
    } else if (mep){
      state.mep = App.mepModel.normalize(mep, result.plan, state);
    }
    const retainedMeta = retainMep ? fallbackSnapshot.state.mepMeta : mepMeta;
    if (retainedMeta) state.mepMeta = App.core.deepCopy(retainedMeta);
    if (sourceValidation && !fallbackSnapshot) state.sourceValidation = App.core.deepCopy(sourceValidation);
    // 识别会重编家具号，墙面标识也可能失效；只按房间编号保留地面饰面，并带上对应的计价材料。
    const floors = App.appearanceModel.normalize({roomFloors:fallbackSnapshot?.state?.appearance?.roomFloors},
      App.appearanceModel.contextFor(result.plan, []));
    for (const [roomId, finish] of Object.entries(floors?.roomFloors || {})){
      App.appearanceModel.setRoomFloor(state, roomId, finish, {catalog:App.appearanceCatalog, materials:result.plan.materials});
    }
    return {version:2, plan:result.plan, state};
  }

  // 换方案：校验 → 安装 PLAN → 按新房间重建 state → 清越界拆除索引 / 无效选中 → 入撤销栈
  // opts.furniture：导入的家具；opts.clearFurniture：移除原有家具；opts.freshState：清除拆改、测量和房间覆盖项
  function applyPlan(plan, opts = {}){
    const before = App.store.snap();
    const res = App.plan.sanitizePlan(plan);
    if (!res.ok) return {ok:false, errors:res.errors};
    const old = App.store.PLAN;
    if (!opts.freshState){
      preserveConfirmedRoomTypes(res.plan, old, (prior, room) =>
        room.typeSource !== 'user' && JSON.stringify([prior.poly, prior.arcs]) === JSON.stringify([room.poly, room.arcs]));
      preserveWallMountIds(res.plan, old);
    }
    const roomEdges = rooms => rooms.map(({id, poly, arcs}) => [id, poly, arcs]);
    const sameRooms = JSON.stringify(roomEdges(res.plan.rooms)) === JSON.stringify(roomEdges(old.rooms));
    const sameAnchors = JSON.stringify(res.plan.walls) === JSON.stringify(old.walls) && sameRooms;
    if (opts.freshState || !sameAnchors){
      App.store.state.dimensionMarks = [];
      App.dimensions.clearDraft();
      App.dimensions.closeEditor();
    }
    // 已有窗帘按几何对应新方案的窗与推拉门（编号随新列表）；对应不上的解除绑定，标记待重新绑定。
    if (!opts.clearFurniture) App.placement.remapWindowMounts(App.store.state.furniture, App.placement.openingRemap(old, res.plan));
    const recognized = drawingFurniture(opts.furniture);
    if (opts.clearFurniture || recognized.length){
      const current = opts.clearFurniture ? [] : App.store.state.furniture;
      App.store.state.furniture = mergeDrawingFurniture(recognized, current);
    }
    App.store.installPlan(res.plan);
    if (opts.freshState || opts.resetCeiling){
      delete App.store.state.ceiling;
      delete App.store.state.ceilingMeta;
    }
    if (opts.freshState){
      App.store.state.demolished = []; App.store.state.measures = []; App.store.state.rooms = {};
      delete App.store.state.mep;
      delete App.store.state.mepMeta;
      delete App.store.state.appearance;
      delete App.store.state.cameras;
    }
    App.store.state = App.store.fixState(App.store.state);
    App.store.ui.sel = null; App.store.ui.mA = App.store.ui.mCur = null;
    if (opts.history !== false) App.store.commit(before);
    else App.store.state.mep = App.mepModel.reconcile(before, res.plan, App.store.state);
    App.store.save();
    App.geom.buildDefs(); App.draw2d.renderDims(); App.draw2d.renderOpenings();
    App.draw2d.renderAll(); refit();
    return {ok:true, errors:res.errors, plan:res.plan};
  }

  // 默认空方案：fetch 优先，失败（file://）用内置副本
  async function loadPlanFile(url){
    try {
      const r = await fetch(url, {cache:'no-store'});
      if (!r.ok) throw 0;
      const res = App.plan.sanitizePlan(await r.json());
      if (!res.ok) throw 0;
      return res.plan;
    } catch(e){ return null; }
  }
  async function loadSamplePlan(){
    const plan = await loadPlanFile('data/125c-plan.json');
    if (!plan) return App.core.toast(App.core.tr('示例户型加载失败（file:// 打开时不可用）', 'Could not load the example (unavailable under file://)'));
    if (await App.projects.openNewProject({plan})){
      App.core.toast(App.core.tr('已在新项目打开 125-C 示例。', 'Opened the 125-C sample in a new project.'));
    }
  }

  function validateProjectSnapshot(source, {legacy = false} = {}){
    const {tr} = App.core;
    if (source?.building !== undefined){
      const snapshot = App.duplex.projectSnapshot(source.building, validateProjectSnapshot);
      if (!snapshot) throw new Error(tr('复式楼层数据无效。', 'The building has invalid floor data.'));
      if (typeof source.plan?.name === 'string') snapshot.plan = {...snapshot.plan, name:source.plan.name};
      return snapshot;
    }
    const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const result = App.plan.sanitizePlan(source?.plan);
    if (!result.ok || result.errors.length) throw new Error(result.errors[0] || tr('户型数据无效。', 'The floor plan is invalid.'));
    if (source.state != null && !record(source.state))
      throw new Error(tr('设计数据必须是 JSON 对象。', 'The design state must be a JSON object.'));
    const state = {...source.state};
    for (const key of ['furniture','renders','demolished','measures','dimensionMarks']){
      if (state[key] !== undefined && !Array.isArray(state[key]))
        throw new Error(tr(`${key} 必须是列表。`, `${key} must be an array.`));
    }
    for (const key of ['rooms','ceiling','walk','mep','mepMeta','sourceValidation','appearance','cameras']){
      if (state[key] != null && !record(state[key])) throw new Error(tr(`${key} 必须是对象。`, `${key} must be an object.`));
    }
    const ids = new Set();
    state.furniture = (state.furniture || []).map((item, index) => {
      const fail = (zh, en) => { throw new Error(tr(`第 ${index + 1} 件家具 ${zh}`, `Furniture ${index + 1} ${en}`)); };
      if (!record(item)) fail('应为对象。', 'must be an object.');
      const usable = value => typeof value === 'number' && Number.isFinite(value) ||
        legacy && typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value));
      const coordinate = key => usable(item[key]) && Math.abs(Number(item[key])) <= 100_000_000;
      for (const key of ['cx','cy','w','d']){
        if (!coordinate(key) || (key === 'w' || key === 'd') && Number(item[key]) <= 0)
          fail(`的 ${key} 缺失或超出有效范围。`, `has a missing or out-of-range ${key}.`);
      }
      if ((!legacy || item.rot !== undefined) && !usable(item.rot))
        fail('的旋转角度 rot 无效。', 'has an invalid rotation (rot).');
      const normalized = App.geom.normalizeFurn(item);
      if (!normalized) fail('的模型或构件无效。', 'has an invalid model or component.');
      if (ids.has(normalized.id)) fail('的 ID 重复。', 'has a duplicate ID.');
      ids.add(normalized.id);
      return normalized;
    });
    return {version:2, plan:result.plan, state};
  }

  // 导入：完整项目 v3、单方案 v2，或只有家具的 125-C 旧文件。
  async function importProject(txt){
    const {tr,toast} = App.core;
    let o; try { o = JSON.parse(txt); } catch(e){ return toast(tr('不是有效的 JSON 文件。', 'The file is not valid JSON.')); }
    if (o?.version === 3){
      if (await App.projects.openImportedProject(o)) App.core.toast(App.core.tr('已导入项目及其全部方案。', 'Imported the project and all its designs.'));
      return;
    }
    if (o?.version !== undefined && ![1,2].includes(o.version))
      return toast(tr('文件版本暂不支持。', 'This file version is not supported.'));
    let project, note;
    if (o?.plan){
      // 效果图记录：项目文件里的顶层 renders 优先，其次 state.renders。
      const inc = o.renders ?? o.state?.renders;
      try {
        project = validateProjectSnapshot(o, {legacy:o.version !== 2});
        if (inc !== undefined && !Array.isArray(inc)) throw new Error(tr('效果图记录必须是列表。', 'Render records must be an array.'));
        project.state.renders = inc || [];
      } catch(error){ return toast(error.message); }
      note = inc || o.state?.walk
        ? App.core.tr('已从项目 JSON 创建新项目。', 'Created a new project from project JSON.')
        : App.core.tr('已从设计 JSON 创建新项目。', 'Created a new project from design JSON.');
    } else if (o?.version !== 2 && Array.isArray(o?.furniture)){
      // 旧文件只有家具（来自 125-C 站点）：优先套用 125-C 示例户型，取不到再退回空壳
      const sample = await loadPlanFile('data/125c-plan.json');
      try { project = validateProjectSnapshot({plan:sample || App.plan.FALLBACK_PLAN, state:{...o,renders:[]}}, {legacy:true}); }
      catch(error){ return toast(error.message); }
      note = sample
        ? App.core.tr('旧版文件（仅家具）已按 125-C 示例户型导入', 'Legacy file (furniture only) imported onto the 125-C example plan')
        : App.core.tr('旧版文件（仅家具）已导入到空壳户型', 'Legacy file (furniture only) imported onto the empty plan');
    } else {
      return App.core.toast(App.core.tr('文件格式不正确', 'Invalid file format'));
    }
    if (await App.projects.openNewProject(project)) App.core.toast(note);
  }

  async function resetProject(){
    const sceneKey = App.projects.activeSceneKey;
    // 优先用 data/empty-plan.json（可被用户改），取不到再退回内置副本
    const plan = (await loadPlanFile('data/empty-plan.json')) || App.plan.sanitizePlan(App.plan.FALLBACK_PLAN).plan;
    if (sceneKey !== App.projects.activeSceneKey) return;
    applyPlan(plan);                               // 自带一次撤销快照
    App.store.state = App.store.fixState(App.store.defaultState());
    App.store.save(); App.draw2d.renderAll(); refit();
    App.core.toast(App.core.tr('已恢复默认空方案', 'Reset to the empty plan'));
  }

  // 未存过方案时载入 data/empty-plan.json（只在用户还没有任何改动时执行）
  const hasStoredPlan = () => App.store.hasStoredPlan();
  async function hydrateDefaultPlan(){
    if (hasStoredPlan()) return;
    const plan = await loadPlanFile('data/empty-plan.json');
    if (!plan || hasStoredPlan() || App.store.undoStack.length) return;
    App.store.installPlan(plan);
    App.store.state = App.store.fixState(App.store.state);
    App.geom.buildDefs(); App.draw2d.renderDims(); App.draw2d.renderOpenings(); App.draw2d.renderAll(); refit();
  }

  function refit(){ App.interact.fitView(); lastW = App.core.svg.clientWidth; lastH = App.core.svg.clientHeight; }

  /* ======================= window.Studio（契约 §3） ======================= */
  const neat = v => Math.max(50, Math.round(App.core.numOr(v, 8000) / 10) * 10);
  function findFreeSpot(w, d){
    // 落在当前画面中心，被墙压住时按手动放置的规则推出来
    const f = {cx:App.store.view.x0 + App.core.svg.clientWidth/2/App.store.view.s, cy:App.store.view.y0 + App.core.svg.clientHeight/2/App.store.view.s, w, d, rot:0};
    App.interact.pushOut(f);
    return [Math.round(f.cx/10)*10, Math.round(f.cy/10)*10];
  }

  const sceneFields = {
    plan: new Set(['name', 'bounds', 'walls', 'wins', 'windowHeights', 'doors', 'slides', 'openingModels', 'rooms', 'materials', 'wallMountIds']),
    state: new Set(['furniture', 'rooms', 'demolished', 'measures', 'ceiling', 'mep', 'appearance']),
  };
  const planSpanGroups = {
    walls:{prefix:'w', fields:['wallMountIds']},
    wins:{prefix:'win', fields:['windowHeights','openingModels']},
    doors:{prefix:'door', fields:['openingModels']},
    slides:{prefix:'slide', fields:['openingModels']},
  };
  const unsafeSceneKeys = new Set(['__proto__', 'prototype', 'constructor']);
  const sceneActions = new Set(['add', 'replace', 'remove']);
  const isSceneRecord = value => Object.prototype.toString.call(value) === '[object Object]';
  const isSceneIndex = value => Number.isInteger(value) && value >= 0 && value < 2 ** 32 - 1;

  function isSceneData(value, depth = 0){
    if (depth > 32) return false;
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return true;
    if (Array.isArray(value)) return Array.from(value).every(item => isSceneData(item, depth + 1));
    return isSceneRecord(value) && Object.entries(value).every(([key, item]) => !unsafeSceneKeys.has(key) && isSceneData(item, depth + 1));
  }

  function patchSceneValue(draft, change){
    const {action, path} = change || {};
    if (!sceneActions.has(action) || !Array.isArray(path) || path.length < 2 ||
        typeof path[0] !== 'string' || !Object.hasOwn(sceneFields, path[0]) || !sceneFields[path[0]].has(path[1]) ||
        !path.every(key => isSceneIndex(key) || (typeof key === 'string' && key && !unsafeSceneKeys.has(key)))){
      throw new Error(App.core.tr('场景编辑路径或操作无效', 'Invalid scene edit path or action'));
    }
    if (action !== 'remove' && (!Object.hasOwn(change, 'value') || !isSceneData(change.value))){
      throw new Error(App.core.tr('缺少有效的场景编辑数据', 'Missing valid scene edit data'));
    }
    const invalidTarget = () => new Error(App.core.tr(`目标不存在或索引无效：${path.join('.')}`, `Missing target or invalid index: ${path.join('.')}`));
    let node = draft;
    for (const step of path.slice(0, -1)){
      const validKey = Array.isArray(node) ? isSceneIndex(step) : isSceneRecord(node) && typeof step === 'string' && step !== '-';
      if (!validKey || !Object.hasOwn(node, step)) throw invalidTarget();
      node = node[step];
    }
    const key = path.at(-1), value = action === 'remove' ? undefined : App.core.deepCopy(change.value);
    if (Array.isArray(node)){
      const index = key === '-' && action === 'add' ? node.length : key;
      if (!isSceneIndex(index) || (action === 'add' ? index > node.length : index >= node.length)) throw invalidTarget();
      if (action === 'add') node.splice(index, 0, value);
      else if (action === 'remove') node.splice(index, 1);
      else node[index] = value;
    } else {
      if (!isSceneRecord(node) || typeof key !== 'string' || key === '-' ||
          (action !== 'add' && !Object.hasOwn(node, key))) throw invalidTarget();
      if (action === 'remove') delete node[key];
      else node[key] = value;
    }
  }

  // 允许模型省略能自动补全的字段，但不能让宽容的导入校验悄悄丢掉用户请求的改动。
  function sceneDataRetained(input, normalized){
    if (Array.isArray(input)){
      return Array.isArray(normalized) && input.length === normalized.length &&
        input.every((item, i) => sceneDataRetained(item, normalized[i]));
    }
    if (isSceneRecord(input)){
      return isSceneRecord(normalized) && Object.entries(input).every(([key, item]) =>
        Object.hasOwn(normalized, key) && sceneDataRetained(item, normalized[key]));
    }
    return input === normalized;
  }

  function spanKey(span){
    if (span && !Array.isArray(span) && span.from && span.to && span.sweep<0){
      return JSON.stringify({...span,from:span.to,to:span.from,sweep:-span.sweep});
    }
    return JSON.stringify(span);
  }

  function uniqueWallValues(walls){
    const byValue = new Map();
    for (const wall of Array.isArray(walls) ? walls : []){
      const key = spanKey(wall);
      byValue.set(key, byValue.has(key) ? null : wall);
    }
    return byValue;
  }

  const ceilingChange = change => change?.path?.[0] === 'state' && change.path[1] === 'ceiling';
  const roomTypeChange = path => path?.length === 4 && path[0] === 'plan' && path[1] === 'rooms' && path[3] === 'type';
  const mepChange = change => (change?.path?.[0] === 'state' && change.path[1] === 'mep') || roomTypeChange(change?.path);
  const appearanceChange = change => change?.path?.[0] === 'state' && change.path[1] === 'appearance';
  const wallMountIdsChange = change => change?.path?.[0] === 'plan' && change.path[1] === 'wallMountIds';
  const hasMepChanges = op => op?.op === 'editScene' && Array.isArray(op.changes) && op.changes.some(mepChange);

  function mepChangesForOps(ops){
    if (!ops.every(op => op?.op === 'editScene' && Array.isArray(op.changes) && op.changes.length)){
      throw new Error(App.core.tr('水电与户型联动需要使用同一组场景编辑操作。', 'Use a single set of scene edits for combined MEP and plan changes.'));
    }
    return ops.flatMap(op => op.changes);
  }

  function validateCeiling(draft, rooms){
    if (!Object.hasOwn(draft, 'ceiling')) return App.ceilingModel.normalize(undefined, rooms);
    return App.ceilingModel.validate(draft.ceiling, rooms);
  }

  function prepareCeilingEdit(changes){
    if (!Array.isArray(changes) || !changes.length || changes.length > 200 || !changes.every(ceilingChange)){
      throw new Error(App.core.tr('天花编辑需要 1 至 200 项顶面改动', 'A ceiling edit needs 1 to 200 ceiling changes'));
    }
    const draft = {state:{ceiling:App.core.deepCopy(App.ceilingFurniture.current())}};
    changes.forEach(change => patchSceneValue(draft, change));
    const ceiling=validateCeiling(draft.state, App.store.PLAN.rooms);
    App.windowHeight.validateScene(App.store.PLAN,ceiling,App.store.state.demolished);
    return ceiling;
  }

  function validateChangedCeilingItems(data, roomDefs){
    const before = new Map(App.store.state.furniture.map(item => [item.id, item]));
    return data.furniture.map(item => {
      if (!App.ceilingFurniture.is(item)) return item;
      const old = before.get(item.id);
      const unchanged = old && ['type', 'cx', 'cy', 'w', 'd', 'rot', 'modelId', 'bodyHeight'].every(field => old[field] === item[field]) &&
        ['roomId','zoneId','hang'].every(field => old.ceiling?.[field] === item.ceiling?.[field]);
      if (unchanged) return item;
      const fitted = App.ceilingFurniture.placeEdited(item, {ceiling:data.ceiling, roomDefs});
      if (fitted) return fitted;
      throw new Error(App.core.tr('顶装家具需要位于可安装的室内顶面', 'Place ceiling furniture on a valid ceiling surface'));
    });
  }

  // 外观绑定可直接写到尚未建立的容器：appearance、roomFloors / furnitureSlots / wallFaces 及其下的家具或墙。
  function seedAppearancePath(draft, path){
    if (path.length < 3) return;
    let node = draft.state.appearance ??= {version:1};
    for (const key of path.slice(2, Math.min(path.length - 1, path[2] === 'roomFloors' ? 3 : 4))){
      if (!isSceneRecord(node) || typeof key !== 'string' || key === '-' || unsafeSceneKeys.has(key)) return;
      node = Object.hasOwn(node, key) ? node[key] : (node[key] = {});
    }
  }

  // 严格校验外观改动；未改动的旧绑定随被删除的房间、家具或墙一起丢弃。
  function validateAppearance(raw, previous, plan, furniture){
    const model = App.appearanceModel;
    const appearance = model.validate(raw, {...model.contextFor(plan, furniture), previous}, App.appearanceCatalog);
    const at = (root, path) => path.slice(2).reduce((node, key) => node?.[key], root);
    if (model.diffItems(previous, raw).some(item => item.after && !sceneDataRetained(at(raw, item.path), at(appearance, item.path)))){
      throw new Error(App.core.tr('材质绑定无效，本次编辑未应用', 'Invalid finish bindings; the edit was not applied'));
    }
    return appearance;
  }

  function checkSceneChanges(changes){
    if (!Array.isArray(changes) || !changes.length || changes.length > 200){
      throw new Error(App.core.tr('场景编辑需要 1 至 200 项改动', 'A scene edit needs 1 to 200 changes'));
    }
  }

  function prepareSceneEdit(changes){
    checkSceneChanges(changes);
    const draft = JSON.parse(App.store.snap());
    const priorCeiling = changes.some(ceilingChange) ? App.ceilingFurniture.current() : null;
    if (priorCeiling) draft.state.ceiling = App.core.deepCopy(priorCeiling);
    const previousAppearance = App.core.deepCopy(App.store.state.appearance);
    // 追踪洞口和墙的原对象，使索引变化时高度、挂装及选中对象仍然对应。
    const originals=Object.fromEntries(Object.keys(planSpanGroups).map(group => [group,[...draft.plan[group]]]));
    for (const change of changes){
      const path=change?.path;
      const group=path?.[0]==='plan' && Object.hasOwn(planSpanGroups,path[1]) ? path[1] : null;
      const previous=group && draft.plan[group];
      const tracking=group && planSpanGroups[group];
      const previousItems=tracking && path.length<=3 && tracking.fields.some(field => draft.plan[field]) ? [...previous] : null;
      const replaced=group && path.length===3 && change.action==='replace' && previous?.[path[2]];
      if (appearanceChange(change)) seedAppearancePath(draft, path);
      const priorMountIds=wallMountIdsChange(change) ? Object.entries(draft.plan.wallMountIds || {}) : null;
      patchSceneValue(draft,change);
      // 挂装标识只能追加：直接改 wallMountIds 时必须保留编辑前的每个条目（墙编辑引起的重新编号另行跟随）。
      if (priorMountIds && priorMountIds.some(([address,id]) => draft.plan.wallMountIds?.[address] !== id)){
        throw new Error(App.core.tr('挂装标识只能为尚无标识的墙追加，不能删除或改写已有条目，本次编辑未应用',
          'Wall mount IDs can only be added for walls without one; existing entries cannot be removed or changed. The edit was not applied'));
      }
      if (roomTypeChange(path)){
        const room = draft.plan.rooms[path[2]];
        if (change.action === 'remove') delete room.typeSource;
        else room.typeSource = 'user';
      }
      if (!group) continue;
      if (path.length===2){
        const before=uniqueWallValues(previous), after=uniqueWallValues(draft.plan[group]);
        originals[group]=originals[group].map(item=>{
          const key=spanKey(item);
          return item && before.get(key)===item ? after.get(key) : undefined;
        });
      } else if (replaced){
        const index=originals[group].indexOf(replaced);
        if (index>=0) originals[group][index]=draft.plan[group][path[2]];
      }
      // 按补丁顺序更新关联，后续编辑可以直接引用当前编号。
      if (previousItems){
        const nextList=draft.plan[group] || [];
        const sameValues=path.length===2 ? uniqueWallValues(nextList) : null;
        const oldValues=sameValues ? uniqueWallValues(previousItems) : null;
        const {prefix, fields} = tracking;
        for (const field of fields){
          if (!draft.plan[field]) continue;
          const next={};
          for (const [address,value] of Object.entries(draft.plan[field])){
            if (!address.startsWith(prefix)){ next[address]=value; continue; }
            const prior=previousItems[Number(address.slice(prefix.length))];
            if (!prior) continue;
            let target=prior;
            if (sameValues){
              const signature=spanKey(prior);
              target=oldValues.get(signature)===prior ? sameValues.get(signature) : null;
            } else if (replaced===prior) target=nextList[path[2]];
            const index=nextList.indexOf(target);
            if (index>=0) next[prefix+index]=value;
          }
          if (Object.keys(next).length) draft.plan[field]=next; else delete draft.plan[field];
        }
      }
    }
    function remap(group,prefix,id){
      const original=originals[group][Number(id.slice(prefix.length))];
      const index=original && draft.plan[group]?.indexOf(original);
      return Number.isInteger(index) && index>=0 ? prefix+index : null;
    }
    const remapWall=id=>remap('walls','w',id);
    const remapWindow=id=>remap('wins','win',id);
    const normalized = App.plan.sanitizePlan(draft.plan);
    if (!normalized.ok || normalized.errors.length || !sceneDataRetained(draft.plan, normalized.plan)){
      throw new Error(App.core.tr('户型几何或属性无效，本次编辑未应用', 'Invalid plan geometry or properties; the edit was not applied'));
    }
    const plan = normalized.plan;
    const oldWallValues = new Set(App.store.PLAN.walls.map(w => JSON.stringify(w)));
    if (plan.walls.some(w => Array.isArray(w) && (w[0] === w[2] || w[1] === w[3]) && !oldWallValues.has(JSON.stringify(w))) ||
        plan.rooms.some(r => unsafeSceneKeys.has(r.id) || !Object.hasOwn(plan.materials, r.mat))){
      throw new Error(App.core.tr('墙体尺寸、房间编号或材料无效', 'Invalid wall dimensions, room identifier or material'));
    }
    const explicitDemolished = changes.some(({path}) => path[0] === 'state' && path[1] === 'demolished');
    const stateDraft = draft.state;
    if (priorCeiling) stateDraft.ceiling = validateCeiling(stateDraft, plan.rooms);
    else if (stateDraft.ceiling && changes.some(({path}) => path[0] === 'plan' && path[1] === 'rooms')){
      const nextRoomIds = new Set(plan.rooms.map(room => room.id));
      const ceilingRooms = Object.fromEntries(Object.entries(stateDraft.ceiling.rooms).filter(([id]) => nextRoomIds.has(id)));
      stateDraft.ceiling = App.ceilingModel.validate({...stateDraft.ceiling, rooms:ceilingRooms}, plan.rooms);
    }
    const furniture = Object.hasOwn(stateDraft, 'furniture') ? stateDraft.furniture : [];
    const measures = Object.hasOwn(stateDraft, 'measures') ? stateDraft.measures : [];
    const rooms = Object.hasOwn(stateDraft, 'rooms') ? stateDraft.rooms : {};
    const demolished = explicitDemolished
      ? (Object.hasOwn(stateDraft, 'demolished') ? stateDraft.demolished : [])
      : App.store.state.demolished.map(remapWall).filter(Boolean);
    if (!Array.isArray(furniture) || !Array.isArray(measures) || !Array.isArray(demolished) || !isSceneRecord(rooms) ||
        measures.some(m => !m || ![m.a?.x, m.a?.y, m.b?.x, m.b?.y].every(Number.isFinite)) ||
        demolished.some(id => typeof id !== 'string' || !/^w(?:0|[1-9]\d*)$/.test(id) || +id.slice(1) >= plan.walls.length)){
      throw new Error(App.core.tr('家具、房间、拆除标记或测量数据无效', 'Invalid furniture, rooms, wall removal marks or measurements'));
    }

    const ids = new Set();
    const items = furniture.map(item => {
      const hasId = isSceneRecord(item) && Object.hasOwn(item, 'id');
      const normalizedItem = isSceneRecord(item) ? App.geom.normalizeFurn({...item, id: hasId ? item.id || 'draft' : 'draft'}) : null;
      if (!normalizedItem || !sceneDataRetained(item, normalizedItem) ||
          (hasId && (typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id)))){
        throw new Error(App.core.tr('家具数据、部件几何或唯一编号无效', 'Invalid furniture data, component geometry or unique identifier'));
      }
      if (hasId) ids.add(item.id);
      else delete normalizedItem.id;
      return normalizedItem;
    });
    const byRoomId = new Map(plan.rooms.map(r => [r.id, r]));
    const previousRoom = new Map(App.store.PLAN.rooms.map(r => [r.id, r]));
    const roomWasEdited = (id, field) => changes.some(({path}) => path[0] === 'state' && path[1] === 'rooms' &&
      (path.length === 2 || path[2] === id && (path.length === 3 || !field || path[3] === field)));
    for (const [id, room] of Object.entries(rooms)){
      const def = byRoomId.get(id), prior = previousRoom.get(id);
      if (!def && prior && !roomWasEdited(id)) continue;  // 删除房间时自动丢弃旧覆盖项
      const invalidRoom = () => new Error(App.core.tr(`房间属性无效：${id}`, `Invalid room properties: ${id}`));
      if (!def || !isSceneRecord(room) || Object.keys(room).some(k => k !== 'name' && k !== 'mat')) throw invalidRoom();
      for (const field of ['name', 'mat']){
        if (prior && !roomWasEdited(id, field) && room[field] === prior[field]) room[field] = def[field];
      }
      if ((Object.hasOwn(room, 'name') && (typeof room.name !== 'string' || !room.name.trim())) ||
          (Object.hasOwn(room, 'mat') && (typeof room.mat !== 'string' || !Object.hasOwn(plan.materials, room.mat)))) throw invalidRoom();
    }
    for (const item of items){
      if (item.id) continue;
      do { item.id = App.geom.uid(); } while (ids.has(item.id));
      ids.add(item.id);
    }
    // editScene 也保留首次覆盖前的规格，可从属性卡单独恢复。
    for (const item of items){
      if (item.type === 'tvstand') item.cabinetOnly = true;
      const prior=App.store.getF(item.id);
      if (!prior) continue;
      for (const [key,field] of [['height','bodyHeight'],['base','baseElevation']]){
        if (item[field]!==prior[field] && !(key==='base' && (item.placement || prior.placement))){
          const snapshot={...prior,elevationOrigin:{...prior.elevationOrigin}};
          App.placement.rememberElevation(snapshot,key);
          item.elevationOrigin={...item.elevationOrigin,[key]:snapshot.elevationOrigin[key]};
        }
      }
    }
    // 圆弧反向描述时，沿墙里程和左右侧也要反向，实际挂装位置不动。
    for (const [key,id] of Object.entries(App.store.PLAN.wallMountIds || {})){
      const next=remapWall(key);
      if (!next) continue;
      const a=App.store.PLAN.walls[Number(key.slice(1))], b=plan.walls[Number(next.slice(1))];
      if (!a?.from || !b?.from || a.sweep!==-b.sweep ||
          JSON.stringify(a.from)!==JSON.stringify(b.to) || JSON.stringify(a.to)!==JSON.stringify(b.from)) continue;
      const curve=App.geom.curvedSpan(b);
      const length=curve.radius*Math.abs(curve.sweep);
      for (const item of items){
        const mount=item.placement;
        if (mount?.kind==='wall' && mount.hostId===id){
          mount.along=Math.max(0,length-mount.along);
          mount.side*=-1;
        }
      }
      for (const device of (Array.isArray(stateDraft.mep?.devices) ? stateDraft.mep.devices : [])){
        const mount=device?.placement;
        if (mount?.kind !== 'wall' || mount.hostId !== id) continue;
        const prior = App.store.state.mep.devices.find(item => item.id === device.id)?.placement;
        if (mount.along === prior?.along && mount.side === prior?.side){
          mount.along = Math.max(0, length - mount.along);
          mount.side *= -1;
        }
      }
      if (JSON.stringify(stateDraft.appearance?.wallFaces?.[id]) === JSON.stringify(previousAppearance?.wallFaces?.[id])){
        App.appearanceModel.flipWallFaces(stateDraft.appearance, id);
        App.appearanceModel.flipWallFaces(previousAppearance, id);
      }
    }
    // 窗与推拉门编号随列表变化：未被本次改动的窗帘跟随原来的洞口；洞口被删除时解除绑定并标记待重新绑定。
    App.placement.remapWindowMounts(items, (windowId, item) => {
      const prior=App.store.getF(item.id)?.placement;
      if (prior?.kind!=='window' || prior.windowId!==windowId) return undefined;
      return String(windowId).startsWith('slide') ? remap('slides','slide',windowId) : remapWindow(windowId);
    });
    const combined = App.ceilingFurniture.split(stateDraft.ceiling, items, Boolean(priorCeiling), priorCeiling);
    combined.furniture = validateChangedCeilingItems(combined, plan.rooms);
    App.windowHeight.validateScene(plan,combined.ceiling,demolished);
    if (changes.some(appearanceChange)){
      const appearance = validateAppearance(stateDraft.appearance, previousAppearance, plan, combined.furniture);
      if (appearance) stateDraft.appearance = appearance;
      else delete stateDraft.appearance;
    }

    const selectedWindow = App.store.ui.sel?.kind === 'window' ? remapWindow(App.store.ui.sel.id) : null;
    const openingId = App.store.ui.sel?.kind === 'opening' ? App.store.ui.sel.id : null;
    const selectedOpening = openingId && (openingId.startsWith('door') ? remap('doors','door',openingId) : remap('slides','slide',openingId));
    const selectedWall = App.store.ui.sel?.kind === 'wall' ? remapWall(App.store.ui.sel.id) : null;
    const dimensionMarks = App.dimensions.remapMarks(App.store.state.dimensionMarks, remapWall);
    const boundsChanged = JSON.stringify(plan.bounds) !== JSON.stringify(App.store.PLAN.bounds);
    const {renders, walk} = App.store.state;
    const state = {...stateDraft, ...combined, measures, rooms, demolished, dimensionMarks, renders, walk};
    if (changes.some(mepChange)){
      if (Array.isArray(state.mep?.devices)){
        const previousDevices = App.store.state.mep.devices;
        const previousIds = new Set(previousDevices.map(device => device.id));
        const requestedIds = new Set(state.mep.devices.map(device => device?.id));
        const fixtures = new Set(state.furniture.map(item => item.id));
        const removedLinks = previousDevices.filter(device => device.furnitureId && !requestedIds.has(device.id) &&
          fixtures.has(device.furnitureId)).map(device => device.furnitureId);
        if (removedLinks.length && (state.mep.linkOptOut === undefined || Array.isArray(state.mep.linkOptOut))){
          state.mep.linkOptOut = [...new Set([...(state.mep.linkOptOut || []), ...removedLinks])];
        }
        state.mep.devices = state.mep.devices.map(device => {
          if (!device || previousIds.has(device.id) || device.furnitureId || device.placement ||
              !['wall', 'ceiling', 'floor'].includes(device.mount) || ![device.x, device.y].every(Number.isFinite)) return device;
          return App.mepPlacement.place(plan, state, device);
        });
      }
      state.mep = App.mepModel.validate(state.mep, plan, state);
    }
    return {plan, state, selectedWall, selectedWindow, selectedOpening, boundsChanged};
  }

  function prepareMepEdit(changes){
    if (!Array.isArray(changes) || !changes.some(mepChange)){
      throw new Error(App.core.tr('水电预览需要水电或房型改动。', 'The MEP preview needs MEP or room type changes.'));
    }
    const {plan, state} = prepareSceneEdit(changes);
    state.mep = App.mepModel.reconcile(App.store.snap(), plan, state);
    return {plan, state};
  }

  function applySceneEdit(changes){
    checkSceneChanges(changes);
    if (changes.every(ceilingChange)){
      const ceiling = prepareCeilingEdit(changes);
      const state = App.store.state;
      const data = App.ceilingFurniture.split(ceiling,state.furniture,true,App.ceilingFurniture.current());
      data.furniture = validateChangedCeilingItems(data, App.store.PLAN.rooms);
      if (JSON.stringify(data.ceiling) === JSON.stringify(state.ceiling) &&
          JSON.stringify(data.furniture) === JSON.stringify(state.furniture)) return null;
      Object.assign(state,data);
      return true;
    }
    const {plan, state, selectedWall, selectedWindow, selectedOpening, boundsChanged} = prepareSceneEdit(changes);
    if (JSON.stringify(plan) !== JSON.stringify(App.store.PLAN)) App.store.installPlan(plan);
    App.store.state = App.store.fixState(state);
    if (App.store.ui.sel?.kind === 'wall') App.store.ui.sel = selectedWall ? {kind:'wall', id:selectedWall} : null;
    if (App.store.ui.sel?.kind === 'window') App.store.ui.sel = selectedWindow ? {kind:'window',id:selectedWindow} : null;
    if (App.store.ui.sel?.kind === 'opening') App.store.ui.sel = selectedOpening ? {kind:'opening',id:selectedOpening} : null;
    App.store.validateSel();
    if (boundsChanged) refit();
    return true;
  }

  function editFurnitureGeometry(furniture, changes){
    if (Object.entries(changes).every(([key,value]) => furniture[key] === value)) return true;
    const candidate = App.core.deepCopy(furniture);
    if (!App.ceilingFurniture.is(candidate)){
      if ('cx' in changes || 'cy' in changes) App.placement.move(candidate,changes.cx ?? candidate.cx,changes.cy ?? candidate.cy);
      if ('rot' in changes) App.placement.rotate(candidate,changes.rot);
      for (const field of ['w','d']) if (field in changes) candidate[field]=changes[field];
    } else Object.assign(candidate,changes);
    const placed = App.ceilingFurniture.is(candidate) ? App.ceilingFurniture.placeEdited(candidate) : candidate;
    if (!placed) return null;
    Object.assign(furniture, placed);
    return true;
  }

  // 契约 §4 的操作；返回 true 表示生效，null 表示目标不存在或参数无效。
  const OPS = {
    editScene(op){ return applySceneEdit(op.changes); },
    moveFurniture(op){
      const f = App.store.getF(op.id); if (!f) return null;
      const cx = Number.isFinite(+op.cx) ? +op.cx : f.cx + App.core.numOr(op.dx);
      const cy = Number.isFinite(+op.cy) ? +op.cy : f.cy + App.core.numOr(op.dy);
      return editFurnitureGeometry(f, {cx, cy});
    },
    rotateFurniture(op){
      const f = App.store.getF(op.id); if (!f) return null;
      return editFurnitureGeometry(f, {rot:App.geom.norm(App.core.numOr(op.rot, f.rot))});
    },
    resizeFurniture(op){
      const f = App.store.getF(op.id); if (!f) return null;
      const mounted = App.ceilingFurniture.is(f);
      const size = value => mounted ? Math.min(30000, Math.max(1, Math.round(value))) : Math.max(50, Math.round(value));
      const changes = {};
      if (Number.isFinite(+op.w)) changes.w = size(+op.w);
      if (Number.isFinite(+op.d)) changes.d = size(+op.d);
      if (Number.isFinite(+op.rot)) changes.rot = App.geom.norm(+op.rot);
      return editFurnitureGeometry(f, changes);
    },
    placeFurniture(op){
      const f=App.store.getF(op.id);
      if (!f || App.ceilingFurniture.is(f)) return null;
      if ([op.heightSource,op.baseSource].some(source=>source!==undefined && !['ai','user','spec','drawing'].includes(source))) return null;
      if (op.bodyHeight!==undefined){
        if (!Number.isFinite(op.bodyHeight) || op.bodyHeight<1 || op.bodyHeight>30000) return null;
        App.placement.rememberElevation(f,'height');
        f.bodyHeight=op.bodyHeight;
        f.heightSource=op.heightSource ?? 'ai';
      }
      if (op.mode==='wall'){
        App.placement.onWall(f,op.hostId,op.centerHeight,op.side);
        f.baseSource=op.baseSource ?? 'ai';
      }
      else if (op.mode==='window'){
        // 窗帘挂到窗：宽度、标高随窗洞计算；未给 windowId 时取最近的窗。
        const settings=Object.fromEntries(['open','overhang','drop'].filter(key=>op[key]!==undefined).map(key=>[key,op[key]]));
        App.placement.onWindow(f,op.windowId,settings);
      }
      else if (op.mode==='surface'){
        const host=op.surface==='bay' ? App.store.ROOMS.find(r=>r.id===op.hostId) : App.store.getF(op.hostId);
        App.placement.onSurface(f,host);
      } else if (op.mode==='free') App.placement.setBase(f,op.baseElevation);
      else return null;
      if (op.mode==='free') f.baseSource=op.baseSource ?? 'ai';
      App.placement.resolveAll();
      return true;
    },
    addFurniture(op){
      const type = String(op.type || 'box'), w = neat(op.w), d = neat(op.d);
      if (type === 'component') return null;       // 通用构件由图纸或项目导入提供有效的部件几何
      let cx = Number.isFinite(+op.cx) ? +op.cx : null, cy = Number.isFinite(+op.cy) ? +op.cy : null;
      if (cx === null || cy === null){ const p = findFreeSpot(w, d); cx = p[0]; cy = p[1]; }
      const f = App.geom.normalizeFurn({...op, ...(type==='tvstand' ? {cabinetOnly:true} : {}), type, name:op.name || '家具', cx, cy, w, d, rot:App.geom.norm(App.core.numOr(op.rot))});
      if (!f) return null;
      if (App.store.getF(f.id)) f.id = App.geom.uid();
      const placed = App.ceilingFurniture.is(f) ? App.ceilingFurniture.placeEdited(f) : f;
      if (!placed) return null;
      if (!App.ceilingFurniture.is(placed) && !placed.placement) App.interact.pushOut(placed);
      App.store.state.furniture.push(placed);
      return f.id;
    },
    // AI 试搭的新增软装（契约 §4 addDecor）：按窗、墙、顶面或地面解析成带安装关系的家具；ref 只是临时编号。
    addDecor(op){
      const resolved = App.decorPlacement.resolve(op);
      const item = {...resolved.item};
      if (resolved.wallMount){
        const ids = App.store.PLAN.wallMountIds ??= {};
        ids[resolved.wallMount.key] ??= resolved.wallMount.id;
        item.placement = {...item.placement, hostId:ids[resolved.wallMount.key]};
      }
      do { item.id = App.geom.uid(); } while (App.store.getF(item.id));
      App.store.state.furniture.push(item);
      return item.id;
    },
    deleteFurniture(op){
      const f = App.store.getF(op.id); if (!f) return null;
      App.store.state.furniture = App.store.state.furniture.filter(x => x !== f);
      if (App.store.ui.sel?.kind === 'furn' && App.store.ui.sel.id === f.id) App.store.ui.sel = null;
      return true;
    },
    setRoom(op){
      const id = op.room || op.id, def = App.plan.roomDef(id);
      if (!def) return null;
      if (typeof op.mat === 'string' && !App.store.MATS[op.mat]) return null;
      const st = App.store.roomState(id);
      if (typeof op.name === 'string' && op.name.trim() && op.name.trim() !== st.name){
        st.name = op.name.trim(); st.nameCustomized = true;
      }
      if (typeof op.mat === 'string') st.mat = op.mat;
      return true;
    },
    demolishWall(op){
      const id = op.id; if (!App.plan.validWallId(id)) return null;
      if (!App.store.state.demolished.includes(id)) App.store.state.demolished.push(id);
      return true;
    },
    restoreWall(op){
      const id = op.id; if (!App.plan.validWallId(id) || !App.store.state.demolished.includes(id)) return null;
      App.store.state.demolished = App.store.state.demolished.filter(x => x !== id);
      return true;
    },
    setPlan(op){
      const res = applyPlan(op.plan, {history:false});
      if (!res.ok) throw new Error(res.errors.join('；'));
      return true;
    },
  };

  // 同批 addDecor 的临时编号 new-… 换成真实家具 ID：后续操作的 id / hostId、台面宿主和
  // ["state","appearance","furnitureSlots",ref,slot] 饰面路径都指向新物件。引用的物件未添加（失败或排在其后）时该条失败。
  function resolveDecorRefs(op, refs, pending){
    const map = value => {
      if (typeof value !== 'string' || !pending.has(value)) return value;
      if (refs.has(value)) return refs.get(value);
      throw new Error(App.core.tr(`引用的新增软装 ${value} 未添加`, `New decor ${value} was not added`));
    };
    if (!pending.size || !op || typeof op !== 'object') return op;
    if (op.op === 'editScene'){
      if (!Array.isArray(op.changes)) return op;
      return {...op, changes:op.changes.map(change => {
        const path = change?.path;
        if (!Array.isArray(path) || path[0] !== 'state' || path[1] !== 'appearance' || path[2] !== 'furnitureSlots' || !pending.has(path[3])) return change;
        return {...change, path:[...path.slice(0, 3), map(path[3]), ...path.slice(4)]};
      })};
    }
    if (op.op === 'addDecor'){
      return typeof op.mount?.surface === 'string' && pending.has(op.mount.surface) ? {...op, mount:{...op.mount, surface:map(op.mount.surface)}} : op;
    }
    const out = {...op};
    for (const key of op.op === 'addFurniture' ? [] : ['id', 'hostId']) if (Object.hasOwn(op, key)) out[key] = map(op[key]);
    return out;
  }

  // 一批操作整体作为一个撤销步骤；未知 id 跳过不抛错，返回 {applied, skipped, errors}。
  // 含挂装（placeFurniture）或新增软装（addDecor）的批次是原子的：任一条失败整批还原，不提交部分结果。
  function applyOps(ops){
    let list = Array.isArray(ops) ? ops : [];
    const res = {applied:0, skipped:0, errors:[]};
    if (!list.length) return res;
    if (list.some(hasMepChanges)){
      try { list = [{op:'editScene', changes:mepChangesForOps(list)}]; }
      catch(error){ return {applied:0, skipped:list.length, errors:[error.message]}; }
    }
    const b = App.store.snap();
    const atomicPlacement=list.some(op=>op?.op==='placeFurniture');
    const decorRefs=new Set(list.filter(op=>op?.op==='addDecor' && typeof op.ref==='string').map(op=>op.ref));
    const atomic=atomicPlacement || list.some(op=>op?.op==='addDecor');
    const addedDecor=new Map();
    const previousSelection=App.store.ui.sel;
    let touch = false;
    list.forEach((op, i) => {
      const name = op && op.op;
      if (typeof name !== 'string' || !Object.hasOwn(OPS, name)){
        res.skipped++; res.errors.push(App.core.tr(`第 ${i + 1} 条：未知操作 ${name}`, `#${i + 1}: unknown op ${name}`)); return;
      }
      try {
        if (atomicPlacement && name==='addFurniture' && op.id && App.store.getF(op.id))
          throw new Error(App.core.tr('新增家具 ID 已被占用','The new furniture ID is already in use'));
        if (name==='addDecor' && addedDecor.has(op.ref))
          throw new Error(App.core.tr(`编号 ${op.ref} 重复`, `Duplicate ref ${op.ref}`));
        const out = OPS[name](resolveDecorRefs(op, addedDecor, decorRefs));
        if (out === null || out === false){
          res.skipped++; res.errors.push(App.core.tr(`第 ${i + 1} 条（${name}）：目标不存在或参数无效`, `#${i + 1} (${name}): missing target or invalid arguments`));
        } else {
          if (name==='addDecor' && typeof out==='string') addedDecor.set(op.ref, out);
          res.applied++; touch = true;
        }
      } catch(e){ res.skipped++; res.errors.push(App.core.tr(`第 ${i + 1} 条（${name}）：${e.message}`, `#${i + 1} (${name}): ${e.message}`)); }
    });
    if (atomic && res.skipped){
      App.store.restore(b);
      App.store.ui.sel=previousSelection;
      App.store.afterHistory();
      return {applied:0,skipped:list.length,errors:res.errors};
    }
    if (touch){ App.store.commit(b); App.store.save(); App.geom.buildDefs(); App.draw2d.renderDims(); App.draw2d.renderOpenings(); App.draw2d.renderAll(); }
    return res;
  }

  const studio = window.Studio = {
    getPlan: () => App.core.deepCopy(App.store.PLAN),
    getState: () => App.core.deepCopy(App.store.state),
    getBuilding: () => App.duplex.current(),
    selectFloor: (id) => App.duplex.select(id),
    applyPlan,
    applyOps,
    prepareCeilingEdit,
    prepareMepEdit,
    prepareSceneEdit,
    getSelection: () => App.store.ui.sel ? {kind:App.store.ui.sel.kind, id:App.store.ui.sel.id} : {kind:null, id:null},
    select: sel => App.interact.select(sel),
    flyToRoom(id){ if (is3D() && App.view3d?.flyToRoom){
        // 室内视角下复用「进入房间」，保证裁切盒跟着目标房间走
        if (App.view3d.roomViewing?.() && App.plan.roomDef(id)) App.view3d.enterRoom(id);
        else App.view3d.flyToRoom(id);
      } else if (App.plan.roomDef(id)) App.interact.select({kind:'room', id}); },
    renderAll: () => App.draw2d.renderAll(),
    sync: () => { App.view3d?.sync(); },
    toast: msg => App.core.toast(String(msg ?? '')),
    is3D: () => is3D(),
    shot: opts => studioShot(opts || {}),
    // 任务 1 额外的便利方法（非契约）：导出工程 JSON、撤销重做
    projectJSON: () => App.duplex.snapshot(App.duplex.current()) ||
      {version:2, plan:App.core.deepCopy(App.store.PLAN), state:App.core.deepCopy(App.store.state)},
    undo: App.store.undo, redo: App.store.redo,
  };

  Object.assign(App.io, {
    download, projectFileName, dataURLBlob, paintMepDraftBadge, is3D, TIPS, setView, toggleView, setWorkspaceMode, studioEnterRoom, toggleFullscreen, syncFullscreen,
    hasMepChanges, mepChangesForOps,
    drawingFurniture, drawingCeilingMeta, snapshotFromRecognition, applyPlan, loadPlanFile, hasStoredPlan, hydrateDefaultPlan, refit, studio,
    validateProjectSnapshot,
  });
})();
