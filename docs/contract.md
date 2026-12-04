# 接口契约（所有子任务共同遵守）

在仓库根目录运行服务。项目使用原生 JS 和由 CDN 加载的 Three.js r160，不引入构建工具、框架或 TypeScript。服务使用 Node 20+，`package.json` 为 `"type":"module"`。

## 运行

```bash
node server.mjs        # 127.0.0.1:4173（PORT 可覆盖），静态服务 + /api + /files
```

通过 `file://` 打开页面时可使用本地 2D 和 3D 编辑功能。对话、效果图和图纸识别依赖服务，读取默认方案失败时使用内置空户型。

## 目录

```
index.html          页面样式、DOM、Three.js importmap 与脚本入口
js/                 2D/3D 编辑器、界面交互、项目和 AI 接口的原生 JS 脚本
server.mjs          HTTP/SSE 桥接、静态服务、文件落盘
lib/codex/*         从 baocut 移植的精简 codex app-server 客户端
data/empty-plan.json  默认空户型
prompts/patch.md    对话改方案的提示词与输出契约
prompts/render.md   效果图生成提示词
prompts/plan-import.md  图纸解析提示词
prompts/plan-verify.md  图纸复核提示词
prompts/ceiling-import.md  天花识别提示词
docs/contract.md    本文件
projects/           运行期效果图（本机为 renders/，公网为 public-ai/remote-owner/）
workdir/            直接调用图纸识别接口时使用的工作目录
deploy/             公网网关、转发和服务配置
```

后台图纸任务单独存放在 `STUDIO_IMPORT_JOBS_DIR` 下，见 §5 的后台图纸识别接口。

## 1. 方案 Plan

```ts
type Point = [x:number, y:number]
type Rect = [x0:number, y0:number, x1:number, y1:number]
type ArcBand = { from:Point, to:Point, sweep:number, thickness:number }
type WallKind = 'e' | 'b' | 'n' | 'low'
type RoomType = 'living' | 'dining' | 'bedroom' | 'kitchen' | 'bathroom' | 'balcony' |
                'hallway' | 'storage' | 'study' | 'terrace' | 'other'

type ElevationSource = "drawing" | "ai" | "user"
type WindowLevels = {sill:number, head:number, sillSource:ElevationSource, headSource:ElevationSource}
type WindowHeight = WindowLevels & {origin:WindowLevels}

type Plan = {
  version: 1,
  name: string,
  bounds: { x:number, y:number, w:number, h:number },
  walls: ([...Rect, kind:WallKind, height?:number] | (ArcBand & {kind:WallKind, height?:number}))[],
  wins: (Rect | ArcBand)[],
  windowHeights?: Record<string, WindowHeight>,   // win0 等当前窗索引
  openingModels?: Record<string, { modelId:string, cut?:true }>, // win0、door0、slide0 等当前洞口索引
  wallMountIds?: Record<string, string>,          // 当前墙编号到持久挂装 ID
  doors: { name:string, rect:Rect, h:Point, c:Point, o:Point, len:number, entry?:boolean, head?:number }[],
  slides: { rect:Rect, v:boolean, head?:number }[],
  rooms: { id:string, name:string, poly:Point[], arcs?:{edge:number,sweep:number}[], mat:string, at?:Point, counted?:boolean,
           outdoor?:true, bay?:{roomId?:string,openingEdges?:number[],sillHeight?:number},
           type?:RoomType, typeSource?:'user' }[],
  materials: Record<string, { name:string, price:number, sw:string }>
}
```

- 单位 mm，2D 的 y 轴向下；3D 用现有 `wx()/wz()` 转换。
- 直墙和直窗的矩形坐标已包含厚度。圆弧墙窗的 `from`、`to` 为中心线起止点，`thickness` 为总厚度（小于直径）。`sweep` 为有符号角度，顺时针为正，逆时针为负，绝对值为 0.5–180 度。同一墙体的编号始终使用其在 `walls` 中的下标。
- 墙体可单独指定 `height`（mm）。省略时，矮墙默认 1000 mm，其他墙默认 2800 mm。剖切视图按显示高度裁切。
- `rooms[].arcs` 中的 `edge` 从零开始，指 `poly[i]` 与 `poly[(i+1)%poly.length]` 之间的边，`sweep` 与墙窗的角度规则相同。每条边至多一个弧段，折线和圆弧端点只记一次。面积包含圆弧边围出的面积。
- `at` 是房间标签位置。`counted:false` 表示不计入套内使用面积，独立于区域类型。室外露台和花园用 `outdoor:true`，在地平面显示。图面确认的飘窗台用 `bay`，其中 `roomId` 关联室内房间，`openingEdges` 指向飘窗轮廓上朝向室内的开口边，`sillHeight` 为已知窗台高度（mm）。
- 本层完成地面为标高零点，长度单位 mm。窗高记录含 `sill`、`head`、`sillSource`、`headSource` 及一份保存原值和来源的 `origin`。来源为 `drawing`、`ai` 或 `user`。玻璃与飘窗台面相接时，玻璃下沿取 `bay.sillHeight`；台面的 `sillSource` 和 `origin` 支持恢复初值。平面标定保留垂直尺寸。
- 新增门窗洞口用 `openingModels[id].cut: true` 标记。洞口横跨直线非承重墙的厚度，平面、三维和 CAD 导出按洞口生成墙面，`walls` 中仍保存原墙段及编号。替换已有门窗款式只记录 `modelId`。双扇平开门的款式记在下标较小的门扇上。`head` 是门洞顶离地高度，单位 mm。
- 编辑器由 `PLAN` 驱动，`WALLS/WINS/DOORS/SLIDES/ROOMS/MATS` 随方案加载同步更新，供渲染和查找使用。
- 125-C 户型作为示例方案保存在 `data/125c-plan.json`。默认加载 `data/empty-plan.json`。

