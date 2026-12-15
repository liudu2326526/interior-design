// 进房构图（room-framing.js）在 125-C 上的验收：有对外窗的房间站在窗对面斜看向窗，不对着房门；
// 没有窗的房间取最长通视对角线；房间里存过机位时沿用机位。
async function checkFramingBrowser({w, studio, check, assert, waitFor}){
  const {projects, io} = w.App;
  const view3d = () => w.App.view3d;
  const json = value => JSON.stringify(value);
  const openSample = async () => {
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
    if (!studio.is3D()) await io.setView('3d');
    assert(await waitFor(() => studio.is3D() && !view3d().flying(), 8000), '3D 镜头未稳定');
  };
  const enter = async id => {
    assert(view3d().enterRoom(id, {instant:true}), '无法进入 ' + id);
    assert(await waitFor(() => !view3d().flying() && view3d().roomId() === id, 8000), id + ' 机位未稳定');
    const info = view3d().viewInfo(), framing = view3d().roomFraming();
    assert(framing?.roomId === id, id + ' 缺少构图信息');
    return {info, framing};
  };
  // 相机（户型毫米）看向的方向与「到某点」方向的夹角（度）
  const angleTo = (info, [x, y]) => {
    const p = info.position, t = info.target;
    const fx = t.x - p.x, fz = t.z - p.z;
    const eye = view3d().roomFraming().eye;
    const dx = x - eye[0], dy = y - eye[1];
    const cos = (fx * dx + fz * dy) / (Math.hypot(fx, fz) * Math.hypot(dx, dy));
    return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  };

  await check('framing.roomsFaceWindows', async () => {
    try {
      await openSample();
      // 窗 / 门内侧中点（户型毫米）
      const cases = {
        kid:{window:[1820, 1835], door:[4580, 2840]},
        master:{window:[10510, 1705], door:[6600, 2840]},
        child:{window:[10510, 4998], door:[6323, 4153]},
        living:{window:[10270, 8585], door:[4820, 8755]},
        mbath:{window:[5450, 0], door:[6360, 1590]},
      };
      const notes = [];
      for (const [id, c] of Object.entries(cases)){
        const {info, framing} = await enter(id);
        assert(framing.source === 'window', id + ' 没有按窗构图：' + json(framing));
        const toWindow = angleTo(info, c.window), toDoor = angleTo(info, c.door);
        assert(toWindow < 45, `${id} 视线偏离主窗 ${toWindow.toFixed(0)}°：` + json(framing));
        // 房间视图横向半视角约 31°：门在 50° 以外即不在画面里
        assert(toDoor > 50, `${id} 视线朝向房门（${toDoor.toFixed(0)}°）：` + json(framing));
        const room = w.App.plan.roomDef(id);
        assert(w.App.assistant.pointInPoly(framing.eye[0], framing.eye[1], room.poly), id + ' 站位不在房间里');
        notes.push(`${id} 窗 ${toWindow.toFixed(0)}° 门 ${toDoor.toFixed(0)}°`);
        view3d().exitRoom({silent:true});
      }
      // 无窗房间：走最长通视对角线，站位与目标都在房间里
      for (const id of ['dining', 'hall']){
        const {framing} = await enter(id);
        const room = w.App.plan.roomDef(id);
        assert(framing.source === 'diagonal', id + ' 应按对角线构图：' + json(framing));
        assert([framing.eye, framing.target].every(([x, y]) => w.App.assistant.pointInPoly(x, y, room.poly)), id + ' 站位或目标出了房间');
        view3d().exitRoom({silent:true});
      }
      return notes.join('；') + '；餐厅、过道按对角线';
    } finally {
      if (studio.is3D()) await io.setView('2d');
    }
  });

  await check('framing.savedShotWins', async () => {
    try {
      await openSample();
      const pose = {x:3000, y:600, height:1.5, yaw:Math.PI, pitch:-.05, fov:50, roomId:'kid'};
      w.App.store.state.cameras = w.App.cameraModel?.normalize?.({version:1, shots:[{id:'shot-kid', name:'床头', pose}], routes:[]}) ??
        {version:1, shots:[{id:'shot-kid', name:'床头', pose}], routes:[]};
      const {info, framing} = await enter('kid');
      assert(framing.source === 'saved' && framing.shotId === 'shot-kid', '没有沿用保存的机位：' + json(framing));
      assert(Math.abs(info.target.z - info.position.z) > 1, '机位朝向未生效：' + json(info));
      assert(info.target.z > info.position.z, '机位朝向应为 +y（yaw=π）：' + json(info));
      return '存过机位的房间沿用机位：' + json(framing.eye);
    } finally {
      delete w.App.store.state.cameras;
      if (studio.is3D()) await io.setView('2d');
    }
  });
}
