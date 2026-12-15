/* 材质目录：家具部位、地面与墙面可选的饰面。贴图为 Poly Haven CC0 1k JPEG，来源与处理见 assets/materials/README.md。
 * - swatch：不带 tint 时的显示色。保留原色的条目取贴图平均色，可调色条目取默认推荐色。
 * - tintable：可调色条目的底色贴图只存灰度，按 tint × 贴图 ÷ average 着色，平均后正好是所选颜色。
 * - average：底色贴图在线性空间的平均色，以 sRGB 十六进制记录。
 * - roughness：期望的平均粗糙度，也是无贴图时的取值。roughAverage 是粗糙度贴图的均值；
 *   three.js 把 roughness 与贴图相乘，加载贴图时取 roughness ÷ roughAverage 即可保持期望均值。
 * - sizeMm：一张贴图铺贴的真实尺寸。地砖按产品模数设定，可能与扫描原尺寸不同（见 README）。 */
(() => {
  'use strict';
  const VERSION = '1';
  const SEAT = ['upholstery', 'pillows', 'bedding'];
  const CASE = ['frame', 'legs', 'body'];

  const tex = (id, slug, title, author, entry) => ({
    id, metalness:0, ...entry, price:null,
    maps:{color:`assets/materials/${id}/color.jpg`, normal:`assets/materials/${id}/normal.jpg`, rough:`assets/materials/${id}/rough.jpg`},
    source:{title, url:'https://polyhaven.com/a/' + slug, author, license:'CC0-1.0'},
  });
  const solid = (id, entry) => ({id, tintable:true, metalness:0, normalScale:0, ...entry, price:null});

  const entries = [
    tex('rough-linen', 'rough_linen', 'Rough Linen', 'colormass, Rico Cilliers', {
      name:'粗纺亚麻', en:'Rough linen', kind:'fabric', surfaces:[...SEAT, 'rug', 'fabric'], tintable:true,
      swatch:'#d8cfc0', tints:['#d8cfc0', '#ece6db', '#b7c4b0', '#8e9cad', '#a77b62', '#5f6266'],
      average:'#a9a9a9', roughAverage:0.72, sizeMm:[271, 271], roughness:0.9, normalScale:0.6,
    }),
    tex('herringbone-wool', 'poly_wool_herringbone', 'Poly Wool Herringbone', 'colormass, Rico Cilliers', {
      name:'人字纹羊毛混纺', en:'Herringbone wool blend', kind:'fabric', surfaces:[...SEAT, 'rug', 'fabric'], tintable:true,
      swatch:'#8d8a86', tints:['#8d8a86', '#c9c2b6', '#5d6670', '#6e7a63', '#3f3d3b'],
      average:'#767676', roughAverage:0.86, sizeMm:[270, 276], roughness:0.9, normalScale:0.7,
    }),
    tex('wool-boucle', 'wool_boucle', 'Wool Boucle', 'colormass, Rico Cilliers', {
      name:'格纹圈圈绒', en:'Checked bouclé', kind:'fabric', surfaces:[...SEAT, 'rug'], tintable:true,
      swatch:'#cfc8bc', tints:['#cfc8bc', '#e6dfd2', '#9e8f7c', '#6d7480'],
      average:'#7e7e7e', roughAverage:0.66, sizeMm:[315, 390], roughness:0.95, normalScale:0.8,
    }),
    tex('velvet', 'velour_velvet', 'Velour Velvet', 'colormass, Rico Cilliers', {
      name:'丝绒', en:'Velvet', kind:'fabric', surfaces:[...SEAT, 'rug', 'fabric'], tintable:true,
      swatch:'#7d8f86', tints:['#7d8f86', '#c9a77c', '#b4645a', '#3f4f68', '#d8c9b8'],
      average:'#606060', roughAverage:0.73, sizeMm:[284, 273], roughness:0.8, normalScale:0.5,
    }),
    tex('teddy-fleece', 'curly_teddy_natural', 'Curly Teddy Natural', 'colormass, Rico Cilliers', {
      name:'泰迪绒', en:'Teddy fleece', kind:'fabric', surfaces:[...SEAT, 'rug'], tintable:true,
      swatch:'#ece1cf', tints:['#ece1cf', '#f4f0e8', '#cdb79c', '#a99c8c'],
      average:'#d6d6d6', roughAverage:0.7, sizeMm:[336, 331], roughness:0.95, normalScale:0.9,
    }),
    tex('brown-leather', 'brown_leather', 'Brown Leather', 'Rob Tuytel', {
      name:'棕色复古皮革', en:'Vintage brown leather', kind:'leather', surfaces:SEAT, tintable:false,
      swatch:'#512e11', tints:['#512e11'],
      average:'#512e11', roughAverage:0.66, sizeMm:[400, 400], roughness:0.55, normalScale:0.6,
    }),
    tex('smooth-leather', 'leather_white', 'Leather White', 'Rob Tuytel', {
      name:'光面皮革', en:'Smooth leather', kind:'leather', surfaces:SEAT, tintable:true,
      swatch:'#e9e3d9', tints:['#e9e3d9', '#a0703f', '#6b4630', '#2f2b29', '#8a8f86'],
      average:'#939393', roughAverage:0.62, sizeMm:[300, 300], roughness:0.45, normalScale:0.4,
    }),
    // 扫描件偏灰，按可调色处理，默认染成胡桃木的暖棕色。
    tex('walnut-veneer', 'american_walnut_veneer', 'American Walnut Veneer', 'Jenelle van Heerden', {
      name:'美国黑胡桃木皮', en:'American walnut veneer', kind:'wood', surfaces:[...CASE, 'top', 'wall'], tintable:true,
      swatch:'#6b4c38', tints:['#6b4c38', '#4e3628', '#85654d'],
      average:'#6f6f6f', roughAverage:0.56, sizeMm:[1000, 1000], roughness:0.5, normalScale:0.3,
    }),
    tex('oak-veneer', 'oak_veneer_01', 'Oak Veneer 01', 'Jenelle van Heerden', {
      name:'橡木木皮', en:'Oak veneer', kind:'wood', surfaces:[...CASE, 'top', 'wall'], tintable:false,
      swatch:'#a27f59', tints:['#a27f59'],
      average:'#a27f59', roughAverage:0.53, sizeMm:[1830, 1830], roughness:0.55, normalScale:0.3,
    }),
    tex('maple-veneer', 'white_maple_veneer', 'White Maple Veneer', 'Jenelle van Heerden', {
      name:'白枫木皮', en:'White maple veneer', kind:'wood', surfaces:[...CASE, 'top', 'wall'], tintable:false,
      swatch:'#e3d4b9', tints:['#e3d4b9'],
      average:'#e3d4b9', roughAverage:0.77, sizeMm:[1000, 1000], roughness:0.55, normalScale:0.25,
    }),
    // 地面：每个计价键的第一个条目是 defaultFine 的默认饰面。
    tex('oak-floor', 'laminate_floor_02', 'Laminate Floor 02', 'Charlotte Baglioni, Dario Barresi', {
      name:'浅橡木长条地板', en:'Light oak plank floor', kind:'floor-wood', surfaces:['floor'], floorMat:'wood', tintable:false,
      swatch:'#9c8164', tints:['#9c8164'],
      average:'#9c8164', roughAverage:0.38, sizeMm:[1700, 1700], roughness:0.45, normalScale:0.4,
    }),
    tex('herringbone-parquet', 'herringbone_parquet', 'Herringbone Parquet', 'Sergej Majboroda, Jenelle van Heerden', {
      name:'人字拼木地板', en:'Herringbone parquet', kind:'floor-wood', surfaces:['floor'], floorMat:'wood', tintable:false,
      swatch:'#94704e', tints:['#94704e'],
      average:'#94704e', roughAverage:0.1, sizeMm:[3400, 3400], roughness:0.4, normalScale:0.4,
    }),
    tex('walnut-floor', 'wood_floor', 'Wood Floor', 'Dimitrios Savva', {
      name:'胡桃色实木地板', en:'Walnut-tone plank floor', kind:'floor-wood', surfaces:['floor'], floorMat:'walnut', tintable:false,
      swatch:'#816043', tints:['#816043'],
      average:'#816043', roughAverage:0.47, sizeMm:[1700, 1700], roughness:0.45, normalScale:0.4,
    }),
    tex('tile-800', 'granite_tile_03', 'Granite Tile 03', 'Charlotte Baglioni', {
      name:'800 麻点石纹砖', en:'800 speckled stone-look tile', kind:'floor-tile', surfaces:['floor', 'wall'], floorMat:'tile800', tintable:true,
      swatch:'#ebe6dc', tints:['#ebe6dc', '#f3f1ec', '#d9d4cb', '#b9b6b0', '#8d8a85'],
      average:'#5e5e5e', roughAverage:0.9, sizeMm:[2400, 1600], roughness:0.3, normalScale:0.35,
    }),
    tex('tile-600', 'grey_tiles', 'Grey Tiles', 'Amal Kumar', {
      name:'600 哑光水泥砖', en:'600 matte cement tile', kind:'floor-tile', surfaces:['floor', 'wall'], floorMat:'tile600', tintable:true,
      swatch:'#dfe3e1', tints:['#dfe3e1', '#ebe6dc', '#c9c6c0', '#8c8a86'],
      average:'#636363', roughAverage:0.82, sizeMm:[2400, 2400], roughness:0.55, normalScale:0.35,
    }),
    tex('cream-marble', 'marble_01', 'Marble 01', 'Rob Tuytel', {
      name:'米黄大理石砖', en:'Cream marble tile', kind:'floor-stone', surfaces:['floor', 'wall'], floorMat:'marble', tintable:true,
      swatch:'#e8e1d3', tints:['#e8e1d3', '#d8c9ad', '#c2ad89'],
      average:'#a0a0a0', roughAverage:0.51, sizeMm:[1500, 1500], roughness:0.45, normalScale:0.3,
    }),
    tex('antislip-tile', 'anti_skid_tiles', 'Anti Skid Tiles', 'Amal Kumar', {
      name:'300 防滑砖', en:'300 anti-slip tile', kind:'floor-tile', surfaces:['floor'], floorMat:'antislip', tintable:true,
      swatch:'#d3d8d4', tints:['#d3d8d4', '#e2ddd3', '#a9a49b', '#6f6d69'],
      average:'#707070', roughAverage:0.55, sizeMm:[1800, 1800], roughness:0.7, normalScale:0.5,
    }),
    tex('terrazzo', 'terrazzo_tiles', 'Terrazzo Tiles', 'Amal Kumar', {
      name:'水磨石', en:'Terrazzo', kind:'stone', surfaces:['top', 'floor', 'wall'], floorMat:'terrazzo', tintable:true,
      swatch:'#e6dfd3', tints:['#e6dfd3', '#f0ece4', '#cfc6ba', '#b8a99a', '#8a8580'],
      average:'#757575', roughAverage:0.28, sizeMm:[2000, 2000], roughness:0.35, normalScale:0.25,
    }),
    tex('loop-carpet', 'terry_cloth', 'Terry Cloth', 'colormass, Rico Cilliers', {
      name:'圈绒地毯', en:'Loop-pile carpet', kind:'carpet', surfaces:['floor', 'rug'], floorMat:'carpet', tintable:true,
      swatch:'#c9c3d3', tints:['#c9c3d3', '#d9cbb8', '#9a9187', '#6c7480', '#4a4846'],
      average:'#494949', roughAverage:0.69, sizeMm:[367, 363], roughness:0.95, normalScale:0.8,
    }),
    tex('white-stucco', 'white_stucco', 'White Stucco', 'Amal Kumar', {
      name:'白色肌理漆', en:'White stucco', kind:'plaster', surfaces:['wall'], tintable:true,
      swatch:'#f2efe9', tints:['#f2efe9', '#ece4d6', '#dcd8d0', '#c9cfc4'],
      average:'#d4d4d4', roughAverage:0.88, sizeMm:[1998, 1998], roughness:0.9, normalScale:0.2,
    }),
    tex('mottled-plaster', 'white_plaster_02', 'White Plaster 02', 'Rob Tuytel', {
      name:'灰泥艺术漆', en:'Mottled plaster', kind:'plaster', surfaces:['wall'], tintable:true,
      swatch:'#e4ded3', tints:['#e4ded3', '#d8cbb6', '#bdb8ae', '#a8a297'],
      average:'#888888', roughAverage:0.91, sizeMm:[1000, 1000], roughness:0.9, normalScale:0.25,
    }),
    tex('grey-plaster', 'painted_plaster_wall', 'Painted Plaster Wall', 'Amal Kumar', {
      name:'浅灰抹灰', en:'Pale grey plaster', kind:'plaster', surfaces:['wall'], tintable:true,
      swatch:'#c9c6c1', tints:['#c9c6c1', '#b3b0ab', '#d9d3c8', '#9a9893'],
      average:'#a4a4a4', roughAverage:0.92, sizeMm:[2000, 2000], roughness:0.85, normalScale:0.2,
    }),
    solid('matte-white-lacquer', {name:'哑光白烤漆', en:'Matte white lacquer', kind:'paint', surfaces:[...CASE, 'top'],
      swatch:'#f1efea', tints:['#f1efea', '#e6e1d8', '#d9d6d0'], roughness:0.55}),
    solid('warm-grey-lacquer', {name:'暖灰烤漆', en:'Warm grey lacquer', kind:'paint', surfaces:[...CASE, 'top'],
      swatch:'#b7afa4', tints:['#b7afa4', '#8f877c', '#cfc8bd', '#5e5a55'], roughness:0.5}),
    solid('black-metal', {name:'黑色哑光金属', en:'Matte black metal', kind:'metal', surfaces:CASE,
      swatch:'#2b2b2a', tints:['#2b2b2a', '#3d3b38'], roughness:0.55, metalness:0.6}),
    solid('brushed-steel', {name:'拉丝不锈钢', en:'Brushed stainless steel', kind:'metal', surfaces:CASE, tintable:false,
      swatch:'#b9bcbe', tints:['#b9bcbe'], roughness:0.35, metalness:1}),
    solid('brushed-brass', {name:'拉丝黄铜', en:'Brushed brass', kind:'metal', surfaces:CASE, tintable:false,
      swatch:'#b8955a', tints:['#b8955a'], roughness:0.35, metalness:1}),
    solid('white-paint', {name:'白色乳胶漆', en:'White emulsion paint', kind:'paint', surfaces:['wall'],
      swatch:'#f4f2ed', tints:['#f4f2ed', '#f7f4ec', '#eef0f0'], roughness:0.9}),
    solid('warm-grey-paint', {name:'暖灰乳胶漆', en:'Warm grey emulsion paint', kind:'paint', surfaces:['wall'],
      swatch:'#d6d0c6', tints:['#d6d0c6', '#c4bdb2', '#e2ddd5'], roughness:0.9}),
    solid('sage-paint', {name:'鼠尾草绿乳胶漆', en:'Sage green emulsion paint', kind:'paint', surfaces:['wall'],
      swatch:'#b9c2ad', tints:['#b9c2ad', '#a3ae98', '#cfd5c4'], roughness:0.9}),
  ];

  const freeze = value => {
    if (value && typeof value === 'object') Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  freeze(entries);
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  // 精细预览在用户未指定时自动换上的饰面；框架、腿脚、柜体和台面保留程序模型原色。
  const AUTO = {upholstery:'rough-linen', pillows:'velvet', bedding:'rough-linen', rug:'loop-carpet', wall:'white-stucco', fabric:'rough-linen'};

  const list = ({surface, kind} = {}) => entries.filter(entry =>
    (!surface || entry.surfaces.includes(surface)) && (!kind || entry.kind === kind));
  const get = id => byId.get(id) || null;
  const forSurface = surface => list({surface});
  const url = path => path + (path.includes('?') ? '&' : '?') + 'v=' + VERSION;

  // 接受 '#rgb'、'#rrggbb'、0xrrggbb 或 THREE.Color，返回小写 #rrggbb。
  function hex(color){
    if (color?.isColor) return '#' + color.getHexString();
    if (Number.isInteger(color) && color >= 0 && color <= 0xffffff) return '#' + color.toString(16).padStart(6, '0');
    if (typeof color !== 'string') return null;
    const value = color.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(value)) return value;
    return /^#[0-9a-f]{3}$/.test(value) ? '#' + [...value.slice(1)].map(c => c + c).join('') : null;
  }

  // 程序生成的瓷砖、石材地面已按计价规格画出砖缝，扫描贴图的砖块尺寸对不上，默认只换木地板和地毯。
  const AUTO_FLOORS = new Set(['wood', 'walnut', 'carpet']);

  // 返回 Finish 或 null（保留原材质）。地面按程序地面的计价键选饰面，不带 tint，显示目录 swatch。
  function defaultFine({surface, color, floorKind} = {}){
    if (surface === 'floor'){
      const entry = AUTO_FLOORS.has(floorKind) ? entries.find(item => item.floorMat === floorKind) : null;
      return entry ? {assetId:entry.id} : null;
    }
    const id = AUTO[surface];
    if (!id) return null;
    const tint = hex(color);
    return tint ? {assetId:id, tint} : {assetId:id};
  }

  const api = {version:VERSION, list, get, forSurface, defaultFine, url};
  globalThis.InteriorAppearanceCatalog = api;
  if (globalThis.App) globalThis.App.appearanceCatalog = api;
})();