## 2. 会话状态 State

沿用现有结构并扩展：

```ts
type State = {
  furniture: (ImportedFurniture & { id: string, ceiling?: CeilingMount })[],
  rooms: Record<roomId, { name, mat }>,
  demolished: string[],        // 'w'+index
  measures: any[],
  dimensionMarks?: {id: string, axis: 'x' | 'y', a: DimensionAnchor, b: DimensionAnchor, original?: number}[],
  ceiling?: {version: 1, baseHeight: number, rooms: Record<roomId, CeilingRoom>},
  ceilingMeta?: DrawingCeilingMeta,
  mep?: MepState,
  walk?: {recent: WalkPose[], views: {id: string, name: string, pose: WalkPose,
    scene?: {hour: number, night: boolean, furn: boolean}}[]},
  renders?: RenderRecord[]
}

type DimensionAnchor = {kind: 'wall' | 'room', id: string, edge: number, t: number}
type WalkPose = {x: number, y: number, height: number, yaw: number, pitch: number, roomId: string | null}
type CeilingMount = {roomId?:string, zoneId?:string, hang?:number, kelvin?:number, intensity?:number, tilt?:number}
type CeilingRoom = {
  baseHeight?: number,
  color?: string,
  finish?: string,
  zones: {id:string, name:string, poly:Point[], arcs?:{edge:number,sweep:number}[],
          holes?:Point[][], drop:number, color:string, finish?:string,
          preset?:{type:'perimeter'|'island', width:number}}[],
  edges: {id:string, zoneId?:string, hole?:number, edge:number, type:'cove'|'trim',
          width:number, depth:number, color:string}[],
}
```

`dimensionMarks` 使用墙面或房间边的几何引用，`t` 为边上的位置比例。显示值由当前几何沿 `axis` 计算。可选的 `original` 是人工记录的原图读数，单位 mm。旧项目缺少此字段时按空列表读取。

`ceiling` 存储顶面分区、收边和房间原顶。每个房间可覆盖默认净高（2800 mm），并设置原顶颜色与饰面名称。区域完成面为原顶净高减去 `drop`，收边通过 `zoneId`、可选的 `hole` 和 `edge` 定位。高度与家具尺寸沿用毫米。

顶装灯具与设备存入 `furniture`，通过 `ceiling.zoneId` 指定顶面，省略时由坐标确定完成面。已确认顶装用途的开源灯具使用相同的安装规则，`bodyHeight` 是模型自身高度，`ceiling.hang` 是安装面到模型顶端的额外吊长。旧方案中以普通家具放置的同款灯具可从属性面板按当前位置重新安装。载入旧项目时，旧天花记录的 `fixtures` 升级为家具并保留安装参数。图纸识别、预览和天花对话仍使用按房间汇总的 `fixtures` 投影，应用时更新对应家具。

可独立摆放的开源模型沿用家具的尺寸、坐标和安装数据。适合矩形洞口的平开门、对开门、推拉门和窗通过「墙面设计」绑定原生门窗洞口。两处的 `modelId` 均引用工作台内置的 GLB 索引，3D 按需加载，加载失败时显示工作台的默认造型。已摆放的旧模型保留在原方案中。

台面摆放使用同一份家具 `placement` 数据。家具库标记可叠放物件及有可用顶面的桌柜。放置时检查底面、台面形状和已有物件，内置电视使用底座的占地，开源模型使用实际模型的平面外包尺寸。成功后拾取点和角度存为相对台面的值，台面移动、旋转或调整高度时随之更新。飘窗台使用所属区域和窗台标高，内嵌设备与门窗、墙挂、顶装按各自的位置规则编辑。

