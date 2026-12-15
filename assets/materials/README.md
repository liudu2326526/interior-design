# 材质贴图

精细预览用这些贴图显示家具布面、木饰面、地面和墙面。在家具属性的「材质」或房间的「地面贴图」「墙面饰面」中选择。设计模式只显示饰面颜色，不加载贴图。目录条目、推荐颜色、粗糙度和铺贴尺寸见 [`js/appearance-catalog.js`](../../js/appearance-catalog.js)。哑光烤漆、乳胶漆、黑色金属、拉丝不锈钢和拉丝黄铜是纯色饰面，没有贴图。

| 来源 | 导入范围与授权 |
| --- | --- |
| Poly Haven | 公开贴图目录。通过 [官方 API](https://polyhaven.com/our-api) 获取 1k JPEG 的底色、OpenGL 法线和粗糙度三张贴图，下载后核对 API 提供的 MD5。按 [CC0](https://polyhaven.com/license) 分发。 |

每个材质目录下有 `color.jpg`（sRGB 底色）、`normal.jpg`（OpenGL 方向法线）和 `rough.jpg`（粗糙度），法线与粗糙度是非颜色数据。处理均由 `tooling/fetch-materials.mjs` 完成：

- 底色和法线保持 1024 px，按 JPEG 质量 82 重新编码。粗糙度缩至最长边 512 px。
- 「可调色」条目的底色转为灰度（Gamma 2.2），显示颜色完全由所选颜色决定，目录记录灰度平均值用于换算。
- 尺寸取 Poly Haven 标注的实拍尺寸。地砖类按产品规格设定铺贴尺寸，与原尺寸不同时在下表注明。

| 编号 | 名称 | 原素材 | 作者 | 许可 | 处理 |
| --- | --- | --- | --- | --- | --- |
| `rough-linen` | 粗纺亚麻 | [Rough Linen](https://polyhaven.com/a/rough_linen) | colormass（摄影）、Rico Cilliers（处理） | CC0-1.0 | 可调色。原图为蓝色亚麻。 |
| `herringbone-wool` | 人字纹羊毛混纺 | [Poly Wool Herringbone](https://polyhaven.com/a/poly_wool_herringbone) | colormass（摄影）、Rico Cilliers（处理） | CC0-1.0 | 可调色。 |
| `wool-boucle` | 格纹圈圈绒 | [Wool Boucle](https://polyhaven.com/a/wool_boucle) | colormass（摄影）、Rico Cilliers（处理） | CC0-1.0 | 可调色。保留原图的格纹明暗。 |
| `velvet` | 丝绒 | [Velour Velvet](https://polyhaven.com/a/velour_velvet) | colormass（摄影）、Rico Cilliers（处理） | CC0-1.0 | 可调色。原图为红色丝绒。 |
| `teddy-fleece` | 泰迪绒 | [Curly Teddy Natural](https://polyhaven.com/a/curly_teddy_natural) | colormass（摄影）、Rico Cilliers（处理） | CC0-1.0 | 可调色。 |
| `brown-leather` | 棕色复古皮革 | [Brown Leather](https://polyhaven.com/a/brown_leather) | Rob Tuytel | CC0-1.0 | 保留原色。 |
| `smooth-leather` | 光面皮革 | [Leather White](https://polyhaven.com/a/leather_white) | Rob Tuytel | CC0-1.0 | 可调色。 |
| `walnut-veneer` | 美国黑胡桃木皮 | [American Walnut Veneer](https://polyhaven.com/a/american_walnut_veneer) | Jenelle van Heerden | CC0-1.0 | 可调色。原图偏灰，默认染成胡桃木暖棕色。 |
| `oak-veneer` | 橡木木皮 | [Oak Veneer 01](https://polyhaven.com/a/oak_veneer_01) | Jenelle van Heerden | CC0-1.0 | 保留原色。 |
| `maple-veneer` | 白枫木皮 | [White Maple Veneer](https://polyhaven.com/a/white_maple_veneer) | Jenelle van Heerden | CC0-1.0 | 保留原色。 |
| `oak-floor` | 浅橡木长条地板 | [Laminate Floor 02](https://polyhaven.com/a/laminate_floor_02) | Charlotte Baglioni（摄影）、Dario Barresi（处理） | CC0-1.0 | 保留原色。原素材为橡木纹强化地板。计价按「橡木地板」。 |
| `herringbone-parquet` | 人字拼木地板 | [Herringbone Parquet](https://polyhaven.com/a/herringbone_parquet) | Sergej Majboroda（摄影）、Jenelle van Heerden（处理） | CC0-1.0 | 保留原色。计价按「橡木地板」。 |
| `walnut-floor` | 胡桃色实木地板 | [Wood Floor](https://polyhaven.com/a/wood_floor) | Dimitrios Savva | CC0-1.0 | 保留原色。原素材为橡木纹的中棕色窄板，这里按色调归入「胡桃木地板」计价，计价单价与橡木地板不同，需要时请改选计价材料。 |
| `tile-800` | 800 麻点石纹砖 | [Granite Tile 03](https://polyhaven.com/a/granite_tile_03) | Charlotte Baglioni | CC0-1.0 | 可调色。原图为 1802 mm 见方的 600×900 花岗岩砖（横 3 块、竖 2 块），按 2400 × 1600 mm 铺贴得到与计价一致的 800×800 模数，麻点纹理在竖向略有压缩。计价按「800 地砖」。 |
| `tile-600` | 600 哑光水泥砖 | [Grey Tiles](https://polyhaven.com/a/grey_tiles) | Amal Kumar | CC0-1.0 | 可调色。原图为 2200 mm 见方的 4×4 砖，按 2400 mm 铺贴得到 600 模数。计价按「600 地砖」。 |
| `cream-marble` | 米黄大理石砖 | [Marble 01](https://polyhaven.com/a/marble_01) | Rob Tuytel | CC0-1.0 | 可调色。原图为带细纹的米黄大理石砖，计价按「大理石」。 |
| `antislip-tile` | 300 防滑砖 | [Anti Skid Tiles](https://polyhaven.com/a/anti_skid_tiles) | Amal Kumar | CC0-1.0 | 可调色。1800 mm 内 6×6 块，即 300 模数。 |
| `terrazzo` | 水磨石 | [Terrazzo Tiles](https://polyhaven.com/a/terrazzo_tiles) | Amal Kumar | CC0-1.0 | 可调色。地面、台面与墙面通用。 |
| `loop-carpet` | 圈绒地毯 | [Terry Cloth](https://polyhaven.com/a/terry_cloth) | colormass（摄影）、Rico Cilliers（处理） | CC0-1.0 | 可调色。用毛圈布纹理表现圈绒地毯，用于满铺地毯和地毯面。 |
| `white-stucco` | 白色肌理漆 | [White Stucco](https://polyhaven.com/a/white_stucco) | Amal Kumar | CC0-1.0 | 可调色。精细预览默认墙面，染成墙体颜色。 |
| `mottled-plaster` | 灰泥艺术漆 | [White Plaster 02](https://polyhaven.com/a/white_plaster_02) | Rob Tuytel | CC0-1.0 | 可调色。保留原图的斑驳明暗。 |
| `grey-plaster` | 浅灰抹灰 | [Painted Plaster Wall](https://polyhaven.com/a/painted_plaster_wall) | Amal Kumar | CC0-1.0 | 可调色。 |

目录新增或更换贴图后，在项目根运行 `node tooling/fetch-materials.mjs`。该命令只下载缺少的材质，加 `--force` 重新下载全部，或在命令后列出材质编号只处理这些材质。重新编码、灰度转换和缩放使用 macOS 自带的 `sips`。在其他系统运行时贴图保持下载原样，需另行处理。更换贴图后需重新计算目录中的 `average` 和 `roughAverage`，并更新 `js/appearance-catalog.js` 的版本号，让浏览器重新取图。`node --test tests/appearance-catalog.mjs` 会检查文件、灰度、尺寸上限、总大小和本表。

材质价格未登记，界面显示「待询价」。地面贴图带有计价材料，选用后房间的地面材料与预算随之更新。
