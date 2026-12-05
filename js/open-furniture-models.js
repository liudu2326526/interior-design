/* Curated standalone GLBs. Reference dimensions are in millimetres. */
(() => {
  'use strict';
  const sources = [
    {id:'poly-haven', name:'Poly Haven', models:[
      {id:'poly-haven-modern-arm-chair', type:'armchair', name:'木框布艺扶手椅', en:'Wood-frame upholstered armchair',
        w:820, d:987, h:1023, color:'#b5aca3', sourceUrl:'https://polyhaven.com/a/modern_arm_chair_01'},
      {id:'poly-haven-modern-coffee-table', type:'coffeetable', name:'石面木框茶几', en:'Stone-top wooden coffee table',
        w:1202, d:600, h:390, color:'#b29c85', sourceUrl:'https://polyhaven.com/a/modern_coffee_table_01'},
    ]},
    {id:'sweet-home-3d', name:'Sweet Home 3D', models:[
      {id:'sweet-home-3d-bookcase', type:'bookshelf', name:'玻璃门木书柜', en:'Glass-door wooden bookcase',
        w:919, d:365, h:1472, color:'#a78156', sourceUrl:'https://blendswap.com/blend/6971'},
      {id:'sweet-home-3d-refrigerator', type:'fridge', name:'不锈钢多门冰箱', en:'Stainless-steel multi-door refrigerator',
        w:900, d:959, h:1723, color:'#c8cacc', sourceUrl:'https://blendswap.com/blend/22597'},
    ]},
    {id:'quaternius', name:'Quaternius', models:[
      {id:'quaternius-bathtub', type:'bathtub', name:'低多边形独立浴缸', en:'Low-poly freestanding bathtub',
        w:1716, d:707, h:554, color:'#e6e1db', sourceUrl:'https://quaternius.com/packs/ultimatehomeinterior.html'},
      {id:'quaternius-toilet', type:'toilet', name:'低多边形马桶', en:'Low-poly toilet',
        w:455, d:643, h:722, color:'#ecebea', sourceUrl:'https://quaternius.com/packs/ultimatehomeinterior.html'},
    ]},
    {id:'kenney', name:'Kenney', models:[
      {id:'kenney-chair-rounded', type:'chair', name:'低多边形圆背餐椅', en:'Low-poly rounded dining chair',
        w:420, d:420, h:955, color:'#ad8661', sourceUrl:'https://kenney.nl/assets/furniture-kit'},
      {id:'kenney-square-coffee-table', type:'coffeetable', name:'低多边形方茶几', en:'Low-poly square coffee table',
        w:800, d:800, h:460, color:'#986644', sourceUrl:'https://kenney.nl/assets/furniture-kit'},
    ]},
  ];

  const byId = new Map();
  const englishNames = new Map();
  const trialModels = new Map(sources.flatMap(({models}) => models.map(model => [model.id,model])));
  const licenseUrls = new Map([
    ['CC0','https://creativecommons.org/publicdomain/zero/1.0/'],
    ['CC0-1.0','https://creativecommons.org/publicdomain/zero/1.0/'],
    ['CC-BY-3.0','https://creativecommons.org/licenses/by/3.0/'],
    ['CC-BY-3.0-US','https://creativecommons.org/licenses/by/3.0/us/'],
    ['Free-Art-1.3','https://artlibre.org/licence/lal/en/'],
  ]);
  const previousIds = new Map([
    ['poly-haven-modern-arm-chair-01','poly-haven-modern-arm-chair'],
    ['poly-haven-modern-coffee-table-01','poly-haven-modern-coffee-table'],
    ['kenney-table-coffee-square','kenney-square-coffee-table'],
    ['Blend Swap CC-0#bookcase','sweet-home-3d-bookcase'],
    ['Blend Swap CC-0#refrigerator','sweet-home-3d-refrigerator'],
  ]);
  const bulk = globalThis.StudioOpenFurnitureCatalog || {};
  const previews = new Set(globalThis.StudioOpenFurniturePreviews);
  const typeLabels = new Map(Object.entries(globalThis.StudioOpenFurnitureTypeLabels || {}));
  delete globalThis.StudioOpenFurnitureCatalog;
  delete globalThis.StudioOpenFurniturePreviews;
  delete globalThis.StudioOpenFurnitureTypeLabels;
  for (const source of sources){
    const incoming = bulk[source.id] || [];
    const incomingIds = new Set(incoming.map(model => previousIds.get(model.id) ?? previousIds.get(model.originId) ?? model.id));
    source.models = [...source.models.filter(model => !incomingIds.has(model.id)), ...incoming];
  }
  for (const [id,name] of [
    ['vinish-dev','Vinish.Dev'],
    ['mastjie','mastjie'],
    ['free-game-3d-assets','Free Game 3D Assets'],
    ['rileyb3d','Rileyb3d'],
    ['mint','Mint'],
    ['kimchistan','KIMCHISTAN STUDIO'],
    ['tiny-treats','Tiny Treats'],
    ['khronos','Khronos glTF Sample Assets'],
  ]){
    if (bulk[id]?.length) sources.push({id,name,models:bulk[id]});
  }
  const groups = sources.map(({id,name:source,models}) => ({id,name:source,en:source,items:models.map(model => {
    const {id:canonicalId,w,d,h,name,en} = model;
    const id = previousIds.get(canonicalId) ?? previousIds.get(model.originId) ?? canonicalId;
    const trial = trialModels.get(id);
    const type = trial?.type || model.type;
    const color = model.color || trial?.color || (type === 'box'
      ? '#eeeeee' : globalThis.InteriorFurnitureCatalog.typeColor(type));
    const license = model.license || 'CC0';
    const revision = model.revision ? `?v=${model.revision}` : '';
    const asset = Object.freeze({...model,id,type,name,en,source,color,license,licenseUrl:model.licenseUrl || licenseUrls.get(license),
      url:`./assets/open-furniture/${model.file || `${id}.glb`}${revision}`,
      previewUrl:previews.has(id) ? `./assets/open-furniture/previews/${id}.webp${revision}` : null});
    byId.set(id, asset);
    if (canonicalId !== id) byId.set(canonicalId, asset);
    englishNames.set(name, en);
    const ceiling = model.ceilingMount;
    return [ceiling || type,name,w,d,color,{id,en,modelId:id,bodyHeight:h,
      ...(ceiling ? {ceiling:{hang:0}} : {baseElevation:model.baseElevation ?? 0}),
      ...(model.handedness ? {handedness:model.handedness} : {}),cabinetOnly:type === 'tvstand'}];
  })}));

  globalThis.App.openFurnitureModels = {
    get: id => byId.get(id),
    englishName: name => englishNames.get(name),
    localizedType: name => typeLabels.get(name) || name,
    category: {id:'open-models',name:'开源模型',en:'Open models',groups},
  };
})();
