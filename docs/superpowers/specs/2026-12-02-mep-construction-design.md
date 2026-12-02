# 水电施工图 · 自有 MEP 层设计

状态：待评审 · 2026-12-02
范围：电气（强电、弱电）、给水、排水、燃气点位与间距（不做燃气设计）

## 1. 意图

现在的项目能出到"可施工的平面、尺寸和家具"，但水电只到天花上的灯位和顶面设备。目标是在 125-C 这类真实户型上，产出**电工能照图施工**的电气与给排水图纸、回路信息和材料表，同时保留项目现有的一切机制：原生 JS、无构建、Plan/State 契约、助手补丁、撤销、DWG 分层导出。

不引入外部项目代码。`house-plan-designer` 只作对照基线；`House Planner` 的算量口径和 `OpenBIMStudio` 的寻路思路作为参考，不复制源码。

## 2. 目标

- 放置和编辑设备点位：挂墙、挂顶、挂地，带标高、朝向、宿主、规格。
- 划分回路：断路器、线径、管径、漏保，每一项都能给出依据。
- 自动生成正交管线：走顶、走地、沿墙三种策略，可手工调整。
- 校核：输出可定位的问题清单，区分错误、提醒、待现场确认。
- 算量：设备表、回路表、管路表、耗材估算。
- 出图：图例与说明、配电系统图、照明/插座/弱电平面、给排水平面、给排水系统图、材料表，DWG 分层导出。
- 助手能读、能改水电，走同一套预览、应用、撤销。

## 3. 非目标

- 不做真实水力、热力、照明照度计算，只做工程估算并标明。
- 不做暖通、消防设计；燃气只做点位和间距校核。
- 不做智能家居系统设计，只预留点位和电源。
- 不做多楼层和竖向系统；立管按"现场确认"点位处理。
- 不做 IFC 导出。
- 不做 3D 管件、阀门几何、真实碰撞动画。
- 不做审图签章，不承诺合规审查通过。

## 4. 反目标

以下任一出现，这个功能就是失败的，即使它"能运行"：

- 图面像施工图，但定位尺寸、回路编号或线径不可靠。
- 回路和线径是黑盒，用户问不出依据。
- 无吊顶的房子默认走顶，图上标高却按有吊顶画。
- 把只有现场才能确定的立管、梁位、配电箱位置当成已知条件。
- 自动生成的管线穿承重墙、穿梁却没有任何提示。

## 5. 约束

- 原生 JS、无构建、无 TypeScript；Node 20+，`package.json` 为 `"type":"module"`。
- 单位统一 mm；2D 的 y 轴向下；标高以本层完成地面为 0，向上为正。
- Plan/State 契约见 `docs/contract.md`，新增字段必须向后兼容，旧项目缺字段时按空处理。
- 复用现有机制：
  - `state.ceiling` 是同类先例：挂在 State 上、由 `fixState` 归一化、进撤销快照、随方案保存。
  - `applyOps` 的 `editScene` 是唯一的程序化修改入口。
  - `lib/cad-dxf.mjs` 的图层表和 `/api/export/dwg` 的 `dxf2dwg` 转换是现有出图链路。
- 规则依据：GB 55024-2022、GB 55020-2021、GB 55038-2025 三项强制性规范，以及 GB 50096-2011、JGJ 242-2011、GB 50054-2011、GB 50303-2015、GB 50015-2019、GB 50242-2002。**所有条文编号和限值在实现时逐条核对**；规则表保存依据文本，参数允许项目覆盖，但不能放宽强制性规范的限值。文档里给出的数值是实现默认值，不是规范原文。
- `Plan.rooms[]` 增加可选 `type` 字段（见 §7.6），是向后兼容扩展；识别与复核提示词同步更新，旧项目缺字段时按名称推断。

接入前必须先改的现有代码（已逐条核实）：

- `lib/codex/plan.mjs` 的 `SCENE_FIELDS.state` 目前只允许 `furniture/rooms/demolished/measures/ceiling`，不含 `mep`；只改浏览器端白名单会被服务端拒绝。
- 同一文件的 `validatePlan` 重建房间时只保留 `id/name/poly/mat/at/arcs/counted/outdoor/bay`，`rooms[].type` 会被丢掉，必须补字段并加前后端往返测试。
- `lib/cad-dxf.mjs` 的 `polyline` 固定写 `70,1`（闭合）。现有调用方都是闭合轮廓，不是 bug；水电管路要加开放折线选项，否则每段管线首尾会被连上。
- 浏览器 DWG 请求体只发送 `furniture/rooms/demolished`，不含 `mep`；导出前要补。
- 挂墙宿主用 `PLAN.wallMountIds` 的持久 ID（`wall-…`），不用 `w<下标>`；家具已经这样做。
- `applyOps` 只在含 `placeFurniture` 时整批回滚，多个 op 混排不是原子的；户型和水电的混合编辑要么合成一个 `editScene`，要么加版本核对和整批回滚。

## 6. 方案与选择

**A. 接外部工具**：搬 `house-plan-designer` 的打包产物或 `House Planner` 的 TS 源码。公开的只有产物，规则和几何都不属于本项目，施工图细节改不动，还要和 Plan 契约做一次映射。否决。

**B. 在现有 Plan/State 上长出自有 MEP 层**（选用）。`state.mep` 与家具、天花同层，助手、撤销、方案切换、项目保存、DWG 导出自动复用；不新增技术栈；每段可单独验收。

**C. IFC 桥接 Bonsai**：模型可互通、出图质量高，但引入 Python 工具链和一次数据往返，而电工要的是图不是模型。留作后期能力，不作为本期。

## 7. 数据模型

### 7.1 `state.mep`

新增 State 字段，`SceneSnapshot` 和 `ProjectFile` 结构不变（State 是整体保存的）。

