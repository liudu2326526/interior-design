// 大户型性能（spec 2026-12-14 §5），只在 ?suite=perf 时运行：125-C 按 2×2 拼成 52 个房间，
// 可再叠成两层。记录 3D 进入与重建耗时、帧时间、精细预览接触阴影（整屋与房间）耗时和主线程最长停顿。
// 数字写进检查详情；只对明显失控的情况设宽松上限，不断言帧率。
async function checkPerfBrowser({w, studio, check, assert, waitFor}){
  const doc = w.document;
  const {projects, store, io} = w.App;
  const view3d = () => w.App.view3d;
  const S = studio;
  const PERF_TIMEOUT_MS = 420000;
  const fixtures = await import('./fixtures/large-home.mjs');
  const base = await (await fetch('../data/125c-plan.json')).json();
  const results = {};
  w.parent.__perfResults = results;                       // 便于在控制台或 CDP 读取完整数字

  const round = value => Math.round(value);
  const nextFrame = () => new Promise(resolve => w.requestAnimationFrame(resolve));
  const pct = (values, p) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : NaN;
  };
  // 帧时间：每帧都请求重绘，持续 ms 毫秒，统计相邻 rAF 的间隔（含渲染）。
  async function frameTimes(ms = 3000){
    const deltas = [];
    let last = await nextFrame();
    const end = last + ms;
    while (last < end){
      view3d().invalidate();
      const now = await nextFrame();
      deltas.push(now - last);
      last = now;
    }
    return {frames:deltas.length, medianMs:+pct(deltas, .5).toFixed(1), p95Ms:+pct(deltas, .95).toFixed(1)};
  }
  // 纯镜头移动的帧时间：用 flyIso / flyTop 交替飞行（只动镜头，不上报场景变化），太阳阴影贴图沿用上一张。
  async function orbitFrameTimes(ms = 3000){
    const deltas = [];
    let last = await nextFrame(), flip = false;
    const end = last + ms;
    while (last < end){
      if (!view3d().flying()){ flip = !flip; flip ? view3d().flyTop() : view3d().flyIso(); }
      const now = await nextFrame();
      deltas.push(now - last);
      last = now;
    }
    await waitFor(() => !view3d().flying(), 3000);
    return {frames:deltas.length, medianMs:+pct(deltas, .5).toFixed(1), p95Ms:+pct(deltas, .95).toFixed(1)};
  }
  // 主线程停顿探针：50 ms 定时器的最大实际间隔。
  function stallProbe(){
    let last = performance.now(), worst = 0;
    const timer = w.setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 50);
    return () => { w.clearInterval(timer); return round(worst); };
  }
  // 重建耗时：重新装入同一平面让 planRev 变化，同步调用 sync() 重建墙体、家具与饰面。
  function rebuildMs(times = 3){
    const samples = [];
    for (let k = 0; k < times; k++){
      store.installPlan(store.PLAN);
      const t0 = performance.now();
      view3d().sync();
      samples.push(performance.now() - t0);
    }
    return round(pct(samples, .5));
  }
  const ao = () => view3d().fineDiagnostics().lighting?.ao;
  async function aoReady(kind, timeout = 240000){
    const t0 = performance.now(), stop = stallProbe();
    const ok = await waitFor(() => ao()?.state === 'ready' && ao().scope?.kind === kind, timeout, 100);
    const stall = stop(), a = ao() || {};
    return {ok, wallMs:round(performance.now() - t0), aoMs:a.ms ?? null, aoMainMs:a.mainMs ?? null, collectMs:a.collectMs ?? null,
      postMs:a.postMs ?? null, dims:a.dims ?? null, triangles:a.triangles ?? null,
      cell:a.cell ?? null, lowEnd:a.lowEnd ?? null, worker:a.worker ?? null, builds:a.builds ?? null, maxStallMs:stall};
  }
  // 显卡名称：区分软件渲染（SwiftShader）与真实显卡的数字
  const gpuName = () => {
    try {
      const gl = doc.createElement('canvas').getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) || 'unknown');
    } catch(e){ return 'unknown'; }
  };
  results.gpu = gpuName();
  const summary = (label, r) => `${label}：` + Object.entries(r).map(([k, v]) => k + '=' + (Array.isArray(v) ? v.join('×') : v)).join(' ');

  async function measureScene(key, roomId){
    const r = results[key] = {};
    let t0 = performance.now();
    await io.setView('3d');
    r.enter3dMs = round(performance.now() - t0);         // 含约 2.1 秒固定进场动画
    assert(S.is3D(), '3D 场景未启动');
    r.rebuildMs = rebuildMs();
    r.texturesLoading = view3d().appearanceDiagnostics().textures.loading;
    r.frames = await frameTimes();
    r.orbitFrames = await orbitFrameTimes();
    const render = view3d().renderDiagnostics?.();
    if (render) r.render = {calls:render.calls, triangles:render.triangles, programs:render.programs,
      batchedMeshes:render.passiveBatch?.meshes ?? 0, batches:render.passiveBatch?.batches ?? 0, batchMs:render.passiveBatch?.ms ?? 0};
    const button = doc.querySelector('#finePreview');
    assert(button, '缺少精细预览开关');
    t0 = performance.now();
    // 打开精细预览这一下（整屋重建、着色器编译、接触阴影）期间的主线程最长停顿
    const toggleStall = stallProbe();
    if (button.getAttribute('aria-pressed') !== 'true') button.click();
    r.fineBuilding = await aoReady('building');
    r.fineToggleMaxStallMs = toggleStall();
    r.fineFrames = await frameTimes();
    if (roomId){
      assert(view3d().enterRoom(roomId, {instant:true}), '无法进入 ' + roomId);
      assert(await waitFor(() => !view3d().flying() && view3d().roomId() === roomId, 8000), roomId + ' 机位未稳定');
      r.fineRoom = await aoReady('room');
      r.fineRoomFrames = await frameTimes(2000);
      view3d().exitRoom({instant:true});
    }
    if (button.getAttribute('aria-pressed') === 'true') button.click();
    return r;
  }

  await check('perf.largeHome2x2', async () => {
    const plan = fixtures.largeHomePlan(base, {cols:2, rows:2});
    const furniture = fixtures.largeHomeFurniture(plan);
    const stats = results.stats = fixtures.largeHomeStats(plan, furniture);
    try {
      if (S.is3D()) await io.setView('2d');
      let t0 = performance.now();
      assert(await projects.openNewProject({plan}), '无法打开拼接户型');
      const applied = S.applyOps(furniture.map(item => ({op:'addFurniture', ...item})));
      results.open2dMs = round(performance.now() - t0);
      assert(applied.applied === furniture.length, '家具未全部布置：' + applied.errors.slice(0, 3).join('；'));
      const r = await measureScene('single', 'living-00');
      assert(r.fineBuilding.ok, '整屋接触阴影未完成：' + JSON.stringify(r.fineBuilding));
      assert(r.fineRoom?.ok, '房间接触阴影未完成：' + JSON.stringify(r.fineRoom));
      assert(r.rebuildMs < 60000, '3D 重建超过 60 秒');
      return ['gpu=' + results.gpu, summary('规模', stats), 'open2dMs=' + results.open2dMs, summary('3D', {enter3dMs:r.enter3dMs, rebuildMs:r.rebuildMs,
        frameMedianMs:r.frames.medianMs, frameP95Ms:r.frames.p95Ms, orbitFrameMedianMs:r.orbitFrames.medianMs, orbitFrameP95Ms:r.orbitFrames.p95Ms,
        fineFrameMedianMs:r.fineFrames.medianMs, fineRoomFrameMedianMs:r.fineRoomFrames?.medianMs, fineToggleMaxStallMs:r.fineToggleMaxStallMs}),
        summary('绘制', r.render ?? {}),
        summary('整屋接触阴影', r.fineBuilding), summary('房间接触阴影', r.fineRoom)].join(' | ');
    } finally {
      if (S.is3D()) await io.setView('2d');
    }
  }, {timeoutMs:PERF_TIMEOUT_MS});

  await check('perf.largeHome2x2TwoFloors', async () => {
    const plan = fixtures.largeHomePlan(base, {cols:2, rows:2});
    const furniture = fixtures.largeHomeFurniture(plan);
    const building = fixtures.largeHomeBuilding(plan, furniture, {floors:2});
    const [lower] = building.floors;
    try {
      if (S.is3D()) await io.setView('2d');
      const t0 = performance.now();
      assert(await projects.openNewProject({plan:lower.plan, state:lower.state, building}), '无法打开两层拼接户型');
      results.open2dTwoFloorsMs = round(performance.now() - t0);
      assert(S.getBuilding?.()?.floors?.length === 2, '两层结构未装入');
      const r = await measureScene('twoFloors', null);
      assert(r.fineBuilding.ok, '两层整屋接触阴影未完成：' + JSON.stringify(r.fineBuilding));
      return ['rooms=' + plan.rooms.length * 2 + ' furniture=' + furniture.length * 2, 'open2dMs=' + results.open2dTwoFloorsMs,
        summary('3D', {enter3dMs:r.enter3dMs, rebuildMs:r.rebuildMs, frameMedianMs:r.frames.medianMs, frameP95Ms:r.frames.p95Ms,
          orbitFrameMedianMs:r.orbitFrames.medianMs, orbitFrameP95Ms:r.orbitFrames.p95Ms, fineFrameMedianMs:r.fineFrames.medianMs,
          fineToggleMaxStallMs:r.fineToggleMaxStallMs}), summary('绘制', r.render ?? {}), summary('整屋接触阴影', r.fineBuilding)].join(' | ');
    } finally {
      if (S.is3D()) await io.setView('2d');
    }
  }, {timeoutMs:PERF_TIMEOUT_MS});
}