`walk` 随当前方案保存。`recent` 在退出漫游时记录各漫游范围最近的相机位置和方向，`views` 用于兼容已有项目数据。`x`、`y` 沿用户型毫米坐标，`height` 用米，`yaw`、`pitch` 用弧度。编辑撤销保留漫游记录。漫游截图用作当前方案会话的效果图参考。

`mep` 保存当前方案的水电设置、点位、回路、物理管段、连接节点和现场待确认项。旧方案缺字段时补空结构。墙挂点位引用 `Plan.wallMountIds` 的持久 ID，沿墙距离、安装侧和 `placement.centerHeight` 决定其位置。已关联的顶装灯具从 `furniture` 解析位置。管段的 `nodes[]` 使用毫米和本层完成面标高，`conductors[]` 记录实体线管中承载的导线。分系统筛选与透视是临时视图状态。字段定义见[水电设计规格](superpowers/specs/2026-12-02-mep-construction-design.md)。

### 2.1 项目存储与完整项目 JSON

每个项目在浏览器 IndexedDB 中保存一份项目底稿和多套方案。确认识别结果时，识别的户型和家具成为项目底稿，同时创建方案一。从底稿新建会复制底稿，从当前方案新建会复制当前设计并单独建立效果图历史。项目名、方案名和 `Plan.name` 各自保存。切换活动方案按项目 ID 和方案 ID 定位，编辑撤销历史在当前会话内按方案保留。

```ts
type FloorOpening = {id: string, name: string, poly: Point[]}
type BuildingFloor = {
  id: string, name: string,
  elevation: number, elevationSource: 'drawing' | 'estimated' | 'user',
  plan: Plan, state: Partial<State>, voids: FloorOpening[]
}
type StairConnection = {
  id: string, fromFloorId: string, toFloorId: string,
  width: number, path: [x: number, y: number, z: number][]
}
type Building = {version: 1, activeFloorId: string, floors: BuildingFloor[], stairs: StairConnection[]}
type SceneSnapshot = {version: 2, plan: Plan, state: Partial<State>, building?: Building}
type ProjectFile = {
  version: 3,
  name: string,
  baseline: SceneSnapshot,
  baselineSource: 'recognized' | 'saved' | 'blank',
  schemes: {
    id: string, name: string, snapshot: SceneSnapshot,
    origin: 'initial' | 'legacy' | 'baseline' | 'copy' | 'review',
    copiedFrom?: string, createdAt: number, updatedAt: number
  }[],
  activeSchemeId: string,
  nextSchemeNumber: number
}
```

完整导出保留底稿和所有方案的漫游机位及效果图记录。设计 JSON、PNG 和 DWG 都导出当前方案。单方案 v2 文件和更早的纯家具文件仍可导入，打开时创建方案一。旧浏览器项目的已存设计迁入方案一。可读到识别任务时用识别结果补齐底稿，其余旧项目用迁移时的存档作底稿。

复式的每个楼层沿用 Plan V1 和独立的 State。全部楼层采用同一 XY 坐标，单位为毫米，楼层 `elevation` 对应完成面相对于项目零点的高度。楼梯路径自下而上，每个坐标的 `z` 为同一项目标高。楼板开口记录在实际有洞口的楼层，上层「客厅上空」会同时挖空所在楼板和下一层对应区域的天花。无法从图纸确认的完成面标高标记为 `estimated`。

存档和完整项目备份在每套方案内保留全部楼层、当前楼层、楼板开口和楼梯。切换楼层时先保存当前层，保留各层家具、标注和漫游记录。顶层 `plan` 和 `state` 反映当前层，用于已有的单层工具和导出格式。图纸任务识别到复式后以一份 `building` 返回。识别资料不足时会返回待补充的楼层证据。

3D 的整栋或单层展示只影响当前会话的可见范围。使用楼层菜单可以切换当前编辑楼层。在漫游中暂时显示整栋，退出后恢复之前选择的展示范围。复式方案的平面对比使用两侧共用的楼层选择。

`interior-plan-v1`、`interior-state-v1` 和 `interior-renders-v1` 保存最近活动场景的浏览器缓存，`interior-active-project-v1` 记录缓存所属的项目和方案。

设计 JSON 保存当前方案的户型、家具、尺寸标注和天花。复式设计 JSON 额外包含 `building`。完整项目 JSON 使用上述 v3 结构，单层的漫游和效果图记录位于 `snapshot.state`，复式的对应记录按楼层保存在 `snapshot.building.floors[].state`。

## 3. 页面运行时 API（`window.Studio`）

编辑器通过以下运行时接口操作方案：