```ts
type MepState = {
  version: 1,
  settings: MepSettings,
  devices: MepDevice[],
  circuits: MepCircuit[],
  runs: MepRun[],
  nodes: MepNode[],            // 三通、接线盒、分叉点
  pending: MepPending[],       // 现场待确认项，正式交付的一部分
  prices?: Record<string, number>, // 可选单价，键为设备/管材/线材类型
  linkOptOut?: string[]        // 用户主动删除的灯具链接，持续同步不再补建
}

type MepPort = {
  id: string,                  // 设备内唯一，如 'L'、'N'、'PE'、'coldIn'
  medium: 'wireL' | 'wireN' | 'wirePE' | 'control' | 'cold' | 'hot' | 'drain' | 'gas',
  x: number, y: number, z: number,   // 相对设备中心的端口坐标，mm
  diameter?: number
}

type MepNode = {
  id: string,
  kind: 'junction' | 'tee' | 'elbow' | 'valve',
  x: number, y: number, z: number,
  runIds: string[]             // 接入的管段
}

type MepSettings = {
  standard: 'CN',
  supply: { phases: 1, voltage: 220, cosPhi: 0.9, mainBreakerA: number },  // 首期只做单相
  ceilingVoidMode: 'derive' | 'fixed',  // 默认 derive：从 state.ceiling 的分区下吊量推导
  ceilingVoid: number,         // fixed 模式的全局净空 mm，默认 250
  floorScreed: number,         // 地面垫层厚度 mm，默认 50
  wallChase: { maxDepth: number, maxHorizontal: number },  // 默认 40 / 500
  clearances: {
    strongWeak: number,        // 默认 300
    waterPower: number,        // 默认 300
    hotCold: number,           // 默认 150
    gasPower: number           // 默认 500
  },
  defaults: Record<string, number>,   // 各设备默认安装高度
  roomOverrides?: Record<roomId, { ceilingVoid?: number, floorScreed?: number }>
}

type MepDevice = {
  id: string,                  // md0, md1…
  kind: MepDeviceKind,
  system: 'power' | 'lighting' | 'weak' | 'supplyCold' | 'supplyHot' | 'drain' | 'gas',
  name: string,
  x: number, y: number,        // 平面中心，mm
  elevation: number,           // 中心离完成地面高度，mm；挂墙时是解析缓存，权威值在 placement.centerHeight
  mount: 'wall' | 'ceiling' | 'floor' | 'surface',
  hostId?: string,             // 持久 ID：墙 wall-…（PLAN.wallMountIds）/ 房间 room1 / 顶面分区 zone1 / 家具 f12
  face?: 'n' | 's' | 'e' | 'w',// 挂在墙的哪一侧，由几何计算，可手改
  placement?:                  // 挂装关系；x, y 是解析后的缓存值
    | { kind: 'wall', hostId: string, along: number, side: 1 | -1, centerHeight: number }
    | { kind: 'ceiling', hostId: string, zoneId?: string }
    | { kind: 'floor', roomId: string, x: number, y: number },
  rot?: number,
  spec?: { model?: string, ratedA?: number, ratedW?: number, ip?: string },
  ports?: MepPort[],           // 省略时按目录模板生成；实例可覆盖
  circuitId?: string,          // 电气设备必有
  controls?: string[],         // 开关指向被控灯具/设备（仅开关类）
  loadW?: number,              // 计算负荷
  furnitureId?: string,        // 灯具链接到天花家具时使用
  source: 'user' | 'ai' | 'rule' | 'legacy',
  pending?: boolean,
  note?: string
}

type MepCircuit = {
  id: string, no: string,      // WL1, WL2…
  name: string,
  kind: 'lighting' | 'socketGeneral' | 'kitchen' | 'bathroom' | 'ac'
      | 'waterHeater' | 'floorHeat' | 'weak',
  breaker: { poles: 1 | 2, amp: number, curve: 'B' | 'C' | 'D', rcd: boolean, rcdMa?: number },
  cable: { model: 'BV' | 'BVR', cores: number, section: number, pe: boolean },
  conduit: { material: 'PVC' | 'JDG', diameter: number },
  deviceIds: string[],
  routeMode: 'ceiling' | 'floor' | 'wall',
  origin: 'auto' | 'user',
  reason?: string,             // "厨房台面插座 6 位，独立回路"
  stale?: boolean,             // 设备变化后待重新生成
  computed?: { loadW: number, currentA: number, dropPercent?: number }
}

type MepRun = {
  id: string,                  // mr0, mr1…
  kind: 'conduit' | 'control' | 'pipeCold' | 'pipeHot' | 'pipeDrain' | 'pipeGas',
  system: MepDevice['system'],
  circuitId?: string,
  nodes: { x: number, y: number, z: number }[],   // z 为管中心标高，mm
  diameter: number,
  material?: string,
  slopePermille?: number,      // 排水横管坡度
  conductors: { circuitId: string, role: 'L' | 'N' | 'PE' | 'control', section: number }[],
  from?: { deviceId?: string, portId?: string, runId?: string, nodeId?: string },
  to?: { deviceId?: string, portId?: string, runId?: string, nodeId?: string, stackId?: string },
  source: 'auto' | 'user',
  pending?: boolean
}

type MepPending = {
  id: string,
  kind: 'riser' | 'panel' | 'beam' | 'site' | 'concealed',
  message: string,
  at?: [x: number, y: number],
  deviceIds?: string[],
  resolved?: boolean
}
```

设计要点：

- 标高、平面位置、宿主三者分离。设备可以挂在墙上（宿主是墙，标高独立），也可以落在房间地坪或顶面分区上。
- 灯具有两条来源：天花家具（`furnitureId` 链接，几何以家具为准）和 MEP 自有设备（壁灯、镜前灯、灯带）。链接设备不重复存几何，避免双份真相。
- 管路存 `nodes` 而不是简单折线，因为竖向落管和坡度的两端标高必须显式存在。
- `pending` 是一等公民，不是备注。出图和材料表都带"待现场确认"清单。

### 7.2 设备目录

内置目录放在 `js/mep-catalog.js`，只存类型、默认尺寸、默认标高、系统、图标、默认规格，不存实例。

电气：

