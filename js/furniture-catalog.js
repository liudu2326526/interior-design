/* 内置家具目录，供编辑器、服务端和任务内查询工具共用。 */
(() => {
  'use strict';

  // 家具库：[类型, 名称, 宽, 深, 颜色]
  const legacyLibrary = [
    {cat:'卧室', items:[
      ['bed','双人床 1.8m',1800,2000,'#c9d6df'],['bed','双人床 1.5m',1500,2000,'#d8c7dc'],['bed','单人床',1200,2000,'#e8d5b5'],
      ['crib','婴儿床',1250,700,'#efe3d0'],['nightstand','床头柜',450,400,'#e8dccb'],['wardrobe','衣柜',2000,600,'#efe6d8'],
      ['wardrobe','小衣柜',1200,550,'#efe6d8'],['dresser','梳妆台',1000,450,'#efe6d8'],['desk','书桌',1200,600,'#e2cfb4'],
      ['chair','椅子',450,480,'#cfc6b8'],['bookshelf','书架',800,300,'#e2cfb4'],['baycushion','飘窗垫',520,1800,'#e7dccd']]},
    {cat:'客厅', items:[
      ['sofa','三人沙发',2400,900,'#b7c4b0'],['sofa','双人沙发',1700,880,'#c3cbd6'],['cornersofa','转角沙发',2800,1700,'#b7c4b0'],
      ['armchair','单人沙发',850,850,'#d6b99a'],['beanbag','懒人沙发',800,800,'#e0b98f'],['coffeetable','茶几',1300,650,'#e8dccb'],
      ['sidetable','边几',500,500,'#d9c3a3'],['tvstand','电视柜',2400,400,'#e2cfb4'],['rug','地毯',2400,1700,'#d9cbb8'],
      ['shoecab','鞋柜',1000,350,'#efe6d8'],['shoecab','玄关柜',1400,380,'#e6dccc'],['floorlamp','落地灯',450,450,'#3d3a34'],
      ['plant','绿植',500,500,'#a9c39b'],['plant','大绿植',700,700,'#9dbb8c']]},
    {cat:'餐厨', items:[
      ['table','餐桌',1400,800,'#e2cfb4'],['table','六人餐桌',1800,900,'#d8c2a2'],['roundtable','圆桌',1000,1000,'#e2cfb4'],
      ['chair','餐椅',450,480,'#cfc6b8'],['island','岛台',1800,900,'#e9e5de'],['barstool','吧椅',420,420,'#6b5d4c'],
      ['counter','橱柜台面',1600,600,'#e9e5de'],['stove','燃气灶',750,450,'#dcdcdc'],['ksink','水槽',800,450,'#e1e6ea'],
      ['fridge','冰箱',700,700,'#dfe4e8'],['cabinet','餐边柜',1600,400,'#efe6d8']]},
    {cat:'卫浴', items:[
      ['toilet','马桶',400,700,'#ffffff'],['vanity','浴室柜',800,500,'#eef1f3'],['vanity','双盆浴室柜',1200,500,'#eef1f3'],
      ['shower','淋浴房',900,900,'#e4edf2'],['bathtub','浴缸',1600,750,'#eef3f6'],['washer','洗衣机',600,600,'#e6ebee'],
      ['waterheater','电热水器',800,450,'#f4f4f2'],['cabinet','储物柜',1000,400,'#efe6d8']]},
    {cat:'家电', items:[
      ['tv','65 寸电视',1450,80,'#1d1d1f'],['tv','55 寸电视',1230,80,'#1d1d1f'],['fridge','对开门冰箱',910,700,'#c9ced3'],
      ['aircon','柜机空调',500,380,'#f6f7f8'],['acwall','挂机空调',900,250,'#f6f7f8'],['dishwasher','洗碗机',600,600,'#c9ced3'],
      ['ovencol','蒸烤箱高柜',600,600,'#efe6d8'],['dryer','烘干机',600,600,'#e6ebee'],['purifier','空气净化器',400,300,'#f4f4f2']]},
    {cat:'书房 · 休闲', items:[
      ['desk','长书桌',1600,700,'#d8c2a2'],['officechair','办公椅',620,620,'#4a4f55'],['bookshelf','大书架',1600,350,'#e2cfb4'],
      ['piano','立式钢琴',1500,600,'#1f1d1b'],['treadmill','跑步机',800,1800,'#3a3a3c'],['armchair','阅读椅',750,800,'#c9a98a']]},
  ];
  // 规格为真实占地毫米。内置家具使用同一套可编辑的二维、三维模型。
  const oldOffers = new Map(legacyLibrary.flatMap(category => category.items.map(item => [item[1],item])));
  const existing = (name,id,en,options) => [...oldOffers.get(name),{id,en,...options}];
  const offer = (id,type,name,en,w,d,color,options) => [type,name,w,d,color,{id,en,...options}];
  const category = (id,name,en,groups) => ({id,name,en,groups});
  const group = (id,name,en,items) => ({id,name,en,items});
  const FURNITURE_CATALOG = [
    category('bedroom','卧室','Bedroom',[
      group('beds','成人床','Beds',[
        existing('双人床 1.8m','bed-1800','Double bed 1.8 m'),
        existing('双人床 1.5m','bed-1500','Double bed 1.5 m'),
        existing('单人床','bed-1200','Single bed 1.2 m'),
        offer('bed-900','bed','窄单人床 0.9m','Narrow single bed',900,1900,'#b7c9c0'),
        offer('bed-1350','bed','小双人床 1.35m','Small double bed',1350,1900,'#c2a8a6'),
        offer('bed-2000','bed','加长双人床 2m','Extra-long king bed',2000,2200,'#a3b4c7'),
      ]),
      group('cribs','婴儿床','Cribs',[
        existing('婴儿床','crib-1250','Crib'),
        offer('crib-1050','crib','窄款婴儿床','Compact crib',1050,620,'#ded2c0'),
        offer('crib-1450','crib','宽款婴儿床','Wide crib',1450,800,'#cbb495'),
      ]),
      group('wardrobes','衣柜','Wardrobes',[
        existing('衣柜','wardrobe-2000','Wardrobe'),
        existing('小衣柜','wardrobe-1200','Small wardrobe'),
        offer('wardrobe-900','wardrobe','窄深衣柜','Shallow wardrobe',900,440,'#d3c1a6'),
        offer('wardrobe-1600','wardrobe','胡桃木色衣柜','Walnut-tone wardrobe',1600,600,'#8e6d56'),
        offer('wardrobe-2600','wardrobe','通长组合衣柜','Full-width wardrobe',2600,650,'#ded7ce'),
      ]),
      group('bedside','床头柜','Nightstands',[
        existing('床头柜','nightstand-450','Nightstand'),
        offer('nightstand-340','nightstand','窄床头柜','Narrow nightstand',340,330,'#d5be9f'),
        offer('nightstand-600','nightstand','宽床头柜','Wide nightstand',600,450,'#91705c'),
      ]),
      group('dressing','梳妆与窗台','Dressing & window seats',[
        existing('梳妆台','dresser-1000','Dresser'),
        offer('dresser-800','dresser','紧凑梳妆台','Compact dresser',800,380,'#d9c9b4'),
        offer('dresser-1300','dresser','宽台面梳妆台','Wide dresser',1300,520,'#b79a7f'),
        existing('飘窗垫','baycushion-1800','Bay cushion'),
        offer('baycushion-1200','baycushion','短窗台垫','Short window cushion',480,1200,'#b9c9c1'),
        offer('baycushion-2400','baycushion','长窗台垫','Long window cushion',650,2400,'#c6b39c'),
      ]),
    ]),
    category('living','客厅','Living room',[
      group('sofas','沙发','Sofas',[
        existing('三人沙发','sofa-2400','Three-seat sofa'),
        existing('双人沙发','sofa-1700','Two-seat sofa'),
        offer('sofa-1450','sofa','紧凑双人沙发','Compact two-seat sofa',1450,760,'#c7aba0'),
        offer('sofa-2580','sofa','深座三人沙发','Deep three-seat sofa',2580,1130,'#af9e8e'),
        offer('sofa-3100','sofa','四人沙发','Four-seat sofa',3100,1050,'#aebbb2'),
        existing('转角沙发','corner-left-2800','Left corner sofa',{handedness:'left'}),
        offer('corner-right-2800','cornersofa','右转角沙发','Right corner sofa',2800,1700,'#b7c4b0',{handedness:'right'}),
        offer('corner-left-3150','cornersofa','深座左转角沙发','Deep left corner sofa',3150,2100,'#a9b5c0',{handedness:'left'}),
        offer('corner-right-3150','cornersofa','深座右转角沙发','Deep right corner sofa',3150,2100,'#a9b5c0',{handedness:'right'}),
      ]),
      group('lounge','单椅与懒人沙发','Lounge seating',[
        existing('单人沙发','armchair-850','Armchair'),
        offer('armchair-700','armchair','紧凑休闲椅','Compact lounge chair',700,720,'#a6b2bc'),
        offer('armchair-980','armchair','宽座休闲椅','Wide lounge chair',980,990,'#c4a68d'),
        existing('懒人沙发','beanbag-800','Beanbag'),
        offer('beanbag-1000','beanbag','深座豆袋椅','Deep beanbag',1000,1100,'#bbc0a6'),
      ]),
      group('occasional-tables','茶几与边几','Coffee & side tables',[
        existing('茶几','coffee-1300','Coffee table'),
        offer('coffee-1050-oval','coffeetable','椭圆茶几','Oval coffee table',1050,560,'#bd9978',{topShape:'oval',height:380}),
        offer('coffee-760-round','coffeetable','低圆茶几','Low round coffee table',760,760,'#d9c9b4',{topShape:'round',height:340}),
        offer('coffee-900-square','coffeetable','方形大茶几','Square coffee table',900,900,'#ac8a6f',{topShape:'rect',height:420}),
        offer('coffee-1500','coffeetable','长条茶几','Long coffee table',1500,560,'#a99b8b',{topShape:'rect',height:430}),
        existing('边几','side-500','Side table'),
        offer('side-380-round','sidetable','窄圆边几','Small round side table',380,380,'#dac9b6',{topShape:'round',height:550}),
        offer('side-460-square','sidetable','高方边几','Tall square side table',460,460,'#a99682',{topShape:'rect',height:640}),
        offer('side-650-oval','sidetable','长椭圆边几','Long oval side table',650,410,'#c3aa8c',{topShape:'oval',height:490}),
      ]),
      group('media','电视柜','Media consoles',[
        existing('电视柜','tvstand-2400','TV console',{cabinetOnly:true}),
        offer('tvstand-1600','tvstand','紧凑电视柜','Compact TV console',1600,410,'#bb9e84',{cabinetOnly:true}),
        offer('tvstand-2800','tvstand','通长电视柜','Long TV console',2800,460,'#ada18b',{cabinetOnly:true}),
      ]),
      group('rugs','地毯','Rugs',[
        existing('地毯','rug-2400','Area rug'),
        offer('rug-1400','rug','小块地毯','Small area rug',1400,1000,'#b9c5b2'),
        offer('rug-2000','rug','窄长地毯','Runner rug',2000,780,'#b9a49e'),
        offer('rug-3000','rug','大块客厅地毯','Large area rug',3000,2200,'#c2b6a5'),
      ]),
      group('decor','落地灯与绿植','Floor lamps & plants',[
        existing('落地灯','lamp-450','Floor lamp'),
        offer('lamp-350','floorlamp','小直径落地灯','Compact floor lamp',350,350,'#9b7951'),
        offer('lamp-570','floorlamp','大灯罩落地灯','Wide shade floor lamp',570,570,'#57555a'),
        existing('绿植','plant-500','Plant'),
        existing('大绿植','plant-700','Large plant'),
        offer('plant-300','plant','紧凑盆栽','Compact potted plant',300,300,'#adc5a2'),
        offer('plant-900','plant','大型落地盆栽','Large floor planter',900,900,'#84a47c'),
      ]),
    ]),
    category('dining','餐厅','Dining room',[
      group('dining-tables','餐桌','Dining tables',[
        existing('餐桌','table-1400','Dining table'),
        existing('六人餐桌','table-1800','Six-seat dining table'),
        offer('table-900','table','小方餐桌','Small square table',900,900,'#c9ad90'),
        offer('table-1100','table','窄款餐桌','Narrow dining table',1100,630,'#d7ba93'),
        offer('table-2400','table','八人长餐桌','Long eight-seat table',2400,1000,'#9f7658'),
        existing('圆桌','roundtable-1000','Round dining table'),
        offer('roundtable-850','roundtable','小圆餐桌','Small round dining table',850,850,'#c5aa91'),
        offer('roundtable-1300','roundtable','六人圆餐桌','Six-seat round table',1300,1300,'#c7a987'),
        offer('roundtable-1550','roundtable','八人圆餐桌','Eight-seat round table',1550,1550,'#876b55'),
      ]),
      group('dining-seating','餐椅与吧椅','Dining chairs & stools',[
        existing('椅子','chair-450','Chair'),
        existing('餐椅','diningchair-450','Dining chair'),
        offer('diningchair-410','chair','窄餐椅','Narrow dining chair',410,445,'#d6c0aa'),
        offer('diningchair-530','chair','宽座餐椅','Wide-seat dining chair',530,560,'#b4a69b'),
        existing('吧椅','barstool-420','Bar stool'),
        offer('barstool-360','barstool','紧凑圆吧椅','Compact round bar stool',360,360,'#a07c5f'),
        offer('barstool-510','barstool','宽座圆吧椅','Wide round bar stool',510,510,'#857b66'),
      ]),
      group('sideboards','餐边柜','Sideboards',[
        existing('餐边柜','sideboard-1600','Sideboard'),
        offer('sideboard-1050','cabinet','窄餐边柜','Compact sideboard',1050,350,'#cab49b'),
        offer('sideboard-2200','cabinet','长餐边柜','Long sideboard',2200,480,'#a58366'),
      ]),
    ]),
    category('kitchen','厨房','Kitchen',[
      group('counters','橱柜台面','Cabinet counters',[
        existing('橱柜台面','counter-1600','Kitchen counter'),
        offer('counter-850','counter','短橱柜台面','Short cabinet counter',850,560,'#e1d8c9'),
        offer('counter-2100','counter','长橱柜台面','Long cabinet counter',2100,620,'#b6b4a4'),
        offer('counter-2900','counter','一字型长橱柜','Full-length cabinet counter',2900,650,'#c9baaa'),
      ]),
      group('islands','岛台','Kitchen islands',[
        existing('岛台','island-1800','Kitchen island'),
        offer('island-1200','island','紧凑岛台','Compact island',1200,720,'#d0b8a0'),
        offer('island-2100','island','长岛台','Long island',2100,930,'#beb6a3'),
        offer('island-2500','island','宽深备餐岛台','Deep preparation island',2500,1100,'#cfc7b8'),
      ]),
      group('cooking','灶具','Cooktops',[
        existing('燃气灶','stove-750','Gas cooktop'),
        offer('stove-660','stove','紧凑双眼灶','Compact two-burner cooktop',660,400,'#d4d7d6'),
        offer('stove-610','stove','方形四眼灶','Square four-burner cooktop',610,530,'#b9bdc0'),
        offer('stove-900','stove','宽款四眼灶','Wide four-burner cooktop',900,660,'#b8b9bc'),
      ]),
      group('sinks','厨房水槽','Kitchen sinks',[
        existing('水槽','sink-800','Double-bowl sink'),
        offer('sink-500','ksink','紧凑单盆水槽','Compact single-bowl sink',500,400,'#d6dce1'),
        offer('sink-670','ksink','深款单盆水槽','Deep single-bowl sink',670,510,'#bbc9d1'),
        offer('sink-980','ksink','宽双盆水槽','Wide double-bowl sink',980,520,'#c5cdd3'),
      ]),
      group('refrigeration','冰箱','Refrigerators',[
        existing('冰箱','fridge-700','Refrigerator'),
        offer('fridge-600','fridge','窄双层冰箱','Narrow top-and-bottom refrigerator',600,620,'#d9dede'),
        existing('对开门冰箱','fridge-910','Side-by-side refrigerator'),
        offer('fridge-1070','fridge','宽对开门冰箱','Wide side-by-side refrigerator',1070,780,'#a5acb3'),
      ]),
    ]),
    category('bath','卫浴','Bathroom',[
      group('toilets','马桶','Toilets',[
        existing('马桶','toilet-700','Toilet'),
        offer('toilet-590','toilet','短进深马桶','Short-projection toilet',365,590,'#fbfbfa'),
        offer('toilet-760','toilet','长座圈马桶','Elongated toilet',430,760,'#f5f6f5'),
      ]),
      group('vanities','浴室柜','Vanities',[
        existing('浴室柜','vanity-800','Vanity'),
        offer('vanity-600','vanity','小单盆浴室柜','Compact single vanity',600,430,'#cbb69d'),
        offer('vanity-950','vanity','宽台面单盆浴室柜','Wide single vanity',950,520,'#bbb6aa'),
        existing('双盆浴室柜','vanity-1200','Double vanity'),
        offer('vanity-1600','vanity','长双盆浴室柜','Long double vanity',1600,570,'#a98c72'),
      ]),
      group('showers','淋浴房','Showers',[
        existing('淋浴房','shower-900','Shower enclosure'),
        offer('shower-800','shower','紧凑方淋浴房','Compact square shower',800,800,'#e1e7ed'),
        offer('shower-1200','shower','长方淋浴房','Rectangular shower',1200,900,'#d6e1e8'),
        offer('shower-1550','shower','宽淋浴区','Wide shower',1550,1000,'#d0dce5'),
      ]),
      group('baths','浴缸','Bathtubs',[
        existing('浴缸','bath-1600','Bathtub'),
        offer('bath-1250','bathtub','短款浴缸','Compact bathtub',1250,700,'#e5e9ec'),
        offer('bath-1700','bathtub','深宽浴缸','Wide bathtub',1700,850,'#eee8e1'),
        offer('bath-1850','bathtub','加长浴缸','Extra-long bathtub',1850,800,'#e9eef0'),
      ]),
      group('bath-storage','卫浴收纳与热水','Bath storage & water heating',[
        existing('储物柜','bathcab-1000','Storage cabinet'),
        offer('bathcab-650','cabinet','窄浴室储物柜','Narrow bath cabinet',650,340,'#c6b49d'),
        existing('电热水器','heater-800','Water heater'),
        offer('heater-650','waterheater','短筒热水器','Compact water heater',650,390,'#e7e7e3'),
        offer('heater-1030','waterheater','长筒热水器','Large water heater',1030,480,'#f0efea'),
      ]),
    ]),
    category('appliances','家电','Appliances',[
      group('televisions','电视','Televisions',[
        existing('65 寸电视','tv-65','65-inch TV'),
        existing('55 寸电视','tv-55','55-inch TV'),
        offer('tv-43','tv','43 寸电视','43-inch TV',960,75,'#232629'),
        offer('tv-75','tv','75 寸电视','75-inch TV',1670,90,'#1b1c20'),
        offer('tv-85','tv','85 寸电视','85-inch TV',1890,110,'#353438'),
      ]),
      group('climate','空调与净化','Climate & air care',[
        existing('柜机空调','aircon-500','Floor-standing AC'),
        offer('aircon-380','aircon','窄柜机空调','Narrow floor-standing AC',380,340,'#e8e6e1'),
        existing('挂机空调','acwall-900','Wall-mounted AC'),
        offer('acwall-760','acwall','短挂机空调','Compact wall-mounted AC',760,215,'#ebece9'),
        offer('acwall-1100','acwall','宽挂机空调','Wide wall-mounted AC',1100,285,'#dadee1'),
        existing('空气净化器','purifier-400','Air purifier'),
        offer('purifier-540','purifier','宽式空气净化器','Wide air purifier',540,350,'#e0e0df'),
      ]),
      group('laundry','洗烘设备','Laundry',[
        existing('洗衣机','washer-600','Washer'),
        offer('washer-520','washer','薄款滚筒洗衣机','Slim front-load washer',595,520,'#e2e1de'),
        offer('washer-730','washer','深筒洗衣机','Deep front-load washer',680,730,'#bdc5cd'),
        existing('烘干机','dryer-600','Dryer'),
        offer('dryer-680','dryer','大容量烘干机','Large dryer',660,680,'#c7d0d6'),
      ]),
      group('kitchen-appliances','嵌入厨电','Built-in kitchen appliances',[
        existing('洗碗机','dishwasher-600','Dishwasher'),
        offer('dishwasher-450','dishwasher','窄嵌入洗碗机','Slim dishwasher',450,570,'#cdd1d5'),
        existing('蒸烤箱高柜','ovencol-600','Oven tower'),
        offer('ovencol-750','ovencol','宽蒸烤箱高柜','Wide oven tower',750,655,'#bcb4a8'),
      ]),
    ]),
    category('ceiling','灯具与顶面设备','Lighting & ceiling equipment',[
      group('ceiling-lights','顶装灯具','Ceiling lighting',[
        offer('downlight-90','downlight','嵌入式筒灯','Recessed downlight',90,90,'#e2dfd5'),
        offer('spot-100','spot','可调射灯','Adjustable spotlight',100,100,'#777669',{ceiling:{hang:40}}),
        offer('pendant-400','pendant','吊灯','Pendant light',400,400,'#f4f0e7',{ceiling:{hang:600}}),
        offer('linear-1200','linear','线性灯','Linear light',1200,45,'#a9a9a0'),
        offer('track-1500','track','磁吸轨道灯','Magnetic track light',1500,55,'#53534c'),
      ]),
      group('ceiling-hvac','空调与风口','Air conditioning & vents',[
        offer('ceilingac-840','ceilingac','嵌入式四面出风空调','Four-way ceiling cassette AC',840,840,'#f5f5f0'),
        offer('ductac-1200','ductac','风管机','Concealed ducted AC',1200,500,'#dddfd9'),
        offer('vent-1000','vent','条形风口','Linear air grille',1000,120,'#bcc7bd'),
      ]),
      group('ceiling-accessories','顶部配件','Ceiling accessories',[
        offer('access-450','access','检修口','Access hatch',450,450,'#c6cfc4'),
        offer('curtain-1600','curtain','窗帘盒','Curtain pocket',1600,180,'#d8d7c9'),
      ]),
    ]),
    // 软装：参数化内置模型。窗帘按所挂窗洞计算宽高，挂画、壁灯挂墙，台灯可放在台面上。
    category('softdecor','软装','Soft furnishings',[
      group('drapes','窗帘','Curtains',[
        offer('drape-double','drape','窗帘（布帘＋纱帘）','Curtains (drape and sheer)',1800,180,'#b59a7c',{layer:'double'}),
        offer('drape-blackout','drape','遮光布帘','Blackout drape',1800,160,'#8d7a68',{layer:'blackout'}),
        offer('drape-sheer','drape','纱帘','Sheer curtain',1800,120,'#f2ebe0',{layer:'sheer'}),
      ]),
      group('wall-decor','挂画与壁灯','Wall art & sconces',[
        offer('wallart-900','wallart','横幅挂画','Landscape wall art',900,30,'#3a2c23'),
        offer('wallart-600','wallart','竖幅挂画','Portrait wall art',600,30,'#3a2c23',{bodyHeight:800,heightSource:'spec'}),
        offer('wallart-1600','wallart','大幅挂画','Large wall art',1600,35,'#3a2c23',{bodyHeight:800,heightSource:'spec'}),
        offer('walllamp-200','walllamp','壁灯','Wall sconce',200,150,'#b28d55'),
      ]),
      group('table-lamps','台灯','Table lamps',[
        offer('tablelamp-350','tablelamp','台灯','Table lamp',350,350,'#efe8dc'),
        offer('tablelamp-260','tablelamp','小台灯','Small table lamp',260,260,'#9b7951',{bodyHeight:420,heightSource:'spec'}),
      ]),
    ]),
    category('study','书房 · 休闲','Study & leisure',[
      group('desks','书桌','Desks',[
        existing('书桌','desk-1200','Desk'),
        offer('desk-950','desk','小书桌','Compact desk',950,500,'#e2caaa'),
        existing('长书桌','desk-1600','Long desk'),
        offer('desk-2000','desk','宽工作桌','Wide work desk',2000,800,'#a68568'),
      ]),
      group('study-seats','办公椅与阅读椅','Task & reading chairs',[
        existing('办公椅','office-620','Office chair'),
        offer('office-540','officechair','紧凑办公椅','Compact task chair',540,570,'#666970'),
        offer('office-720','officechair','宽座办公椅','Wide task chair',720,740,'#62544b'),
        existing('阅读椅','reader-750','Reading chair'),
        offer('reader-900','armchair','深座阅读椅','Deep reading chair',900,1000,'#afb8a5'),
      ]),
      group('bookcases','书架','Bookcases',[
        existing('书架','bookcase-800','Bookcase'),
        offer('bookcase-480','bookshelf','单列窄书架','Slim bookcase',480,280,'#bea284'),
        existing('大书架','bookcase-1600','Large bookcase'),
        offer('bookcase-2200','bookshelf','通长书架','Full-width bookcase',2200,395,'#876b55'),
      ]),
      group('hobbies','音乐与运动','Music & fitness',[
        existing('立式钢琴','piano-1500','Upright piano'),
        offer('piano-1350','piano','小型立式钢琴','Compact upright piano',1350,545,'#514033'),
        offer('piano-1570','piano','宽款立式钢琴','Wide upright piano',1570,650,'#3c3028'),
        existing('跑步机','treadmill-1800','Treadmill'),
        offer('treadmill-1450','treadmill','紧凑跑步机','Compact treadmill',710,1450,'#51545a'),
        offer('treadmill-2150','treadmill','长跑台跑步机','Long-deck treadmill',920,2150,'#333741'),
      ]),
    ]),
    category('entry','玄关与收纳','Entry & storage',[
      group('entry-cabinets','鞋柜与玄关柜','Shoe & entry cabinets',[
        existing('鞋柜','shoecab-1000','Shoe cabinet'),
        offer('shoecab-650','shoecab','窄玄关鞋柜','Narrow shoe cabinet',650,320,'#d8c3aa'),
        existing('玄关柜','shoecab-1400','Entry cabinet'),
        offer('shoecab-1900','shoecab','宽玄关收纳柜','Wide entry cabinet',1900,430,'#b69373'),
      ]),
      group('storage-cabinets','通用收纳柜','General storage',[
        offer('cabinet-750','cabinet','窄储物柜','Narrow storage cabinet',750,390,'#d7c4ad'),
        offer('cabinet-1250','cabinet','中型储物柜','Medium storage cabinet',1250,490,'#bfa78c'),
        offer('cabinet-1850','cabinet','宽储物柜','Wide storage cabinet',1850,540,'#a48a71'),
      ]),
    ]),
  ];
  const LIB = FURNITURE_CATALOG.map(({name,groups}) => ({cat:name,items:groups.flatMap(({items}) => items)}));
  // 软装类型不在旧家具库里，缺省颜色取新目录的第一项。
  const decorColors = {drape:'#b59a7c', wallart:'#3a2c23', walllamp:'#b28d55', tablelamp:'#efe8dc'};
  const typeColor = t => { for (const c of legacyLibrary) for (const i of c.items) if (i[0]===t) return i[4]; return decorColors[t] || '#eee'; };
  const types = Object.freeze([...new Set(['component', ...LIB.flatMap(category => category.items.map(item => item[0]))])]);
  const typeNames = Object.freeze({
    component:'自定义构件',
    bed:'床', crib:'婴儿床', wardrobe:'衣柜', nightstand:'床头柜', dresser:'梳妆台', baycushion:'飘窗垫',
    sofa:'沙发', cornersofa:'转角沙发', armchair:'扶手椅', beanbag:'懒人沙发', coffeetable:'茶几', sidetable:'边几',
    tvstand:'电视柜', rug:'地毯', floorlamp:'落地灯', plant:'绿植', table:'餐桌', roundtable:'圆餐桌',
    chair:'椅子', barstool:'吧椅', cabinet:'储物柜与橱柜', counter:'橱柜台面', island:'厨房岛台', stove:'灶具', ksink:'厨房水槽',
    fridge:'冰箱', toilet:'马桶', vanity:'浴室柜与洗面盆', shower:'淋浴房', bathtub:'浴缸', waterheater:'热水器',
    tv:'电视', aircon:'柜式空调', acwall:'挂式空调', purifier:'空气净化器', washer:'洗衣机', dryer:'烘干机',
    dishwasher:'洗碗机', ovencol:'蒸烤箱高柜', downlight:'筒灯', spot:'射灯', pendant:'吊灯', linear:'线形灯',
    track:'轨道灯', ceilingac:'嵌入式空调', ductac:'风管机', vent:'风口', access:'检修口', curtain:'窗帘轨道',
    desk:'书桌', officechair:'办公椅', bookshelf:'书架', piano:'钢琴', treadmill:'跑步机', shoecab:'鞋柜与玄关柜',
    drape:'窗帘', wallart:'挂画', walllamp:'壁灯', tablelamp:'台灯',
  });
  const ceilingTypes = Object.freeze(FURNITURE_CATALOG.find(category => category.id === 'ceiling')
    .groups.flatMap(group => group.items.map(([type]) => type)));
  const aliases = {
    acwall: ['壁挂空调', '空调内机'],
    coffeetable: ['咖啡桌'],
    counter: ['厨房台面', '灶台台面'],
    ksink: ['厨房水槽', '洗菜盆'],
    vanity: ['洗手台', '洗脸盆', '面盆'],
    toilet: ['坐便器', '座厕'],
    washer: ['洗衣设备'],
    wardrobe: ['衣橱'],
    // 图纸上单写「窗帘」的多是窗顶的帘线或窗帘盒（识别不会把窗帘绑定到窗），裸词「窗帘」归顶装窗帘盒；
    // 布艺窗帘用「窗帘布」「布帘」「纱帘」等词查询。
    curtain: ['窗帘', '窗帘轨道', '窗帘轨', '窗帘箱', 'curtain track'],
    drape: ['窗帘布', '布帘', '纱帘', '遮光帘', '布艺窗帘', 'curtains', 'drapes'],
    wallart: ['装饰画', '画', '画框', '挂画', 'painting', 'artwork'],
    walllamp: ['墙灯', '床头壁灯', 'sconce'],
    tablelamp: ['床头灯', '桌灯', 'desk lamp'],
  };
  const normalize = value => value.normalize('NFKC').trim().toLowerCase();
  const searchEntries = FURNITURE_CATALOG.flatMap(category => category.groups.flatMap(group =>
    group.items.map(([type,name,w,d,,options]) => ({
      type, name, w, d, options, category:category.id, group:group.id,
      names:[type, options.id, name, options.en].map(normalize),
      aliases:(aliases[type] || []).map(normalize),
      categories:[category.id,category.name,category.en,group.id,group.name,group.en].map(normalize),
    }))));

  function searchFurniture(query) {
    if (typeof query !== 'string') return [];
    const term = normalize(query);
    if (!term || term.length > 120) return [];
    const words = term.split(/\s+/u);
    const bestByType = new Map();
    for (const entry of searchEntries){
      const labels = [...entry.names, ...entry.aliases, ...entry.categories];
      if (!words.every(word => labels.some(label => label.includes(word)))) continue;
      const score = entry.names.includes(term) ? 3 : entry.aliases.includes(term) ? 2 : 1;
      const previous = bestByType.get(entry.type);
      if (!previous || previous.score < score) bestByType.set(entry.type, {score, entry});
    }
    const ranked = [...bestByType.values()].sort((a,b) => b.score - a.score);
    return ranked.filter(match => match.score === ranked[0].score).slice(0, 6).map(({entry}) => {
      const {type,name,w,d,category,group,options} = entry;
      const {id,handedness,topShape,height,cabinetOnly} = options;
      return {
        type, name, catalogId:id, category, group, defaultSizeMm:{width:w, depth:d},
        ...(handedness ? {handedness} : {}),
        ...(topShape ? {topShape} : {}),
        ...(height ? {height} : {}),
        ...(cabinetOnly ? {cabinetOnly:true} : {}),
      };
    });
  }

  const catalog = Object.freeze({ FURNITURE_CATALOG, LIB, types, typeNames, ceilingTypes, typeColor, searchFurniture });
  // The recognition workspace uses a .cjs copy of this same source for its local CLI.
  if (typeof module === 'object' && module.exports){
    module.exports = catalog;
    if (require.main === module){
      const [command, ...query] = process.argv.slice(2);
      if (command !== 'search' || !query.join(' ').trim()){
        process.stderr.write('用法  node .recognition/catalog.cjs search <关键词>\n');
        process.exitCode = 2;
      } else {
        process.stdout.write(JSON.stringify(searchFurniture(query.join(' '))) + '\n');
      }
    }
  } else {
    globalThis.InteriorFurnitureCatalog = catalog;
  }
})();
