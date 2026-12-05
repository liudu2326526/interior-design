import { open, readFile } from 'node:fs/promises';
import '../js/furniture-catalog.js';

const root = new URL('../', import.meta.url);
const typeLabels = JSON.parse(await readFile(new URL('data/open-furniture/type-labels-zh.json',root),'utf8'));
const vendors = [
  {id:'poly-haven', name:'Poly Haven', reference:522},
  {id:'sweet-home-3d', name:'Sweet Home 3D', reference:1602},
  {id:'quaternius', name:'Quaternius', reference:123},
  {id:'kenney', name:'Kenney', reference:140},
  {id:'vinish-dev', name:'Vinish.Dev', reference:37},
  {id:'mastjie', name:'mastjie', reference:25},
  {id:'free-game-3d-assets', name:'Free Game 3D Assets', reference:121},
  {id:'rileyb3d', name:'Rileyb3d', reference:77},
  {id:'mint', name:'Mint', reference:261},
  {id:'kimchistan', name:'KIMCHISTAN STUDIO', reference:360},
  {id:'tiny-treats', name:'Tiny Treats', reference:118},
  {id:'khronos', name:'Khronos glTF Sample Assets', reference:17},
];

const {FURNITURE_CATALOG,typeNames} = globalThis.InteriorFurnitureCatalog;

const relatedKinds = new Set(['furniture', 'fixture', 'lighting', 'appliance', 'bathroom', 'furnishing']);
const otherKinds = new Set([
  'other', 'non-furniture', 'architecture', 'building', 'structure', 'parts', 'person', 'character',
  'vehicle', 'animal', 'nature', 'landscape', 'outdoor', 'tools', 'food', 'industrial', 'prop',
]);
const otherTypes = /^(?:(?:building|structure|architecture)-)?(?:door|window|floor|wall|roof|stairs?|fence|car|train|vehicle|person|animal|tree|tool|weapon)(?:s|[-_].*)?$/i;
const otherLabels = /门窗|门框|窗框|建筑|结构|车辆|交通|人物|角色|动物|自然|植被|工业|户外场景|工具|槽管|食物|食品|饮料|日用品|武器|器皿|门扇|楼梯|墙体|墙面构件|^[门窗]$/;
const nonInteriorEquipment = /^(?:手电与火炬|提灯|室外泛光灯|路灯|Optical Instruments|Lab Equipment|Cameras|Handheld Devices|Retail Machines|Components)$/i;
const furnishingLabels = /家具|椅|凳|沙发|桌|几|床|柜|置物架|搁板|书架|衣架|衣帽架|收纳箱|地毯|窗帘|屏风|床垫|坐垫|抱枕|灯|镜子|挂镜|镜柜|风扇|吊扇|水槽|洗手盆|面盆|台盆|坐便|小便池|马桶|浴缸|淋浴|壁炉|灶|烤箱|微波炉|冰箱|空调|电视|洗衣机|洗碗机|油烟机|热水器|暖气|钢琴|跑步机|盆栽/;
const furnishingCategories = /^(?:卫浴|卫生间|灯具|照明|家电|电子设备|家用电器|厨房家电|浴室设备|收纳|Lighting|Electronics & Appliances|Home appliances)$/i;
const typeKeysByName = new Map(Object.entries(typeNames).map(([key,name]) => [name,key]));

function classified(item) {
  const typeLabel = item.typeLabel?.trim();
  const category = item.category?.trim();
  const label = typeNames[item.type] ?? (typeLabel || category || '未细分模型');
  const kind = item.kind?.trim().toLowerCase();
  const type = typeNames[item.type] ? item.type : typeKeysByName.get(label);
  const related = !otherKinds.has(kind) && !nonInteriorEquipment.test(typeLabel ?? label) && (relatedKinds.has(kind) || Boolean(type) ||
    (!otherTypes.test(item.type) && !otherLabels.test(label) &&
      (furnishingLabels.test(label) || furnishingCategories.test(category ?? ''))));
  return {label:typeNames[type] ?? typeLabels[label] ?? label, related};
}

function assertModel(item, vendor, seenIds) {
  if (!item || [item.id,item.name,item.en,item.type,item.file,item.sourceUrl,item.license]
    .some(value => typeof value !== 'string' || !value.trim())) {
    throw new Error(`${vendor.name} 有字段不完整的模型：${JSON.stringify(item)}`);
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(item.id) || !item.id.startsWith(`${vendor.id}-`) || seenIds.has(item.id)) {
    throw new Error(`模型 ID 无效或重复：${item.id}`);
  }
  if (!/^(?:[A-Za-z0-9][A-Za-z0-9_.-]*\/)*[A-Za-z0-9][A-Za-z0-9_.-]*\.glb$/.test(item.file) ||
    ![item.w,item.d,item.h].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error(`GLB 路径或毫米尺寸无效：${item.id}`);
  }
  seenIds.add(item.id);
}

async function verifyGlb(file) {
  const resource = await open(new URL(file, root), 'r');
  try {
    const header = Buffer.alloc(20);
    const [{bytesRead},{size}] = await Promise.all([resource.read(header,0,header.length,0),resource.stat()]);
    if (bytesRead !== header.length || header.toString('ascii',0,4) !== 'glTF' ||
      header.readUInt32LE(4) !== 2 || header.readUInt32LE(8) !== size ||
      header.toString('ascii',16,20) !== 'JSON' || header.readUInt32LE(12) > size-header.length) {
      throw new Error(`GLB 文件头或长度无效：${file}`);
    }
    const json = Buffer.alloc(header.readUInt32LE(12));
    const chunk = await resource.read(json,0,json.length,header.length);
    if (chunk.bytesRead !== json.length) throw new Error(`GLB 元数据读取不完整：${file}`);
    const {buffers,images} = JSON.parse(json.toString('utf8'));
    if ([...(buffers ?? []),...(images ?? [])].some(entry => entry.uri && !entry.uri.startsWith('data:'))) {
      throw new Error(`GLB 引用了外部几何或贴图：${file}`);
    }
  } finally {
    await resource.close();
  }
}