| kind | 名称 | 默认标高 | 尺寸 mm | 系统 |
|---|---|---|---|---|
| panel | 户内配电箱 | 1700（中心） | 400×200×80 | power |
| weakPanel | 弱电箱 | 500 | 300×400×100 | weak |
| switch | 开关（单/双/三、双控） | 1300 | 86×86 | lighting |
| socket | 五孔插座 | 300 | 86×86 | power |
| socket16 | 16A 三孔插座 | 300 | 86×86 | power |
| socketKitchen | 厨房台面插座 | 1150 | 86×86 | power |
| socketWater | 防溅插座 | 1300 | 86×86 | power |
| floorSocket | 地插 | 0 | 120×120 | power |
| acWall | 壁挂空调插座 | 2200 | 86×86 | power |
| acFloor | 柜机插座 | 300 | 86×86 | power |
| heaterSocket | 电热水器插座 | 1800 | 86×86 | power |
| floorHeatPanel | 地暖温控 | 1300 | 86×86 | power |
| sconce | 壁灯 | 1800 | 150×150 | lighting |
| mirrorLight | 镜前灯 | 1800 | 600×60 | lighting |
| downlight / spotlight / pendant / strip | 筒灯/射灯/吊灯/灯带 | 按顶面 | 链接天花 | lighting |
| network / tv / phone | 网络/电视/电话面板 | 300 | 86×86 | weak |
| intercom / camera / doorbell | 对讲/摄像/门铃 | 1300 / 2500 / 1300 | — | weak |
| accessControl | 门禁 | 1300 | — | weak |

弱电范围：基础（网络、电视、电话、对讲面板、弱电箱）+ 安防（摄像头、门铃、门禁）。智能家居本期不做，`kind` 目录保留扩展位。

给排水与燃气：

| kind | 名称 | 默认标高 | 系统 |
|---|---|---|---|
| waterMeter | 水表 | 1000 | supplyCold |
| mainValve | 入户总阀 | 1000 | supplyCold |
| tapCold / tapHot | 冷水口 / 热水口 | 台盆 500、水槽 1100 | supplyCold / supplyHot |
| washerTap | 洗衣机龙头 | 1100 | supplyCold |
| showerValve | 淋浴混水阀 | 1100 | supplyCold |
| toiletInlet | 马桶给水 | 300 | supplyCold |
| heaterGas / heaterElec | 燃气/电热水器 | 1600 / 1800 | supplyHot |
| manifold | 分水器 | 300 | supplyCold |
| floorDrain | 地漏 | 0 | drain |
| washerDrain | 洗衣机地漏 | 0 | drain |
| basinDrain / sinkDrain | 台盆/水槽排水 | 300 / 300 | drain |
| toiletTrap | 马桶排污 | 0 | drain |
| showerDrain | 淋浴排水 | 0 | drain |
| stack | 排水立管（现场确认） | 0 | drain |
| gasMeter | 燃气表 | 1600 | gas |

目录值全部可在属性面板改，改后写回实例的 `spec`。

### 7.3 回路默认参数

实现默认值，**必须按 GB 50054 的载流量表和实际敷设方式核对后写入规则表**：

| 回路 | 导线 | 断路器 | 漏保 | 约束 |
|---|---|---|---|---|
| lighting | BV 2×1.5 + PE | C10 / C16 | 视总开方案 | 与插座分开 |
| socketGeneral | BV 3×2.5 | C16 / C20 | 30 mA | 每回路 ≤10 个插座位 |
| kitchen | BV 3×4 | C25 | 30 mA | 独立回路 |
| bathroom | BV 3×4 | C20 / C25 | 30 mA | 独立回路 |
| ac | BV 3×2.5 / 4 | C20 / C25 | 30 mA | 每台独立 |
| waterHeater | BV 3×4 | C25 | 30 mA | 独立回路 |
| floorHeat | BV 3×4 | C25 | 30 mA | 按功率，独立回路 |
| weak | — | — | — | 不接强电 |

计算规则：

- 单相：`I = P / (U × cosφ)`，`U = 220 V`，`cosφ` 默认 0.9，可改。230 V 是欧洲标称值；国内住宅按 220 V，否则同负荷的计算电流会低约 4.3%。
- 断路器额定电流 ≤ 该敷设条件下导线的载流量；同时 ≥ 回路计算电流。
- 管内导线填充按**绝缘成品外径**算：每根导线用产品外径表查成品外截面，不能只用导体截面乘系数；总和 ≤ 导管净内截面的 40%。管径表同时存内径和外径。
- 电源进线：首期只做单相 220 V，总开按户内面积和负荷估，默认 63 A。三相留到后续，届时补相别、三相负荷平衡和保护器件字段。
- 强制性规范基线：GB 55024-2022《建筑电气与智能化通用规范》、GB 55020-2021《建筑给水排水与节水通用规范》、GB 55038-2025《住宅项目规范》。项目参数可以加严，不能放宽这些规范里的强制限值。

### 7.4 与天花灯位的关系

- `state.furniture` 里挂顶的灯具继续由天花编辑器管理几何和安装面。
- 链接是持续同步，不是一次性迁移：`fixState` 和天花编辑器每次提交后做一次幂等对齐——没有链接的顶装灯具补建链接设备，灯具已删除的链接设备一并清理。天花识别、助手草案、`/api/ceiling-import` 产生的灯具因此自动进入照明回路候选。
- 链接设备的 `kind` 沿用天花目录（`downlight`、`spotlight`、`pendant`、`strip`），用 `furnitureId` 指向灯具，不重复存几何。
- 用户在水电模式主动删除某条链接时，把 `furnitureId` 记入 `mep.linkOptOut`，持续同步不再补建；灯具本身仍留在天花里。
- 删除灯具时同步清理链接设备和它的回路成员关系；删除设备不删灯具。

### 7.5 回路的产生与重排

