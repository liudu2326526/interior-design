# 开源模型素材

在工作台的「家具库 → 模型来源」选择「开源模型」，可用家具大类、子类、开源项目和模型类型筛选。卡片显示工作台渲染的 WebP，3D 场景在放置时加载对应的 GLB。80 款矩形门窗在「墙面设计」中使用，也可从「开源模型 → 全部」下的「门窗模型」进入。宽、深、高和标高以项目数据为准。目录的初始尺寸来自源模型或按比例估算。

「灯具与顶面设备 → 顶装灯具」中的开源顶装款支持点击或拖放安装到原顶或吊顶完成面。此前摆在地面的同款可在属性中选择「安装到顶面」。

带「可放在台面」标记的模型可以拖到桌柜上。已入场物件可从属性选择「放在台面」，再点选桌柜或飘窗台。标记「可承托物品」的家具提供相应的放置面。

| 来源 | 导入范围与授权 |
| --- | --- |
| Poly Haven | 公开 3D 模型目录。通过 [官方 API](https://polyhaven.com/our-api) 获取元数据和下载文件，按 [CC0](https://polyhaven.com/license) 分发。GLB 嵌入贴图，部分大模型对几何和贴图进行了网页优化。 |
| Sweet Home 3D | [免费单件目录](https://www.sweethome3d.com/free-3d-models/) 对应的默认模型与 [SH3F 下载包](https://www.sweethome3d.com/import-models/)。转换为 GLB 时沿用逐件登记的 CC0、CC BY 或 Free Art License。默认模型依据 [7.5 源码包](https://sourceforge.net/projects/sweethome3d/files/SweetHome3D-source/SweetHome3D-7.5-src/) 的公开 OBJ 许可选择 CC BY 3.0。 |
| Quaternius | [Ultimate House Interior](https://quaternius.com/packs/ultimatehomeinterior.html) 的 CC0 素材，经 [固定版本的转换镜像](https://github.com/trebeljahr/quaternius-showcase/tree/0128ca510d653bb04d6d1e4885bd8890b5050b4f/public/glb/house_interior_pack) 整理为独立 GLB。 |
| Kenney | [Furniture Kit 2.0](https://kenney.nl/assets/furniture-kit) 官方包内的 CC0 GLB。其他格式的副本不重复入库。 |

逐件作者、来源链接、许可与模型文件见 [源目录数据](../../data/open-furniture/)。属 Free Art License 的改编模型继续按原许可提供，并可通过目录的来源链接取得原件。各 GLB 可单独下载和使用。摆放模型后，属性面板也提供作者和许可链接。

本目录清单所列的 GLB 转换与网页优化由 `interior-design-studio`（`liudu2326526/interior-design`）项目完成。各原作者及具体修改记录见逐件目录和 GLB 中的署名数据。

目录更新后，在项目根运行 `node tooling/build-open-furniture-catalog.mjs` 生成浏览器索引。运行 `node tooling/open-furniture-counts.mjs --verify-files` 可重算类型数量，并检查登记的模型文件。

中文名称沿用家具库的写法。导入旧方案时会更新仍使用旧目录默认名称的项目条目，保留自定义名称和已有编辑。英文名称仍可用于搜索及英语界面。见 [渲染检查与修复](../../docs/open-furniture-render-audit.md)。

## 原试装模型

以下初期试装模型采用 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。工作台保留原模型 ID，让已保存的项目可以继续访问相应模型。

| 文件 | 原作者与来源 | 处理 |
| --- | --- | --- |
| `poly-haven-modern-arm-chair.glb` | Vibrant Nordic，[Modern Arm Chair 01](https://polyhaven.com/a/modern_arm_chair_01) | 从原 glTF 打包，贴图缩至最大 512 px，补切线并对齐原点。尺寸取原模型外包围。 |
| `poly-haven-modern-coffee-table.glb` | Amin，[Modern Coffee Table 01](https://polyhaven.com/a/modern_coffee_table_01) | 从原 glTF 打包，贴图缩至最大 512 px，补切线，以台面长边为宽度。尺寸取原模型外包围。 |
| `sweet-home-3d-bookcase.glb` | Michtek，[Bookcase](https://blendswap.com/blend/6971)，取自 [Sweet Home 3D 的 Blend Swap CC-0 1.9.3 包](https://www.sweethome3d.com/import-models/) | 从包内 OBJ/MTL 转换，保留木纹和半透明玻璃。尺寸取包内目录。 |
| `sweet-home-3d-refrigerator.glb` | Hilander，[Refrigerator](https://blendswap.com/blend/22597)，取自 [Sweet Home 3D 的 Blend Swap CC-0 1.9.3 包](https://www.sweethome3d.com/import-models/) | 从包内 OBJ/MTL 转换，保留包内材质。尺寸取包内目录。 |
| `quaternius-bathtub.glb` | Quaternius，[Ultimate House Interior](https://quaternius.com/packs/ultimatehomeinterior.html) 的 `Bathroom_Bathtub`，[GLB 转换镜像](https://github.com/trebeljahr/quaternius-showcase/blob/0128ca510d653bb04d6d1e4885bd8890b5050b4f/public/glb/house_interior_pack/Bathroom_Bathtub.glb) | 对齐底面中心和长边朝向，按模型比例估算尺寸。 |
| `quaternius-toilet.glb` | Quaternius，[Ultimate House Interior](https://quaternius.com/packs/ultimatehomeinterior.html) 的 `Bathroom_Toilet`，[GLB 转换镜像](https://github.com/trebeljahr/quaternius-showcase/blob/0128ca510d653bb04d6d1e4885bd8890b5050b4f/public/glb/house_interior_pack/Bathroom_Toilet.glb) | 对齐底面中心，按模型比例估算尺寸。 |
| `kenney-chair-rounded.glb` | Kenney，[Furniture Kit 2.0](https://kenney.nl/assets/furniture-kit) 的 `chairRounded.glb` | 使用原包 GLB，按模型比例估算尺寸。 |
| `kenney-square-coffee-table.glb` | Kenney，[Furniture Kit 2.0](https://kenney.nl/assets/furniture-kit) 的 `tableCoffeeSquare.glb` | 使用原包 GLB，按模型比例估算尺寸。 |

通过 HTTP 启动工作台，在家具库选择模型来源，在「墙面设计」添加门窗或为已有门窗更换款式。项目文件引用内置模型 ID，GLB 随工作台提供。
