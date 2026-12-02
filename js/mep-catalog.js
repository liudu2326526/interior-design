/* Residential MEP symbols, device defaults and port templates. Dimensions are in millimetres. */
(() => {
  'use strict';
  const systems = Object.freeze({
    power:{name:'强电', en:'Power', color:'#c83d41'},
    lighting:{name:'照明', en:'Lighting', color:'#c57912'},
    weak:{name:'弱电', en:'Low voltage', color:'#2863a7'},
    supplyCold:{name:'冷水', en:'Cold water', color:'#13849a'},
    supplyHot:{name:'热水', en:'Hot water', color:'#b63b7e'},
    drain:{name:'排水', en:'Drainage', color:'#855538'},
    gas:{name:'燃气', en:'Gas', color:'#737319'},
  });
  const roomTypes = Object.freeze(['living','dining','bedroom','kitchen','bathroom','balcony','hallway','storage','study','terrace','other']);
  const circuitKinds = Object.freeze(['lighting','socketGeneral','kitchen','bathroom','ac','waterHeater','floorHeat','weak']);
  const port = (id, medium, diameter, z=0) => Object.freeze({id,medium,x:0,y:0,z,...(diameter ? {diameter} : {})});
  const wire = Object.freeze([port('L','wireL'),port('N','wireN'),port('PE','wirePE')]);
  const signal = Object.freeze([port('data','control')]);
  const cold = port('cold','cold',15), hot = port('hot','hot',15);
  const model = (name,en,system,mount,elevation,[width,height,depth],icon,ports,spec={},linkOnly=false) => Object.freeze({
    name,en,system,mount,elevation,height,width,depth,icon,ports:Object.freeze(ports),spec:Object.freeze(spec),linkOnly,
  });
  const panel = [400,200,80], outlet = [86,86,23], water = [45,45,45], drain = [75,75,75];
  const devices = Object.freeze({
    panel:model('户内配电箱','Distribution board','power','wall',1700,panel,'panel',wire),
    weakPanel:model('弱电箱','Low-voltage cabinet','weak','wall',500,[300,400,100],'panel',signal),
    switch:model('开关','Switch','lighting','wall',1300,outlet,'switch',[port('L','wireL'),port('out','control')]),
    socket:model('五孔插座','Socket','power','wall',300,outlet,'socket',wire,{ratedA:10}),
    socket16:model('16A 三孔插座','16 A socket','power','wall',300,outlet,'socket',wire,{ratedA:16}),
    socketKitchen:model('厨房台面插座','Kitchen counter socket','power','wall',1150,outlet,'socket',wire,{ratedA:10}),
    socketWater:model('防溅插座','Splash-protected socket','power','wall',1300,outlet,'socket',wire,{ratedA:10}),
    floorSocket:model('地插','Floor socket','power','floor',0,[120,120,40],'socket',wire,{ratedA:10}),
    acWall:model('壁挂空调插座','High AC socket','power','wall',2200,outlet,'socket',wire,{ratedA:16}),
    acFloor:model('柜机插座','Floor AC socket','power','wall',300,outlet,'socket',wire,{ratedA:16}),
    heaterSocket:model('电热水器插座','Water heater socket','power','wall',1800,outlet,'socket',wire,{ratedA:16}),
    floorHeatPanel:model('地暖温控','Heating thermostat','power','wall',1300,outlet,'panel',wire),
    sconce:model('壁灯','Wall light','lighting','wall',1800,[150,150,75],'light',wire),
    mirrorLight:model('镜前灯','Mirror light','lighting','wall',1800,[600,60,60],'light',wire),
    downlight:model('筒灯','Downlight','lighting','ceiling',2800,[90,30,90],'light',wire,{},true),
    spotlight:model('射灯','Spotlight','lighting','ceiling',2800,[100,100,100],'light',wire,{},true),
    pendant:model('吊灯','Pendant','lighting','ceiling',2800,[400,150,400],'light',wire,{},true),
    strip:model('灯带','Light strip','lighting','ceiling',2800,[1200,30,45],'light',wire),
    network:model('网络面板','Data outlet','weak','wall',300,outlet,'data',signal),
    tv:model('电视面板','TV outlet','weak','wall',300,outlet,'data',signal),
    phone:model('电话面板','Telephone outlet','weak','wall',300,outlet,'data',signal),
    intercom:model('对讲面板','Intercom','weak','wall',1300,outlet,'data',signal),
    camera:model('摄像头','Camera','weak','wall',2500,outlet,'data',signal),
    doorbell:model('门铃','Doorbell','weak','wall',1300,outlet,'data',signal),
    accessControl:model('门禁','Access control','weak','wall',1300,outlet,'data',signal),
    waterMeter:model('水表','Water meter','supplyCold','wall',1000,[180,100,100],'water',[port('in','cold',25),port('out','cold',25)]),
    mainValve:model('入户总阀','Water shutoff','supplyCold','wall',1000,[90,90,90],'water',[port('in','cold',25),port('out','cold',25)]),
    tapCold:model('冷水口','Cold-water outlet','supplyCold','wall',500,water,'water',[cold]),
    tapHot:model('热水口','Hot-water outlet','supplyHot','wall',500,water,'water',[hot]),
    washerTap:model('洗衣机龙头','Washer tap','supplyCold','wall',1100,water,'water',[cold]),
    showerValve:model('淋浴混水阀','Shower mixer','supplyCold','wall',1100,[150,60,50],'water',[cold,hot]),
    toiletInlet:model('马桶给水','WC supply','supplyCold','wall',300,water,'water',[cold]),
    heaterGas:model('燃气热水器','Gas water heater','supplyHot','wall',1600,[380,550,180],'water',
      [port('coldIn','cold',20),port('hotOut','hot',20),port('gasIn','gas',15)]),
    heaterElec:model('电热水器','Electric water heater','supplyHot','wall',1800,[650,350,350],'water',
      [port('coldIn','cold',20),port('hotOut','hot',20),...wire]),
    manifold:model('分水器','Water manifold','supplyCold','wall',300,[350,70,70],'water',[port('in','cold',20),port('out','cold',15)]),
    floorDrain:model('地漏','Floor drain','drain','floor',0,drain,'drain',[port('out','drain',50,-40)]),
    washerDrain:model('洗衣机地漏','Washer drain','drain','floor',0,drain,'drain',[port('out','drain',50,-40)]),
    basinDrain:model('台盆排水','Basin drain','drain','wall',300,water,'drain',[port('out','drain',50)]),
    sinkDrain:model('水槽排水','Sink drain','drain','wall',300,water,'drain',[port('out','drain',50)]),
    toiletTrap:model('马桶排污','WC outlet','drain','floor',0,[110,110,110],'drain',[port('out','drain',110,-55)]),
    showerDrain:model('淋浴排水','Shower drain','drain','floor',0,drain,'drain',[port('out','drain',50,-40)]),
    stack:model('排水立管','Drainage stack','drain','floor',0,[110,110,110],'drain',[port('in','drain',110)]),
    gasMeter:model('燃气表','Gas meter','gas','wall',1600,[240,260,180],'panel',[port('out','gas',20)]),
  });
  const linkedKinds = Object.freeze({downlight:'downlight',spot:'spotlight',pendant:'pendant',linear:'strip',track:'strip'});
  const colors=Object.freeze(Object.fromEntries(Object.entries(systems).map(([id,system])=>[id,system.color])));
  const catalog = Object.freeze({systems,colors,roomTypes,circuitKinds,devices,linkedKinds});
  globalThis.MepCatalog = catalog;
  if (globalThis.App) globalThis.App.mepCatalog = catalog;
})();