```js
window.Studio = {
  getPlan(),                 // 深拷贝
  getState(),                // 深拷贝
  getBuilding(),             // 深拷贝复式所有楼层，单层项目返回 null
  selectFloor(id),            // 切换当前复式楼层，返回是否成功
  applyPlan(plan, opts),      // 校验 + 替换 PLAN，重建 2D/3D，默认入撤销栈
  applyOps(ops),             // 见下；整体作为一个撤销步骤；返回 { applied, skipped, errors }
  prepareCeilingEdit(changes), // 校验天花修改并返回预览数据
  getSelection(),            // { kind:'furn'|'room'|'wall'|null, id }
  select(sel),               // 更新画布选中项及属性面板
  flyToRoom(id),
  renderAll(),               // 2D 重绘 + 3D sync
  sync(),                    // 仅 3D
  toast(msg),
  is3D(),                    // 当前是否 3D 模式
  shot(opts)                 // 返回 dataURL；opts: { scale=1, clean=false } clean 隐藏标签/测量/选中框
                             // 实现恒为 async（Promise<dataURL|null>），调用方 await；2D 快照超大面积会自动降倍率
}
```

`applyOps` 在 2D 坐标里操作；`dx/dy` 与家具坐标同向（mm）。

编辑器还提供 `undo()`、`redo()` 和 `projectJSON()` 便捷方法。`projectJSON()` 返回内存中当前方案的 v2 快照，效果图记录位于 `state.renders`。

## 4. 对话补丁协议

codex 的最终回答必须是**一个 JSON 对象**（允许包在 ```json 围栏里）：

```json
{
  "reply": "已把沙发左移 20cm，并换成橡木地板。",
  "ops": [
    { "op": "moveFurniture", "id": "f12", "dx": -200, "dy": 0 },
    { "op": "rotateFurniture", "id": "f12", "rot": 90 },
    { "op": "resizeFurniture", "id": "f13", "w": 1600, "d": 500 },
    { "op": "addFurniture", "type": "wardrobe", "name": "衣柜", "cx": 4200, "cy": 300, "w": 2000, "d": 600, "rot": 0, "color": "#efe6d8" },
    { "op": "deleteFurniture", "id": "f14" },
    { "op": "setRoom", "room": "living", "name": "客厅", "mat": "wood" },
    { "op": "demolishWall", "id": "w17" },
    { "op": "restoreWall", "id": "w17" },
    { "op": "setPlan", "plan": { ...完整 Plan... } }
  ],
  "focus": { "room": "living", "furn": ["f12"] }
}
```

局部和联动编辑用一条 `editScene`。例如把一段现有矮墙升为全高：

```json
{"reply":"已改为全高实墙。","ops":[{"op":"editScene","changes":[{"action":"replace","path":["plan","walls",12,4],"value":"n"}]}]}
```

- `action` 是 `add`、`replace` 或 `remove`。新增和替换带 `value`，路径里的数字代表从零起算的数组索引，末尾的 `"-"` 表示追加。
- `plan` 支持名称、范围、墙体、门窗、推拉门、房间和材质。`state` 支持家具和构件（含 `parts`）、房间覆盖、拆墙记录、测量线、`ceiling` 和 `mep`。纯天花改动及包含水电的助手改动在页面预览后由用户确认应用。户型和水电的联动变更通过同一条 `editScene` 提交。
- `placeFurniture` 将已有家具设为自由放置（`mode:"free", baseElevation`）、放在柜面（`mode:"surface",hostId`）、放在飘窗台（再加 `surface:"bay"`）或挂墙（`mode:"wall",hostId:"w0",centerHeight`）。可用同批 `addFurniture` 的唯一 ID 引用新电视。带挂装的批次作为一步提交和撤销，安装目标失效时整批还原。
- 同一条 `editScene` 的变更按顺序对临时副本执行，整体校验后写入并可一次撤销。对话等待期间若方案又被编辑，此前生成的索引补丁会被拦截。

规则：
- `ops` 为空数组表示纯问答，不做改动。
- 位置参数是绝对 mm；`rot` 为绝对角度（0/90/180/270 为主）。
- 不确定时先问，不猜；一次只给与用户意图相关的 ops。
- `focus` 用于高亮/飞行，可省略。

## 5. HTTP API

本机服务和公网网关均监听 `127.0.0.1`。公网使用网关提供的已认证入口，路径随部署前缀调整。

### `GET /api/health`

本机返回 `ok`、`projectRoot` 和 `codex`。`codex` 包含 `found`、`installed`、`loggedIn`、`compatible`、`version`、`minVersion`、`path`、`account`、`models`，必要时附上 `detail`。可用 `?force=1` 重新探测。公网认证后只返回 `{ "ok": true, "codex": { "found": true } }` 这种精简结构，`found` 反映服务的实际可用状态。

### `POST /api/chat` → `text/event-stream`

请求：

```json
{ "sessionId": "optional-stable-id",
  "message": "把客厅沙发移到窗边",
  "context": { "mode": "2d"|"3d", "task": "create-furniture", "selection": {...}|null,
               "plan": { ... 当前完整 Plan ... }, "state": { ... 完整场景状态，不含效果图 ... },
               "view": { "camera": {...}|null, "room": "living"|null } },
  "images": [ { "mime": "image/png", "role": "scene", "data": "<base64，不含 data: 前缀>" } ],
  "attachments": [ { "name": "方案参考.pdf", "mime": "application/pdf", "data": "<base64，不含 data: 前缀>" } ] }