- 首次进入水电模式时，系统按 §7.3 给出**回路建议**：先按房间类型和设备用途分组，再按每回路上限拆分；厨房、卫生间、空调每台、电热水器、地暖各自独立。建议在画布预览，用户应用后写入 `circuits`，作为一次撤销。
- 每个回路带 `origin` 和 `reason`（例如"厨房台面插座 6 位，独立回路"），属性面板和配电系统图都能展开。这是反目标"不可解释"的对策。
- 设备移动、增删后**不静默重排**。受影响的回路标记 `stale`，校核面板提示"回路已过期，可重新生成"。重新生成只在用户点击时执行，并显示前后差异。
- 用户手工改过的回路（`origin:'user'`）不参与自动重排，只提示冲突。
- 天花迁移的灯具默认并入照明回路；户型没有照明回路时建议新建。

### 7.6 房间类型

- `Plan.rooms[]` 增加可选 `type`：`living | dining | bedroom | kitchen | bathroom | balcony | hallway | storage | study | terrace | other`。向后兼容扩展，不影响房间 ID、名称和面积。
- 来源优先级：用户在水电模式指定 > 图纸识别写入 > 按名称和地面材质推断。人工确认永远覆盖自动结果，识别和推断只填空缺。
- `prompts/plan-import.md` 和 `prompts/plan-verify.md` 增加输出该字段；复核可以纠正。
- 规则、默认标高、湿区判断只读 `type`；缺失时退回名称关键词，并给 `I-ROOM-TYPE-UNKNOWN` 提示用户指定。
- 淋浴区取卫生间内淋浴房/浴缸家具的外轮廓并外扩 600 mm；没有该家具时按房间轮廓保守处理，并提示。

### 7.7 设备挂装跟随

- 挂墙设备采用与家具相同的挂装模型：`placement:{kind:'wall',hostId,along,side,centerHeight}`，`x,y` 只是解析结果缓存。
- 墙的宿主 ID 用 `PLAN.wallMountIds` 的持久 ID（`wall-…`），不用 `w<下标>`；墙编号变化时仍映射到同一面墙。
- 挂墙设备只保留一个可编辑标高来源：`placement.centerHeight` 是权威值，`elevation` 只是解析缓存。助手和属性面板改 `centerHeight`，避免两个字段互相覆盖。
- 每次 Plan 变化后调用 `App.mepPlacement.resolveAll(plan, mep)`，与 `App.placement.resolveAll` 同一时机。
- 宿主墙被删除或编号变化时，设备转为 `pending` 并给 finding，不静默保留旧坐标。
- 顶面设备跟随天花分区，地面设备跟随房间轮廓；房间消失时同样转 `pending`。
- 移墙、拆墙、尺寸标定、改吊顶、删灯后，自动生成的管路按段失效并重算；手工段保留并标"待复核"。失效挂在编辑提交路径里，不靠用户记得。

## 8. 交互与视图

### 8.1 2D 模式

顶栏在"天花板设计"旁新增"水电设计"，`ui.mode` 为 `'plan' | 'ceiling' | 'mep'`。

- 图层开关：强电、照明、弱电、给水、排水、管路、校核标记。
- 左侧面板改为设备目录，按系统分组，可搜索。
- 工具：设备放置、回路连线、管路编辑、定位标注、待确认标记。
- 选中设备时显示：宿主墙/房间、标高、朝向、回路、规格、定位尺寸（距墙、距门洞）。
- 选中回路时高亮全部成员和管线，右侧显示计算负荷、断路器、线径、管径、长度。
- 选中管路时显示可拖动的折点、两端标高、坡度、管径；拖点后重新校核。
- 图面符号用 SVG 绘制，按屏幕像素换算到当前视图比例，保持可读大小；缩放到很小时退化成点。标高标注格式 `H=+300`，吊顶内用 `H=2500（板下）`。

### 8.2 3D

- 管路按 `nodes` 画成圆管（Three.js `CylinderGeometry` 或 `TubeGeometry`），颜色按系统。
- 设备画成小方块或薄板，不建模真实面板。
- 坡度和竖向段在 3D 里可见，用于设计师的自检，不作为交付依据。
- 可开关"水电"图层；默认关闭，避免遮挡室内漫游。
- 不做管件几何，不做碰撞动画；碰撞由校核清单表达。
- 鸟瞰支持透视视图，见 §8.3。

### 8.3 透视视图

墙和天花挡住管线和灯位，是 3D 自检的主要障碍。透视视图把围护结构调成半透明，保留家具作定位参照。

两个入口共用一个机制，分两期交付：

- **天花透视**：只依赖现有 `state.ceiling`，不碰 `state.mep`，阶段一交付。
- **管线透视**：需要 §10 的管路几何，阶段二交付。

**共同行为**

- 视图开关 `opt.xray`，默认关闭。它是视图状态，不写进 `state`、不进撤销快照、不写进 ProjectFile，刷新回到普通 3D。理由同 `opt.night`、`opt.cut`：没人希望撤销一步家具操作时视图模式跟着跳。
- 只对鸟瞰（`opt.mode==='orbit'`）生效。切到漫游自动关闭并记住，回鸟瞰恢复；漫游时按钮置灰。
- 切换只改材质标志和可见性，**不调 `buildArch()`**，也不进 `sync()` 的重建签名（`js/view3d.js:1131` 的 `a/f/l` 三个签名），走独立的 `applyXray()`。`view3d.js` 维护材质登记表 `xrayMats`，第一次登记时保存原始的 `transparent/opacity/depthWrite`，关闭时逐项还原；不要在别处另写一份"透视材质"再切回来，两套状态必然对不上。
- 墙与墙帽、踢脚线、漫游棱线（`wallMat`、`capMat`、`skirtMat`、`edgeMat`，`js/view3d.js:103`）：`transparent:true`、`opacity:0.16`、`depthWrite:false`。天花面板、天花分区和天花边（`buildCeiling` 里逐房间生成、材质不共享，必须进登记表）：`opacity:0.12`、`depthWrite:false`。
- 改 `transparent` 必须同时置 `material.needsUpdate = true`，否则着色器沿用旧程序，表现是"什么都没变"。
- **必须同时关掉这些网格的 `castShadow`。** three.js 里半透明物体投的是不透明阴影，只调透明度会让墙下的地面整块发黑，看起来像渲染坏了。按登记表遍历 `archUp`、`ceilingG` 关掉并记下原值，关闭透视时还原。
- 玻璃窗已有自己的 0.28 透明，透视不叠加。门扇和家具保持不透明：它们是定位参照，而且门扇材质逐实例生成，登记成本高于收益。
- 深度顺序：管路和家具走不透明通道，半透明墙顶后画并压在管线上，只做一层淡着色，管线仍然可读。`depthWrite:false` 是前提，否则透明墙面照样挡视线。
- 透视开着时导出效果图或视图 PNG，先在普通材质下渲染再恢复（`js/io.js` 现有截图路径前加一步），不把透视图当效果图存下来。

