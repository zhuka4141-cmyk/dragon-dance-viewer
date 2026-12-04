# Dragon Dance 3D 查看器交接

## 接手入口

- 项目根目录：`C:\Users\Administrator\Desktop\AI\DragonDance\viewer`。在此目录继续修改，不需要重建项目。
- [本地预览](http://127.0.0.1:4177/)：交接时返回 HTTP 200，已确认是带 3D 场景切换的版本。此地址只对本机有效。
- 技术栈：原生 JavaScript、Three.js 0.183.2、Vite 7.3.1、Lucide 静态 SVG、pnpm。没有后端。当前仅本地验收，**未上传、未发布到 Vercel**。

## 当前效果与不应退回的设计

1. 首屏是全屏可操作的 3D 爆炸图，没有标题栏、目录、标签页或滑杆。右上只保留拆装、近景/全景、场景切换三个控件。
2. 赛车有 17 个独立零件。默认展开；「复原整车」后轮胎落地，再点重新展开。展开时整体抬高，避免轴架和导向环穿入地面。
3. 鼠标经过零件时，沿其外轮廓显示跳动的橙红火焰；移开消失。触屏点选不留下悬停效果。
4. 选中零件后，其余零件降为 **5% 不透明度**；选中件保留原材质。液态玻璃说明浮层包含「是什么 / 怎么做的 / 有什么用」。引线绑在点中的 3D 表面，随镜头转动和缩放；文字始终朝向用户。点空白、关闭按钮或 Esc 可清除选择。
5. 三个环境都是实时 3D，必须能绕车看出几何的视角变化，不能用照片平面替代。没有 WebGL 时显示有提示的 Blender 静帧回退，保留总装/爆炸切换但隐藏场景控制。

| 场景键 | 内容与来源 |
|---|---|
| `tai-hang` | 香港大坑书馆街及火龍文化館，参考[实景照片](https://commons.wikimedia.org/wiki/Special:Redirect/page/136962680)建模，不是现场扫描。 |
| `spa` | 比利时斯帕-弗朗科尔尚 1:24 写实全赛道（7.004 km），基于 TUMFTM 中心线与 Terrarium DEM 在浏览器运行时程序化生成 `spa-circuit.js` + `spa-circuit.json`。 |
| `world-finals` | 用户提供的 2022 F1 in Schools 微缩赛道 CAD。保留 24 米双车道、护栏、起终点门、发车装置与原附件贴图；周围是额外搭建的展馆。 |

## 代码与资产

| 位置 | 职责 |
|---|---|
| [index.html](index.html)、[main.js](src/main.js)、[style.css](src/style.css) | 全屏界面、控件、介绍浮层、静态图回退与双模式排行榜弹窗。 |
| [viewer.js](src/viewer.js) | WebGL 渲染器、镜头、第一/三人称驾驶视角、灯光阴影、场景切换、射线拾取和零件淡化。 |
| [leaderboard.js](src/leaderboard.js)、[202612040001_race_leaderboard.sql](supabase/migrations/202612040001_race_leaderboard.sql) | 区分「真实赛道 · 斯帕」与「20m 赛道 · Track」的跨电脑 Supabase 云端排行榜与本地回退。 |
| [worlds.js](src/worlds.js)、[backgrounds.js](src/backgrounds.js) | 场景注册和按需加载、视角预设、场景选择菜单与素材署名。`backgrounds.js` 是历史命名，现在不负责照片背景。 |
| [tai-hang.js](src/worlds/tai-hang.js)、[spa-circuit.js](src/worlds/spa-circuit.js)、[world-finals-hall.js](src/worlds/world-finals-hall.js) | 大坑街景、斯帕写实全赛道、微缩赛道展馆的 3D 几何。 |
| [spa-circuit.json](public/assets/spa-circuit.json)、[build-spa-data.mjs](scripts/build-spa-data.mjs) | 约 129 KB 斯帕中心线与地形网格数据；再生成可执行 `node scripts/build-spa-data.mjs`。 |
| [car-pose.js](src/car-pose.js)、[fire-outline.js](src/fire-outline.js)、[parts.js](src/parts.js) | 轮胎落地和爆炸抬升、火焰轮廓着色、17 个零件的中文说明。实体制造工艺未记录，说明只描述可核实的建模和材质。 |
| [dragon.glb](public/assets/dragon.glb)、[parts.json](public/assets/parts.json) | 网页赛车约 17.5 MB，使用 Meshopt 压缩。清单的 `id` 对应 GLB 根节点子级名称；`offset` 是爆炸位移。 |
| [world-finals.glb](public/assets/world-finals.glb) | 约 2.2 MB 的赛道模型，含 7 张内嵌贴图。 |
| [总装渲染图](public/assets/assembly.webp)、[爆炸渲染图](public/assets/exploded.webp) | 1920 × 1200 Blender Cycles 静帧。场景图片只作菜单参考缩略图。 |

坐标约定：米制，Y 向上，车头朝 +Z，车位在原点，路面/赛道台面为 `Y=0`。赛车保留原比例，落地高度由轮胎包围盒计算。CO₂ 瓶在爆炸时沿车尾安装孔轴线抽出；当前网页位移 `[0, 0.012, -0.108]`，完全展开时与尾翼沿车身方向留有 15 mm 间隙。改导出位移时同步更新清单与爆炸静帧。

## 原始素材与再导出

- 赛车源文件：[Dragon Dance 07 - STL CO2 No Track.blend](<../Dragon Dance 07 - STL CO2 No Track.blend>)。保留原件；[assets.py](scripts/assets.py) 在后台加载源场景后支持 `export`（赛车 GLB 和清单）、`render`（两张静帧）、`exploded`（仅爆炸静帧）。只做网页改动时不必重跑 Blender。
- 用户附件：[2022 赛道原始 ZIP](<C:/Users/Administrator/Downloads/race-track-world-finals-2022-f1-in-schools-sonic-boom-1.snapshot.12.zip>)。原始 [STEP](<../work/track/Race Track World Finals 2022.step>) 已有本地 [NPZ 网格](<../work/track/Race Track World Finals 2022.npz>)；[赛道导出脚本](scripts/export-world-finals.py) 读取网格和同目录贴图，生成网页 GLB。交给另一台机器时，网页开发带上项目和 `public/assets` 即可；需要再导出时另外提供源 Blender、赛道网格与贴图。公开发布前确认素材授权和用户同意。

## 启动与验收

在项目根目录执行（`node`、`pnpm` 不在 PATH 时，用 DSH `load_workspace_dependencies` 返回的 Node 和 pnpm 路径）：

```powershell
pnpm install --frozen-lockfile
node --test tests/car-pose.test.js
pnpm build
pnpm preview --host 127.0.0.1 --port 4177 --strictPort
```

如果 4177 已有此项目的生产预览，重建后刷新即可，无需再开一个。`pnpm dev` 可用于开发热更新。交接时 Node v24.21.0、pnpm 11.28.5；落地测试本轮复验 2/2 通过。上一轮生产构建与桌面/手机尺寸 Chrome 实测通过：三处环境都随镜头转动，拆装、火焰、淡化、标注和无 WebGL 回退工作正常。构建有延迟加载的 Three.js 包体积提示，不影响成功。实际手机硬件和 Vercel 线上环境尚未验证。

[vercel.json](vercel.json) 已配置 Vite、构建命令 `pnpm build` 和产物 `dist`。部署根目录设为 `DragonDance/viewer`（若整个仓库根为 `AI`），不要只上传 HTML，不需要上传原始 Blender 或用户压缩包。

## 可直接给接手 Agent 的指令

## 2026-12-04 更新说明

- **贴图重绘（去 STEM 贴纸 + 延续金龙鳞纹）**：新增 `scripts/repaint-dragon-shell.mjs`，直接解压缩 `public/assets/dragon.glb` 的 `shell` meshopt 网格并将 `../work/art/55.png` 按实地烘焙光照渐变续画到 `images[17]` 左右侧舱，彻底去除 `STEM Racing` 贴纸并保留龙鳞纹与底边细节。
- **场景精简**：移除 20m `world-finals` / `drag` 赛道资产、加载器、发射台 HUD 与音频逻辑，仅保留 `tai-hang`（含书馆街自由驾驶 `street`）与 `spa`（1:24 F1 单圈驾驶）。
- **斯帕单模式跨设备排行榜**：重构 `supabase/migrations/202612040001_race_leaderboard.sql` 与 `src/leaderboard.js`，去掉 `track` 标签与分支，统一记录斯帕单圈用时、最高时速与均速（支持 2500 km/h 以下无上限高极速成绩校验）。
- **驾驶手感和视角升级**：`src/spa-drive.js` 移除前向硬限速，采用幂律递减净推力实现无上限且越快提升越慢的真实加速曲线；为斯帕与大坑自由驾驶加入怠速 Auto-Hold 与相机去噪/静止零阴影重绘，消除静止微抖；1P 视角自动隐藏 `helmet` 并下探至 `y = 0.0345, z = 0.018`（Halo 下方真实 F1 车手眼高）。

## 大坑 1:24 街区与舞火龍模式

- **1:24 可驾驶街区**：`src/worlds/tai-hang-layout.js` 与 `src/worlds/tai-hang.js` 按 1:24 比例（`TAI_HANG_SCALE = 24`）重建大坑 7 条连通街道（書館街、第一巷、施弼街、浣紗街、銅鑼灣道、蓮花街、京街）、InstancedMesh 唐楼群与蓮花宮。点击「开始驾驶」在大坑进入 `street` 模式（`src/free-drive.js`），支持 WASD/方向盘自由驾驶、倒车、人行道防穿模贴墙滑动，以及舞火龍期间动态避让火龙队伍。
- **3D 视角防穿模**：`src/camera-guard.js` 与 `toSceneBuildingBoxes()` 为近景环绕、缩放、全景漫游与舞火龍跟拍提供 O(1) 射线-AABB 弹簧臂防穿模保护，相机永不进入建筑物内部。
- **舞火龍中秋夜模式（按需懒加载）**：`src/festival-ui.js`、`src/tai-hang-play.css`、`src/worlds/tai-hang-festival.js`、`src/festival-audio.js`、`src/festival-fx.js` 与 `src/festival-path.js`。右上工具栏首位「舞火龍」按钮一键切入中秋夜巡游：67 m / 31 节珍珠草火龙、~11,500 枝燃香星火与半分辨率 UnrealBloomPass 辉光、烟雾与火星粒子、龙头/双龙珠/扛杆手/莲花灯小童/鼓车与 360 位街坊观众、WebAudio 120 BPM 锣鼓声、以及「蓮花宮點睛起龍 → 浣紗街巡遊 → 銅鑼灣道打龍餅双螺旋 → 書館街文化館 → 蓮花街」循环动画。
- **已知说明**：火龙、街区与蓮花宮为依据公开资料的程序化 3D 建模（非现场扫描）；首次开启舞火龍时会懒加载节庆/Bloom 模块并编译点光源着色器（按钮提示「点燃火龍…」）。

> 先读这份交接文档，在现有 `DragonDance/viewer` 上继续，不另起项目。我的下一项改动是：〔填写需求〕。保留两处真实 3D 环境（大坑与斯帕）、17 件拆装、轮胎落地、跟随零件的标注、悬停火焰和未选件 5% 不透明度，除非我明确要求改动。不要修改原始 Blender/STEP，也不要未经授权上传或发布。完成后跑落地测试和生产构建，并在桌面和手机尺寸的浏览器中验证这次实际改动。