```

用户上传的文件通过 `attachments` 发送，支持 PNG、JPEG、WebP、PDF、ASCII DXF、DWG 和 UTF-8 的 TXT、Markdown、JSON、CSV。每条消息最多 6 个文件，单个文件最多 8 MiB，合计最多 20 MiB。文本附件最多 128 KiB，分析时每个文件提供前 6000 个字符。PDF 提供首页预览和可读取的嵌入文字，文字最多 6000 个字符。CAD 提供有界的原生几何样本。Linux 的 PDF 预览和文字读取分别使用服务路径中的 `pdftoppm` 和 `pdftotext`，DWG 几何读取使用 LibreDWG 的 `dwgread`。

有用户附件时可省略 `message`。助手根据消息和附件内容判断用途，只有附件的请求不会修改当前方案。`context.task: "create-furniture"` 和 `images[].role: "furniture-reference"` 仍支持旧版家具流程。省略 `images[].role` 时按场景截图处理。

SSE 事件（`data: <json>\n\n`）：

```
{"type":"status","text":"..."}      // 可多次，显示进度
{"type":"delta","text":"..."}       // 可多次，正文增量（可选实现）
{"type":"result","result":{"reply":"...","ops":[...],"focus":{...},"furniture":[...]}}
{"type":"error","message":"..."}
{"type":"done"}
```

服务端将上下文和 `prompts/patch.md` 交给内存中的 Codex 会话，并从最终回复解析 JSON。同一个 `sessionId` 在会话存活期间可以继续追问。附件原件在处理前归档到 `STUDIO_UPLOAD_ARCHIVE_DIR/chat/`，工作副本在请求结束后清理。含通用附件的请求只返回进度和结构化结果。旧版请求在解析失败时降级为 `{reply: 原文, ops: []}`。

`result.furniture` 可省略，每次最多返回 8 个素材。素材包含 `type`、`name`、毫米单位的 `w` 和 `d`，还可包含 `rot`、`color`、`parts`、`handedness`、`topShape` 和 `height`。素材由客户端存入当前浏览器的「我的素材」。场景变更通过 `ops` 应用，用户也可选择把素材放入方案。

### `POST /api/render` → `text/event-stream`

```json
{ "kind": "angle"|"room",
  "roomId": "living"|null,
  "image": "<base64 PNG，当前 3D 视角截图>",
  "scene": { "plan": {...}, "furniture": [...], "materials": {...}, "camera": {...} },
  "style": "现代简约" | "奶油风" | "侘寂" | "北欧" | "日式" | 自定义字符串,
  "note": "可选补充描述" }
```

SSE 包含 `status`、`image`、`error` 和 `done` 事件。`image` 事件返回 `url` 和 `prompt`。本机图片存到 `projects/renders/`，经 `/files/renders/` 读取。公网图片存到 `projects/public-ai/remote-owner/`，经已认证网关的 `/files/public-ai/remote-owner/` 读取。

### `POST /api/export/dwg` → `image/vnd.dwg`

请求使用 `application/json`，包含当前 `plan`、`state` 的 `furniture`、`rooms`、`demolished` 以及 `dimensions`。每行尺寸包含 `axis`、标注线位置 `at`、几何锚点数组 `points: [{value, across}]`、`kind: 'overall' | 'chain' | 'manual'`，人工标注可附带 `original`。

正常响应通过 `Content-Disposition` 下载 AutoCAD 2000 DWG（`AC1015`）。图形采用毫米和 1:1 模型空间，按用途分层。服务将经过校验的方案转换成 CAD 图形，并调用本机 `dxf2dwg`。转换器缺失返回 503，输入无效返回 422。

水电出图沿用此地址。请求以 `scope:"mep"` 指定水电，`state` 同时传入 `mep`、完整 `furniture` 和 `ceiling`。指定 `stage:"draft"` 可出带草案标记的图纸。指定 `stage:"formal"` 时服务端按请求快照重新校核，阻塞项以 HTTP 422 返回。`format` 可选 `dwg`（默认）、`dxf` 和 `preview`。预览返回 `{sheets:[{id,title,width,height,svg}]}`。`sheets` 可选择点位草图 `points` 或专业图号 `E01` 至 `E05`、`P01` 至 `P03`，省略时出专业图纸集。

### `POST /api/ceiling-import` → JSON

请求携带当前项目的 `plan` 和 `ceiling`，以及 `mode`（`drawing` 或 `photo`）、`roomId`、`files`（`{name,data}`，`data` 为 Base64）和可选 `note`。图纸模式接受图片、PDF 首页和 CAD 图纸，可对照整张底图。照片模式只接受图片，需要指定房间。公网入口通过 `/api/jobs/ceiling-import` 提交。

图纸和照片原件归档到 `STUDIO_UPLOAD_ARCHIVE_DIR/ceiling/`。返回 `{aligned,alignment,warnings,estimated,items}`。`items` 是当前项目坐标中的候选对象，有对齐及估算说明。页面验证用户选中的候选后，通过一次 `editScene` 更新天花层。

### `POST /api/plan/import` → JSON

```json
{ "files": [
    { "name": "plan.pdf", "kind": "floor", "data": "<base64>" },
    { "name": "ceiling.pdf", "kind": "ceiling", "data": "<base64>" }
  ],
  "note": "可选" }
