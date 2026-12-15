/* 机位与路线面板：保存漫游机位、重命名 / 删除 / 跳转，组路线、检查穿墙并导出视频。
 * 依赖 App.core、App.store、App.cameraModel、App.cameraRoute；3D 引擎按需加载后经 App.view3d.camera 驱动相机。
 * 每次编辑走 App.store.mutate，一次一个撤销步骤；缩略图只存在本次会话内存里。
 */
(() => {
  'use strict';
  const App = globalThis.App;
  const M = App.cameraModel, R = App.cameraRoute;
  const videoModule = new URL('./view3d-video.js?v=1', document.currentScript?.src || location.href).href;
  const thumbs = new Map();          // shotId → dataURL，只在会话内存中
  const plans = new Map();           // 路线检查缓存，键含方案修订号
  const ui = {selected:new Set(), routeId:null, exporting:null, previewing:null, revision:null, timer:0, focusHint:null};
  const {$, tr, esc} = App.core;

  const cameras = () => App.store.state.cameras || null;
  const host = () => App.view3d?.camera || null;
  const shotOf = id => cameras()?.shots.find(shot => shot.id === id) || null;
  const routeOf = id => cameras()?.routes.find(route => route.id === id) || null;
  const isBay = room => App.windowHeight?.isBay?.(room);
  const roomIds = () => App.store.ROOMS.filter(room => !isBay(room)).map(room => room.id);
  const roomLabel = id => id && App.plan.roomDef(id) ? App.core.roomName(id) : '';
  const fmt = (value, digits = 1) => Number(value).toFixed(digits);

  // 没有实际变化时不记撤销步骤，只刷新面板。
  function commit(next){
    if (JSON.stringify(next ?? null) === JSON.stringify(cameras())){ render(); return false; }
    App.store.mutate(() => {
      if (next) App.store.state.cameras = next;
      else delete App.store.state.cameras;
    });
    render();
    return true;
  }
  // 模型编辑可能抛出可显示的错误（例如相邻两站相同），提示后保持原样。
  function edit(make){
    try { return commit(make()); }
    catch (error){ render(); status(error.message); return false; }
  }
  function status(text){ const el = $('#cameraSaveHint'); if (el) el.textContent = text || ''; }
  // 面板关着时（预览中或经接口调用）提示写不进面板，改用全局提示。
  function report(text){
    status(text);
    if (text && !$('#cameraDialog')?.open) App.core.toast(text);
  }

  /* ---------------- 机位 ---------------- */
  function saveShot(name){
    const camera = host();
    const result = camera?.shotPose();
    if (!result?.ok){
      status(result?.reason || tr('进入 3D 漫游后才能保存机位。', 'Enter 3D walk mode to save a shot.'));
      return null;
    }
    try {
      const roomName = roomLabel(result.pose.roomId) || roomLabel(App.store.ROOMS.find(room => !isBay(room) &&
        App.assistant.pointInPoly(result.pose.x, result.pose.y, room.poly))?.id);
      const {cameras:next, shot} = M.addShot(cameras(), {name:name || M.defaultShotName(cameras(), roomName), pose:result.pose, scene:result.scene});
      const thumb = App.view3d.shotURL?.({scale:.25, clean:true});
      if (thumb) thumbs.set(shot.id, thumb);
      commit(next);
      status(tr(`已保存机位「${shot.name}」，可撤销。`, `Saved shot "${shot.name}". You can undo it.`));
      return shot;
    } catch (error){
      status(error.message);
      return null;
    }
  }
  function renameShot(id, name){
    const shot = shotOf(id);
    if (!shot || !name.trim() || name.trim() === shot.name) return render();
    commit(M.renameShot(cameras(), id, name));
  }
  function removeShot(id){
    const shot = shotOf(id);
    if (!shot) return;
    const lost = M.routesUsing(cameras(), id).filter(route => route.shotIds.filter(item => item !== id).length < M.LIMITS.routeShots[0]);
    if (lost.length && !confirm(tr(`删除「${shot.name}」后，路线「${lost.map(route => route.name).join('、')}」不足 2 个机位，也会被删除。可撤销。继续吗？`,
      `Deleting "${shot.name}" leaves route(s) "${lost.map(route => route.name).join(', ')}" with fewer than 2 shots, so they will be deleted too. You can undo. Continue?`))) return;
    ui.selected.delete(id);
    thumbs.delete(id);
    commit(M.removeShot(cameras(), id));
  }
  // 跳转：经 3D 引擎校验站立点、按房间裁切，并套用机位的时间与夜景。
  async function jump(id){
    const shot = shotOf(id);
    if (!shot) return false;
    if (!App.io.is3D?.()){ await App.io.setView?.('3d'); await waitFor(() => host() && !App.view3d.flying(), 8000); }
    const camera = host();
    if (!camera) return false;
    if (shot.scene) applyScene(shot.scene);
    const ok = camera.goTo(shot.pose);
    if (!ok) status(tr(`机位「${shot.name}」的站立点已不可用，请重新保存。`, `The standing point of "${shot.name}" is no longer available. Save it again.`));
    else {
      status(tr(`已跳到「${shot.name}」。`, `Moved to "${shot.name}".`));
      if (!thumbs.has(id)) requestAnimationFrame(() => {
        const thumb = App.view3d.shotURL?.({scale:.25, clean:true});
        if (thumb){ thumbs.set(id, thumb); render(); }
      });
    }
    return ok;
  }
  // 时间与夜景通过工具栏控件切换，界面状态与灯光保持一致；精细预览由导出时的当前画质决定。
  function applyScene(scene){
    const camera = host(), current = camera?.scene();
    if (!current) return;
    const sun = $('#sun');
    if (sun && Number.isFinite(scene.hour) && Math.abs(current.hour - scene.hour) > 1e-3){
      sun.value = String(scene.hour);
      sun.dispatchEvent(new Event('input', {bubbles:true}));
    }
    const night = document.querySelector('#toggles3d [data-t="night"]');
    if (night && typeof scene.night === 'boolean' && camera.scene().night !== scene.night) night.click();
  }

  /* ---------------- 路线 ---------------- */
  function createRoute(){
    const order = (cameras()?.shots || []).filter(shot => ui.selected.has(shot.id)).map(shot => shot.id);
    try {
      const {cameras:next, route} = M.addRoute(cameras(), {shotIds:order});
      ui.selected.clear();
      ui.routeId = route.id;
      commit(next);
      check(route.id);
      return route;
    } catch (error){
      status(error.message);
      return null;
    }
  }
  const updateRoute = (id, patch) => edit(() => M.updateRoute(cameras(), id, patch));
  function removeRoute(id){
    if (ui.routeId === id) ui.routeId = null;
    commit(M.removeRoute(cameras(), id));
  }
  // 路线检查：100 mm 栅格 A* + 平滑复查；结果按场景修订号、楼层、站点顺序、速度、停留和机位缓存，
  // 任何一项变化后缓存作废（输出尺寸与帧率不影响路径，只影响摘要里的估算）。
  function planKey(route, camera){
    const shots = route.shotIds.map(shotOf).filter(Boolean);
    return {shots, key:JSON.stringify([App.store.sceneRevision ?? App.store.revision, camera.activeFloorId(),
      route.shotIds, route.speed, route.hold, shots])};
  }
  // 只读取仍然有效的检查结果；过期时返回 null，界面显示「尚未检查」。
  function freshPlan(id){
    const route = routeOf(id), camera = host(), cached = plans.get(id);
    if (!route || !camera || !cached) return null;
    return cached.key === planKey(route, camera).key ? cached.plan : null;
  }
  function planFor(id){
    const route = routeOf(id), camera = host();
    if (!route) return null;
    if (!camera) return {ok:false, legs:[], problems:[{code:'no3d', leg:-1, message:tr('打开 3D 后才能检查路线。', 'Open 3D to check the route.')}], warnings:[], length:0, duration:0};
    const {shots, key} = planKey(route, camera);
    if (plans.get(id)?.key === key) return plans.get(id).plan;
    const bounds = App.store.BOUNDS;
    const plan = R.planRoute(shots, {passable:camera.passable(), soft:camera.softObstacle(),
      bounds:{x0:bounds.x - 600, y0:bounds.y - 600, x1:bounds.x + bounds.w + 600, y1:bounds.y + bounds.h + 600},
      speed:route.speed, hold:route.hold});
    const ids = new Set(roomIds());
    for (const [index, shot] of shots.entries()){
      for (const problem of M.shotProblems(shot, {roomIds:ids})){
        plan.warnings.push({code:problem.code, leg:-1, shot:index, message:`${shot.name}：${problem.message}`});
      }
    }
    plans.set(id, {key, plan});
    return plan;
  }
  function check(id){
    ui.routeId = id;
    const plan = planFor(id);
    drawMap(routeOf(id), plan);
    renderCheck(plan);
    renderRoutes();
    return plan;
  }

  /* ---------------- 平面检查图 ---------------- */
  function drawMap(route, plan){
    const map = $('#cameraMap');
    if (!map) return;
    const b = App.store.BOUNDS, shots = cameras()?.shots || [];
    const xs = [b.x, b.x + b.w, ...shots.map(shot => shot.pose.x)], ys = [b.y, b.y + b.h, ...shots.map(shot => shot.pose.y)];
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
    const extent = Math.max(x1 - x0, y1 - y0), pad = Math.max(160, extent * .035), dot = Math.max(110, extent * .02);
    map.setAttribute('viewBox', `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
    const rooms = App.store.ROOMS.filter(room => !isBay(room)).map(room => App.draw2d.roomShape(room,
      `fill="${room.outdoor ? '#dce8d5' : '#ece0ce'}" stroke="#b8aa97" vector-effect="non-scaling-stroke"`)).join('');
    const walls = App.store.WALLS.map((wall, i) => App.store.state.demolished.includes('w' + i) ? '' : App.draw2d.wallShape(wall, 'fill="#8b8579"')).join('');
    const order = route ? route.shotIds : [];
    const legs = (plan?.legs || []).map(leg => leg.ok
      ? `<polyline data-camera-leg="${leg.index}" data-ok="true" points="${leg.points.map(p => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')}" fill="none" stroke="#2f5d62" stroke-width="3" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
      : (() => {
        const a = shotOf(leg.from)?.pose, c = shotOf(leg.to)?.pose;
        return a && c ? `<line data-camera-leg="${leg.index}" data-ok="false" x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" stroke="#c0392b" stroke-width="3" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>` : '';
      })()).join('');
    const markers = shots.map(shot => {
      const index = order.indexOf(shot.id), inRoute = index >= 0, {x, y, yaw} = shot.pose;
      const dx = -Math.sin(yaw) * dot * 2.2, dy = -Math.cos(yaw) * dot * 2.2;
      return `<g data-camera-shot="${esc(shot.id)}" opacity="${inRoute || !route ? 1 : .45}">
        <line x1="${x}" y1="${y}" x2="${x + dx}" y2="${y + dy}" stroke="#a25933" stroke-width="2" vector-effect="non-scaling-stroke"/>
        <circle cx="${x}" cy="${y}" r="${dot}" fill="${inRoute ? '#a25933' : '#fffdf9'}" stroke="#a25933" vector-effect="non-scaling-stroke"/>
        ${inRoute ? `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="${dot * 1.2}">${index + 1}</text>` : ''}
        <title>${esc(shot.name)}</title></g>`;
    }).join('');
    map.innerHTML = `<g pointer-events="none">${rooms}${walls}${legs}${markers}</g>`;
    map.toggleAttribute('hidden', !shots.length);   // SVG 元素没有 hidden 属性接口，直接改特性
  }
  function renderCheck(plan){
    const list = $('#cameraCheck');
    if (!list) return;
    if (!plan){ list.innerHTML = ''; return; }
    const rows = [];
    if (plan.ok) rows.push(`<li class="ok">${esc(tr(`路线可导出：路程 ${fmt(plan.length / 1000)} m，时长 ${fmt(plan.duration)} s`,
      `Route ready to export: ${fmt(plan.length / 1000)} m, ${fmt(plan.duration)} s`))}</li>`);
    for (const problem of plan.problems) rows.push(`<li class="bad">${esc(problem.message)}</li>`);
    for (const warning of plan.warnings) rows.push(`<li class="warn">${esc(warning.message)}</li>`);
    if (!plan.ok && plan.legs.length) rows.push(`<li class="bad">${esc(tr('路线有穿墙或不可达的路段，已标红，修正前不能导出。', 'Segments that cross walls or cannot be reached are shown in red. Fix them before exporting.'))}</li>`);
    list.innerHTML = rows.join('');
  }

  /* ---------------- 渲染面板 ---------------- */
  // 列表整段重建后把焦点放回同一控件（同一机位 / 路线 / 站点的同一操作），键盘和读屏用户不必从头 Tab。
  function focusOf(box){
    const el = box?.ownerDocument.activeElement;
    if (!el || el === box || !box.contains(el)) return null;
    return {act:el.dataset.act, shot:el.closest('[data-shot]')?.dataset.shot, route:el.closest('[data-route]')?.dataset.route,
      index:el.closest('[data-index]')?.dataset.index};
  }
  function refocus(box, key){
    if (!key || !box) return;
    const active = box.ownerDocument.activeElement;
    if (active && active !== box.ownerDocument.body && !box.contains(active)) return;
    const scope = key.shot ? box.querySelector(`[data-shot="${CSS.escape(key.shot)}"]`)
      : key.route ? box.querySelector(`[data-route="${CSS.escape(key.route)}"]`) : box;
    if (!scope) return;
    const row = key.index !== undefined ? scope.querySelector(`[data-index="${CSS.escape(String(key.index))}"]`) : null;
    const options = row ? [row.querySelector(`[data-act="${key.act}"]`), ...row.querySelectorAll('button')]
      : [key.act ? scope.querySelector(`[data-act="${key.act}"]`) : null];
    options.push(...scope.querySelectorAll('button, input, select'));
    options.find(el => el && !el.disabled)?.focus({preventScroll:true});
  }
  function render(){
    const dialog = $('#cameraDialog');
    if (!dialog?.open) return;
    ui.revision = App.store.revision;
    const list = cameras()?.shots || [];
    for (const id of [...ui.selected]) if (!shotOf(id)) ui.selected.delete(id);
    const ids = new Set(roomIds()), busy = Boolean(ui.exporting || ui.previewing);
    const walking = Boolean(App.view3d?.walking?.());
    $('#cameraSave').disabled = busy || !walking || list.length >= M.LIMITS.shots;
    $('#cameraSave').title = walking ? '' : tr('进入漫游后可保存机位', 'Enter walk mode to save a shot');
    // 导出期间不能关闭面板（Esc 与「取消」中止导出）。
    const close = dialog.querySelector('form[method="dialog"] button');
    if (close){
      close.disabled = Boolean(ui.exporting);
      close.title = ui.exporting ? tr('正在导出，先取消导出再关闭', 'Exporting. Cancel the export before closing') : '';
    }
    const shotFocus = focusOf($('#cameraShots'));
    $('#cameraShots').innerHTML = list.length ? list.map(shot => {
      const problems = M.shotProblems(shot, {roomIds:ids});
      const room = roomLabel(shot.pose.roomId);
      const thumb = thumbs.get(shot.id);
      return `<li data-shot="${esc(shot.id)}">
        <label class="camera-pick"><input type="checkbox" data-act="pick" ${ui.selected.has(shot.id) ? 'checked' : ''} ${busy ? 'disabled' : ''}
          aria-label="${esc(tr(`选入新路线：${shot.name}`, `Add to new route: ${shot.name}`))}"></label>
        ${thumb ? `<img class="camera-thumb" src="${thumb}" alt="">` : `<span class="camera-thumb" aria-hidden="true"></span>`}
        <span class="camera-meta"><input data-act="rename" value="${esc(shot.name)}" maxlength="${M.LIMITS.name}" ${busy ? 'disabled' : ''}
          aria-label="${esc(tr('机位名称', 'Shot name'))}"><small>${esc([room || tr('全屋漫游', 'Whole floor'),
            tr(`眼高 ${fmt(shot.pose.height, 2)} m`, `Eye ${fmt(shot.pose.height, 2)} m`), `${Math.round(shot.pose.fov)}°`].join(' · '))}</small>
          ${problems.map(problem => `<small class="warn">${esc(problem.message)}</small>`).join('')}</span>
        <span class="camera-row-acts">
          <button class="btn" type="button" data-act="jump" ${busy ? 'disabled' : ''}>${esc(tr('跳转', 'Go'))}</button>
          <button class="btn" type="button" data-act="delete" ${busy ? 'disabled' : ''} aria-label="${esc(tr(`删除机位 ${shot.name}`, `Delete shot ${shot.name}`))}">${esc(tr('删除', 'Delete'))}</button>
        </span></li>`;
    }).join('') : `<li class="muted">${esc(tr('还没有机位。进入漫游，走到想展示的位置后点「保存当前机位」。', 'No shots yet. Enter walk mode, move to a view you want to show, then choose "Save current shot".'))}</li>`;
    refocus($('#cameraShots'), shotFocus);
    $('#cameraRouteNew').disabled = busy || ui.selected.size < M.LIMITS.routeShots[0] || ui.selected.size > M.LIMITS.routeShots[1] ||
      (cameras()?.routes.length || 0) >= M.LIMITS.routes;
    renderRoutes();
    // 当前路线随编辑、撤销和方案改动自动重新检查（结果有缓存，未变化时不重算）。
    const route = routeOf(ui.routeId);
    const plan = route ? planFor(route.id) : null;
    drawMap(route, plan);
    renderCheck(plan);
  }
  function renderRoutes(){
    const box = $('#cameraRoutes');
    if (!box) return;
    const routes = cameras()?.routes || [], busy = Boolean(ui.exporting || ui.previewing);
    const allShots = cameras()?.shots || [];
    const focus = ui.focusHint || focusOf(box);
    ui.focusHint = null;
    box.innerHTML = routes.map(route => {
      const plan = route.id === ui.routeId ? planFor(route.id) : freshPlan(route.id);
      // 往返路线允许重复机位，但相邻两站不能相同：会造成相邻重复的 ↑ / ↓ / ✕ 直接禁用并说明原因。
      const repeatTitle = esc(tr('相邻两站不能是同一机位', 'Two consecutive stops cannot be the same shot'));
      const blocked = order => M.repeatsAdjacent(order);
      const [w, h] = M.outputSize(route), fps = M.outputFps(route);
      const size = plan ? plan.duration * (w * h / (1280 * 720)) * 4 / 8 : 0;
      const summary = plan ? (plan.ok
        ? tr(`路程 ${fmt(plan.length / 1000)} m · 时长 ${fmt(plan.duration)} s · 约 ${fmt(size)} MB（估算）`,
          `${fmt(plan.length / 1000)} m · ${fmt(plan.duration)} s · about ${fmt(size)} MB (estimate)`)
        : tr('检查未通过', 'Check failed')) : tr('尚未检查', 'Not checked yet');
      const chips = route.shotIds.map((id, index) => {
        const up = M.movedOrder(route, index, -1), down = M.movedOrder(route, index, 1);
        const dropRepeat = blocked(route.shotIds.filter((_, i) => i !== index));
        const attrs = (off, repeat) => `${busy || off || repeat ? 'disabled' : ''}${repeat && !busy && !off ? ` title="${repeatTitle}"` : ''}`;
        return `<li data-index="${index}">${index + 1}. ${esc(shotOf(id)?.name || id)}
        <button class="btn" type="button" data-act="up" ${attrs(!up, up && blocked(up))} aria-label="${esc(tr('前移', 'Move earlier'))}">↑</button>
        <button class="btn" type="button" data-act="down" ${attrs(!down, down && blocked(down))} aria-label="${esc(tr('后移', 'Move later'))}">↓</button>
        <button class="btn" type="button" data-act="drop" ${attrs(route.shotIds.length <= M.LIMITS.routeShots[0], dropRepeat)} aria-label="${esc(tr('移出路线', 'Remove from route'))}">✕</button></li>`;
      }).join('');
      const addable = allShots.filter(shot => shot.id !== route.shotIds.at(-1));
      return `<section class="camera-route${route.id === ui.routeId ? ' on' : ''}${plan && !plan.ok ? ' bad' : ''}" data-route="${esc(route.id)}">
        <div class="camera-route-head"><input data-act="route-name" value="${esc(route.name)}" maxlength="${M.LIMITS.name}" ${busy ? 'disabled' : ''}
          aria-label="${esc(tr('路线名称', 'Route name'))}"><small>${esc(summary)}</small></div>
        <ol class="camera-route-shots">${chips}</ol>
        <div class="camera-route-opts">
          <label>${esc(tr('加入机位', 'Add shot'))} <select data-act="add" ${busy || route.shotIds.length >= M.LIMITS.routeShots[1] ? 'disabled' : ''}>
            <option value="">—</option>${addable.map(shot => `<option value="${esc(shot.id)}">${esc(shot.name)}</option>`).join('')}</select></label>
          <label>${esc(tr('速度', 'Speed'))} <input type="number" data-act="speed" min="${M.LIMITS.speed[0]}" max="${M.LIMITS.speed[1]}" step=".1" value="${route.speed}" ${busy ? 'disabled' : ''}> m/s</label>
          <label>${esc(tr('停留', 'Hold'))} <input type="number" data-act="hold" min="${M.LIMITS.hold[0]}" max="${M.LIMITS.hold[1]}" step=".1" value="${route.hold}" ${busy ? 'disabled' : ''}> s</label>
          <label>${esc(tr('画面', 'Size'))} <select data-act="size" ${busy ? 'disabled' : ''}>${Object.keys(M.SIZES).map(key =>
            `<option value="${key}" ${w === M.SIZES[key][0] ? 'selected' : ''}>${key}</option>`).join('')}</select></label>
          <label>${esc(tr('帧率', 'Frame rate'))} <select data-act="fps" ${busy ? 'disabled' : ''}>${M.FPS.map(value =>
            `<option value="${value}" ${fps === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
        </div>
        <div class="camera-route-acts">
          <button class="btn" type="button" data-act="check" ${busy ? 'disabled' : ''}>${esc(tr('检查路线', 'Check route'))}</button>
          <button class="btn" type="button" data-act="preview" ${busy || !plan?.ok ? 'disabled' : ''}>${esc(tr('预览', 'Preview'))}</button>
          <button class="btn primary" type="button" data-act="export" ${busy || !plan?.ok ? 'disabled' : ''}>${esc(tr('导出视频', 'Export video'))}</button>
          <button class="btn" type="button" data-act="route-delete" ${busy ? 'disabled' : ''}>${esc(tr('删除路线', 'Delete route'))}</button>
        </div></section>`;
    }).join('');
    refocus(box, focus);
  }

  /* ---------------- 录制共用 ---------------- */
  function waitFor(test, ms, signal){
    return new Promise(resolve => {
      const start = performance.now();
      const tick = () => {
        if (signal?.aborted) return resolve(false);
        if (test()) return resolve(true);
        if (performance.now() - start > ms) return resolve(false);
        setTimeout(tick, 100);
      };
      tick();
    });
  }
  // 连续 3 次轮询都就绪才算稳定：精细预览的阴影重建有去抖。
  async function waitReady(camera, signal, onWait){
    let streak = 0;
    const ok = await waitFor(() => {
      const state = camera.readiness();
      streak = state.ready ? streak + 1 : 0;
      if (!state.ready) onWait?.(state.waiting);
      return streak >= 3;
    }, 60000, signal);
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    return ok;
  }
  const WAITING = {models:['家具模型', 'furniture models'], textures:['贴图', 'textures'], fine:['精细预览', 'the fine preview'],
    shadows:['接触阴影', 'contact shadows'], camera:['镜头', 'the camera']};
  const waitingText = list => tr(`等待${list.map(item => WAITING[item]?.[0] || item).join('、')}就绪…`,
    `Waiting for ${list.map(item => WAITING[item]?.[1] || item).join(', ')}…`);
  // 预览 / 导出前记下整个视图（鸟瞰 / 房间 / 漫游及位姿、时间、夜景、精细预览、选中），结束后原样还原，失败时也还原。
  function captureView(camera){
    return {view:camera.viewState?.() || null, pose:camera.shotPose(), scene:camera.scene(), sel:App.store.ui.sel};
  }
  function restoreView(camera, saved){
    if (!saved) return;
    if (!camera.restoreView?.(saved.view) && saved.pose?.ok) camera.goTo(saved.pose.pose);
    applyScene(saved.scene);
    if (typeof saved.scene?.fine === 'boolean' && App.view3d?.finePreview?.() !== saved.scene.fine) App.view3d.setFinePreview?.(saved.scene.fine);
    if (App.store.ui.sel !== saved.sel) App.interact?.select?.(saved.sel && App.store.selOk(saved.sel) ? saved.sel : null);
  }
  function captionNotes(camera){
    const notes = camera.captionNotes();
    if (App.store.ui.appearancePreview || App.store.ui.furniturePreview) notes.push(tr('试搭预览·未应用', 'Try-on preview · not applied'));
    return notes;
  }
  // 跨房间的路线用全屋漫游（不裁切），同一房间内保留房间裁切与该房间的接触阴影。
  function routeStart(shots){
    const rooms = new Set(shots.map(shot => shot.pose.roomId));
    return {...shots[0].pose, roomId:rooms.size === 1 ? shots[0].pose.roomId : null};
  }
  function progress(value, text){
    const box = $('#cameraProgress');
    if (!box) return;
    box.hidden = value === null;
    if (value === null) return;
    $('#cameraProgressBar').value = value;
    if (text !== undefined) $('#cameraProgressText').textContent = text;
  }

  /* ---------------- 预览（实时，在主画面播放） ---------------- */
  // 先跳到起点并开始录制，成功后才关闭面板；失败时面板保持打开、原因写在面板里，视图还原。
  async function preview(id){
    const route = routeOf(id), camera = host(), plan = planFor(id);
    if (!route || !camera || !plan?.ok || ui.exporting || ui.previewing) return false;
    const shots = route.shotIds.map(shotOf);
    const saved = captureView(camera);
    const stop = {done:false};
    const cancel = event => { if (event.type === 'pointerdown' || event.key === 'Escape') stop.done = true; };
    let began = false, listening = false;
    ui.previewing = stop;
    try {
      if (shots[0].scene) applyScene(shots[0].scene);
      if (!camera.goTo(routeStart(shots))) throw new Error(tr('首个机位的站立点已不可用，请重新保存。', 'The first shot is no longer available. Save it again.'));
      began = camera.beginRecording();
      if (!began) throw new Error(tr('3D 画面正忙，请稍后再试。', 'The 3D view is busy. Try again shortly.'));
      $('#cameraDialog')?.close();
      addEventListener('keydown', cancel, true); addEventListener('pointerdown', cancel, true);
      listening = true;
      App.core.toast(tr('正在预览路线，按 Esc 或点击画面结束。', 'Previewing the route. Press Esc or click to stop.'));
      const start = performance.now();
      await new Promise(resolve => {
        const frame = () => {
          const t = (performance.now() - start) / 1000;
          if (stop.done || t > plan.duration) return resolve();
          camera.renderFrame(R.poseAt(plan, t), t * 1000);
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
    } catch (error){
      report(tr(`无法预览：${error?.message || error}`, `Cannot preview: ${error?.message || error}`));
      return false;
    } finally {
      if (listening){ removeEventListener('keydown', cancel, true); removeEventListener('pointerdown', cancel, true); }
      if (began) camera.endRecording();
      restoreView(camera, saved);
      ui.previewing = null;
      render();
    }
    return true;
  }

  /* ---------------- 导出 ---------------- */
  // size / fps 仅供自测覆盖输出规格；界面始终使用路线保存的 720p / 1080p。
  async function exportRoute(id, {download = true, size, fps:fpsOverride} = {}){
    const route = routeOf(id), camera = host();
    if (!route || !camera || ui.exporting || ui.previewing) return null;
    const plan = planFor(id);
    if (!plan?.ok){ check(id); report(tr('路线检查未通过，不能导出。', 'The route check failed; export is unavailable.')); return null; }
    const shots = route.shotIds.map(shotOf);
    const [width, height] = size || M.outputSize(route), fps = fpsOverride || M.outputFps(route);
    const controller = new AbortController(), sceneKey = App.projects?.activeSceneKey;
    const saved = captureView(camera);
    // 先占住导出状态再加载编码模块：期间不能再次开始导出或预览，面板也不能关闭。
    ui.exporting = controller;
    render();
    progress(0, tr('准备录制…', 'Preparing…'));
    let result = null, began = false, video;
    try {
      try { video = await import(videoModule); }
      catch {
        throw new Error(location.protocol === 'file:' ? tr('以本地文件方式打开时无法导出视频，请运行 node server.mjs 后从浏览器打开。', 'Video export is unavailable from a local file. Run node server.mjs and open the editor in a browser.')
          : tr('视频导出模块加载失败，请刷新后重试。', 'The video export module could not load. Refresh and try again.'));
      }
      if (controller.signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (shots[0].scene) applyScene(shots[0].scene);
      if (!camera.goTo(routeStart(shots))) throw new Error(tr('首个机位的站立点已不可用，请重新保存。', 'The first shot is no longer available. Save it again.'));
      began = camera.beginRecording({width, height});
      if (!began) throw new Error(tr('3D 画面正忙，请稍后再试。', 'The 3D view is busy. Try again shortly.'));
      const settled = await waitReady(camera, controller.signal, list => progress(0, waitingText(list)));
      // 预热两帧：编译着色器、生成阴影贴图，避免第一帧闪烁。
      camera.renderFrame(R.poseAt(plan, 0), 0);
      await new Promise(resolve => requestAnimationFrame(resolve));
      camera.renderFrame(R.poseAt(plan, 0), 0);
      const notes = captionNotes(camera);
      const frames = R.frameCount(plan, fps);
      const renderAt = (i, now) => {
        if (sceneKey !== undefined && App.projects?.activeSceneKey !== sceneKey) controller.abort();
        return camera.renderFrame(R.poseAt(plan, i / fps), now);
      };
      result = await video.exportVideo({render:renderAt, frames, width, height, fps, notes, signal:controller.signal,
        onProgress:value => progress(value, tr(`正在录制 ${Math.round(value * 100)}%`, `Recording ${Math.round(value * 100)}%`)),
        onStage:text => progress(0, text)});
      result.settled = settled;
      result.notes = notes;
      if (!result.blob){
        // 最后的退路：逐机位导出 PNG 静帧
        progress(1, tr('浏览器不支持视频编码，正在导出各机位静帧…', 'Video encoding is unavailable; exporting a still of each shot…'));
        result.stills = [];
        for (const [index, shot] of shots.entries()){
          if (controller.signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
          const source = camera.renderFrame({...shot.pose}, index * 1000);
          const canvas = document.createElement('canvas');
          canvas.width = source.width; canvas.height = source.height;
          const context = canvas.getContext('2d');
          context.drawImage(source, 0, 0);
          video.paintCaption(context, notes);
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          result.stills.push({shot:shot.id, blob});
        }
      }
    } catch (error){
      report(error?.name === 'AbortError' ? tr('已取消导出。', 'Export cancelled.') : tr(`导出失败：${error?.message || error}`, `Export failed: ${error?.message || error}`));
      result = null;
    } finally {
      if (began) camera.endRecording();
      restoreView(camera, saved);
      ui.exporting = null;
      progress(null);
      render();
    }
    if (!result) return null;
    const label = route.name;
    if (result.blob){
      if (download) App.io.download(App.io.projectFileName(label, result.container), result.blob);
      report(result.realtime
        ? tr('已导出 WebM（实时录制，可能掉帧）。画面左下角注明示意与估算项。', 'Exported WebM (real-time recording; frames may drop). Notes on estimates are burnt into the lower left.')
        : tr(`已导出 MP4（${result.label}）。画面左下角注明示意与估算项。`, `Exported MP4 (${result.label}). Notes on estimates are burnt into the lower left.`));
    } else if (result.stills){
      if (download){
        for (const [index, still] of result.stills.entries()){
          App.io.download(App.io.projectFileName(`${label} ${index + 1} ${shotOf(still.shot)?.name || ''}`, 'png'), still.blob);
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      }
      report(tr('浏览器不支持视频编码，已导出各机位静帧 PNG。', 'Video encoding is unavailable; exported a PNG still of each shot.'));
    }
    return result;
  }

  /* ---------------- 绑定 ---------------- */
  function open(){
    const dialog = $('#cameraDialog');
    if (!dialog) return;
    if (App.view3d?.walking?.()){
      // 打开面板会暂停漫游，与站立点对话框一致；位姿保持不变，保存机位仍取当前画面。
      document.exitPointerLock?.();
    }
    status('');
    if (!dialog.open) dialog.showModal();
    render();
    clearInterval(ui.timer);
    // 撤销 / 重做或其他编辑改变方案时刷新列表。
    ui.timer = setInterval(() => {
      if (!dialog.open) return clearInterval(ui.timer);
      if (ui.revision !== App.store.revision && !ui.exporting) render();
    }, 400);
  }
  function bind(){
    const dialog = $('#cameraDialog');
    if (!dialog) return;
    $('#cameraOpen')?.addEventListener('click', open);
    $('#cameraSave').addEventListener('click', () => saveShot());
    $('#cameraRouteNew').addEventListener('click', createRoute);
    $('#cameraCancel').addEventListener('click', () => ui.exporting?.abort());
    // 导出期间：Esc 中止导出但不关面板；「关闭」按钮已禁用，提交也被拦下；若面板仍被关闭（如脚本调用），一并中止导出，
    // 不让录制在看不见进度和「取消」的情况下继续。
    dialog.addEventListener('cancel', event => { if (ui.exporting){ event.preventDefault(); ui.exporting.abort(); } });
    dialog.querySelector('form[method="dialog"]')?.addEventListener('submit', event => { if (ui.exporting) event.preventDefault(); });
    // close 事件是排队派发的：关闭后立刻重新打开时面板已是打开状态，不能清掉新的刷新定时器。
    dialog.addEventListener('close', () => { if (dialog.open) return; clearInterval(ui.timer); ui.exporting?.abort(); });
    $('#cameraShots').addEventListener('click', event => {
      const act = event.target.closest('[data-act]')?.dataset.act, id = event.target.closest('[data-shot]')?.dataset.shot;
      if (!id) return;
      if (act === 'jump') void jump(id);
      else if (act === 'delete') removeShot(id);
    });
    $('#cameraShots').addEventListener('change', event => {
      const act = event.target.dataset.act, id = event.target.closest('[data-shot]')?.dataset.shot;
      if (act === 'pick'){ if (event.target.checked) ui.selected.add(id); else ui.selected.delete(id); render(); }
      else if (act === 'rename') renameShot(id, event.target.value);
    });
    $('#cameraRoutes').addEventListener('click', event => {
      const act = event.target.closest('[data-act]')?.dataset.act, id = event.target.closest('[data-route]')?.dataset.route;
      if (!id || !act || event.target.tagName === 'SELECT' || event.target.tagName === 'INPUT') return;
      const route = routeOf(id), index = Number(event.target.closest('[data-index]')?.dataset.index);
      if (act === 'check') check(id);
      else if (act === 'preview') void preview(id);
      else if (act === 'export') void exportRoute(id);
      else if (act === 'route-delete') removeRoute(id);
      else if (act === 'up' || act === 'down'){
        const delta = act === 'up' ? -1 : 1;
        ui.routeId = id;
        // 焦点跟着被移动的站点走，连按 ↑ / ↓ 可连续移动。
        ui.focusHint = {act, route:id, index:String(index + delta)};
        if (!edit(() => M.moveRouteShot(cameras(), id, index, delta))) ui.focusHint = null;
      }
      else if (act === 'drop' && route){
        ui.routeId = id;
        ui.focusHint = {act, route:id, index:String(Math.min(index, route.shotIds.length - 2))};
        if (!edit(() => M.removeRouteShot(cameras(), id, index))) ui.focusHint = null;
      }
    });
    $('#cameraRoutes').addEventListener('change', event => {
      const act = event.target.dataset.act, id = event.target.closest('[data-route]')?.dataset.route, route = routeOf(id);
      if (!route) return;
      const value = event.target.value;
      if (act !== 'route-name') ui.routeId = id;   // 改了哪条路线的参数，就检查哪条
      if (act === 'route-name'){ if (value.trim() && value.trim() !== route.name) updateRoute(id, {name:value}); else render(); }
      else if (act === 'speed' || act === 'hold'){ if (Number.isFinite(Number(value)) && value !== '') updateRoute(id, {[act]:Number(value)}); else render(); }
      else if (act === 'size' || act === 'fps'){
        const output = {size:act === 'size' ? value : route.output?.size || '720p', fps:act === 'fps' ? Number(value) : M.outputFps(route)};
        updateRoute(id, {output});
      } else if (act === 'add' && value) edit(() => M.addRouteShot(cameras(), id, value));
      else render();
    });
  }
  bind();

  // cancel：中止正在进行的导出或预览（自测超时时也用它让检查停下）。
  function cancel(){
    ui.exporting?.abort();
    if (ui.previewing) ui.previewing.done = true;
  }
  App.cameraUI = {open, render, saveShot, jump, createRoute, planFor, freshPlan, check, preview, exportRoute, cancel, thumbs,
    select:ids => { ui.selected = new Set(ids); render(); }, exporting:() => Boolean(ui.exporting), previewing:() => Boolean(ui.previewing)};
})();