**天花透视**

- 现状是 `updateCeilingVisibility()`（`js/view3d.js:854`）只在 `opt.cut===2.8` 且相机低于该房间顶面时显示天花，所以从上方鸟瞰看不到吊顶。透视下取消"相机低于顶面"这一条，各房间天花从上方可见，靠透明度看穿。
- 从鸟瞰能看到：分区轮廓与材质、灯槽和窗帘盒边、灯具与设备（仍受 `opt.furn` 控制）、以及天花下方的房间与家具。这正是天花设计和灯位自检需要的画面。
- 剖切墙（`cut=1.2`）下不显示天花，保持现有语义，不为透视造特例；要看吊顶就切到整墙。
- 不影响 2D 天花编辑器，也不改变 `ui.ceilingPreview` 的语义。

**管线透视（阶段二）**

- 颜色与平面图例、材料表一致：插座回路红、照明橙、网线蓝、冷水青、热水玫红、排水棕。3D、2D、DWG 三处用同一张色表，不各写一份。
- 分系统筛选开关：强电、照明、弱电、给水、排水，默认全开；关掉即隐藏对应系统的管路与设备，墙顶透视不受影响。管路按系统分组，筛选只改 `group.visible`，不重建。
- 选中回路时该回路加粗高亮，其余系统临时淡化到 0.25，便于判断空间关系。
- 竖向落管、走顶段、坡度在原位可见。不做管卡、弯头等管件几何。

### 8.4 校核面板

右侧新增"校核"页签，按严重度分组：

- 错误：不可交付，必须改。
- 提醒：可能有问题，需要判断。
- 待现场确认：现场才能定，图上标注。

每条可点击定位到平面位置并高亮相关对象；可"忽略并记录原因"，忽略项进入交付说明。

## 9. 规则与校核

### 9.1 规则表

`js/mep-rules.js` 导出规则数组，每条：

```ts
{
  code: 'E-KITCHEN-SEPARATE',
  severity: 'error',
  title: '厨房未设独立回路',
  check(mep, plan, ctx): Finding[],
  basis: 'JGJ 242 相关条文（实现时核对）',
  fix?: 'auto' | 'suggest' | null,
  params?: Record<string, number>
}
```

规则只读数据，返回 finding，不改模型；自动修复由单独的 `fix` 实现并作为一次撤销。规则是纯函数，浏览器和服务端共用同一份模块（与 `ceiling-model.js` 同样的做法），服务端才能对同一份快照重跑正式出图校核。

### 9.2 校核项

电气：

| code | 严重度 | 检查 |
|---|---|---|
| E-DEVICE-NO-CIRCUIT | error | 电气设备未分配回路 |
| E-LIGHT-SOCKET-SHARED | error | 照明与插座共用回路 |
| E-WET-ROOM-RCD | error | 卫生间回路无 30 mA 漏保 |
| E-KITCHEN-SEPARATE | error | 厨房未独立回路 |
| E-AC-SEPARATE | error | 空调未按台独立 |
| E-HEATER-SEPARATE | error | 电热水器未独立 |
| E-SOCKET-COUNT | error | 单回路插座位超过上限 |
| E-BREAKER-MISMATCH | error | 断路器额定大于导线载流量 |
| E-CABLE-UNDERSIZE | error | 线径小于该回路最小要求 |
| E-CONDUIT-FILL | error | 管内导线成品外截面超过净内截面 40% |
| E-LOAD-OVER | error | 计算电流大于断路器额定 |
| E-HEIGHT | warn | 设备标高超出该类型合理范围 |
| E-WET-ZONE-SOCKET | error | 淋浴区 0.6 m 内设插座 |
| E-DOOR-SWITCH | warn | 开关距门洞过近或过远 |
| E-WALL-PENETRATION | error | 管线穿承重墙/外墙未过洞口 |
| E-CHASE-DEPTH | error | 开槽超深或横槽超长 |
| E-CEILING-VOID | error | 走顶标高超出吊顶内净空 |
| E-STRONG-WEAK | error | 强弱电平行间距不足 |
| E-WATER-POWER | error | 水管与电管间距不足或同槽 |
| E-GAS-CLEARANCE | error | 燃气与电气间距不足 |
| E-PANEL-POSITION | warn | 配电箱操作空间不足或被家具遮挡 |
| E-OUTSIDE-ROOM | error | 点位不在任何房间/墙面上 |
| E-CIRCUIT-EMPTY | warn | 回路没有任何设备 |
| E-DOOR-HEAD | error | 管线穿门洞但标高高于门楣 |
| E-CEILING-ZONE | error | 走顶段不在任何吊顶分区内 |
| E-OFFICIAL-PENDING | error | 正式出图时仍有未解决的待确认项 |

给排水：

