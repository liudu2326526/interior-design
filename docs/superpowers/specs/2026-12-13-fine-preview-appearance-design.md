# 精细预览与方案材质（第一版 + 可选择试搭）设计

依据 `.visual-ref/ThreeJS改造建议.md`（Codex 提案，未入库）。保留现有 Three.js r160 与平面编辑器，不引入 Blender、不新增 Three.js 附加库。

**验收主流程**：打开 125-C → 进入客厅 → 打开「精细预览」→ 只改沙发布料 → 移动茶几并撤销 → 保存重开 → 同机位截图。全程方案数据只在用户确认的编辑处变化，切换画质零变动。

## 1. 用户能做什么

| 用户 | 步骤 | 能否检查、能否继续 |
| --- | --- | --- |
| 普通用户 | 3D 工具栏点「精细预览」，看到窗边明暗、接触阴影和真实比例的纹理 | 切换前后相机、家具、尺寸不变；状态条写明“只改变显示，不改动方案” |
| 普通用户 | 选中沙发 →「材质」里选布料和颜色 | 立即在 3D 看到；一次撤销；同款其他家具不变 |
| 普通用户 | 选中房间 → 选地面贴图、墙面饰面 | 地面贴图同步计价材料，预算跟着变；墙面按朝向本房间的一侧应用 |
| 普通用户 | 对 AI 说“客厅暖一点，保留沙发尺寸” | AI 回复列出逐项改动（原值 → 新值、对象、价格或待询价），可勾选、先预览、再一次应用，可撤销 |
| 设计师 | 精确指定每件家具的部位用料、墙面每一侧的饰面 | 数据存于方案，随保存、导出、方案复制、楼层切换保留 |

## 2. 数据：`state.appearance`（每层楼一份，可选）

放在 `state` 而非 `plan`：`sanitizePlan` 与 `normalizeFurn` 是白名单，会丢字段；`state` 已随撤销快照、保存、方案复制、楼层与导出流转。

```js
state.appearance = {
  version: 1,
  roomFloors:     { [roomId]: Finish },                       // roomId ∈ plan.rooms[].id
  furnitureSlots: { [furnitureId]: { [slot]: Finish } },      // furnitureId ∈ state.furniture[].id，slot ∈ slotsFor(type)
  wallFaces:      { [wallMountId]: { left?: Finish, right?: Finish } } // wallMountId ∈ values(plan.wallMountIds)
}
Finish = {
  assetId: string,        // /^[a-z0-9][a-z0-9-]{0,63}$/，引用材质目录 App.appearanceCatalog
  tint?: '#rrggbb',       // 小写 6 位；缺省用目录 swatch
  rotationDeg?: 0|90|180|270, // 纹理方向，缺省 0（地面常用 90）
  scale?: number          // 0.25–4，纹理尺度倍数，缺省 1
}
```

- **墙面两侧**：以 `App.placement.wallSide(wallId,x,y)` 的符号为准。`right` ⇔ `+1`，`left` ⇔ `-1`（在平面图中顺着墙的方向看，右手侧为 right）。弧墙被反向描述时两侧互换。
- **空块**：没有任何绑定时删除 `state.appearance`，老档字节不变。
- **贴图二进制、缓存、预览状态不进方案 JSON**。
- **不改** `plan.materials`（仍是 `{name,price,sw}` 计价表）和 `state.rooms[id].mat`（预算键）。地面贴图带 `floorMat` 时与预算键保持一致：`store.commit` 调用 `alignFloors`，只改贴图则同步预算键，只改预算键（面板、AI `setRoom`、`editScene`）则移除不符的旧贴图。
- **失效绑定**：`normalize` 丢弃已不存在的房间、家具、墙标识或非法部位；未知 `assetId` 宽松读取时保留（向前兼容，渲染回退为 tint 或中性色），严格校验（编辑）时拒绝。

### 部位 `slotsFor(type)`（静态，按家具类型）

| 类型 | 部位 |
| --- | --- |
| sofa, armchair, cornersofa | upholstery 布面, frame 框架, legs 腿脚, pillows 抱枕 |
| bed | bedding 床品, frame 床架 |
| crib | frame |
| chair, barstool, officechair | upholstery, frame |
| beanbag, baycushion | upholstery |
| coffeetable, table, roundtable, sidetable, desk | top 台面, legs |
| island | top, body 柜体 |
| nightstand, wardrobe, cabinet, shoecab, dresser, tvstand, bookshelf, vanity | body |
| rug | body（地毯面） |
| 其他（电器、洁具等） | 无 |