```

同一请求至少一个户型文件，文件总数最多 20 个。旧请求省略 `kind` 时按户型资料处理，也会从中查找附带的天花图。服务端先识别并校验结构和地面家具，再以该户型为底图识别天花。确认没有天花设计时生成草案。天花图存在但无法对齐，或资料不足以判定时，返回待核对说明。天花步骤失败时，仍可打开已识别的户型。编辑器通过下方的后台接口发起识别。

成功结果为 `{id, plan, furniture, explanation, ceiling, ceilingMeta}`。`ceiling` 是工作台天花模型的按房间投影，房间记录带有 `fixtures`。应用时顶装件转成可编辑家具。无可用顶面时 `ceiling` 为 `null`。项目与设计 JSON 可保留 `state.ceilingMeta`。

```ts
type DrawingCeilingMeta = {
  source: "drawing" | "generated" | "project" | "unavailable"
  estimated?: boolean
  alignment?: string
  warnings?: string[]
  reason?: string
  reviewState?: "match" | "differ" | "unavailable"
  reviewSummary?: string
  coveredOutdoorRooms?: { roomId: string, evidence: string }[]
}
```

### `/api/jobs/plan-import` → 后台图纸识别

- `POST /api/jobs/plan-import` 接收同样的文件 JSON，可附 `projectName`，入队后返回 `202` 和任务 `id`。归档保留天花图的文件用途，服务重启后重新复核仍能区分两类原图。
- `GET /api/jobs/plan-import` 返回 `{ jobs: [...] }`。每项含 `id`、`name`、`phase`、`review`、`progress` 和毫秒时间戳。可重复传 `id` 查询仍有归档的旧任务。新任务先归档原图再入队，`sourceArchived` 表示已归档。
- `GET /api/jobs/<id>?cursor=0` 同样提供进度元数据，并返回 `done`、`status`、`mediaType`、`chunks` 和下一游标。成功完成时 `chunks` 中是识别结果 JSON 字符串，无结果时 `mediaType` 为 `null`，失败时 `error` 提供失败信息。
- `DELETE /api/jobs/<id>` 取消任务。公网通过已认证网关访问，项目成果按本机与公网访问范围隔离。

识别成功后服务端会自动复核一次（默认开启），先核对户型，再在复核后的户型坐标中核对天花。原图方案核对可见图纸证据，生成方案核对布局和安装面。若修正会令已有天花失效且无法重新对齐，保留识别底稿并报告冲突。结果记录在任务的 `review` 字段。

```ts
type JobProgress = {
  stage: "queued" | "preparing" | "waiting-model" | "recognizing" | "comparing" |
    "validating" | "done" | "failed" | "canceled" | "unavailable"
  updatedAt: number    // 当前进度的更新时间，与任务和复核结果各自的时间戳独立
  message?: string     // 面向用户的短进展或摘要，当前模型未返回时省略
}

type ReviewState = "pending" | "running" | "match" | "differ" | "unavailable"

type JobReview = {
  state: ReviewState
  count: number        // 复核发现的问题条数；只有 differ 时可能非 0
  updatedAt: number    // 毫秒时间戳
  progress?: JobProgress
}

type ReviewIssue = { where: string, detail: string }   // where ≤ 60 字，detail ≤ 200 字

type ReviewDelta = {
  rooms: { before: number, after: number },       // 房间数量
  area: { before: number, after: number },        // 计入面积的房间总面积，㎡，保留 1 位小数
  walls: { before: number, after: number },
  wins: { before: number, after: number },
  doors: { before: number, after: number },
  furniture: { before: number, after: number },
  changedRooms: string[]                          // 名称或面积（变化 > 5%）有变的房间 id
}

