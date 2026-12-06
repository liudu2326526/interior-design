const hostTypes = new Set([
  'cabinet', 'coffeetable', 'counter', 'desk', 'dresser', 'island', 'nightstand',
  'roundtable', 'shoecab', 'sidetable', 'table', 'tvstand',
]);

// The GLB bounds do not give a usable top plane for these otherwise table- or cabinet-like assets.
const irregularTops = new Set([
  'poly-haven-chinese-console-table',
  'poly-haven-classicconsole-01',
  'poly-haven-coffee-table-round-01',
  'poly-haven-dining-table',
  'poly-haven-side-table-tall-01',
  'poly-haven-vintage-wooden-drawer-01',
  'poly-haven-wooden-picnic-table',
  'sweet-home-3d-blendswap-cc-0-desk',
  'sweet-home-3d-blendswap-cc-0-tablewithtablecloth',
  'sweet-home-3d-blendswap-cc-0-technicaltable2',
  'sweet-home-3d-blendswap-cc-by-chest',
  'sweet-home-3d-blendswap-cc-by-kitchendrawerscabinet',
  'sweet-home-3d-blendswap-cc-by-kitchenlowercabinet',
  'sweet-home-3d-blendswap-cc-by-kitchensmalllowercabinet',
  'sweet-home-3d-contributions-barcusisine',
  'sweet-home-3d-contributions-blackdecktable',
  'sweet-home-3d-contributions-bureauinfoouvert',
  'sweet-home-3d-contributions-bureauinformatique',
  'sweet-home-3d-contributions-bureauecolier',
  'sweet-home-3d-contributions-counter',
  'sweet-home-3d-contributions-desk',
  'sweet-home-3d-contributions-kitchenisland',
  'sweet-home-3d-contributions-roundtable',
  'sweet-home-3d-contributions-shelving',
  'sweet-home-3d-contributions-tablecuisine',
  'sweet-home-3d-contributions-tablegnome',
  'sweet-home-3d-default-tvunit',
  'sweet-home-3d-lucapresidente-angolo80w',
  'sweet-home-3d-lucapresidente-comodinosinistrociliegio',
  'sweet-home-3d-lucapresidente-raccordo80w',
  'sweet-home-3d-scopia-coffee-table',
  'sweet-home-3d-scopia-hospital-table-on-wheels',
  'sweet-home-3d-scopia-waitress-table-on-wheels',
  'kenney-desk-corner',
  'kenney-kitchen-bar-end',
  'kenney-kitchen-cabinet',
  'kenney-kitchen-cabinet-drawer',
  'kenney-table-round',
]);

// These upper surfaces contain an ellipse in the GLB footprint. Labelled round pieces can have different geometry.
const ellipticTops = new Set([
  'poly-haven-round-wooden-table-01',
  'poly-haven-round-wooden-table-02',
  'poly-haven-woodentable-02',
  'sweet-home-3d-blendswap-cc-0-oaktable',
  'sweet-home-3d-blendswap-cc-by-cafe-set-mota-table',
  'sweet-home-3d-contributions-roundtable2',
  'sweet-home-3d-contributions-tablecuisine2',
  'sweet-home-3d-default-coffeetable',
  'sweet-home-3d-default-roundtable',
  'sweet-home-3d-katorlegaz-cafe-table',
  'sweet-home-3d-scopia-round-table',
  'quaternius-table-round-large',
  'quaternius-table-round-small',
  'quaternius-table-round-small2',
]);