部位可用的目录表面：upholstery / pillows / bedding → `fabric`、`leather`；frame / legs / body → `wood`、`paint`、`metal`；top → `stone`、`wood`、`paint`；rug.body → `fabric`、`carpet`。

### 读写路径

- 新模块 `js/appearance-model.js`：`globalThis.InteriorAppearanceModel`，浏览器同时挂 `App.appearanceModel`。纯函数，Node 可测。顶层 `<script>`，在 `store.js` 之前加载。
  - `SLOTS`、`slotsFor(type)`、`slotLabel(slot)`、`sidesFor()`
  - `normalize(raw, ctx)` 宽松；`validate(raw, ctx, catalog)` 严格，抛中文错误；`ctx = {roomIds, furniture:[{id,type}], wallMountIds}`；保证 `normalize(validate(x)) ≡ validate(x)`
  - `finishKey(f)`、`sameFinish(a,b)`、`cleanFinish(f)`
  - `setFurnitureSlot(state, fid, slot, finish|null)`、`setRoomFloor(state, roomId, finish|null)`、`setWallFace(state, mountId, side, finish|null)`：就地修改 `state`，清掉空容器
  - `copyFurniture(state, fromId, toId)`（复制家具时）、`flipWallFaces(appearance, mountId)`
  - `effective(base, preview)`：`preview` 结构同 `appearance`，值为 `null` 表示“预览中移除”
  - `diffItems(before, after)` → `[{kind:'roomFloor'|'furnitureSlot'|'wallFace', target, slot?, side?, before, after, path}]`；`toSceneChanges(items)` → 一组 `editScene` changes
- `js/store.js` `fixState`：家具与房间就绪后 `normalize`。`defaultState` 不加字段。
- `js/io.js`：`sceneFields.state` 加 `appearance`；`prepareSceneEdit` 遇到 `['state','appearance',…]` 路径时预置 `appearance` 及中间容器（`furnitureSlots[fid]`、`wallFaces[id]`），最后用 `validate` 严格校验并要求 `sceneDataRetained`；弧墙反向时调用 `flipWallFaces`；`validateProjectSnapshot` 把 `appearance` 视为对象字段；`applyPlan` 的 `freshState` 删除 `appearance`。
- `lib/codex/plan.mjs` `SCENE_FIELDS.state` 加 `appearance`，与浏览器一致（`tests/plan-roundtrip.mjs` 校验）。
- `js/interact.js` 复制家具时复制部位材质。
- `docs/contract.md`、`prompts/patch.md` 记录新字段与路径。

## 3. 材质目录 `js/appearance-catalog.js`

`globalThis.InteriorAppearanceCatalog`，浏览器同时挂 `App.appearanceCatalog`。顶层 `<script>`，在 `appearance-model.js` 之前。

```js
{
  id: 'rough-linen', name: '粗纺亚麻', en: 'Rough linen',
  kind: 'fabric',                 // fabric | leather | wood | stone | metal | paint | plaster | floor-wood | floor-tile | floor-stone | carpet
  surfaces: ['upholstery','pillows','bedding'], // 可用部位；'floor' 'wall' 用于房间
  swatch: '#cfc4b4',              // 代表色（无贴图时、设计模式下使用）
  tints: ['#e9e1d4','#cfc4b4','#9aa58f','#8b9bb0','#a2735a'], // 推荐颜色，第一项为默认
  tintable: true,                 // false：木纹、石材等保留原色，tint 仅轻微影响
  maps: { color:'assets/materials/rough-linen/color.jpg', normal:'…/normal.jpg', rough:'…/rough.jpg' }, // 可缺省 → 纯色饰面
  sizeMm: [600, 600],             // 一张贴图对应的真实尺寸
  roughness: 0.9, metalness: 0, normalScale: 0.5,
  floorMat: 'wood',               // 仅地面：对应 plan.materials 计价键
  price: null,                    // 无可靠价格时为 null → 界面显示“待询价”
  source: { title, url:'https://polyhaven.com/a/rough_linen', author, license:'CC0-1.0' }
}
```