type JobReviewDetail = {
  state: "match" | "differ",
  summary: string,                                // ≤ 120 字
  issues: ReviewIssue[],                          // 最多 8 条；match 时为 []
  advisories?: ReviewIssue[],                     // 最多 8 条，记录需补资料的窗边待核事项
  fixed: { plan: Plan, furniture: ImportedFurniture[], ceiling?: object, ceilingMeta?: DrawingCeilingMeta } | null,
  ceilingMeta?: DrawingCeilingMeta,                // 独立天花复核结果
  delta: ReviewDelta,                             // fixed 相对原识别结果的变化
  updatedAt: number,
  rerun: boolean                                  // 启用了复核且仍有原图可用
}
```

复核状态机：

```
null                  // 复核未开启，或任务不是正常识别完成
 └─ 识别成功 → pending → running → match | differ
                            └─ 失败、超时、中止 → unavailable
pending / running 期间服务重启 → unavailable（同时删除 review.json）
```

- `GET /api/jobs/<id>/review`：无请求体。`match` 或 `differ` 时返回 `200` 和 `JobReviewDetail`；`pending`、`running`、`unavailable`、任务不存在或不属于当前访问范围时返回 `404`（`{error}`），前端据此轮询。
- `POST /api/jobs/<id>/review`：无请求体。服务端从归档读取原件，没有归档时尝试使用旧工作目录，并沿用识别时保存的用户备注。返回 `202 {ok:true}` 后异步复核，模型回合最长 60 分钟，结果通过上面的 `GET` 轮询。任务不存在或已过期、识别未完成、复核进行中返回 `409`。原件缺失或未启用复核返回 `404`。codex 不可用返回 `503`。
- 项目初次打开时可将复核修正作为确认底稿。已保存项目的复核页面比较项目底稿和修正后的户型，用户可以用修正版新建一套方案。
- 窗边待核事项适用于 `match` 和 `differ`，不会计入图面差异或生成修正。识别预览和尺寸校准也会检查家具沿窗洞的投影及已知标高。高度来源不足时，只提示补核窗台、窗顶或柜体高度。
- 复核失败后，任务 `review.state` 变为 `unavailable`，项目卡片显示复核未完成，复核结果 `GET` 返回 `404`。`STUDIO_PLAN_REVIEW=off` 时不再启动自动复核（任务的 `review` 保持 `null`），`POST` 返回 `404`，已存在的复核结果仍可读取。
- 任务存放在 `~/.interior-design-studio/import-jobs`，可设置 `STUDIO_IMPORT_JOBS_DIR`。各任务的 ID 目录下有 `job.json`。原图归档在 `source/`，识别使用 `work/` 工作副本，成功产出的识别和复核结果分别为 `result.json` 和 `review.json`。默认历史列表返回每个访问范围内 7 天内活动的最近 32 条已结束任务，以及进行中的任务。原图归档独立于工作副本和服务重启，已归档任务的现有识别和复核结果仍可用 ID 查询。打开和编辑后的项目由浏览器保存。

```ts
type ElevationValue = {value:number|null,source?:"spec"|"drawing"|"ai"|"user"}
type ImportedFurniture = {
  type: string                 // 家具库类型或 component
  name: string
  cx: number
  cy: number
  w: number
  d: number
  rot: number
  color?: string
  modelId?: string             // 图纸识别匹配的开源模型 ID，沿用图纸的几何与安装参数
  handedness?: "left" | "right" // cornersofa 在旋转前的短段方向
  topShape?: "rect" | "round" | "oval" // coffeetable 或 sidetable 的台面轮廓
  height?: number             // coffeetable 或 sidetable 的台面离地高度（mm）
  bodyHeight?: number         // 本体高度；电视为机身高度
  baseElevation?: number      // 自由放置的底标高，关联表面时为最近一次解析的世界标高
  heightSource?: "spec" | "drawing" | "ai" | "user"
  baseSource?: "spec" | "drawing" | "ai" | "user"
  placement?: {kind:"wall",hostId:string,along:number,side:1|-1,centerHeight:number}
            | {kind:"surface",hostId:string,surface:"top"|"bay",x:number,y:number,rotation:number}
  elevationOrigin?: {height?: ElevationValue, base?: ElevationValue} // 首次覆盖前的值及来源，value:null 表示沿用模型默认
  placementLost?: true        // 原安装面已移除
  cabinetOnly?: true          // 电视柜独立标记，缺失时旧方案加载会拆出原屏幕
  parts?: ComponentPart[]     // type === "component" 时至少有一个部件
}

type ComponentPart = {
  shape: "box" | "cylinder" | "stairs" | "winder"
  x: number                    // 相对构件中心的横向比例
  z: number                    // 相对构件中心的纵向比例
  w: number                    // 相对构件宽度的比例
  d: number                    // 相对构件深度的比例
  y: number                    // 部件底面高度，mm
  h: number                    // 部件高度，mm
  rot?: number                 // 部件局部顺时针角度
  color?: string
  steps?: number               // stairs 或 winder 必填
  pivot?: [number,number]      // winder 内角，使用部件局部归一化坐标
  edges?: [number,number][]    // winder 外边界的顺序采样点，沿上行方向
}