| code | 严重度 | 检查 |
|---|---|---|
| W-STACK-PENDING | info | 立管未现场确认 |
| W-DRAIN-SLOPE | error | 排水横管坡度不足 |
| W-DRAIN-LENGTH | warn | 横管长度超过限值 |
| W-TRAP | error | 洁具缺存水弯 |
| W-FLOOR-DRAIN | error | 卫生间缺地漏或位置不当 |
| W-SUPPLY-PRESSURE | warn | 估算末端水压不足 |
| W-HOT-COLD | warn | 冷热水间距不足 |
| W-FLOOR-THICKNESS | error | 排水管埋深超过找平层 |
| W-WET-WALL | info | 给水管穿防水层，需做防水处理 |
| W-HEATER-GAS | warn | 燃气热水器位置或排烟条件不明 |
| W-MAIN-VALVE | warn | 缺入户总阀 |
| W-DRAIN-BACKFALL | error | 排水某段平坡或倒坡 |

信息类：

- I-ESTIMATE：材料量为估算值。
- I-PENDING：存在待现场确认项。

### 9.3 依据与参数

- 每条规则在 finding 上带 `basis` 文本和可选条文号，界面上可展开。
- 所有限值来自 `settings` 或规则 `params`，项目可覆盖；覆盖记录在交付说明。
- 地方或物业要求通过 `settings` 的项目级覆盖表达，不写死。

## 10. 管线生成

### 10.1 路由图

- 以户型平面建 100 mm 网格，裁剪到房间轮廓内缩 100 mm；沿墙策略额外允许墙体中心线两侧 100 mm 带。
- 障碍：墙体、家具占地区（仅走地时）、其它专业的管路（按净距膨胀）。
- 穿墙：交点落在门/窗/推拉门洞口内允许；落在 `n` 类墙允许并标记"开槽"；落在 `b`/`e` 类墙报 `E-WALL-PENETRATION`。
- 走顶只在吊顶分区轮廓内有效：分区下吊量减 50 mm 构造层得到该处净空；路径离开分区就是原顶，不能借用别处的下吊量。全房没有分区时走顶不可用，自动退回走地或沿墙并给 `E-CEILING-VOID`。`settings.ceilingVoid` 只在 `ceilingVoidMode:'fixed'` 时使用。
- 走顶段每跨过一次墙，生成一条"过梁/梁下净空需现场确认"的 pending。模型没有梁几何，无法判断是否穿梁，所以按跨墙逐段提示，不做全局免检。
- 代价：长度 + 每个折点等价 300 mm + 穿墙惩罚 + 偏离目标平面的惩罚。
- 二维网格只负责生成候选路径，不直接当结果。候选路径逐段做三维校核：管外径与净空、实际标高、是否落在吊顶分区内、穿门洞时标高是否低于门楣（平开 2100、推拉 2400，取 `App.plan.doorHead`）、穿越点是否已确认。校核不通过就换路径或报 finding。
- 结果转成正交折线，合并共线点，端点吸附到设备端口（`MepPort`）或分叉节点（`MepNode`）。
- 算法必须确定性：相同输入相同输出，便于测试和复现。

### 10.2 电气回路树

- 以配电箱为根，回路成员为节点，按 Prim 顺序连接"最近的未连接设备"到已有树，每条边单独寻路。
- 连接点落在已有管线上时生成接线盒（junction），计入材料表。
- 回路内设备顺序可用属性面板手工调整；手工调整后重新寻路。
- 每条边生成一段 `conduit` run，`z` 按 `routeMode` 定：走顶取吊顶内净空中心，走地取垫层中心，沿墙取设备标高。
- 开关的控制关系存在 `controls`（开关 → 灯具列表）。控制线不按配电回路树走，而是从开关引到被控灯具中最近的一个，作为 `kind:'control'` 的管路，与照明回路同管；双控是两个开关指向同一组灯具。控制线没有独立的断路器和线径。

### 10.3 给水

- 冷水和热水分开建树，按端口连接：冷水从水表出口到各冷水口，热水从热水器热水出口到各热水口；热水器的冷水入口属于冷水树。分叉处生成 `MepNode`。
- 管径：入户默认 DN25，分支 DN20，末端 DN15；可按设备覆盖。
- 热水管默认加保温，计入材料表。
- 水压估算：入口压力（默认 0.2 MPa，可填）减沿程损失（简化 0.1 kPa/m）减高程差，末端低于最小工作压力时提醒。

### 10.4 排水

- 有向图，根是排水立管（`pending`），每个洁具从自己的排水口 port 接到立管，三通和接入点生成 `MepNode`。
- 只允许向下游走，横管坡度按管径查表（默认 DN50 25‰、DN75 15‰、DN110 12‰，实现时按管材标准核对）。
- 路由后逐段校验，不是只比起终点：每个节点标高沿水流方向单调下降，任一段的 `Δz / Δ水平长度` 不小于该管径的坡度；出现平坡或倒坡报 `W-DRAIN-BACKFALL`。立管接入标高未知时标为待复核，不默认通过。
- 坡度不足时建议降板、墙排或提升泵，作为现场决策项。
- 立管位置一律 `pending`，图上用虚线框标注"现场确认"。

### 10.5 手工调整

- 任何自动生成的管路都可拖动折点、改标高、改管径、改走向。
- 手工改过的管路 `source:'user'`，重新自动生成时保留。
- 手工改动触发重新校核，不静默通过。

## 11. 算量

按对象汇总，不按图面长度目测：

- 导线：每段线管登记实际承载的导线（回路、相别、截面），按段累计，再乘（1 + 预留 10%）并按线径和颜色分组。线管本身按物理段只计一次，不随根数重复。
- 线管：按管径汇总长度，含竖向段；三通和接线盒按节点计。
- 导线在节点处的接线余量单列，不混进预留系数。
- 接线盒、底盒、开关插座面板：按设备数量。
- 断路器、漏保：按回路。
- 给排水管：按管材、管径汇总；热水管含保温。
- 管件：弯头按折点数 + 每端 1 个，三通按分叉点，存水弯、地漏、阀门按设备。
- 设备表：按类型、规格、数量、安装高度。
- 每个量标注"估算"或"按图"，预留系数可改。

价格可选：`state.mep.prices` 存手工单价，缺省时只出量不出价。本期不做价目表和导入，字段留好；汇总时按单价乘数量，没有单价的项单列。

## 12. 施工图与导出

### 12.1 图纸集

