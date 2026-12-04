// Exercise the normal project preview, editor, storage, and 3D controls in the selftest iframe.
async function checkDuplexBrowser({w, studio, check, assert, waitFor}){
  const doc = w.document;
  const $ = selector => doc.querySelector(selector);
  const {projects, store, io} = w.App;
  const fixture = await (await fetch('./fixtures/duplex-sample.json')).json();
  const [lower, upper] = fixture.floors;
  const name = '复式验收 · 合成样本';
  const id = 'selftest-duplex-import';
  const now = Date.now();
  const setFloor = async (floor, selector = '#duplexFloorSelect') => {
    const control = $(selector);
    assert(control && [...control.options].some(option => option.value === floor.id), `找不到楼层 ${floor.name}`);
    control.value = floor.id;
    control.dispatchEvent(new w.Event('change', {bubbles:true}));
    if (selector === '#duplexFloorSelect'){
      assert(await waitFor(() => studio.getBuilding()?.activeFloorId === floor.id &&
        studio.getPlan().rooms.some(room => room.id === floor.plan.rooms[0].id), 3000), `楼层 ${floor.name} 未成为编辑对象`);
    }
  };

  await check('duplex.recognitionPreviewCreatesOneProject', async () => {
    await io.setView('2d');
    const result = {plan:{...lower.plan,name},furniture:[],building:fixture,explanation:'上下层及楼梯已识别'};
    const row = {id, jobId:'import-selftest-duplex', name, phase:'done', result, createdAt:now, updatedAt:now};
    assert(await projects.putProject(row), '图纸任务未存入项目列表');
    projects.openProjects(id);
    $(`[data-project-id="${id}"] [data-project-action="preview"]`)?.click();
    try {
      assert(await waitFor(() => $('#impFloorSelect')?.value === 'lower', 3000), '复式识别任务没有显示楼层预览');
      await setFloor(upper, '#impFloorSelect');
      assert(await waitFor(() => $('#impReview [data-floor-void="living-void"]') &&
        $('#impReview [data-floor-stair="stair-1"]'), 3000), '识别预览未同时显示上空和楼梯');
      $('#impApply').click();
      assert(await waitFor(() => projects.activeProjectId === id && studio.getBuilding()?.floors.length === 2, 3000),
        '确认识别结果未在同一个项目中保存两层');
      assert(projects.getActiveProject().schemes.length === 1 &&
        projects.getActiveProject().baseline.building?.floors.length === 2, '项目底稿未保留两层');
    } finally { w.App.importer.impClose(); }
    return '项目列表预览两层，可核对挑空与楼梯，确认后保存为一个项目和一套方案';
  });

  await check('duplex.floorEditingAndFullProjectRoundTrip', async () => {
    assert(projects.activeProjectId === id, '复式识别项目未打开');
    const [lowerRoom] = lower.plan.rooms, [upperRoom] = upper.plan.rooms;
    const piece = {op:'addFurniture', id:'duplex-lower-seat', type:'chair', cx:6300, cy:2700, w:500, d:550};
    await setFloor(lower);
    assert($('#gRooms [data-room="lower-room"]') && !$('#gRooms [data-room="upper-room"]'), '2D 下层仍混入上层房间');
    assert(studio.applyOps([piece]).applied === 1, '下层编辑未生效');
    await setFloor(upper);
    assert($('#gRooms [data-room="upper-room"]') && !$('#gRooms [data-room="lower-room"]') &&
      $('[data-floor-void="living-void"]') && projects.activeProjectId === id, '2D 上层混层、缺少挑空或已切换项目');
    assert(!studio.getState().furniture.some(item => item.id === piece.id), '下层家具串入了上层');
    assert(studio.applyOps([{op:'setRoom', id:upperRoom.id, name:'已编辑的上层'}]).applied === 1, '上层房名未编辑');
    await setFloor(lower);
    assert(studio.getState().furniture.some(item => item.id === piece.id) &&
      studio.getState().rooms[lowerRoom.id].name === lowerRoom.name, '切回下层后编辑丢失或房名串层');
    await setFloor(upper);
    assert(studio.getState().rooms[upperRoom.id].name === '已编辑的上层', '切回上层后房名编辑丢失');
    await projects.flushActiveProject();

    const anchor = w.HTMLAnchorElement.prototype;
    const nativeClick = anchor.click;
    let download;
    anchor.click = function(){
      if (this.download.endsWith('.json')) download = w.fetch(this.href).then(response => response.json());
    };
    try { $('#exportProj').click(); }
    finally { anchor.click = nativeClick; }
    assert(download, '完整项目文件没有生成');
    const file = await download;
    const saved = file.schemes.find(scheme => scheme.id === file.activeSchemeId)?.snapshot;
    assert(file.baseline.building?.floors.length === 2 && saved?.building?.activeFloorId === 'upper' &&
      saved.building.floors.length === 2 && saved.building.stairs[0].id === 'stair-1', '完整项目备份未保留复式数据');
    assert(await projects.openImportedProject(file), '无法重新导入完整复式项目');
    assert(studio.getBuilding().activeFloorId === 'upper' && studio.getState().rooms[upperRoom.id].name === '已编辑的上层',
      '重开项目未恢复上层或该层编辑');
    await setFloor(lower);
    assert(studio.getState().furniture.some(item => item.id === piece.id), '重开项目丢失下层家具');
    return '2D 分层编辑互不影响，完整项目导出与重开保留上下层、楼梯和当前楼层';
  });

  await check('duplex.3dAssemblyVoidsAndBidirectionalStairs', async () => {
    await setFloor(lower);
    await io.setView('3d');
    const {view3d} = w.App;
    const roundTrip = (code, until) => {
      doc.body.dispatchEvent(new w.KeyboardEvent('keydown',{code,bubbles:true}));
      return waitFor(until, 13000, 30).finally(() => {
        doc.body.dispatchEvent(new w.KeyboardEvent('keyup',{code,bubbles:true}));
      });
    };
    try {
      assert(await waitFor(() => view3d?.duplexInspection?.().floors.length === 2, 6500), '3D 未加载两层');
      const inspect = (x,y) => view3d.duplexInspection(x,y);
      const living = inspect(2100,1900), landing = inspect(6200,4500), stairHole = inspect(3100,4500);
      const byFloor = (value, id) => value.floors.find(floor => floor.id === id);
      assert(Math.abs(byFloor(landing,'upper').worldY - byFloor(landing,'lower').worldY - 3.2) < .02,
        '3D 楼层高差与识别标高不一致');
      assert(byFloor(living,'lower').slabAtPoint !== null && byFloor(living,'upper').slabAtPoint === null &&
        byFloor(living,'lower').ceilingAtPoint === null && byFloor(landing,'upper').slabAtPoint !== null &&
        byFloor(stairHole,'upper').slabAtPoint === null,
      '实际 3D 楼板、天花或挑空射线结果有误：' + JSON.stringify({living,landing,stairHole}));
      const stair = landing.stairs.find(item => item.id === 'stair-1');
      assert(stair?.treadCount > 1 && stair.minElevation > 0 && stair.minElevation < 250 && stair.maxElevation === 3200,
        '楼梯踏步未连接上下层标高');

      // Use the real walking controls with a deterministic standing point and the supported touch fallback.
      const [start, bend] = fixture.stairs[0].path;
      store.state.walk.recent = [{x:start[0],y:start[1]-130,height:1.55,yaw:0,pitch:0,roomId:null}];
      $('#modes3d [data-mode="walk"]').click();
      assert(view3d.walking() && inspect().walking?.floorId === 'lower', '无法从下层开始漫游');
      const coarse = w.App.core.COARSE;
      try { w.App.core.COARSE = true; $('#walkStart').click(); }
      finally { w.App.core.COARSE = coarse; }
      const move = async (key, reached, feedback) => {
        assert(await roundTrip(key, () => reached(inspect().walking)),
          feedback + '：' + JSON.stringify(inspect().walking));
      };
      // Turn inside the landing width rather than hitting its centerline exactly.
      await move('KeyS', pose => pose?.stairId === 'stair-1' && pose.y >= bend[1]-85 && pose.elevation > 400,
        '未走到楼梯的下段转角');
      await move('KeyD', pose => pose?.floorId === 'upper' && !pose.stairId, '从转角前进未走到上层');
      await move('KeyA', pose => pose?.stairId === 'stair-1' && pose.x <= bend[0]+85 && pose.elevation < 1000,
        '从上层未走回梯段转角');
      await move('KeyW', pose => pose?.floorId === 'lower' && !pose.stairId, '从转角未回到下层');
    } finally { await io.setView('2d'); }
    return '实际 3D 楼面高差 3.20 m，挑空和楼梯洞口无遮挡，上下层可以往返漫游';
  });
}
