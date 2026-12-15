// 灯光验收（设计文档 2026-12-14 §1.2、§3「灯光」「时间与夜景」）：在 125-C 客厅放落地灯、台灯和筒灯，
// 检查亮度为 0 的灯不参与照明、色温滑杆只改颜色不重建建筑、提交可撤销、黄昏自动点灯、固定光源池与投影预算、
// 替换为模型的床头柜不再残留台灯光源、夜间灯光反弹让背光面不偏蓝。每条检查自行准备状态。
async function checkLampsBrowser({w, studio, check, assert, waitFor}){
  const doc = w.document;
  const $ = selector => doc.querySelector(selector);
  const {projects, store, io} = w.App;
  const view3d = () => w.App.view3d;
  const lamp = () => w.App.lampModel;
  const json = value => JSON.stringify(value);
  const ids = {floor:'lamp-floor', table:'lamp-table', down:['lamp-down-a', 'lamp-down-b', 'lamp-down-c']};
  const F = id => store.getF(id);
  const diag = () => view3d().lightingDiagnostics();
  const assigned = id => diag().assigned.filter(site => site.fixtureId === id);
  const night = () => $('#toggles3d [data-t="night"]');
  const setNight = on => { if (Boolean(diag().night) !== on) night().click(); };
  const archBuilds = () => view3d().xrayDiagnostics().archBuilds;

  const setup = async () => {
    if (!ids.down.every(F) || !F(ids.floor) || !F(ids.table)){
      const plan = await io.loadPlanFile('data/125c-plan.json');
      assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
      const result = studio.applyOps([
        {op:'addFurniture', id:ids.floor, type:'floorlamp', cx:5300, cy:9900, w:450, d:450},
        {op:'addFurniture', id:ids.table, type:'tablelamp', cx:9700, cy:7100, w:350, d:350, light:{kelvin:3000, intensity:80}},
        ...ids.down.map((id, i) => ({op:'addFurniture', id, type:'downlight', cx:6200 + i*1500, cy:8600, w:90, d:90, ceiling:{roomId:'living'}})),
      ]);
      assert(result.applied === 5, '客厅灯具未布置：' + result.errors.join('；'));
    }
    if (!studio.is3D()) await io.setView('3d');
    assert(studio.is3D(), '3D 场景未启动');
    // 房间视角只分配本房间的灯，结果不受其他房间的默认灯影响。
    if (view3d().roomId() !== 'living' || !view3d().roomViewing()) assert(view3d().enterRoom('living', {instant:true}), '无法进入客厅');
    assert(await waitFor(() => !view3d().flying() && view3d().roomId() === 'living', 15000), '客厅机位未稳定');
    view3d().setHour(10);
  };

  await check('lamps.intensityZeroNotAssigned', async () => {
    await setup();
    assert(json(F(ids.table).light) === json({kelvin:3000, intensity:80}), '台灯设置未写入方案：' + json(F(ids.table)));
    setNight(true);
    assert(assigned(ids.floor).some(site => site.intensity > 0) && assigned(ids.down[0]).length, '夜景未分配落地灯或筒灯：' + json(diag().assigned));
    const table = assigned(ids.table)[0];
    assert(table && table.percent === 80 && table.kelvin === 3000 && Math.abs(table.intensity - 4.5*.8) < 1e-6, '台灯光源未按亮度缩放：' + json(table));
    // 面板：亮度改为 0 并提交（change），一步撤销。
    studio.select({kind:'furn', id:ids.floor});
    const input = $('#fLight #fIntensity');
    assert(input && $('#fIntensityRange') && $('#fLight #fKelvin') && doc.querySelectorAll('[data-kelvin-preset]').length === 4 && $('#fLightSwatch'),
      '落地灯属性栏缺少灯光控制');
    assert($('#fLight').textContent.includes('示意'), '灯光面板未标示意');
    input.value = '0';
    input.dispatchEvent(new w.Event('change'));
    assert(F(ids.floor).light?.intensity === 0, '亮度未写入方案：' + json(F(ids.floor)));
    assert(await waitFor(() => !assigned(ids.floor).length, 2000), '亮度为 0 的落地灯仍在照明：' + json(assigned(ids.floor)));
    studio.undo();
    assert(!F(ids.floor).light && await waitFor(() => assigned(ids.floor).length > 0, 2000), '撤销后落地灯未恢复');
    // 吊顶灯具同样：亮度 0 不分配，标记隐藏。
    studio.select({kind:'furn', id:ids.down[1]});
    const ceilingInput = $('#fLight #fIntensity');
    assert(ceilingInput, '筒灯属性栏缺少灯光控制');
    ceilingInput.value = '0';
    ceilingInput.dispatchEvent(new w.Event('change'));
    assert(F(ids.down[1]).ceiling.intensity === 0 && await waitFor(() => !assigned(ids.down[1]).length, 2000) &&
      !diag().visibleIndicators.includes(ids.down[1]), '亮度为 0 的筒灯仍在照明或显示标记');
    studio.undo();
    assert(await waitFor(() => assigned(ids.down[1]).length > 0, 2000), '撤销后筒灯未恢复');
    setNight(false);
    return `亮度 0 的落地灯与筒灯不参与照明，台灯光源 ${table.intensity.toFixed(2)}（80%）`;
  });

  await check('lamps.kelvinPreviewWithoutRebuild', async () => {
    await setup();
    setNight(true);
    const id = ids.down[0], before = assigned(id)[0]?.color, builds = archBuilds(), project = json(studio.projectJSON());
    assert(before, '筒灯未分配光源');
    assert(view3d().previewLamp(id, {kelvin:5000, intensity:40}), '实时预览接口不可用');
    const live = assigned(id)[0];
    assert(live?.color === lamp().kelvinToHex(5000) && live.percent === 40, '预览未改变筒灯颜色或亮度：' + json(live));
    assert(archBuilds() === builds, '色温预览重建了建筑');
    assert(json(studio.projectJSON()) === project, '预览写入了方案');
    // 落地灯：灯罩颜色按色温偏移。
    assert(view3d().previewLamp(ids.floor, {kelvin:6500}) && assigned(ids.floor)[0]?.color === lamp().tint('#ffd19a', 6500), '落地灯色温预览无效');
    // 面板档位提交：写入方案、不重建建筑，撤销恢复。
    studio.select({kind:'furn', id});
    $('[data-kelvin-preset="4000"]').click();
    assert(F(id).ceiling.kelvin === 4000, '色温档位未写入方案：' + json(F(id).ceiling));
    assert(await waitFor(() => assigned(id)[0]?.color === lamp().kelvinToHex(4000) && assigned(id)[0].percent === 100, 2000),
      '提交后光源颜色或亮度不符（预览值应被方案覆盖）：' + json(assigned(id)[0]));
    assert(archBuilds() === builds, '提交色温重建了建筑');
    assert(assigned(ids.floor)[0]?.color === '#ffd19a', '提交其他灯具后落地灯仍停在预览颜色');
    studio.undo();
    assert(await waitFor(() => assigned(id)[0]?.color === before, 2000) && F(id).ceiling.kelvin === undefined, '撤销色温失败');
    setNight(false);
    return `筒灯 3000 K ${before} → 预览 5000 K，archBuilds 保持 ${builds}`;
  });

  await check('lamps.duskTurnsLampsOn', async () => {
    await setup();
    setNight(false);
    view3d().setHour(12);
    assert(!diag().lit && !diag().assigned.length && !diag().visibleIndicators.length, '中午仍有灯光：' + json({lit:diag().lit, n:diag().assigned.length}));
    assert($('#sun').min === '5' && $('#sun').max === '22', '时间滑杆范围应为 5–22 点');
    view3d().setHour(19);
    const dusk = diag();
    assert(!dusk.night && dusk.lit && dusk.level > .5 && dusk.level < 1, '19 点未进入黄昏：' + json({night:dusk.night, level:dusk.level}));
    assert(dusk.assigned.some(site => site.fixtureId === ids.floor && site.lit > 0 && site.lit < site.intensity), '黄昏未点亮落地灯或未按渐变调光');
    assert(dusk.assigned.some(site => site.fixtureId === ids.down[0] && site.lit > 0), '黄昏未点亮筒灯');
    view3d().setHour(22);
    assert(diag().level === 1, '22 点应为全夜');
    // 「夜景」开关仍是强制夜间。
    view3d().setHour(10);
    setNight(true);
    assert(diag().level === 1 && diag().lit, '夜景开关未强制夜间');
    setNight(false);
    assert(!diag().lit, '关闭夜景后 10 点仍亮灯');
    return `19:00 渐变 ${dusk.level.toFixed(2)}，点亮 ${dusk.assigned.length} 个光源`;
  });

  await check('lamps.fixedPoolAndShadowBudget', async () => {
    await setup();
    setNight(true);
    const size = diag().poolSize, pool = diag().pool;
    assert(size === pool.point + pool.spot && (json(pool) === json({point:8, spot:4}) || json(pool) === json({point:6, spot:2})), '光源池大小不符：' + json(pool));
    const shadowOk = d => d.shadows.filter(s => s.kind === 'spot').length <= 2 && d.shadows.filter(s => s.kind === 'point').length <= 1;
    assert(shadowOk(diag()), '普通视图投影超出预算：' + json(diag().shadows));
    setNight(false);
    assert(diag().poolSize === size, '关闭夜景后光源池大小变化');
    setNight(true);
    assert(diag().poolSize === size, '再次开启夜景后光源池大小变化');
    // 多于聚光位的筒灯退化为点光，仍全部照明（与 ceilingNightLighting 一致）。
    assert(ids.down.every(id => assigned(id).length), '筒灯未全部分配');
    // 精细预览房间视角：最多 2 聚光 + 1 点光投影；夜间曝光 1.0–2.2；窗外景色换夜色。
    if (!view3d().finePreview()) view3d().setFinePreview(true);
    assert(await waitFor(() => view3d().fineDiagnostics().module === 'ready', 20000), '精细预览模块未加载');
    view3d().setHour(10);
    const fine = diag();
    assert(fine.poolSize === size && shadowOk(fine), '精细预览改变了光源池或投影超预算：' + json({size:fine.poolSize, shadows:fine.shadows}));
    assert(fine.exposure >= 1 && fine.exposure <= 2.2, '夜间曝光超出 1.0–2.2：' + fine.exposure);
    const scenery = view3d().fineDiagnostics().lighting?.scenery;
    assert(!scenery || scenery.night === 1, '夜间窗外景色未换夜色：' + json(scenery));
    assert(view3d().fineDiagnostics().notes.some(note => note.includes('灯光亮度') && note.includes('示意')), '状态条未注明亮度为示意');
    view3d().setFinePreview(false);
    setNight(false);
    return `光源池 ${size}（${pool.point} 点 + ${pool.spot} 聚），精细预览投影 ${json(fine.shadows)}，曝光 ${fine.exposure.toFixed(2)}`;
  }, {timeoutMs:180000});

  await check('lamps.modelNightstandHasNoPhantomLamp', async () => {
    await setup();
    const count = () => diag().furnitureSources.length;
    const base = count();
    const builtIn = studio.applyOps([{op:'addFurniture', id:'lamp-ns-builtin', type:'nightstand', cx:1200, cy:5600, w:450, d:400}]);
    assert(builtIn.applied === 1 && await waitFor(() => count() === base + 1, 3000), '内置床头柜应带台灯光源：' + count());
    studio.undo();
    assert(await waitFor(() => count() === base, 3000), '撤销后光源数不符');
    const model = w.App.openFurnitureModels.get('poly-haven-classicnightstand-01');
    assert(model?.type === 'nightstand', '缺少开源床头柜模型');
    const glb = studio.applyOps([{op:'addFurniture', id:'lamp-ns-model', type:'nightstand', modelId:model.id, cx:1200, cy:5600, w:450, d:400}]);
    assert(glb.applied === 1 && F('lamp-ns-model')?.modelId === model.id, '模型床头柜未添加');
    view3d().sync();
    await new Promise(resolve => w.setTimeout(resolve, 300));
    assert(count() === base, '替换为模型的床头柜仍残留台灯光源');
    studio.undo();
    return `内置床头柜 +1 光源，模型床头柜 +0`;
  });

  // 夜间灯光反弹（示意）：有灯房间按光通量、表面积与色温得到暖色间接光，无灯房间没有；白天为 0、半球光不变。
  // 像素：夜里看沙发背光的一面（修复前是一片深蓝），颜色不能偏蓝。
  await check('lamps.nightBounceWarmsShadowSide', async () => {
    await setup();
    const added = studio.applyOps([
      {op:'addFurniture', id:'lamp-bounce-sofa', type:'sofa', cx:7600, cy:10000, w:2200, d:900},
      {op:'addFurniture', id:'lamp-kid-off', type:'downlight', cx:3200, cy:1700, w:90, d:90, ceiling:{roomId:'kid', intensity:0}},
    ]);
    assert(added.applied === 2, '沙发或次卧筒灯未添加：' + added.errors.join('；'));
    const hex = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
    const centre = async () => {
      const shot = new w.Image();
      shot.src = view3d().shotURL({scale:.5, clean:true, preserveView:true});
      await shot.decode();
      const crop = doc.createElement('canvas'); crop.width = crop.height = 9;
      const context = crop.getContext('2d');
      context.drawImage(shot, Math.floor(shot.width/2) - 4, Math.floor(shot.height/2) - 4, 9, 9, 0, 0, 9, 9);
      const data = context.getImageData(0, 0, 9, 9).data, sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c]/81;
      return sum.map(Math.round);
    };
    const pixels = {};
    try {
      if (view3d().finePreview()) view3d().setFinePreview(false);
      setNight(false);
      view3d().setHour(15);
      const day = diag();
      assert(day.bounce.length === 0 && day.hemi.color === '#fffcf7' && Math.abs(day.hemi.intensity - 2.1) < 1e-3, '白天出现灯光反弹或半球光改变：' + json({bounce:day.bounce, hemi:day.hemi}));
      setNight(true);
      assert(await waitFor(() => diag().bounce.some(b => b.roomId === 'living'), 3000), '夜里客厅没有灯光反弹：' + json(diag().bounce));
      const d = diag(), living = d.bounce.find(b => b.roomId === 'living');
      assert(living.irradiance > 0 && living.rgb[0] > living.rgb[2] && living.estimated, '客厅反弹不是暖色：' + json(living));
      assert(!d.bounce.some(b => b.roomId === 'kid'), '无灯的次卧不应有灯光反弹：' + json(d.bounce));
      assert(d.bounce.some(b => b.roomId !== 'living' && b.unassigned > 0), '没分到光源池的房间缺少直射折算：' + json(d.bounce));
      const [hr, , hb] = hex(d.hemi.color);
      assert(d.bounceFocus === 'living' && hr > hb, '普通视图夜间半球光未按客厅反弹变暖：' + json(d.hemi));
      // 站在沙发后方（朝南），画面中心落在沙发靠背的背面：它背对所有灯，只受间接光。
      assert(view3d().camera.goTo({x:7600, y:8100, height:1.5, yaw:Math.PI, pitch:-.6, fov:60, roomId:'living'}), '无法进入漫游机位');
      await new Promise(resolve => w.setTimeout(resolve, 700));
      pixels.plain = await centre();
      if (!view3d().finePreview()) view3d().setFinePreview(true);
      assert(await waitFor(() => view3d().fineDiagnostics().module === 'ready' && !view3d().fineDiagnostics().pending, 60000), '精细预览模块未就绪');
      const fine = view3d().fineDiagnostics().lighting?.bounce ?? [];
      assert(fine[0]?.roomId === 'living' && !fine.some(b => b.roomId === 'kid') && fine.length <= 12, '精细预览的房间反弹不符：' + json(fine));
      await new Promise(resolve => w.setTimeout(resolve, 500));
      pixels.fine = await centre();
      // 普通视图（暖色半球光）与精细预览（按房间反弹）的总间接光相当，两者颜色接近是预期的。
      for (const [mode, [r, g, b]] of Object.entries(pixels)){
        assert(r >= b && (r + g + b)/3 > 30, `${mode} 夜间沙发背光面偏蓝或过暗：` + json(pixels));
      }
    } finally {
      view3d().setFinePreview(false);
      setNight(false);
      $('#modes3d [data-mode="orbit"]')?.click();
      studio.undo();
    }
    return `夜间沙发背光面 普通 ${json(pixels.plain)} / 精细 ${json(pixels.fine)}，无灯次卧无反弹`;
  }, {timeoutMs:180000});

  if (view3d()?.roomViewing()) view3d().exitRoom({silent:true});
  if (studio.is3D()) await io.setView('2d');
}
