# 软装、灯光、窗景、机位视频：第二、三版设计

接续 `2026-12-13-fine-preview-appearance-design.md`。目标：把精细预览从「只改光影」推进到「可试搭软装与灯光、可拍机位视频」，同时补齐性能、标定与测试稳定性。

每项功能回答 AGENTS.md 的两个问题：

| 功能 | 帮谁完成哪一步 | 能否检查、接着做 |
| --- | --- | --- |
| 窗帘、挂画、壁灯、台灯 | 普通用户试风格，设计师深化软装 | 平面与 3D 同一对象，可选中、改尺寸、撤销；窗帘随窗洞，估算高度标「估算」 |
| 灯光亮度、色温、夜景 | 设计师定灯光氛围 | 面板数值可核对，滑杆实时预览，松手才写入方案；亮度为示意 |
| AI 试搭新增软装 | 普通用户「客厅暖一点」 | 新增物件逐行列出尺寸、安装面、来源、待询价；勾选后才预览，应用一次可撤销 |
| 窗外景色 | 交付时观感 | 只在精细预览出现，状态条与导出画面注明「示意」 |
| 机位与路线视频 | 交付给客户 | 机位进方案可撤销；路线先检查穿墙；视频注明示意与估算项 |

## 1. 数据（写入方案的部分）

### 1.1 新家具类型（内置、参数化，不依赖模型文件）

| type | 名称 | 默认 w×d / 高 | 安装 | 说明 |
| --- | --- | --- | --- | --- |
| `drape` | 窗帘 | 按窗计算 / 按窗计算 | `placement.kind:'window'` | 布帘；与顶面设备 `curtain`（窗帘盒）不同 |
| `wallart` | 挂画 | 900×30 / 600 | `placement.kind:'wall'` | 程序生成画面，种子取自 id |
| `walllamp` | 壁灯 | 200×150 / 300 | `placement.kind:'wall'` | 光源 |
| `tablelamp` | 台灯 | 350×350 / 550 | 落地或放在台面上（现有 surface 规则） | 光源 |

- `drape.placement = {kind:'window', windowId:'win<N>', open:0..1（默认 .85，1 为全开）, overhang:0..600（默认 150）, drop:'floor'|'sill'（默认 floor）}`，`drape.layer = 'blackout'|'sheer'|'double'`（默认 double：外布内纱）。`resolveAll` 每次按窗洞重算 `x,y,w,d,rot,baseElevation,bodyHeight`；窗洞不存在时保留上次几何并标 `placementLost`（与电视挂墙失效一致）。窗高来源非 `drawing|user` 时，面板标「估算」。弧形窗沿弧生成；飘窗挂在飘窗口。
- 挂墙由「仅电视」放开为 `WALL_TYPES = tv | wallart | walllamp`，沿用 `{kind:'wall',hostId,side,along,centerHeight}` 与 `wallProblem`（提示改为通用文案）。默认中心高：挂画 1450、壁灯 1700。
- 窗帘、挂画、壁灯不参与家具重叠提示。

### 1.2 灯具设置

- 吊顶灯具仍为 `f.ceiling.kelvin / intensity`。
- 非吊顶灯具（`floorlamp`、`tablelamp`、`walllamp`）新增 `f.light = {kelvin:1800..10000, intensity:0..100}`，缺省 2700 K、100%。`geom.normalizeFurn` 与 `lib/codex/plan.mjs` 都要保留。
- 共享模块 `js/lamp-model.js`（`App.lampModel` / `globalThis.InteriorLampModel`）：`isLamp(f)`、`settings(f)`、`kelvinToRGB(k)`、`normalizeLight(raw)`。

### 1.3 机位与路线（每层一份，进入撤销）

```
state.cameras = {version:1,
  shots:[{id:'shot-…', name, pose:{x,y,height,yaw,pitch,fov,roomId|null}, scene?:{hour,night,fine}}],   // ≤40
  routes:[{id:'route-…', name, shotIds:[2..12], speed:.3..1.5(.8), hold:0..5(1.2), output?:{size:'720p'|'1080p', fps:24|30}}]}  // ≤10
```

无内容时省略。读取时丢弃非法项与不存在的 shotId；房间失效的机位保留并在运行时提示。旧 `walk.views` 迁入 `shots`。缩略图不进方案。

### 1.4 不写入方案的预览状态

- `App.store.ui.furniturePreview = {floor:[item], ceiling:[item]} | null`：AI 试搭中勾选的新增物件；`installPlan / restore / commit` 时清空，和 `appearancePreview` 相同。
- 灯光滑杆实时预览只改渲染（`App.view3d.previewLamp(fid,{kelvin,intensity})`），`change` 时才提交。

## 2. AI 试搭新增软装

新操作 `addDecor`（浏览器 `OPS.addDecor`、服务端 `PATCH_OPS` 同步）：

