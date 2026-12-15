// 渲染管线回归（审查 render#0–#6）：非当前楼层家具合批（交错属性的 GLB、镜像的右手转角沙发）、
// 建筑重建同一次同步里的灯具设置、固定光源池在昼夜切换时不改变光源数与着色器、贴图陆续到位时的后台编译保留、
// 精细预览夜间曝光渐变（录制按合成时钟）。每条检查自行准备状态。
async function checkRenderBrowser({w, studio, check, assert, waitFor}){
  const {projects, store, io} = w.App;
  const view3d = () => w.App.view3d;
  const json = value => JSON.stringify(value);
  const nextFrame = () => new Promise(resolve => w.requestAnimationFrame(resolve));
  const settle = async (frames = 3) => {
    for (let i = 0; i < frames; i++){ view3d().invalidate(); await nextFrame(); }
    await waitFor(() => !view3d().renderDiagnostics().compiling, 20000);
    for (let i = 0; i < 2; i++){ view3d().invalidate(); await nextFrame(); }
  };
  const fixtures = await import('./fixtures/large-home.mjs');
  const basePlan = async () => (await (await fetch('../data/125c-plan.json')).json());

  await check('render.passiveBatchInterleavedAndMirrored', async () => {
    const plan = await basePlan();
    const model = w.App.openFurnitureModels.get('sweet-home-3d-blendswap-cc-0-bedsidetable2');
    assert(model, '缺少交错属性的 Sweet Home 3D 床头柜模型');
    // 第二层（非当前楼层）：右手转角沙发（scale.x = -1）、两件同款交错属性 GLB 床头柜，其余家具凑够合批门槛。
    const upstairs = [
      {id:'rb-sofa', type:'cornersofa', cx:7300, cy:10000, w:2600, d:1800, handedness:'right'},
      {id:'rb-ns-a', type:'nightstand', modelId:model.id, cx:6200, cy:8000, w:486, d:481},
      {id:'rb-ns-b', type:'nightstand', modelId:model.id, cx:7200, cy:8000, w:486, d:481},
      {id:'rb-table', type:'coffeetable', cx:8800, cy:8600, w:1200, d:600},
      {id:'rb-arm', type:'armchair', cx:9800, cy:9800, w:800, d:800},
      {id:'rb-arm2', type:'armchair', cx:9800, cy:8000, w:800, d:800},
    ];
    const building = fixtures.largeHomeBuilding(plan, [], {floors:2});
    building.floors[1].state.furniture = upstairs;
    try {
      if (studio.is3D()) await io.setView('2d');
      assert(await projects.openNewProject({plan:building.floors[0].plan, state:building.floors[0].state, building}), '无法打开两层户型');
      await io.setView('3d');
      assert(studio.is3D(), '3D 场景未启动');
      const errors = [];
      const onError = event => errors.push(String(event.error?.message || event.message));
      w.addEventListener('error', onError);
      let floor;
      const ready = await waitFor(() => {
        view3d().sync();
        floor = view3d().passiveBatchInspection().find(item => item.floorId === 'floor-2');
        return floor && floor.interleaved >= 2;
      }, 30000, 200);
      w.removeEventListener('error', onError);
      assert(!errors.length, '合批时出现脚本错误：' + errors.join('；'));
      assert(ready, '交错属性的床头柜未并入第二层合批：' + json(floor ?? view3d().renderDiagnostics().passiveBatch));
      assert(floor.mirrored > 0 && floor.fids.includes('rb-sofa'), '右手转角沙发未参与合批：' + json(floor));
      assert(floor.triangles > 0 && floor.inverted / floor.triangles < .02,
        `合批后三角形绕向反了 ${floor.inverted}/${floor.triangles}（镜像网格内外颠倒）`);
      return `第二层 ${floor.meshes} 个网格并成 ${floor.batches} 个，交错属性 ${floor.interleaved}、镜像 ${floor.mirrored}，反向三角形 ${floor.inverted}/${floor.triangles}`;
    } finally {
      if (studio.is3D()) await io.setView('2d');
    }
  }, {timeoutMs:120000});

  // 125-C 客厅：落地灯 + 一盏筒灯，进入 3D。
  const lampSetup = async () => {
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
    const result = studio.applyOps([
      {op:'addFurniture', id:'rl-floor', type:'floorlamp', cx:5300, cy:9900, w:450, d:450},
      {op:'addFurniture', id:'rl-down', type:'downlight', cx:7600, cy:8600, w:90, d:90, ceiling:{roomId:'living'}},
    ]);
    assert(result.applied === 2, '灯具未布置：' + result.errors.join('；'));
    if (!studio.is3D()) await io.setView('3d');
    assert(studio.is3D(), '3D 场景未启动');
  };

  await check('render.lampSettingsAfterArchRebuild', async () => {
    try {
      await lampSetup();
      const diag = () => view3d().lightingDiagnostics();
      const source = () => diag().furnitureSources.find(site => site.fixtureId === 'rl-floor');
      const archBuilds = () => view3d().xrayDiagnostics().archBuilds;
      assert(source()?.percent === 100 && source().kelvin === 2700, '落地灯默认设置不符：' + json(source()));
      // 同一次提交：新增一盏筒灯（建筑签名变化、重建）并把落地灯调到 20% / 4000 K。
      const added = studio.applyOps([{op:'addFurniture', id:'rl-down-2', type:'downlight', cx:8600, cy:8600, w:90, d:90, ceiling:{roomId:'living'}}]);
      assert(added.applied === 1, '筒灯未添加');
      const fixture = structuredClone(store.getF('rl-down-2'));
      studio.undo();
      assert(!store.getF('rl-down-2'), '撤销新增筒灯失败');
      const builds = archBuilds();
      store.mutate(() => {
        store.state.furniture.push(fixture);
        store.getF('rl-floor').light = {kelvin:4000, intensity:20};
      });
      view3d().sync();
      assert(archBuilds() > builds, '新增筒灯未重建建筑（检查前提不成立）');
      const lit = source();
      assert(lit?.percent === 20 && lit.kelvin === 4000, '建筑重建的同一次同步里落地灯设置未生效：' + json(lit));
      // 撤销同样是一次同步里同时改建筑和灯具。
      studio.undo();
      view3d().sync();
      assert(source()?.percent === 100 && source().kelvin === 2700, '撤销后落地灯仍停在 20% / 4000 K：' + json(source()));
      return `落地灯随新增筒灯一次提交 → ${lit.percent}% / ${lit.kelvin} K，撤销恢复 100% / 2700 K`;
    } finally {
      if (studio.is3D()) await io.setView('2d');
    }
  });

  await check('render.lightPoolStableAcrossDusk', async () => {
    try {
      await lampSetup();
      const sample = async hour => {
        view3d().setHour(hour);
        await settle();
        const r = view3d().renderDiagnostics();
        return {hour, lit:view3d().lightingDiagnostics().lit, lights:r.lights, programs:r.programs};
      };
      const noon = await sample(12);
      const dusk = await sample(17.7);           // nightLevel ≈ .03：刚好越过点灯阈值
      const night = await sample(21);
      const back = await sample(12);
      assert(!noon.lit && dusk.lit && night.lit && !back.lit, '昼夜点灯状态不符：' + json([noon.lit, dusk.lit, night.lit, back.lit]));
      for (const s of [dusk, night, back]) assert(json(s.lights) === json(noon.lights),
        `${s.hour} 点可见光源数变化（会让全场材质重编译）：` + json({noon:noon.lights, now:s.lights}));
      assert(noon.lights.point + noon.lights.spot >= 8, '光源池未在白天保持可见：' + json(noon.lights));
      assert(dusk.programs - noon.programs <= 2 && back.programs === night.programs,
        '越过黄昏阈值后着色器程序数大增：' + json({noon:noon.programs, dusk:dusk.programs, night:night.programs, back:back.programs}));
      return `光源 ${json(noon.lights)} 昼夜不变，着色器程序 ${noon.programs} → ${dusk.programs} → ${night.programs} → ${back.programs}`;
    } finally {
      if (studio.is3D()) await io.setView('2d');
    }
  });

  await check('render.textureStreamHoldOnce', async () => {
    try {
      await lampSetup();
      const hooks = view3d().renderSelfTest;
      if (!hooks.parallelCompile()) return '浏览器不支持 KHR_parallel_shader_compile，跳过（不保留画面）';
      await settle();
      const before = view3d().renderDiagnostics().precompiles;
      // 模拟慢网络：贴图每 10 ms 到一张，持续 5.6 秒（超过 5 秒保留上限）。
      // 保留中（开始不到 5 秒）的画面不更新；修复前保留超时后会被下一张贴图续期，5.3 秒后仍处于保留中。
      const started = performance.now();
      let lateHold = 0;
      while (performance.now() - started < 5600){
        hooks.schedulePrecompile(30);
        const now = performance.now(), hold = hooks.holdStartedAt();
        if (now - started > 5300 && hold && now - hold < 5000 && now - hold > 300) lateHold = Math.max(lateHold, Math.round(now - hold));
        await new Promise(resolve => w.setTimeout(resolve, 10));
      }
      const during = view3d().renderDiagnostics().precompiles - before;
      assert(during >= 10, '贴图连续到位期间后台编译一直被推迟：' + during + ' 次');
      assert(!lateHold, `保留画面超过 5 秒后又被新到的贴图续期（已保留 ${lateHold} ms，画面每 5 秒才更新一次）`);
      assert(await waitFor(() => !view3d().renderDiagnostics().compiling, 10000), '贴图停止到位后编译保留未解除');
      return `5.6 秒内后台编译 ${during} 次，保留超时后不再续期`;
    } finally {
      if (studio.is3D()) await io.setView('2d');
    }
  }, {timeoutMs:60000});

  await check('render.fineExposureEases', async () => {
    let began = false;
    try {
      await lampSetup();
      const camera = view3d().camera;
      assert(camera.goTo({x:7600, y:8600, height:1.55, yaw:0, pitch:0, fov:45, roomId:null}), '无法进入漫游');
      if (!view3d().finePreview()) view3d().setFinePreview(true);
      assert(await waitFor(() => view3d().fineDiagnostics().module === 'ready', 30000), '精细预览模块未加载');
      const night = w.document.querySelector('#toggles3d [data-t="night"]');
      if (!view3d().lightingDiagnostics().night) night.click();
      await settle();
      const hooks = view3d().renderSelfTest, exposure = () => view3d().lightingDiagnostics().exposure;
      // 实时：光源池重新分配（落地灯、筒灯调暗）后曝光目标升高，但这一帧不跳变，约 1 秒内逐渐到位。
      const e0 = exposure();
      for (const id of ['rl-floor', 'rl-down']) view3d().previewLamp(id, {intensity:5});
      const target = hooks.exposureTarget();
      assert(target - e0 > .05, '调暗灯具后曝光目标未升高（检查前提不成立）：' + json({e0, target}));
      assert(Math.abs(exposure() - e0) < 1e-6, '光源池重新分配时曝光一帧内跳变：' + json({e0, now:exposure(), target}));
      assert(await waitFor(() => Math.abs(exposure() - target) < .01, 4000, 50), '曝光未渐变到目标：' + json({now:exposure(), target}));
      for (const id of ['rl-floor', 'rl-down']) view3d().previewLamp(id, {});
      await settle();
      // 录制：按合成时钟推进，与实际帧率无关（同一路线导出结果一致）。
      const pose = {x:7600, y:8600, height:1.55, yaw:0, pitch:0, fov:45};
      began = camera.beginRecording({width:320, height:180});
      assert(began, '无法开始录制');
      camera.renderFrame(pose, 0);
      const r0 = exposure();
      for (const id of ['rl-floor', 'rl-down']) view3d().previewLamp(id, {intensity:5});
      const goal = hooks.exposureTarget();
      await new Promise(resolve => w.setTimeout(resolve, 300));      // 真实时间流逝不影响录制
      camera.renderFrame(pose, 100);
      const expected = r0 + (goal - r0)*(1 - Math.exp(-100/hooks.exposureTauMs));
      assert(Math.abs(exposure() - expected) < 1e-6, '录制曝光未按合成时钟渐变：' + json({r0, goal, got:exposure(), expected}));
      return `实时 ${e0.toFixed(2)} → ${target.toFixed(2)} 渐变；录制 100 ms 合成时间 ${r0.toFixed(3)} → ${exposure().toFixed(3)}`;
    } finally {
      if (began) view3d().camera.endRecording();
      for (const id of ['rl-floor', 'rl-down']) view3d().previewLamp?.(id, {});
      if (view3d().lightingDiagnostics?.().night) w.document.querySelector('#toggles3d [data-t="night"]')?.click();
      if (view3d().finePreview?.()) view3d().setFinePreview(false);
      if (studio.is3D()) await io.setView('2d');
    }
  }, {timeoutMs:150000});
}