function addCount(groups, label, source) {
  let row = groups.get(label);
  if (!row) {
    row = {label, total:0, builtIn:0, open:0, sources:{}};
    groups.set(label, row);
  }
  row.total++;
  if (source === 'builtin') row.builtIn++;
  else {
    row.open++;
    row.sources[source] = (row.sources[source] ?? 0) + 1;
  }
}

const options = new Set(process.argv.slice(2));
const supportedOptions = ['--json','--verify-files','--allow-partial'];
for (const option of options) {
  if (!supportedOptions.includes(option)) throw new Error(`不支持的参数：${option}。可用 ${supportedOptions.join('、')}。`);
}

const interiors = new Map();
const accessories = new Map();
const builtInItems = FURNITURE_CATALOG.flatMap(category => category.groups.flatMap(group => group.items));
const seenIds = new Set(builtInItems.map(item => item[5].id));
for (const [type] of builtInItems) addCount(interiors,typeNames[type] || type,'builtin');

const inputs = {};
const inputFiles = new Set();
for (const vendor of vendors) {
  let models;
  try {
    models = JSON.parse(await readFile(new URL(`data/open-furniture/${vendor.id}.json`, root), 'utf8'));
  } catch (error) {
    if (!options.has('--allow-partial') || error.code !== 'ENOENT') throw error;
    continue;
  }
  if (!Array.isArray(models)) throw new Error(`${vendor.name} 模型目录应为数组`);
  for (const item of models) {
    assertModel(item, vendor, seenIds);
    if (inputFiles.has(item.file)) throw new Error(`模型文件重复：${item.file}`);
    inputFiles.add(item.file);
  }
  inputs[vendor.id] = models;
}

// Reuse the editor's compatibility and alias rules when counting visible entries.
globalThis.App = {};
globalThis.StudioOpenFurnitureCatalog = inputs;
await import('../js/open-furniture-models.js');
const catalog = globalThis.App.openFurnitureModels;
const visibleIds = new Set(builtInItems.map(item => item[5].id));
const files = new Set();
const sourceCounts = [];
for (const vendor of vendors) {
  const group = catalog.category.groups.find(group => group.id === vendor.id);
  let furniture = 0;
  for (const entry of group.items) {
    const id = entry[5].modelId;
    const asset = catalog.get(id);
    if (!asset || visibleIds.has(id)) throw new Error(`目录模型缺失或重复：${id}`);
    if (files.has(asset.url)) throw new Error(`目录 GLB 文件重复：${asset.url}`);
    if (options.has('--verify-files')) await verifyGlb(asset.url);
    visibleIds.add(id);
    files.add(asset.url);
    const {label,related} = classified(asset);
    if (related) furniture++;
    addCount(related ? interiors : accessories, label, vendor.id);
  }
  sourceCounts.push({...vendor,open:group.items.length,furniture,others:group.items.length-furniture,
    batchEntries:inputs[vendor.id]?.length ?? null});
}

const order = (a,b) => b.total-a.total || a.label.localeCompare(b.label, 'zh-CN');
const openCount = sourceCounts.reduce((sum,vendor) => sum+vendor.open,0);
const report = {
  builtIn:builtInItems.length,
  open:openCount,
  total:builtInItems.length + openCount,
  openFiles:files.size,
  furnitureCount:builtInItems.length + sourceCounts.reduce((sum,vendor) => sum+vendor.furniture,0),
  otherCount:sourceCounts.reduce((sum,vendor) => sum+vendor.others,0),
  sourceCounts,
  furniture:[...interiors.values()].sort(order),
  otherModels:[...accessories.values()].sort(order),
};

if (options.has('--json')) {
  console.log(JSON.stringify(report,null,2));
} else {
  const escapeCell = value => String(value).replaceAll('|','\\|').replace(/[\r\n]+/g,' ');
  const markdownTable = (headers, rows) => [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map((_,index) => index ? '---:' : '---').join(' | ')} |`,
    ...rows.map(row => `| ${row.map(escapeCell).join(' | ')} |`),
  ].join('\n');
  const breakdown = rows => markdownTable(['类型','内置','开源',...vendors.map(vendor => vendor.name),'合计'], rows.map(row => [
    row.label, row.builtIn, row.open, ...vendors.map(vendor => row.sources[vendor.id] ?? 0), row.total,
  ]));
  console.log([
    '# 3D 家具与组件库数量',
    '',
    `当前目录共 **${report.total} 条**，含内置 ${report.builtIn} 条和开源模型 ${report.open} 条。家具及室内配套共 ${report.furnitureCount} 条，其他模型共 ${report.otherCount} 条。`,
    '',
    '按工作台目录条目计数。同一款的独立尺寸、样式和组合各计一条。同一模型的其他文件格式、旧项目兼容标识和个人素材不计入。数量未按跨来源的几何相似度合并。',
    '',
    markdownTable(['来源','库中条目','家具及室内配套','其他模型','此前核对的目录数量'],sourceCounts.map(source => [
      source.name, source.open, source.furniture, source.others, source.reference,
    ])),
    '',
    '## 家具及室内配套',
    '',
    breakdown(report.furniture),
    '',
    '## 其他模型',
    '',
    breakdown(report.otherModels),
  ].join('\n'));
}