```
{op:'addDecor', ref:'new-<a-z0-9->', kind:'drape'|'wallart'|'walllamp'|'tablelamp'|'floorlamp'|'pendant'|'plant',
 name?, color?, w?, d?, h?, light?:{kelvin,intensity}, layer?,
 mount: {window:'winN', room?, drop?, overhang?} | {wall:'wN', room, along?, centerHeight?}
      | {ceiling:{cx,cy,hang?}} | {floor:{cx,cy,rot?}} | {surface:'<furnitureId>'}}
```

`js/decor-placement.js`（纯函数，可在 Node 测）把它解析成普通家具（上表类型，带持久安装关系）。试搭清单为每个新增物件一行：名称 · 新增 · 房间、尺寸（估算标注）、安装说明、灯光、待询价。同回复中指向 `new-…` 的饰面并入该行。勾选即在 2D（虚线、不可选）和 3D（不可拾取）预览；应用时把 `new-…` 换成真实 id，按「挂装标识 → 物件 → 饰面 → 计价材料」组成一条 `editScene`，一次撤销（墙尚无挂装标识时，同一条编辑整表替换 `["plan","wallMountIds"]`，浏览器与服务端都允许该路径，但只能追加：删除或改写已有条目时整条编辑不应用）。服务端发现某条 `addDecor` 结构无效时只把该项标为 `invalid`，清单中显示为无效行，其余照常。与其他操作混用时 `applyOps` 把同批 `new-…` 换成真实 id，含 `addDecor` 的批次任一条失败整批还原。对话上下文提供 `context.decor`（可挂窗帘的窗、各墙朝向的房间、类型与灯光范围）。

## 3. 渲染

- **灯光**：光源池固定大小（桌面 8 点光 + 4 聚光，低端 6 + 2）且始终可见（白天、进场动画中强度为 0），昼夜切换不改变着色器里的光源数，避免重编译。建筑重建与灯具设置在同一次同步里改动时，落地灯、台灯、壁灯的设置照常写入。投影：日间仅太阳；夜间普通视图 1 聚光 + 1 点光，精细预览房间视角最多 2 聚光 + 1 点光，低端 1 聚光。发光材质亮度随 intensity。修复：替换了模型的床头柜不再残留台灯光。
- **时间与夜景**：时间滑杆 5–22 点，黄昏渐变（太阳、天光、窗洞日光淡出，灯具淡入）；「夜景」开关保留为强制夜间。夜间窗洞给一点深蓝，曝光按房间灯光总量在 1.0–2.2 间自适应（仅精细预览）。
- **夜间灯光反弹（示意）**：光源池只有 12 盏灯、没有全局光照，夜里背光面原先只剩月光蓝。每个有灯房间按亮着的灯实际发出的光通量 Φ（点光 4π·I，聚光 2π(1−cos θ)·I，乘黄昏渐变）、房间表面积 A（2×地面 + 周长×层高）和灯色估一份均匀暖色间接光：E = 0.35 × Φ·ρ/(A·(1−ρ))，ρ = 0.45；没分到光源池的灯（门外房间、灯多于池位的房间）再加 0.3·Φ/A 补偿缺失的直射；单个房间上限 1.4。精细预览在着色器里按房间盒子逐像素叠加（固定 12 个房间位，不重编译，受接触阴影衰减），普通视图把镜头所在房间的反弹并进半球光（俯瞰整层取面积加权平均的六成）。无灯房间与窗光保持月光蓝，白天为 0。诊断：`lightingDiagnostics().bounce / bounceFocus / hemi`、`fineDiagnostics().lighting.bounce`。
- **室内漫游不裁四周**：漫游时房间裁切只保留地面与吊顶两个平面（侧面推远、平面数不变），门洞外能看到隔壁房间及其灯光反弹，不再是一片背景色；行走范围仍限制在本房间。
- **窗帘对采光**：纱帘、布帘按开合度降低对应窗洞的补光（窗洞权重乘 `drapeCover`）；日照斑由不透明布帘本身投影遮挡，纱帘不投影。窗帘只挂窗，推拉门（如 125-C 客厅通阳台）暂不能挂。
- **窗外景色**：精细预览房间/漫游视角下，每个外窗后放景色卡片（程序生成或 CC0 天空图，经 `tooling/fetch-materials.mjs`），夜间换夜色；状态条加「窗外景色为示意」，玻璃反射取景色。
- **接触阴影进 Worker**：`js/view3d-voxel.js`（体素化纯函数）+ `js/view3d-fine-worker.js`；过期任务丢弃；`file:` 或无 Worker 时回退到分片主线程。增加 `fine.pending()` 供导出等待。
- **按房间标定**：窗地比、进深决定补光增益；夜间按灯光总量调曝光（光源池重新分配时约 0.35 秒渐变到位，昼夜与画质切换直接到位；录制按合成时钟推进，导出结果一致）；仅显示用途，不进方案。
- **布料光泽**：无贴图的布面也用 sheen 物理材质并压低镜面与环境反射；反射随 AO 与室内环境衰减；太阳高度 22–55°。
- **状态条**：`notes[]`，可同时显示「日照方向按窗洞估算」「窗外景色为示意」「亮度为示意」等。
- **进房构图**（`js/room-framing.js`，纯函数）：进入房间视图（含精细预览）时，站在主采光洞口（对外窗、飘窗、通往有窗阳台的推拉门按宽度加权，借光打折）对面、房门一侧，沿对角线以约 32° 斜看向窗，让窗墙与远侧墙同框；视点沿窗面挪动但不出窗宽；高窗（窗台高于视线高）把视线抬到窗台。没有对外窗时取最长通视对角线。站位避开墙、门扇开合范围和高过眼睛的家具，视线穿过高家具、画面尽头是敞口或门洞（房间裁切后只剩空景）都扣分，正面朝向镜头的房门扣分（走廊两侧的门不算）。房间里存过机位时沿用第一个有效机位（含其镜头视角）。房间视图镜头 56°（竖向），比鸟瞰略广。诊断：`view3d.roomFraming()` 返回 `{roomId, source:'window'|'diagonal'|'saved'|'axis', eye, target}`（户型毫米）。
- **大户型渲染开销**：太阳阴影贴图按需刷新（`invalidate()`、动画、门扇、天花显隐、太阳方位变化时重画；纯镜头移动沿用；2 秒兜底）；非当前楼层的家具按材质合批（原网格移到第 31 层，不绘制、不投影、不拾取，可见性/饰面/模型载入变化后按签名重建；GLB 交错属性逐分量读取，镜像网格翻转三角形绕向；任一桶失败整层回退为逐件绘制）；圆角盒与软包靠垫几何按尺寸共用（`userData.cachedShape`，清场不释放）；画质、环境贴图、投影灯数或贴图到位导致换着色器时，用 `KHR_parallel_shader_compile` 后台编译替身网格并暂留上一帧（最多 5 秒；贴图连续到位时最多合并 200 ms 就开始编译，同一串到位超时后不再续期）；程序生成的挂画画面按最近使用缓存 48 份，移出即释放贴图；接触阴影的新几何分批复制、分批发给 Worker（每批约 4 MB，批间让一帧）。诊断：`view3d.renderDiagnostics()`（绘制调用、三角形、着色器数、贴图数、可见光源数、阴影重画次数、合批统计、是否在后台编译）、`view3d.passiveBatchInspection()`（每层合批的网格、交错属性与镜像件数、反向三角形数），`fineDiagnostics().lighting.ao.collectMs / postMs / uploadMs`。