// Reviewed models whose upstream labels, types, or reference elevations do not identify tabletop use.
const confirmedProps = new Set([
  'kimchistan-adm007-pen-and-pencil-cup',
  'kimchistan-adm012-desktop-laminator',
  'kimchistan-art029-roll-up-pencil-case',
  'kimchistan-art030-colored-pencil',
  'kimchistan-lrn013-bead-maze-tabletop-toy',
  'kimchistan-lrn033-sand-timer',
  'kimchistan-lrn049-tabletop-mini-greenhouse',
  'kimchistan-ply052-tabletop-puppet-theater',
  'khronos-diffuse-transmission-teacup',
  'khronos-glass-hurricane-candle-holder',
  'khronos-glass-vase-flowers',
  'khronos-iridescence-lamp',
  'khronos-iridescent-dish-with-olives',
  'khronos-lights-punctual-lamp',
  'khronos-stained-glass-lamp',
  'mint-picture-frame',
  'mint-sand-hourglass',
  'mint-wooden-cutting-board',
  'poly-haven-standing-picture-frame-01',
  'poly-haven-standing-picture-frame-02',
  'rileyb3d-air-freshener',
  'rileyb3d-detergent-bottle',
  'rileyb3d-geometric-table-lamp',
  'rileyb3d-motel-lamp',
  'rileyb3d-motel-soap-a',
  'rileyb3d-motel-soap-b',
  'rileyb3d-motel-soap-c',
  'rileyb3d-motel-soap-d',
  'rileyb3d-paper-roll',
  'rileyb3d-quorum-grgl-coffee-maker',
  'rileyb3d-quorum-soap-dispenser',
  'rileyb3d-rotary-phone',
  'rileyb3d-soap-dispenser',
  'rileyb3d-tapered-table-lamp',
  'sweet-home-3d-blendswap-cc-0-cactus',
  'sweet-home-3d-blendswap-cc-0-cartoon-biplane',
  'sweet-home-3d-blendswap-cc-0-deer',
  'sweet-home-3d-blendswap-cc-0-headphones',
  'sweet-home-3d-blendswap-cc-0-iphone',
  'sweet-home-3d-blendswap-cc-0-riggedfan',
  'sweet-home-3d-blendswap-cc-0-tablefan',
  'sweet-home-3d-blendswap-cc-0-woodtoy',
  'sweet-home-3d-blendswap-cc-by-carrito-de-madera',
  'sweet-home-3d-blendswap-cc-by-gift',
  'sweet-home-3d-blendswap-cc-by-luckybamboo',
  'sweet-home-3d-blendswap-cc-by-mobile',
  'sweet-home-3d-blendswap-cc-by-tabletennisbat',
  'sweet-home-3d-blendswap-cc-by-toytrain',
  'sweet-home-3d-blendswap-cc-by-wirelessofficephone3',
  'sweet-home-3d-contributions-citrouille',
  'sweet-home-3d-contributions-p40',
  'sweet-home-3d-default-oven',
  'sweet-home-3d-scopia-bandeja',
  'sweet-home-3d-scopia-cendrier',
  'sweet-home-3d-scopia-penbox',
  'sweet-home-3d-scopia-phone',
  'sweet-home-3d-scopia-small-oven',
  'vinish-dev-cookware',
  'vinish-dev-cutting-board',
  'vinish-dev-rubber-duck',
  'vinish-dev-soap-set',
]);

// The arm lamp needs an edge clamp and the knife rack needs a wall mount.
const propsWithoutFreestandingBase = new Set([
  'poly-haven-desk-lamp-arm-01',
  'sweet-home-3d-blendswap-cc-0-knifestandswap',
]);

const tabletopLabels = new Set([
  'Alarm Clocks', 'Animal Figures', 'Books', 'Bottles & Wine', 'Bowls', 'Bread & Baked Goods',
  'Cakes & Pastries', 'Cards & Postcards', 'Cups & Goblets', 'Cutting Boards', 'Flasks & Thermoses', 'Fruit',
  'Jugs & Bottles', 'Jugs & Pitchers', 'Mantel Clocks', 'Notebooks & Pads', 'Packaged & Pantry',
  'Plates', 'Pots & Pans', 'Tea & Coffee Sets', 'Tins', 'Toys', 'Vegetables', 'Wooden Utensils',
  '书籍', '书籍文具', '台灯', '咖啡机', '厨具餐具', '微波炉', '搅拌机', '收音机', '收音机与音响',
  '显示器', '烤面包机', '烧水壶', '电饭煲', '电脑', '花瓶摆件', '金属花瓶', '键盘', '陶瓷花瓶',
  '音箱', '餐具', '鼠标',
]);