| 图号 | 图名 | 内容 |
|---|---|---|
| 电施-01 | 图例与设计说明 | 图例、系统说明、施工要求、待确认清单 |
| 电施-02 | 配电系统图 | 进线、总开、各回路、负荷、线径、管径 |
| 电施-03 | 照明平面 | 灯具、开关、控制连线、定位尺寸 |
| 电施-04 | 插座平面 | 插座、回路编号、安装高度 |
| 电施-05 | 弱电平面 | 网络、电视、电话、对讲、摄像头、门铃、门禁 |
| 水施-01 | 给排水平面 | 给水、排水、立管、地漏、坡度 |
| 水施-02 | 给排水系统图 | 轴测简图 |
| 水施-03 | 设备与材料表 | 回路表、设备表、管路表、耗材 |

### 12.2 图框与比例

- A3 横式，家装默认 1:50；大户型可 1:100。
- 图框、标题栏、图例、说明放在模型空间，按图纸尺寸 × 比例绘制。
- 一个 DWG 内含全部选中图纸，按固定间距横向排布，每张自带图框和标题栏；打印时按图框范围出图。
- 同时导出每张图的 PNG 预览，供快速核对；PDF 本期不做（现有链路没有 PDF 渲染）。

### 12.3 DWG 图层

在 `lib/cad-dxf.mjs` 的 `LAYERS` 增加：

```
E-PANEL / E-CIRCUIT / E-LIGHT / E-POWER / E-WEAK
E-DEVICE / E-DEVICE-TEXT
E-CONDUIT / E-CONDUIT-TEXT
P-SUPPLY-COLD / P-SUPPLY-HOT / P-DRAIN / P-RISER / P-PIPE-TEXT
G-GAS
S-FRAME / S-TITLE / S-LEGEND / S-NOTE / S-TABLE
```

- DXF 写入器目前不支持块，设备用简单几何（圆、方、线）加文字表达；管路用 LWPOLYLINE，竖向段在平面图上用圆圈加点表示。后续需要块时单独扩展写入器。
- `polyline` 现在固定写 `70,1`（闭合）；管路要加开放折线选项，否则每段管线首尾会被连上，多画一段假管。现有调用方都是闭合轮廓，加选项不影响它们。
- 定位基准：墙面完成面、完成地面、设备中心。平面图标距墙和距门洞，标高标 `H=`；给排水口标管中心标高和管径。
- 每张图的几何只放在对应图层，标题栏和图框在 `S-*` 图层。
- 中文文字沿用现有 DWG 导出已经验证的文字路径。

### 12.4 配电系统图

- 纯示意图，不按几何位置画。
- 进线在左，总开，纵向排布各回路；每条回路：断路器符号、回路编号、用途、负荷 W、断路器型号、导线规格、管径。
- 底部汇总：总负荷、计算电流、需要系数。
- 布局算法：回路按编号排序，固定行高，超宽自动换列；输出为几何数据，复用同一 DWG 写入器。

### 12.5 给排水系统图

- 等轴测投影：`x' = (x − y)·cos30°`，`y' = (x + y)·sin30° − z`。
- 立管画垂直，横管画投影线，标注管径、坡度、标高。
- 只画系统拓扑，不追求与平面严格对应。

### 12.6 导出接口

- 扩展 `POST /api/export/dwg` 的请求体：新增可选 `sheets`（数组）和 `scope: 'plan' | 'mep'`；缺省保持现有行为。
- 浏览器端的 DWG 请求体目前只发送 `furniture`、`rooms`、`demolished` 和尺寸；水电导出要把 `state.mep`、相关 `settings` 和选中的图名一起发送，`sceneFields` 同步增加 `'mep'`。
- `state` 已经包含 `mep` 时，导出器可直接读取；不需要新的存储。
- 服务器端新增 `lib/mep-sheets.mjs`（平面图）、`lib/mep-schematic.mjs`（系统图）、`lib/mep-iso.mjs`（轴测），由 `buildCadDxf` 调度。
- 继续使用 `dxf2dwg` 转换；失败时沿用现有 503 提示。
- 出图分两档：`draft`（草案）和 `formal`（正式）。存在未解决的 `pending` 或 error 级校核时只能导出草案，图框带醒目标记；正式导出在服务端对同一份方案快照重跑校核，通过才放行。

## 13. 助手接入

- `prompts/patch.md` 增加"水电设计"一节：设备目录、字段、回路字段、可用路径、常见说法到坐标的换算、何时必须先问（立管、梁位、配电箱位置、是否吊顶）。
- 修改走 `editScene`，路径示例：
  - `["state","mep","devices","-"]` 新增设备
  - `["state","mep","devices",3,"placement","centerHeight"]` 改挂墙标高（权威字段）
  - `["state","mep","circuits","-"]` 新增回路
  - `["state","mep","runs",2,"nodes"]` 改管路
  - `["plan","rooms",1,"type"]` 指定房间类型
- `applySceneEdit` 在写入前调用 `App.mepModel.validate(stateDraft.mep, plan)`，无效则整批拒绝，和天花一致。
- 预览：新增 `prepareMepEdit(changes)`，返回预览数据，用户在画布确认后应用。
- 助手不得在没有依据时编造现场条件；缺条件时在 `reply` 里问，`ops` 为空。
- 服务端 `SCENE_FIELDS.state` 和浏览器端路径白名单必须同时放行 `mep`，只改一侧会被拒绝。
- 户型和水电混合编辑合成一个 `editScene`，在同一份草稿上预览、一起落地；应用前核对方案版本，任何一步失败整批撤回。

## 14. 迁移与兼容

- `fixState` 增加 `s.mep = App.mepModel.normalize(s.mep, PLAN, s)`，旧项目无字段时返回空结构。
- `normalize` 做：ID 唯一化、坐标和标高范围校验、回路引用清理、孤立 run 清理、`pending` 归一化。
- 设计 JSON 仍是 `{version:2, plan, state}`，`state.mep` 是新增字段，旧版本打开新文件时被忽略，新版本打开旧文件时补空结构。
- 完整项目 JSON v3 不变。
- 顶装灯具链接是持续同步（见 §7.4），不是一次性迁移；`linkOptOut` 记录用户主动删除的链接，避免重新出现。