## 4. 机位、路线与视频

- 漫游视角下「保存机位」；机位面板列出、重命名、删除、跳转；路线由 2–12 个机位组成，可调顺序、速度、停留。
- 路径：100 mm 栅格 A*（墙为障碍、门洞可过、挑空不可），视线拉直后用 Catmull-Rom 平滑并逐点复查；家具为软障碍只提示。穿墙或不可达时路线标红、不可导出。
- 导出：WebCodecs（avc1 High→Main→Baseline→vp09→av01）+ 内置 `vendor/mp4-muxer-5.2.2-*`（MIT）封装 MP4；不支持时退回 MediaRecorder WebM，再退回逐机位 PNG。逐帧确定性渲染：导出期间停止渲染循环，等待模型、贴图、接触阴影就绪；画面左下角烧录「示意 · 日照方向估算」等说明。

## 5. 测试与稳定性

- 修 `mep.connectionPointPlacement` 偶发：离开 3D 后 `#view3d` 在淡出期间仍接收拖放，改为非 3D 时 `pointer-events:none` 并等待真实淡出结束。
- 修 `toolbar.workspaceAnchorsStayInPlace` 偶发：自测等待项目系统就绪（`projects.js` 导出 ready promise）。
- 测试窗口固定尺寸；接触阴影等待按软件渲染放宽；各检查自行准备状态。
- 修弧墙房间墙面饰面漏段（<100 mm 墙段被丢弃），补弧墙左右侧浏览器测试。
- 大户型性能：125-C 2×2 拼接生成器（可两层），单独 `?suite=perf`。另记纯镜头移动的帧时间（`orbitFrameMedianMs`）、打开精细预览这一下的主线程最长停顿（`fineToggleMaxStallMs`）与绘制统计。
- 进房构图：`tests/room-framing.mjs`（单元）与 `?suite=framing`（125-C 各房间看向主窗、不对门，无窗房间走对角线，存过机位时沿用）。

## 6. 不在本版

开放模型库（3403 件）的挂墙、灯光元数据批量标注；跨楼层路线；实时光追或 bloom 后期；真实朝向（方案无指北针，日照仍为估算）。