type PlanImportResponse = {
  plan: Plan
  building?: Building
  buildingMeta?: {estimated: boolean, warnings: string[]}
  furniture: ImportedFurniture[]
  explanation: string
  ceiling: object | null
  ceilingMeta: DrawingCeilingMeta
  id: string
}
```

`cx`、`cy` 为家具中心，与 Plan 使用同一个毫米坐标系。 `w`、`d` 为家具沿自身轴向的尺度。 `rot` 为平面顺时针角度，`0 <= rot < 360`，支持小数。没有识别到家具时，`furniture` 为空数组。

`cornersofa` 的 `handedness` 在 `rot: 0` 时表示靠背在局部上方，短段沿 `-x` 一侧（`left`）或 `+x` 一侧（`right`）向下延伸。省略时使用原有的左侧造型。`coffeetable` 和 `sidetable` 的 `topShape` 可指定矩形、圆形或椭圆，圆形和椭圆的两条全轴为 `w`、`d`。台面 `height` 范围为 200–800 mm。省略台面字段的家具沿用各类型原有造型和高度。

家具库未覆盖的物体可以作为 `component` 导入。部件的 `x,z` 范围为 `[-0.5,0.5]`，`w,d` 范围为 `(0,1]`，`y >= 0`，`h > 0` 且 `y + h <= 10000` mm。每件最多 48 个部件。构件和部件分别旋转，调整构件宽深时内部的水平比例随之缩放。

直梯段 `stairs` 沿局部 `-z` 到 `+z` 上升，`steps` 为 1–32。扇形梯段 `winder` 的 `steps` 为 2–32，`pivot` 和 `edges` 都使用部件各轴 `[-0.5,0.5]` 的坐标，端点数为 `steps + 1`。内角与相邻两端点构成一块踏步，三角形方向需一致且面积大于零。

页面预览家具及构件数量，并展示中文摘要供用户核对估算的尺寸、轮廓和布置关系。确认后，识别的户型和家具一起进入新项目的底稿及方案一，识别家具写入该方案的 `state.furniture`。

失败返回 `{ "error": "..." }`（HTTP 4xx/5xx）。

### `GET /files/*`

本机映射到 `projects/`，只读。公网网关仅提供经过认证的公网效果图读取。

### 公网 AI 轮询

公网通过 `POST /api/jobs/chat`、`POST /api/jobs/render` 和 `POST /api/jobs/ceiling-import` 提交与本机接口相同的请求体，返回 `202 { id }`。使用 `GET /api/jobs/<id>?cursor=0` 开始读取，后续请求沿用响应的 `cursor`。响应还包含 `chunks`、`done`、`status`、`mediaType`，上游响应头到达前 `mediaType` 为 `null`，失败时可能包含 `error`。按顺序拼接 `chunks` 后按 `mediaType` 处理 SSE 或 JSON。使用 `DELETE /api/jobs/<id>` 取消。图纸识别继续使用持久化的后台图纸接口。

## 6. codex 集成

当前客户端实现见 `lib/codex/`，由 `server.mjs` 按任务创建会话。

- 客户端通过 `initialize`、`thread/start`、`turn/start` 建立会话和回合，按 `turn/completed` 收尾。对话按 `sessionId` 复用会话，其余任务按次创建并释放会话。各会话使用 `approvalPolicy:'never'`。
- 对话使用 `sandbox:'read-only'`，提示词来自 `prompts/patch.md`。
- 渲染使用 `sandbox:'workspace-write'`，提示词来自 `prompts/render.md`。本机以仓库根目录运行，公网以任务临时目录运行。配置图像服务时，渲染会话注入 `image_gen` 动态工具。
- 图纸识别使用 `sandbox:'workspace-write'`，提示词来自 `prompts/plan-import.md`。直接调用使用仓库的 `workdir/import-*/`，后台任务使用任务的 `work/` 目录。
- 图纸复核和天花识别使用 `sandbox:'read-only'`，分别读取 `prompts/plan-verify.md` 和 `prompts/ceiling-import.md`。
- 找不到 codex / 未登录时，`/api/health` 返回 `found:false`，其余 API 返回明确错误，页面给出提示。
- 前端所有网络失败都要可恢复，不打断 2D/3D 编辑。

## 7. 约定

- 界面文案沿用现有 `tr('中文','English')` / `data-en` 机制，中英双语。
- 不改变现有视觉风格（配色/字号/圆角）。
- 保留 `LICENSE` 文件。执行 `git commit` 或 `git push` 需用户明确授权。
- `js/` 使用普通脚本，跨文件调用通过 `App` 中对应的命名空间。脚本按初始化顺序在 `index.html` 中加载。