## 15. 分阶段

每阶段独立可验收，125-C 上跑完再进下一阶段。

**阶段一 · 设备与点位**
模型、归一化、目录、2D 模式、放置/编辑/删除、挂墙挂顶挂地、标高、2D 符号、3D 简单显示、撤销与保存、助手读写、灯具链接同步。

同一阶段先落地的还有**天花透视**（§8.3）：它只读 `state.ceiling`，与 MEP 无关，先把 `opt.xray`、材质登记表和 `applyXray()` 这层机制做出来并跑通，阶段二接管线时只补墙体和分系统筛选。

验收提前到一张可交付的厨卫点位草图：在 125-C 移动一个插座或水口，定位尺寸、3D、DXF 和点位表当场同步更新。这个闭环跑通后再做回路和正式施工图。

**阶段二 · 回路与管线**
配电箱、回路划分、负荷计算、断路器与线径、路由图、三种走法、电气回路树、给水树、排水有向图、坡度校验、校核规则、问题面板、手工调整、算量、管线透视与分系统筛选。

**阶段三 · 施工图**
系统图、轴测图、图纸集与图框、定位标注、材料表、DWG 图层与导出、PNG 预览、交付说明与待确认清单。

## 16. 验收与测试

零依赖，沿用 `tests/run.mjs` + headless Chrome。

单元与集成：

- `tests/mep-model.mjs`：归一化、非法坐标/标高/重复 ID、回路引用清理、旧数据补空。
- `tests/mep-rules.mjs`：为每条 error/warn 规则准备至少一个违规样本和一个合规样本，断言 code、severity、对象 id。
- `tests/mep-routing.mjs`：正交性、不穿承重墙、门口穿越、折点数、确定性（同输入同输出）、手工点保留。
- `tests/mep-schematic.mjs`：回路数与设备数一致，负荷求和正确。
- `tests/mep-export.mjs`：DXF 含预期图层和实体、坐标有限、图框数量正确、管路是开放折线。
- `tests/plan-roundtrip.mjs`：`rooms[].type` 经过服务端 `validatePlan` 和浏览器 `sanitizePlan` 后仍然保留。
- `tests/selftest.html` 增加浏览器用例：放置、改标高、撤销、刷新保留、助手 op 预览与应用、混合编辑整批回滚。
- `tests/selftest.html` 增加透视用例（§8.3）：开→关后，墙、墙帽、踢脚线、天花面板的 `transparent/opacity/depthWrite/castShadow` 与打开前逐项相等；切换前后场景对象数量不变（证明没走 `buildArch()`）；漫游模式下按钮禁用且不生效；截图路径在透视开启时用普通材质渲染。

125-C 验收：

- 厨卫设备放置后，先应用建议回路，再断言无 error 级 finding。
- 新增用例要接入 `tests/run.mjs` 的执行列表，不能只放文件。
- 回路表与手工核算一致（回路数、每回路设备数、负荷）。
- 管线长度与手工量算偏差在 5% 以内（抽样三条）。
- 导出的 DWG 能在 CAD 中打开，图层、文字、图框完整，开放折线没有多余闭合段；`dwgread` 能读回。
- 待确认清单非空且明确（立管、配电箱位置）。
- 缺现场数据时只能导出草案（图框有醒目标记）；补录立管、配电箱和接入标高后，正式导出通过。
- 用真实 CAD 核对线型、中文说明、图框比例和定位尺寸基准。
- 3D 走查（§8.3）：鸟瞰开透视能看到墙后的插座回路、走顶段和卫生间竖向落管；关掉给水后只剩电气类；关闭透视后墙不透明、阴影正常、天花按原规则显示。天花模式下从上方看到分区、灯位和窗帘盒，同时看到下方家具与地面。

## 17. 风险与待确认

风险：

- **现场条件缺失**：梁位、立管、配电箱、原有管线决定可施工性。缓解：`pending` 一等公民，图上标注，交付说明列出。
- **规范与地方差异**：限值写死会误导。缓解：规则参数化、依据文本、项目覆盖。
- **自动路由失败**：复杂户型可能无解。缓解：失败给 finding、保留手工编辑、不静默生成穿墙路径。
- **图纸可读性**：自动生成的图可能拥挤。缓解：分层、图例、定位尺寸、可调比例，125-C 实测调整。
- **3D 性能**：管路多时几何量大。缓解：简化几何、按需显示、默认关闭。
- **既有灯位迁移**：天花和 MEP 两套模型可能不同步。缓解：链接而不复制，删除双向清理。

已确认（2026-12-02）：

- 弱电：基础 + 安防。网络、电视、电话、对讲面板、弱电箱，加摄像头、门铃、门禁；智能家居只预留点位和电源。
- 材料表：只出量，`state.mep.prices` 保留手工单价字段，不做价目表和导入。
- 给排水轴测图本期出；"待现场确认"清单是正式交付的一部分；地区/物业特殊要求走项目级 `settings` 覆盖；PDF 本期不做，沿用 DWG + PNG。

## 18. 留给实现者

- 具体规则条文、载流量表、管径表、坡度表由实现者核对规范后填入规则表，文档中的数值只是默认值。
- 符号库的具体画法、图框版式、字体字号由实现者按家装施工图习惯确定，125-C 上对照调整。
- 路由网格大小、代价权重、折点惩罚可调，以实现时的实测效果为准。
- 2D 模式的工具栏布局、属性面板分组由实现者按现有界面风格决定。
- 透视的具体不透明度（墙 0.16、天花 0.12 是起点）、按钮位置和键盘快捷键由实现者按 125-C 实际观感调，只要开关前后的还原是逐项精确的。
- 与现有天花编辑器的交互细节（进入/退出、选中互斥、图层开关）由实现者按现有模式实现。
