// 机位与路线（2026-12-14 §1.3、§4）在 125-C 上的验收：保存机位可撤销重做、跳转还原位姿、
// 客厅到主卧的路线穿过门洞且不穿墙、低分辨率导出得到 MP4（或退回 WebM），导出后相机与方案不变。
// 每条检查自行准备状态（打开示例、进入 3D 漫游），一条失败不连带其他检查。
// 面板控件（速度 / 停留 / 画面 / 加入机位 / ↑↓✕ / 关闭）经真实 DOM 事件驱动，见 camera.dialogControls 等。
async function checkCameraBrowser({w, check, assert, waitFor}){
  // 经 w（WindowProxy）实时取被测页对象：某条检查超时后运行器会重载页面，旧引用随之失效。
  const live = get => new Proxy({}, {
    get(_, key){ const target = get(), value = target[key]; return typeof value === 'function' ? value.bind(target) : value; },
    set(_, key, value){ get()[key] = value; return true; },
  });
  const projects = live(() => w.App.projects), store = live(() => w.App.store), io = live(() => w.App.io), studio = live(() => w.Studio);
  const view3d = () => w.App.view3d;
  const camera = () => w.App.view3d?.camera;
  const cameraUI = () => w.App.cameraUI;
  const json = value => JSON.stringify(value);
  // 漫游记录（walk）按设计不进撤销，比较方案时去掉。
  const design = () => {
    const doc = studio.projectJSON();
    const strip = state => { if (state) delete state.walk; };
    strip(doc.state);
    for (const floor of doc.building?.floors || []) strip(floor.state);
    // 撤销恢复会改变字段顺序，按键名排序后比较内容。
    const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
    return json(canonical(doc));
  };
  const living = {x:7600, y:8600, height:1.55, yaw:0, pitch:0, fov:45, roomId:null};
  const master = {x:8435, y:1700, height:1.55, yaw:Math.PI, pitch:-.05, fov:50, roomId:null};
  const sofaSide = {x:6200, y:9600, height:1.4, yaw:-Math.PI/2, pitch:0, fov:45, roomId:null};
  const door = [6360, 2400, 6600, 3280];
  // 导出类检查较慢（SwiftShader 下逐帧渲染）；超时后运行器发出中止信号，检查取消导出后结束，不再改动页面。
  const slow = {timeoutMs:150000};
  const cancelOnAbort = signal => signal?.addEventListener('abort', () => cameraUI()?.cancel(), {once:true});
  const changeValue = (el, value) => { el.value = value; el.dispatchEvent(new w.Event('change', {bubbles:true})); };
  const shotsNamed = names => (store.state.cameras?.shots || []).filter(shot => names.includes(shot.name));

  const openSample = async () => {
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
  };
  const walkAt = async pose => {
    if (!studio.is3D()) await io.setView('3d');
    assert(studio.is3D(), '3D 场景未启动');
    assert(await waitFor(() => camera() && !view3d().flying(), 8000), '3D 镜头未稳定');
    assert(camera().goTo(pose), '无法在指定站立点进入漫游：' + json(pose));
    assert(view3d().walking(), '未进入漫游');
  };
  // 前置：示例户型上有客厅、主卧两个机位和一条路线。
  const setup = async () => {
    if (shotsNamed(['客厅', '主卧']).length < 2){
      await openSample();
      await walkAt(living);
      assert(cameraUI().saveShot('客厅'), '保存客厅机位失败');
      await walkAt(master);
      assert(cameraUI().saveShot('主卧'), '保存主卧机位失败');
    }
    const [a, b] = ['客厅', '主卧'].map(name => shotsNamed([name])[0]);
    let route = store.state.cameras.routes.find(item => item.name === '客厅到主卧');
    if (!route){
      cameraUI().select([a.id, b.id]);
      route = cameraUI().createRoute();
      assert(route, '新建路线失败');
      store.mutate(() => {
        store.state.cameras = w.App.cameraModel.updateRoute(store.state.cameras, route.id, {name:'客厅到主卧', speed:1.5, hold:0});
      });
      route = store.state.cameras.routes.find(item => item.id === route.id);
    }
    if (!studio.is3D() || !view3d().walking()) await walkAt(living);
    return {a, b, route};
  };

  await check('camera.saveShotUndoRedo', async () => {
    await openSample();
    await walkAt(living);
    const project = design();
    const undoDepth = store.undoStack.length;
    assert(store.state.cameras === undefined, '新方案不应带机位');
    const a = cameraUI().saveShot('客厅');
    assert(a && store.state.cameras.shots.length === 1, '保存机位失败');
    assert(store.undoStack.length === undoDepth + 1, '保存机位应为一个撤销步骤');
    assert(cameraUI().thumbs.has(a.id), '缩略图未留在会话内存');
    assert(!json(studio.projectJSON()).includes('data:image'), '缩略图不应写入方案');
    assert(Math.abs(a.pose.x - living.x) < 1 && Math.abs(a.pose.y - living.y) < 1 && a.pose.fov === 45, '机位位姿不对：' + json(a.pose));
    await walkAt(master);
    const b = cameraUI().saveShot('主卧');
    assert(b && store.state.cameras.shots.length === 2, '保存第二个机位失败');
    studio.undo();
    assert(json(store.state.cameras.shots.map(shot => shot.id)) === json([a.id]), '撤销未移除第二个机位');
    studio.redo();
    assert(json(store.state.cameras.shots.map(shot => shot.id)) === json([a.id, b.id]), '重做未恢复第二个机位');
    studio.undo(); studio.undo();
    const after = design();
    assert(store.state.cameras === undefined && after === project, '撤销到底后方案应与保存前一致：' +
      Object.keys(JSON.parse(after).state).filter(key => json(JSON.parse(after).state[key]) !== json(JSON.parse(project).state[key])).join(','));
    studio.redo(); studio.redo();
    assert(store.state.cameras.shots.length === 2, '重做两步后应有两个机位');
    // 楼梯与鸟瞰下不能保存
    view3d().camera.goTo(living);
    w.document.querySelector('#modes3d [data-mode="orbit"]').click();
    assert(!camera().shotPose().ok && !cameraUI().saveShot('鸟瞰'), '鸟瞰不应保存为机位');
    return '保存两个机位各一步撤销，撤销 / 重做正确，缩略图只在内存';
  });

  await check('camera.jumpRestoresPose', async () => {
    const {a, b} = await setup();
    assert(await cameraUI().jump(b.id), '跳转主卧失败');
    let pose = camera().shotPose().pose;
    assert(Math.abs(pose.x - b.pose.x) < 1 && Math.abs(pose.y - b.pose.y) < 1 && Math.abs(pose.height - b.pose.height) < 1e-3, '跳转位置不对：' + json(pose));
    assert(Math.abs(pose.yaw - b.pose.yaw) < 1e-3 || Math.abs(Math.abs(pose.yaw - b.pose.yaw) - 2*Math.PI) < 1e-3, '跳转朝向不对');
    assert(Math.abs(view3d().viewInfo().fov - b.pose.fov) < 1e-6, '跳转后镜头视角不对');
    assert(await cameraUI().jump(a.id), '跳转客厅失败');
    pose = camera().shotPose().pose;
    assert(Math.abs(pose.x - a.pose.x) < 1 && Math.abs(view3d().viewInfo().fov - a.pose.fov) < 1e-6, '跳回客厅不对');
    return '跳转还原机位的位置、朝向和视角';
  });

  await check('camera.routeThroughDoorway', async () => {
    const {route} = await setup();
    const plan = cameraUI().planFor(route.id);
    assert(plan.ok, '路线检查未通过：' + json(plan.problems));
    const leg = plan.legs[0];
    const passable = camera().passable();
    assert(leg.route === 'detour' && leg.blockedSamples === 0 && leg.points.every(point => passable(point.x, point.y)), '路线有穿墙采样点');
    assert(leg.points.some(({x, y}) => x >= door[0] && x <= door[2] && y >= door[1] && y <= door[3]), '路线没有经过过道到主卧的门洞');
    const straight = w.App.cameraRoute.segmentClear(leg.points[0], leg.points.at(-1), passable);
    assert(!straight, '客厅到主卧的直线应被墙挡住');
    // 两点间被墙完全隔开时报不可达
    const sealed = w.App.cameraRoute.planRoute([{id:'shot-a', name:'A', pose:living}, {id:'shot-b', name:'B', pose:master}],
      {passable:(x, y) => passable(x, y) && !(x >= door[0] - 300 && x <= door[2] + 300), bounds:{x0:-2000, y0:-2000, x1:14000, y1:13000}});
    assert(!sealed.ok && sealed.problems[0].code === 'unreachable', '封住门洞后应报不可达：' + json(sealed.problems));
    cameraUI().open();
    cameraUI().check(route.id);
    const map = w.document.querySelector('#cameraMap');
    assert(!map.hasAttribute('hidden') && map.getBoundingClientRect().height > 0 && map.querySelector('[data-camera-leg="0"][data-ok="true"]'), '检查图未画出路线');
    w.document.querySelector('#cameraDialog').close();
    return `路线 ${Math.round(plan.length)} mm，${plan.duration.toFixed(1)} s，经门洞且无穿墙采样点`;
  });

  // 面板控件：速度 / 停留 / 画面经输入框 change 修改，摘要与检查列表随之重算；加入机位做往返路线，
  // 会造成相邻两站相同的 ↑ / ↓ / ✕ 被禁用；每个动作一个撤销步骤；列表重建后焦点留在原控件。
  await check('camera.dialogControls', async () => {
    const {a, b, route} = await setup();
    const doc = w.document, dialog = doc.querySelector('#cameraDialog');
    const saved = json(store.state.cameras);
    const section = () => doc.querySelector(`#cameraRoutes [data-route="${route.id}"]`);
    const control = act => section().querySelector(`.camera-route-opts [data-act="${act}"], .camera-route-acts [data-act="${act}"]`);
    const chip = index => section().querySelectorAll('.camera-route-shots li')[index];
    const summary = () => section().querySelector('.camera-route-head small').textContent;
    const order = () => store.state.cameras.routes.find(item => item.id === route.id).shotIds;
    const step = (label, fn) => {
      const depth = store.undoStack.length;
      fn();
      assert(store.undoStack.length === depth + 1, `${label}应为一个撤销步骤（${store.undoStack.length - depth}）`);
    };
    cameraUI().open();
    try {
      control('check').click();
      const plan0 = cameraUI().planFor(route.id);
      assert(plan0.ok && summary().includes(plan0.duration.toFixed(1)), '检查后摘要不对：' + summary());
      step('改速度', () => { control('speed').focus(); changeValue(control('speed'), '0.5'); });
      const plan1 = cameraUI().planFor(route.id);
      assert(plan1.duration > plan0.duration + 1, '速度变慢后时长应变长');
      assert(summary().includes(plan1.duration.toFixed(1)), '改速度后摘要未刷新：' + summary());
      assert(doc.querySelector('#cameraCheck').textContent.includes(plan1.duration.toFixed(1)), '改速度后检查列表未刷新：' + doc.querySelector('#cameraCheck').textContent);
      assert(doc.activeElement === control('speed'), '改速度后焦点丢失：' + doc.activeElement?.outerHTML.slice(0, 80));
      step('改停留', () => { control('hold').focus(); changeValue(control('hold'), '2'); });
      const plan2 = cameraUI().planFor(route.id);
      assert(plan2.duration > plan1.duration + 1 && summary().includes(plan2.duration.toFixed(1)), '改停留后摘要未刷新：' + summary());
      const mb = () => Number(summary().match(/约 ([\d.]+) MB/)?.[1]);
      const small = mb();
      step('改画面', () => changeValue(control('size'), '1080p'));
      assert(mb() > small * 2, '1080p 的估算体积应约为 720p 的 2.25 倍：' + summary());
      studio.undo();
      assert(await waitFor(() => Math.abs(mb() - small) < .05, 2000), '撤销画面后摘要未刷新：' + summary() + ' / ' +
        json(store.state.cameras.routes.find(item => item.id === route.id)));
      // 加入机位：客厅再加一次成为往返路线
      step('加入机位', () => { control('add').focus(); changeValue(control('add'), a.id); });
      assert(json(order()) === json([a.id, b.id, a.id]), '往返路线应保留重复机位：' + json(order()));
      assert(doc.activeElement === control('add'), '加入机位后焦点丢失');
      const middle = ['up', 'down', 'drop'].map(act => chip(1).querySelector(`[data-act="${act}"]`));
      assert(middle.every(button => button.disabled) && middle[0].title.includes('相邻'), '会让相邻两站相同的 ↑ / ↓ / ✕ 应禁用并说明');
      assert([...control('add').options].every(option => option.value !== a.id), '不能再加入与最后一站相同的机位');
      // 移出最后一站，焦点落在剩下的站点按钮上
      step('移出站点', () => { chip(2).querySelector('[data-act="drop"]').focus(); chip(2).querySelector('[data-act="drop"]').click(); });
      assert(json(order()) === json([a.id, b.id]), '移出最后一站后顺序不对：' + json(order()));
      assert(section().contains(doc.activeElement) && doc.activeElement.closest('.camera-route-shots'), '移出站点后焦点丢失');
      // ↓ 把客厅移到最后，焦点跟随被移动的站点
      step('后移站点', () => { chip(0).querySelector('[data-act="down"]').focus(); chip(0).querySelector('[data-act="down"]').click(); });
      assert(json(order()) === json([b.id, a.id]), '后移后顺序不对：' + json(order()));
      assert(doc.activeElement === chip(1).querySelector('[data-act="up"]'), '后移后焦点未跟随站点：' + doc.activeElement?.outerHTML.slice(0, 80));
      // 勾选机位：列表重建后焦点仍在同一复选框
      const pick = () => doc.querySelector(`#cameraShots [data-shot="${a.id}"] [data-act="pick"]`);
      pick().focus(); pick().click();
      assert(pick().checked && doc.activeElement === pick(), '勾选机位后焦点丢失');
      pick().click();
      return `速度 / 停留 / 画面改动即时重算（${plan0.duration.toFixed(1)} → ${plan2.duration.toFixed(1)} s），往返路线保留重复站，焦点保持`;
    } finally {
      if (dialog.open) dialog.close();
      if (json(store.state.cameras) !== saved) store.mutate(() => { store.state.cameras = JSON.parse(saved); });
    }
  });

  // 预览：起点失败或开始录制失败时面板不关、原因写在面板里；从鸟瞰预览一条首站为 20 点夜景的路线，结束后回到原鸟瞰位姿与 10 点白天。
  await check('camera.previewRestoresView', async ({signal} = {}) => {
    cancelOnAbort(signal);
    const {route} = await setup();
    const doc = w.document, dialog = doc.querySelector('#cameraDialog');
    const saved = json(store.state.cameras);
    const host = camera();
    try {
      store.mutate(() => { store.state.cameras.shots.find(shot => shot.id === route.shotIds[0]).scene = {hour:20, night:true, fine:false}; });
      doc.querySelector('#modes3d [data-mode="orbit"]').click();
      assert(await waitFor(() => !view3d().walking() && !view3d().flying(), 8000), '未回到鸟瞰');
      await new Promise(resolve => setTimeout(resolve, 300));
      view3d().setHour(10);
      if (host.scene().night) doc.querySelector('#toggles3d [data-t="night"]').click();
      const before = json(view3d().viewInfo()), sceneBefore = json(host.scene());
      const unchanged = label => {
        assert(json(view3d().viewInfo()) === before, `${label}后镜头未还原：${json(view3d().viewInfo())} ≠ ${before}`);
        assert(json(host.scene()) === sceneBefore, `${label}后时间或夜景未还原：${json(host.scene())} ≠ ${sceneBefore}`);
      };
      cameraUI().open();
      cameraUI().check(route.id);
      const goTo = host.goTo;
      host.goTo = () => false;
      try { assert(await cameraUI().preview(route.id) === false, '起点不可用时预览应失败'); }
      finally { host.goTo = goTo; }
      assert(dialog.open && /无法预览/.test(doc.querySelector('#cameraSaveHint').textContent), '起点失败时面板应保持打开并显示原因');
      unchanged('起点失败');
      const begin = host.beginRecording;
      host.beginRecording = () => false;
      try { assert(await cameraUI().preview(route.id) === false, '无法开始录制时预览应失败'); }
      finally { host.beginRecording = begin; }
      assert(dialog.open && /无法预览/.test(doc.querySelector('#cameraSaveHint').textContent), '开始录制失败时面板应保持打开并显示原因');
      unchanged('开始录制失败');
      const running = cameraUI().preview(route.id);
      assert(!dialog.open && cameraUI().previewing(), '预览未开始或面板未关闭');
      await new Promise(resolve => setTimeout(resolve, 300));
      assert(host.scene().night && host.scene().hour === 20, '预览应套用首个机位的 20 点夜景');
      w.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Escape'}));
      assert(await running === true && !cameraUI().previewing() && !host.recording(), '按 Esc 未结束预览');
      unchanged('预览结束');
      return '起点 / 录制失败面板不关并提示；预览结束回到原鸟瞰位姿与 10 点白天';
    } finally {
      if (dialog.open) dialog.close();
      if (json(store.state.cameras) !== saved) store.mutate(() => { store.state.cameras = JSON.parse(saved); });
    }
  });

  // 导出中「关闭」按钮禁用、提交关闭表单无效；面板仍被关闭时导出中止，镜头还原。英文界面的等待提示用可读名称。
  await check('camera.exportCloseBlocked', async ({signal} = {}) => {
    cancelOnAbort(signal);
    const {route} = await setup();
    const doc = w.document, dialog = doc.querySelector('#cameraDialog'), host = camera();
    const before = json(view3d().viewInfo());
    const readiness = host.readiness, lang = doc.querySelector('#langSel [data-lang].on')?.dataset.lang || 'zh';
    host.readiness = () => ({ready:false, waiting:['models', 'fine', 'shadows']});   // 停在「等待就绪」阶段
    cameraUI().open();
    try {
      const pending = cameraUI().exportRoute(route.id, {download:false, size:[320, 180], fps:6});
      assert(cameraUI().exporting(), '导出应立即占住导出状态（加载编码模块期间也不能再开始导出）');
      assert(await cameraUI().exportRoute(route.id, {download:false}) === null, '导出中不应再开始第二次导出');
      const close = dialog.querySelector('form[method="dialog"] button');
      assert(close.disabled, '导出中「关闭」按钮应禁用');
      assert(await waitFor(() => doc.querySelector('#cameraProgressText').textContent.includes('家具模型'), 3000), '等待提示缺少可读名称');
      doc.querySelector('#langSel [data-lang="en"]')?.click();
      assert(await waitFor(() => /furniture models, the fine preview, contact shadows/.test(doc.querySelector('#cameraProgressText').textContent), 3000),
        '英文等待提示仍是内部代码：' + doc.querySelector('#cameraProgressText').textContent);
      doc.querySelector(`#langSel [data-lang="${lang}"]`)?.click();
      dialog.querySelector('form[method="dialog"]').requestSubmit();
      assert(dialog.open && cameraUI().exporting(), '导出中提交关闭表单不应关闭面板');
      dialog.close();
      const result = await pending;
      assert(result === null && !cameraUI().exporting() && !host.recording(), '面板被关闭后导出应中止');
      assert(/已取消导出/.test(doc.querySelector('#cameraSaveHint').textContent), '中止后缺少提示');
      assert(json(view3d().viewInfo()) === before, '中止后镜头未还原');
      assert(!close.disabled || !dialog.open, '导出结束后「关闭」应恢复可用');
      return '导出中关闭按钮禁用、表单提交被拦下；强制关闭则中止导出并还原镜头；英文等待提示可读';
    } finally {
      host.readiness = readiness;
      doc.querySelector(`#langSel [data-lang="${lang}"]`)?.click();
      if (dialog.open) dialog.close();
    }
  });

  await check('camera.exportMp4', async ({signal} = {}) => {
    cancelOnAbort(signal);
    const {route} = await setup();
    const project = json(studio.projectJSON());
    const before = json(view3d().viewInfo());
    const result = await cameraUI().exportRoute(route.id, {download:false, size:[320, 180], fps:6});
    assert(result?.blob?.size > 0, '导出没有产生视频：' + json(w.document.querySelector('#cameraSaveHint')?.textContent));
    const bytes = new Uint8Array(await result.blob.slice(0, 12).arrayBuffer());
    const kind = String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp' ? 'mp4' : bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3 ? 'webm' : null;
    assert(kind === result.container, '视频文件头不对：' + kind + ' / ' + result.container);
    assert(result.notes.includes('示意'), '画面说明缺少「示意」');
    assert(json(view3d().viewInfo()) === before, '导出后镜头未还原：' + json(view3d().viewInfo()) + ' ≠ ' + before);
    assert(json(studio.projectJSON()) === project, '导出改动了方案数据');
    assert(!camera().recording() && !w.document.body.classList.contains('busy'), '录制状态未清除');
    const canvas = camera().canvas(), stage = w.document.querySelector('#stage');
    assert(canvas.width !== 320 && Math.abs(canvas.width / canvas.height - stage.clientWidth / stage.clientHeight) < .02, '画布尺寸未恢复');
    return `${result.container.toUpperCase()}（${result.label}），${result.frames} 帧，${result.blob.size} 字节`;
  }, slow);

  await check('camera.newSchemeKeepsShots', async () => {
    await setup();
    const shots = json(store.state.cameras.shots), routes = json(store.state.cameras.routes);
    const scheme = await projects.createScheme({from:'baseline', name:'同机位比较'});
    assert(scheme, '无法从底稿新建方案');
    assert(await waitFor(() => projects.activeSchemeId === scheme.id, 5000), '未切换到新方案');
    assert(json(store.state.cameras?.shots) === shots && json(store.state.cameras?.routes) === routes, '从底稿新建的方案没有沿用机位与路线');
    return '从底稿另存方案后沿用全部机位与路线，便于同机位比较';
  });

  await check('camera.exportFallsBackWithoutWebCodecs', async ({signal} = {}) => {
    cancelOnAbort(signal);
    const {a} = await setup();
    await walkAt(sofaSide);
    let near = shotsNamed(['沙发旁'])[0] || cameraUI().saveShot('沙发旁');
    assert(near, '保存沙发旁机位失败');
    let route = store.state.cameras.routes.find(item => item.name === '客厅短路线');
    if (!route){
      const next = w.App.cameraModel.addRoute(store.state.cameras, {name:'客厅短路线', shotIds:[a.id, near.id], speed:1.5, hold:0});
      store.mutate(() => { store.state.cameras = next.cameras; });
      route = next.route;
    }
    const encoder = w.VideoEncoder;
    w.VideoEncoder = undefined;
    try {
      const result = await cameraUI().exportRoute(route.id, {download:false, size:[320, 180], fps:6});
      assert(result && (result.container === 'webm' && result.realtime && result.blob.size > 0 || result.stills?.length === 2),
        '没有 WebCodecs 时未退回 WebM 或静帧：' + json(result && {container:result.container, stills:result.stills?.length}));
      const recorder = w.MediaRecorder;
      w.MediaRecorder = undefined;
      let stills;
      try { stills = await cameraUI().exportRoute(route.id, {download:false, size:[320, 180], fps:6}); }
      finally { w.MediaRecorder = recorder; }
      assert(stills?.stills?.length === 2 && stills.stills.every(item => item.blob?.type === 'image/png' && item.blob.size > 0),
        '没有视频编码时未导出各机位 PNG');
      return (result.container === 'webm' ? '退回实时录制 WebM' : '退回逐机位 PNG') + '；再无录制能力时导出 2 张机位 PNG';
    } finally {
      w.VideoEncoder = encoder;
      await io.setView('2d');
    }
  }, slow);
}