const tabletopItemName = /咖啡机|咖啡水壶|电热水壶|烧水壶|料理机|搅拌机|多士炉|吐司机|烤面包机|台灯|台扇|闹钟|马克杯|面纸盒|纸巾盒|平板电脑|遥控器|桌面摆件|\b(?:blender|bread box|coffee (?:maker|machine|press|mug)|computer monitor|desk lamp|dvd player|espresso kettle|inkjet printer|laptop|pc tower|playstation|table lamp|tablet|tissue box|toaster|video projector)\b/i;
const mountedOrFloor = /壁挂|壁灯|壁装|挂钟|挂架|落地|吊灯|吊扇|顶装|吸顶|嵌入式|门面板|大型落地|\b(?:wall(?:[ -](?:mounted|mount))?|ceiling|recessed|built[ -]in|floor(?:[ -]?standing)?|freestanding|oven front)\b/i;
const invalidHostName = /电视柜与电视|婴儿护理台|台球桌|乒乓球桌|足球台|脚凳|半圆|转角|内角|外角|圆角地柜|弧角|侧端件|冰柜|镜柜|壁柜|壁架|壁挂|吊柜|吊架|上柜|带.*(?:水槽|洗手盆|炉灶|灶台|座椅)|\b(?:changing table|corner (?:cabinet|shelves|desk)|cupboard mirror|half[ -]round|mirror cabinet|picnic table|pool table|shelf extension|upper (?:corner |kitchen )?cabinet|wall cabinet)\b/i;
const nonTabletopKinds = new Set(['architecture', 'landscape', 'outdoor', 'person', 'vehicle']);
const nonTabletopCategories = new Set(['人物', '建筑构件', '户外', '楼梯', '车辆', '车辆与交通', '门窗', '顶装灯具']);

export function classifyOpenFurniturePlacement(model){
  const {id, type, typeLabel, category, kind, baseElevation, w, d, h} = model;
  const label = typeLabel || category;
  const name = `${model.name || ''} ${model.en || ''}`;
  if (model.opening || model.ceilingMount || propsWithoutFreestandingBase.has(id)) return 'none';
  if (confirmedProps.has(id)) return 'prop';

  if (hostTypes.has(type) || label === '工作台'){
    // Raised units and very tall furniture cannot use the model's highest point as a design work surface.
    if (baseElevation > 0 || h < 240 || h > 1150 || irregularTops.has(id) || invalidHostName.test(name)) return 'none';
    return 'host';
  }

  if (type === 'tv') return baseElevation > 0 || mountedOrFloor.test(name) || /电视置物柜|影音柜|组合电视柜|\b(?:television cabinet|tv center|tv shelf unit)\b/i.test(name) ? 'none' : 'prop';
  if (type === 'plant') return Math.max(w,d,h) <= 450 ? 'prop' : 'none';
  if (type !== 'box') return undefined;
  if (baseElevation > 0 || nonTabletopKinds.has(kind) || nonTabletopCategories.has(category) || mountedOrFloor.test(name)) return 'none';
  // A recognized desktop lamp or monitor can be taller/wider than common small props.
  const limit = ['台灯', '显示器'].includes(label) ? 950 : 650;
  if (Math.max(w,d,h) <= limit && (tabletopLabels.has(label) || tabletopItemName.test(name))) return 'prop';
  return undefined;
}

export function classifyOpenFurnitureSurfaceShape(model){
  return ellipticTops.has(model.id) && classifyOpenFurniturePlacement(model) === 'host' ? 'ellipse' : undefined;
}