- API：`list({surface, kind})`、`get(id)`、`forSurface(surface)`、`defaultFine({surface, color, floorKind})`（精细预览在用户未指定时自动使用的饰面，返回 Finish 或 null）、`url(path)`（加 `?v=` 版本）。
- 贴图：Poly Haven CC0 1k JPEG，`assets/materials/<id>/{color,normal,rough}.jpg`；底色 sRGB，法线（OpenGL 方向）与粗糙度为非颜色数据。来源、作者、许可写入目录与 `assets/materials/README.md`。下载脚本 `tooling/fetch-materials.mjs` 可复现。
- 公开网关 `lib/studio-static-assets.mjs` 增加 `assets/materials/<id>/<map>.jpg` 规则并在 `tests/studio-static-assets.mjs` 覆盖。
- 纯色饰面（哑光烤漆、乳胶漆、黑色金属、拉丝不锈钢）不需要贴图。

## 4. 3D 渲染

### 4.1 外观应用（两种模式都生效）

- `view3d-models.js` 给程序家具网格打 `mesh.userData.slot`（按上表部位）。
- `view3d.js` 新增 `applyAppearance()`：在 `sync()` 中家具或建筑重建后、`applyLight` 前运行，并有独立签名 `[planRev, effectiveAppearance, opt.fine]`，外观变化不触发整栋重建。GLB 加载完成（`useSceneModel` 的 done、pending 循环）后对该家具根节点再应用一次。被动楼层同样处理。
- 解析顺序：显式 Finish（`App.appearanceModel.effective(state.appearance, App.store.ui.appearancePreview)`）→ 精细预览下 `catalog.defaultFine(...)` 自动饰面（仅程序模型、墙面和木地板、地毯地面；瓷砖、石材地面保留按计价规格绘制砖缝的程序纹理；不改 GLB 自带贴图）→ 原材质。
- 可调色的灰度贴图在加载时把亮度重新居中到浅灰（保留纹理对比），tint 只做缩放，浅色布料不会被乘爆；粗糙度按 `roughness / roughAverage` 缩放贴图；布料与地毯用带 sheen 的物理材质。
- 设计模式：显式 Finish 用纯色（tint 或 swatch）+ 目录粗糙度，不加载贴图；地面仍用对应 `floorMat` 的程序纹理。
- 精细预览：加载 color/normal/rough 贴图；按毫米尺寸铺贴。程序家具、墙体的 Box UV 不是米制，应用贴图时为该网格生成**物体局部米制盒投影 UV**（考虑世界缩放），几何体按需克隆并缓存；地面已是米制 UV，`texture.rotation` 处理方向。
- **绝不就地修改共享材质**（`mat()` 缓存、GLB 模板材质）。按 `finishKey + 模式 + 用途` 缓存新材质，换绑定只替换 `mesh.material` 引用；保存原材质以便恢复；同步时回收不再使用的材质与贴图。替换后重新 `watchXray`。
- GLB 部位按网格名或材质名启发式匹配（如 `/fabric|cloth|cushion|pillow|seat|textile|leather/i` → upholstery），无法匹配的部位在诊断中标为未识别，面板据此提示。
- 诊断 `App.view3d.appearanceDiagnostics()` → `{applied:[{target, slot, assetId, mode, materialId}], unmatched:[…], textures:{loading, ready, failed}}`。

### 4.2 精细预览（只改显示）

- 状态在 `opt.fine`（不进 `state`、不进撤销）；API `setFinePreview(on)`、`finePreview()`、`fineDiagnostics()`；工具栏按钮 `#finePreview`（`aria-pressed`）。
- 新 ES 模块 `js/view3d-fine.js`，首次开启时由 `view3d.js` 动态导入，避免 2D 首屏加载。
- **光照**（`applyLight` 之后统一调用 `applyQuality()`，`sync` 重跑 `applyLight` 也不会冲掉精细预览）：
  - 曝光、半球光平衡、`scene.environment`、背景天空渐变由精细预览管理。
  - 太阳高度与摆动由 `opt.hour` 决定。方案没有朝向数据，房间视角下太阳从该房间主要外窗洞射入（随时间左右摆动），状态条注明“日照方向按窗洞估算”；离开房间即恢复按时间的方向。阴影相机在房间视角下收紧到当前房间，鸟瞰下覆盖建筑。
  - **窗洞补光**：从当前房间（或鸟瞰时相机附近）真实窗洞、阳台门的玻璃网格取位置和朝内法线，最多 4 个入光口，通过着色器补到 `indirectDiffuse`，距离与朝向衰减；外窗强于内门洞。
  - **接触阴影/环境遮挡**：体素遮挡（三角面体素化 → `Data3DTexture` → 沿法线多尺度锥形采样，见原型 `volume.js`），作用域为当前房间加边距（房间视角，约 40 格/米）或整栋（鸟瞰，总体素 ≤ 8M）。WebGL1 或纹理尺寸不足时跳过，回落为普通阴影。拖动家具时暂停遮挡、松手后防抖重建，过期任务丢弃。着色器通过 `onBeforeCompile` 注入，`customProgramCacheKey` 区分；只对不透明标准材质生效；作用域外遮挡项为 1。
  - 走廊辅助线等 walk-only 线条在精细预览中隐藏。
  - **第二版补充**（见 `2026-12-14-decor-lighting-camera-design.md` §3）：体素化移到 module worker（`js/view3d-fine-worker.js`，纯函数在 `js/view3d-voxel.js`，主线程回退共用同一实现）；墙体等静态层缓存，拖动家具时只上传静态层、松手后只重画家具层；`fineDiagnostics().pending` 供导出等待，`lighting.ao.engine/worker/fallback/staticHit/mainMs` 供诊断。窗洞补光按房间窗地比与进深标定（`lighting.calibration`，参考 125-C 客厅，仅显示）。布面一律用低镜面（`specularIntensity .3`）+ 绒光的物理材质，环境反射随室内环境光与接触阴影衰减；房间视角太阳高度 22–55°。窗外景色卡片（`js/view3d-scenery.js`，程序生成，昼夜两版）只在房间/漫游视角出现，状态条注明「窗外景色为示意」；状态条说明为 `notes[]`，可多条并列。
- **软包**：精细预览下沙发、扶手椅、转角沙发的坐垫、靠垫、抱枕和床的枕头使用圆角鼓起几何（焊接法线），尺寸包络与设计模式相同；家具签名含 `opt.fine`。
- **按需绘制**（两种模式）：相机、动画、门扇、漫游、拖动、`invalidate()` 触发绘制；静止时至少每 500 ms 补画一次作为安全网。`shotURL` 强制绘制。

## 5. 界面

- 3D 工具栏 `#toolbarCommands` 中 `#walkTools` 之后新增 `<div class="grp only3d" id="previewQuality"><button class="btn chip" id="finePreview" aria-pressed="false">精细预览</button></div>`，提示“只改变光影和贴图显示，不改动方案数据”。开启时 3D 左下角状态条：贴图加载进度、遮挡计算中、不支持时的回落说明。
- 家具属性面板在第一节之后新增 `<section id="fAppearance">`「材质」：每个部位一行，饰面卡片（`.mats/.mat`，按部位可用表面过滤）+ 推荐颜色 + 自定义颜色 + 「恢复默认」。价格为 `null` 时写“待询价”。GLB 部位未识别时提示“此模型未识别该部位，换料可能不生效”。设计模式下提示“打开「精细预览」查看纹理”。提交走 `App.store.mutate`，一次撤销。
- 房间面板「地面材料」下新增「地面贴图」（地面饰面 + 铺贴方向 0°/90°），选择时同步 `rooms[id].mat`；新增「墙面饰面」：对围合本房间的每段墙朝向本房间的一侧应用，缺 `wallMountIds` 时在同一次编辑中创建。
- **AI 试搭**：`assistant.js` 中，若回复的 `editScene` 全部位于 `state.appearance`（可附带 `state.rooms.*.mat`），显示逐项清单（对象、部位、原值 → 新值、价格或待询价），默认全选；勾选变化实时写入 `ui.appearancePreview` 预览（不进撤销）；「应用所选」做过期检查后以一条 `editScene` 应用，一次撤销；「取消」清除预览。聊天上下文附带目录摘要和每件家具可用部位。

## 6. 测试

- Node：`tests/appearance-model.mjs`（加入 `tests/run.mjs` 的 `unitCases`）；`tests/plan-roundtrip.mjs` 覆盖服务端接受 `state.appearance` 路径；`tests/studio-static-assets.mjs` 覆盖贴图路径。
- 浏览器：`tests/fine-preview-browser.js`（`finePreview.*`），按验收主流程，断言 `projectJSON` 与 `viewInfo` 在切换画质前后一致、同款家具隔离、撤销与重开后外观正确、AI 试搭部分应用。SwiftShader 下降低遮挡分辨率，只断言诊断与数据，不断言帧率。

## 7. 不在本版

机位路线与 MP4 导出、大平层与多设备性能复测、新增装饰物几何（窗帘、挂画、灯具造型）、窗外实景。（第二版已交付程序生成的窗外示意景色，仍非实景。）
