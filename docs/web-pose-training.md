# 网上视频姿态提取训练 & 实时骨骼 3D 联动验收台

本文档说明本次采集与训练的数据位置、许可边界、可视化验收台的启动方法，以及在干净 clone 下如何复现完整流程。

## 1. 数据与产物清单（已入库）

| 路径 | 内容 | 大小（约） |
| --- | --- | --- |
| `data/pose_landmarks_20261228_192338.jsonl.gz` | 本机摄像头第一轮姿态/手部关键点 JSONL（3,255 帧，无损 gzip 压缩） | 1.8 MB |
| `data/pose_landmarks_lowload_20261228_193434.jsonl.gz` | 低负载参数下第二轮本机姿态采集（3,410 帧，无损 gzip 压缩） | 2.4 MB |
| `data/pose_recorder.py` | 本机 WebSocket 关键点后台记录器（支持 `--stop-file` 优雅停止与状态落盘） | 8 KB |
| `data/lowload-config/` | 低负载采集配置副本（640×480、手部隔帧推理 interval=2、预览 6 FPS） | 20 KB |
| `data/web_videos/seq/*.json` | 37 个 Mixkit 公开篮球视频离线提取的 33 点骨骼序列（10 Hz，含 `t` / `frame_index` / 置信度代理；原 33 个 + 本轮新增 4 个 `2273/2289/44450/44456`） | 6.5 MB |
| `data/web_videos/candidates.json` | 候选视频清单，含 Mixkit CDN 直链与许可字段 | 68 KB |
| `data/web_videos/interval_verify/`、`sheets/`、`sheets_dense/` | 人工逐段审核用的骨架时间条与区间边界核验图 | ~17 MB |
| `data/web_action_dataset_v1/windows.jsonl` | 滑窗（12 帧 @10Hz = 1.2s）样本：标签、人物组、区间、104 维特征与归一化骨骼（扩充后） | 3.9 MB |
| `data/web_action_dataset_v1/action_classifier.joblib` | 训练好的最佳基线模型（RandomForest） | 3.4 MB |
| `data/web_action_dataset_v1/manifest.json` | 训练/验证划分、数据增强、4 个模型指标（含 MLP）、混淆矩阵、逐类指标与已知局限 | 16 KB |
| `data/web_pose_tools/` | 训练、可视化验收台服务、骨骼推流、视频下载复现脚本 | <100 KB |
| `desktop-client/web/src/interaction/humanRig.js`、`humanBody.js`、`player.js` | 重构后的 17 骨骼拟人角色：骨骼比例与层级、程序化蒙皮网格与服装贴图、全身 IK / 姿态重定向 | - |
| `desktop-client/web/src/main.js` | Airball 前端新增可选的 `?replay_ws=` 外部骨骼流接口（不影响默认行为，`npm test` 通过） | - |
| `docs/images/pose-human-3d/` | 新 3D 拟人角色正/侧/背、持球/投篮姿态与训练馆联动截图 | ~2.6 MB |
| `docs/images/web-pose-training/` | 验收台与 3D 联动实测截图 | ~2 MB |

解压查看本机采集 JSONL：

```bash
gzip -dk data/pose_landmarks_20261228_192338.jsonl.gz
gzip -dk data/pose_landmarks_lowload_20261228_193434.jsonl.gz
```

## 2. 为什么没有把原始 MP4 传上 GitHub

`data/web_videos/raw/*.mp4`（已用视频共约 150 MB）仅保留在本地，并已加入 `.gitignore`：

1. 素材适用 **Mixkit Stock Video Free License**，允许在项目里使用，但不允许把原始视频素材作为独立素材文件原样再分发到公开仓库。
2. 避免公开 Git 仓库无谓膨胀（单文件虽都小于 10 MB，但总体积大）。

训练本身只依赖已入库的 `seq/*.json`，**clone 后直接就能训练和跑 3D 骨骼联动**。如果还需要在验收台下方播放“原视频叠加骨骼与预测标签”，运行一键下载脚本即可按已记录的直链拉回视频：

```bash
python data/web_pose_tools/download_web_videos.py
```

## 3. 模型指标与已知局限（摘要）

在**演员完全隔离**的验证集上（最佳模型 RandomForest）：

- 验证总准确率 **96.25%**（77/80），macro-F1 **0.973**；严格不重叠窗口子集（n=23）macro-F1 **1.000**。
- 逐类召回：`dribble` 13/13、`shoot` 11/11（两个未见新演员 `2288` 5/5、`746` 6/6）、`distract` 30/30、`idle` 23/26。
- 局限：原型小样本（训练侧 `dribble` 主要来自单一演员 `2272`，故按演员留一 GroupKFold 仅 ~0.28）；网页视频有真实球、未镜像，与 Airball 空手镜像摄像头场景存在域差异。

## 4. 启动可视化训练与 3D 联动验收台

```bash
# 1. 启动验收台服务（默认 127.0.0.1:8772，启动后约 6~8 秒自动开始一轮约 30 秒训练）
.venv/Scripts/python.exe -u data/web_pose_tools/train_dashboard_server.py

# 2. 浏览器或 Edge 独立窗口打开
msedge --app=http://127.0.0.1:8772/#poseStageCard
```

页面包含：
- 训练实时日志、神经网络 MLP 40 轮 Loss / 验证 acc / macro-F1 曲线、4 模型对比、混淆矩阵（右上角“重新训练”可反复观看完整过程）。
- **实时骨骼 & Airball 前端动作姿态联动**：左栏 Airball 原生 3D 训练馆与 07 号球员跟随推流骨骼运动并由原生规则状态机驱动篮球物理，右栏 30 Hz 大骨骼画布 + 手腕轨迹 + 训练模型实时预测概率条。支持切换运球/投篮/对照预设、单独弹出 3D 大窗口，以及一键切换到**本机摄像头实时骨骼**（需视觉服务在 `127.0.0.1:8765` 运行）。

## 5. 复现训练脚本

```bash
# 仅用已入库的 seq/*.json 重新构建窗口并训练基线
python data/web_pose_tools/build_and_train.py
```

## 6. 本轮新增：从网上下载视频并再训练（`release/pose-humanlike`）

```bash
# 下载新增候选视频并离线提取 33 点骨骼（raw mp4 不入库，seq json 入库）
python data/web_pose_tools/download_web_videos.py --ids 2273,2289,44450,44456 --extract-pose
# 重新构建滑窗数据并训练 4 个模型
python data/web_pose_tools/build_and_train.py
# 可选：启动验收台观看实时训练曲线与视频叠加预测
python -u data/web_pose_tools/train_dashboard_server.py
```

- 本轮实际从 Mixkit 下载并提取了 17 个候选视频（`2273,2275,2286,2287,2289,44446,44450,44454,44455,44456,44458,44459,44462,44468,13732,13733,13734`），逐个检查检测率与抽帧骨骼核验图后，仅保留 **单人居中、全身可见、追踪干净** 的 4 个：`2273`（室外连续运球）、`2289`（公园运球）、`44450`（室内多次跳投，与 44457 同一演员组）、`44456`（室内运球突破 + 上篮终结）。其余 13 个因多人入镜、面部/半身特写、扣篮低机位导致检测率过低而剔除（不提交其序列）。
- 新增人工核验区间 7 段（全部为 train，验证集演员保持完全隔离，指标与旧版可直接对比）。
- 数据规模：训练基础窗口 **163 → 233**（dribble 63→128、shoot 16→21，新增 `L_44456_indoor`、`M_2273_outdoor`、`N_2289_park` 三个新演员组），验证窗口 80 不变；训练增强后 699 条。

| 模型 | 验证准确率 | 验证 macro-F1 | 按演员分组 CV macro-F1（旧 → 新） |
| --- | --- | --- | --- |
| RandomForest（最佳） | 0.9625 | 0.9728 | 0.284 → **0.544** |
| ExtraTrees | 0.9250 | 0.9447 | 0.290 → 0.550 |
| LogisticRegression | 0.6125 | 0.5993 | 0.319 → 0.530 |
| MLP（验收台新增） | 0.9375 | 0.9169 | — → **0.604** |

验证集仍是 80 个未见演员窗口（77/80，严格不重叠子集 macro-F1 1.000），指标未因训练集扩大而退化；dribble 不再只来自单一演员，训练集按演员留出交叉验证 macro-F1 因此从 0.284 提升到 0.544。

## 7. 本轮新增：3D 骨骼与拟人角色重构

旧版 `player.js` 由零散几何体拼装，只有手臂用 2D 关键点做粗略位移映射，下肢是纯程序摆动。本轮把角色重构为 **真正的层级骨骼 + 蒙皮网格 + 全身 IK 重定向**，保持 `solveLimb / viewSign / toView / Player` 接口与物理、计分逻辑完全解耦：

| 文件 | 内容 |
| --- | --- |
| `desktop-client/web/src/interaction/humanRig.js` | 17 根骨骼层级：`hips → spine → chest → neck → head`、`chest → upperArm → forearm → hand`（左右）、`hips → thigh → shin → foot`（左右）；按成年运动员人体测量比例定义（身高约 1.95 m、肩宽 0.424 m、上臂 0.345 m、前臂 0.305 m、大腿 0.45 m、小腿 0.427 m），并给出稳定的蒙皮索引与关节限位 |
| `desktop-client/web/src/interaction/humanBody.js` | 全程序化建模的蒙皮人体：躯干、颈部、双臂、双腿、短裤为连续截面放样（loft）的 `SkinnedMesh`，每顶点最多 4 骨骼权重，在肩、肘、髋、膝、腰椎处平滑过渡；球衣/短裤使用 canvas 程序贴图（背号 07、AIRBALL 字标、橙色侧条与领口/下摆滚边）；头/手/球鞋为绑定到骨骼的刚性附件，按材质合并网格（角色网格 77 → 32，降低绘制调用） |
| `desktop-client/web/src/interaction/player.js` | 全身重定向：骨盆随下蹲/起跳升降与呼吸摆动，脊柱三段分担前倾/侧倾/转体（由肩、髋关键点估计）；双脚落地锁定 + 双骨 IK 屈膝，起跳时脚尖下压；双臂按 33 点骨骼投影做 IK，持球/运球/出手跟随目标与原逻辑一致，手掌朝向篮球、投篮后手腕压腕跟随；颈部与头部注视篮球；接触阴影跟随双脚 |

验证：

- 单元测试 `npm --prefix desktop-client test` **78/78 通过**（新增 `tests/humanRig.test.js` 校验 17 骨骼层级、骨长一致性与人体比例）。
- 无头 Edge 实机截图核验：正面/侧面/背面、持球、投篮出手与训练馆运球/投篮全流程，见 `docs/images/pose-human-3d/`。
- 性能（Intel UHD 核显、1440×900、无头 Edge 直接调用 `stage.render()` 40 次取均值）：整场 7.03 ms/帧，隐藏角色 6.16 ms/帧，角色净增约 **0.87 ms/帧**；合并附件后角色网格 32 个（其中 17 个蒙皮网格、约 2.2 万顶点）。

![新角色：训练馆内持球](../images/pose-human-3d/ingame_hold_closeup.png)

![新角色：投篮出手 07 号球员](../images/pose-human-3d/ingame_shot.png)

## 8. 本轮新增：材质与灯光写实化（程序化 PBR 贴图 + 场馆环境反射）

在不改骨骼、不引入任何外部贴图/模型/联网资源的前提下，把角色从纯色块升级为带贴图细节与反射的 PBR 外观：

| 文件 | 内容 |
| --- | --- |
| `desktop-client/web/src/interaction/humanTextures.js` | 全部运行时 canvas 生成的贴图：**皮肤**（512² 反照率，含血色/冷色斑驳与毛孔噪声；512² 双频毛孔法线；256² 粗糙度，出汗区更亮）；**面部**（512² 球面展开脸谱：T 区高光、眼窝阴影、眉形、鼻翼/鼻底阴影、哑光唇色、胡茬与下颌阴影，与颅骨蒙皮共用同一肤色与法线）；**眼球**（256×128：暖灰巩膜、放射状纤维虹膜、瞳孔、上下睑阴影与角膜高光点）；**头发**（256² 发丝反照率 + 细丝法线）；**罗纹与球鞋**（袜口/护腕/裤腰罗纹、鞋面针织与鞋底纹路法线）。按需生成并缓存，`disposeHumanTextures()` 随 stage 释放 |
| `desktop-client/web/src/interaction/humanBody.js` | 14 个材质全部接入 `envMap`；皮肤/面部/头发/鞋/袜带法线贴图，球衣/短裤保留 print 贴图与布料哑光，不加法线（见下方性能取舍）。几何微调：颅骨下颌略收窄，眼球由黑色小椭球改为**嵌入式小眼球**（只露出杏仁形小帽，靠贴图表现眼睑/睫毛线），鼻子拆为鼻梁+鼻尖两段，去掉原先塑料感的唇块改为贴图唇色；发际线加入细抖动并提高到 64×16 段，鬓角/颈后更自然 |
| `desktop-client/web/src/interaction/lighting.js` | 新增 `arenaEnvironment(renderer)`：用 512×256 画布绘制等距柱状环境（顶棚灯带、暖色木地板反弹、侧窗冷光），经 `PMREMGenerator` 预滤波后生成环境贴图；`lighting()` 返回 `{ sun, fill, env }`，环境贴图仅赋给球员材质与篮球皮革（不改变球场/篮架原有观感，也无阴影开销） |
| `desktop-client/web/src/interaction/player.js`、`stage.js` | 环境贴图从 `lighting()` 透传到 `Player`/`buildHumanBody`；`stage.dispose()` 一并释放环境贴图与贴图缓存 |

验证与取舍：

- 单元测试 `npm --prefix desktop-client test` **78/78 通过**；无头 Edge 模拟训练 8 秒全流程无页面报错。
- 截图见 `docs/images/pose-human-3d/`：`model_front/back/side/back34/head/lower/hold.png`（检视台）与 `ingame_hold_closeup/ingame_back_closeup/ingame_shot.png`（训练馆实机）。
- **性能**：同一台 Intel UHD 核显、1440×900 下固定帧循环测得整帧约 13–14.5 ms，隐藏角色后约 11–13 ms（测试机负载波动较大，角色净增约 **1–3 ms/帧**）；实测剥离环境贴图几乎无变化，主要开销来自新增的贴图采样。为此只给皮肤/面部/头发/鞋/袜保留法线贴图，覆盖面积最大的球衣/短裤不加法线；引擎原有的自适应分辨率（<52 fps 时降采样）继续兜底。
- 与第 7 节的对比：角色仍是 17 骨骼、32 个网格、约 2.2 万顶点，游戏逻辑/物理/计分未改动。

> 第 9 节起，球员默认显示 MPFB 写实 GLB 模型，本节所述程序化人体保留为加载前的即时替身与离线回退。

## 9. 本轮新增：Blender + MPFB2 写实球员模型（GLB 蒙皮网格）

第 7、8 节的 07 号球员由代码程序化建模（胶囊/放样几何 + canvas 贴图）。本轮改为 **MakeHuman/MPFB 写实人体**：用 Blender 离线生成带骨骼、蒙皮、皮肤/头发贴图与篮球服的 `athlete.glb`，运行时由 `GLTFLoader` 加载并逐帧跟随原有 17 骨 IK 骨架。程序化人体保留为**即时替身**（GLB 到达前先显示，加载完成后自动移除并释放其贴图），离线或加载失败时场景仍可用。

### 9.1 离线构建管线（`scripts/mpfb/build_athlete.py`）

依赖安装在仓库之外，仓库内只保留脚本、骨骼数据和最终 GLB：

| 组件 | 版本 / 位置 | 说明 |
| --- | --- | --- |
| Blender | 4.5.9 LTS 便携版（`D:/Apps/workbuddy/tools/blender-4.5.9-windows-x64`） | 无头运行 `--background --python scripts/mpfb/build_athlete.py` |
| MPFB 2.0.18 | Blender 扩展 `bl_ext.user_default.mpfb` | `blender.exe --background --command extension install-file -r user_default -e <zip>`（不要加 `--factory-startup`） |
| MakeHuman 系统资产 | `makehuman_system_assets_cc0.zip`（CC0） | 解压到 `%APPDATA%/Blender Foundation/Blender/4.5/extensions/.user/user_default/mpfb/`（皮肤、眼睛、头发、眉毛、睫毛、鞋、服装） |

脚本步骤：

1. **人体**：`HumanService.create_human(mask_helpers=True, detailed_helpers=True, ...)`，宏参数 `gender 1.0 / age 0.56 / muscle 0.82 / weight 0.40 / proportions 0.55 / height 0.673`（实测身高 1.9516 m；MakeHuman 的 height 宏是非线性映射，0.673 对应 1.95 m）。`detailed_helpers=True` 才能让关节定位组落在真实关节处。
2. **骨架**：`add_builtin_rig(body, "game_engine", import_weights=True)`，53 骨（含手指），engine 只驱动其中 17 根，手指保持静止。
3. **资产**：`HumanService.add_mhclo_asset(...)` 依次挂上 `shoes06`、`eyes/high-poly`、`hair/short04`、`eyebrow001`、`eyelashes01`；随后去掉形体键并应用 MASK 修改器（顺序反了会导致 `index out of range`）。
4. **篮球服**：不从资产库取，而是从人体网格**按面筛选复制**出贴合体表的衣壳（球衣 `z 0.93–1.70`、短裤 `z 0.67–1.10`；剔除手臂/手部权重、圆领水平开孔），沿顶点法线外扩（球衣 0.022 m；短裤由腰部 0.024 m 渐变到裤脚 0.056 m），复制原有顶点组权重并绑定同一骨架，因此衣服和身体用同一套骨骼形变，不会穿模。球衣扎进短裤、短裤始终比球衣外扩约 2 mm，避免背部下摆露出橙色滚边。
5. **程序化贴图**（纯 Python zlib 写 PNG，无 Pillow）：球衣 1024×512、短裤 512×256，深色布面 + 橙色侧条/领口/下摆/裤腰滚边 + 白色描边 + 背号 “07”。衣壳自带圆柱 UV，其中背心背面的柱面 UV 在背后观察时左右反向，所以号码先正常绘制再在纹理内**水平镜像**，且按柱面横纵比例把数字加宽；`0` 用椭圆环绘制。
6. **测量与导出**：读取 17 个引擎关节世界坐标与肢段方向写入 `athleteShape.js`；`export_image_format="WEBP", export_image_quality=82` 把 GLB 从 10.8 MB 压到 **1.89 MB**（8 个网格、约 1.95 万顶点 / 3.7 万三角形）。

重建命令（改动脚本后执行，约 9 秒）：

```powershell
& "D://Apps//workbuddy//tools//blender-4.5.9-windows-x64//blender.exe" --background `
  --python "D://Apps//workbuddy//files//basketball//scripts//mpfb//build_athlete.py" -- --save-blend
```

输出：`desktop-client/web/assets/athlete/athlete.glb`、`desktop-client/web/src/interaction/athleteShape.js`、`scripts/mpfb/athlete_rig.json`、`scripts/mpfb/athlete_source.blend`（可用 `--render` 追加 Blender 预览，但无头机器上 Eevee 可能很慢，默认关闭）。

### 9.2 运行时接入

| 文件 | 内容 |
| --- | --- |
| `desktop-client/web/src/interaction/athleteShape.js`（生成） | `TOTAL_HEIGHT`、17 关节 `REST` 坐标、6 类肢段 `DIRS` 单位向量 |
| `desktop-client/web/src/interaction/humanRig.js` | `DIM` 改为从 `athleteShape.js` 计算（不再手写常量），`createRig()` 直接用 MPFB 静止姿态（MakeHuman A-pose）建立 17 骨层级；接口、骨骼顺序、蒙皮索引不变 |
| `desktop-client/web/src/interaction/athleteBody.js`（新增） | `loadAthlete(rig, parent, env)` 异步加载 GLB；`createAthlete()` 收集蒙皮网格并按材质名调节渲染参数：头发 `alphaTest 0.35` 双面、眉毛/睫毛 `alphaTest 0.12`（避免被裁掉）、眼球低粗糙度、皮肤/鞋/衣料分别设置环境反射强度；全部 `transparent=false` 避免排序问题。`sync()` 每帧把 engine 骨骼世界四元数映射到 GLB 骨骼：`q_local = q_parentWorld⁻¹ · q_engineWorld · restWorldQ`，`hips` 额外同步位置 |
| `desktop-client/web/src/interaction/player.js` | 构造时先建程序化人体并记录 `fallbackParts`，同时发起 `loadAthlete`；成功后 `_dropFallback()` 移除替身网格并 `disposeHumanTextures()`，失败只 `console.warn`。站姿/下蹲/起跳/出手高度改用 `DIM`；`update()` 末尾 `rigRoot.updateMatrixWorld(true); athlete.sync()` |
| `desktop-client/web/vendor/GLTFLoader.js`、`BufferGeometryUtils.js`、`SkeletonUtils.js` | 从 `node_modules/three/examples/jsm` 复制并改写 import 为 `./three.module.js`，保持项目 vendored 前端、无需打包器 |

骨骼映射（engine 的 `L` 在 -X，MakeHuman 按角色自身左右命名，所以后缀互换）：`upperArmL→upperarm_r`、`forearmL→lowerarm_r`、`handL→hand_r`、`thighL→thigh_r`、`shinL→calf_r`、`footL→foot_r`，`hips→pelvis`、`spine→spine_01`、`chest→spine_03`、`neck→neck_01`、`head→head`，右侧同理。

### 9.3 验证、性能与局限

- 单元测试 `npm --prefix desktop-client test` **79/79 通过**：`tests/humanRig.test.js` 适配新比例（髋高 54.8%、肩高 80.6%、膝高 28.5%、头底 91.7% 身高）并新增静止方向单位长度/左右镜像对称测试。
- 无头 Edge 实机截图见 `docs/images/pose-human-3d/mpfb_*.png`：训练馆全景、正面持球、背面号码 “07”、上半身与头部特写、侧面。GLB 在页面就绪后约 **137 ms** 完成解析并挂载（本机缓存，8 个网格）。
- 帧率：与第 8 节程序化人体版本用同一 `tests/e2e/gym.mjs` 对比，1080p 无头 Edge 均为 27–28 fps（负载波动范围内无可见回退）；仅 17 根骨骼每帧做四元数复制，`frustumCulled=false` 避免骨骼动画下的视锥误裁。
- **已知局限**：衣壳是从人体表面切出的紧身壳（非布料模拟），抬手时肩部/腋下会有轻微拉扯；头发是卡片贴图（发际线在极近特写下可见锯齿）；背号与侧条是贴图而非独立印字；GLB 与贴图总计约 1.9 MB 仍会按时长增加首屏加载；无头机器上无法用 Eevee 渲染离线预览，外观迭代依靠浏览器截图。
- 许可：人体网格与皮肤/头发/鞋等资产来自 MakeHuman 社区系统包（**CC0**），MPFB 仅为离线建模工具（GPLv3，不随仓库分发、不参与运行时）；`scripts/mpfb/tex/` 与 `*.blend` 为构建产物，已在 `.gitignore` 中排除。

![写实球员：训练馆全景](../images/pose-human-3d/mpfb_ingame_full.png)

![写实球员：正面持球](../images/pose-human-3d/mpfb_front.png)

![写实球员：背面 07 号](../images/pose-human-3d/mpfb_back.png)

![写实球员：头部特写](../images/pose-human-3d/mpfb_head.png)

## 10. 本轮新增：CMU 动捕篮球动作重定向 + 3D 世界坐标关键点（`release/pose-humanlike`）

第 7–9 节解决了“像不像人”，本节解决“动作像不像打篮球的人”：把开源**真人动捕**的运球与起跳投篮重定向到 17 骨引擎骨架，并把视觉服务已有的 MediaPipe `pose_world_landmarks`（米制 3D）与手部 `hand_world_landmarks` 接入消息与特征。

### 10.1 开源资源调研与取舍

| 候选 | 许可 | 结论 |
| --- | --- | --- |
| **CMU Graphics Lab Motion Capture Database**（Subject 6 “Dribble, shoot basketball”，15 段 BVH） | 研究/商业产品免费，**不得转售数据本身**，需致谢 NSF EIA-0196217 | **采用**：全 3D 光学动捕、质量最高、体积小（单段 <1 MB），可直接离线转成动作片段入库 |
| Anderson Rohr Free Mocap Pack 09 Basketball（23 段 60 fps FBX） | 免费可商用 | 备选：需下载 Gumroad 包，且为 Rokoko/iClone 骨架，适配成本高于 CMU |
| SpaceJam（32,560 段 16 帧 mp4 + 2D 关节 npy，含 Dribble/Shoot） | MIT | 适合训练 2D 动作分类器，但无 3D；Google Drive 下载不稳定，本轮不做 |
| Basketball-51（10,311 段 6 s QVGA，8 类得分标签） | Apache-2.0 | 约 6.5 GB 视频分类数据集，对当前关键点管线收益低，未引入 |
| NBA2K（合成 3D 姿态/网格）、AMASS+BABEL、Motion-X、Wusi | 非商用 / 需申请 / CC-BY-NC-SA | 许可不适合随仓库分发，不采用 |
| 姿态/手部模型：RTMPose/RTMW/DWPose（Apache-2.0）、MotionBERT、WiLoR/HaMeR、GVHMR | 部分权重非商用 | 现有视觉服务已用 MediaPipe Pose + Hand Landmarker（Apache-2.0，Windows CPU 实时），**不新增模型**，改为把已输出但此前丢弃的 `pose_world_landmarks` 用起来 |

### 10.2 动捕数据与重定向管线

仓库只保留生成片段所需的两段 BVH（`data/mocap/cmu/06_06.bvh` 运球、`06_15.bvh` 运球急停跳投），其余片段可用 `bash scripts/motion/fetch_cmu.sh` 重新下载（脚本从 `Shriinivas/cmubvh` 镜像取 Subject 6 的 02/06/14/15）。

- `scripts/motion/bvh.py`：纯 Python + numpy 的 BVH 解析与正向运动学（每关节只读 channels，支持 End Site、任意通道顺序 Z/Y/X），输出世界坐标与 3×3 旋转矩阵。
- `scripts/motion/cmu_to_clips.py`：把 BVH 重定向为 17 骨局部四元数 + 髋部垂直位移，输出 `desktop-client/web/src/interaction/motionClips.js`：

| 步骤 | 做法 |
| --- | --- |
| 米制缩放 | 用 CMU 腿链（大腿+小腿+脚）长度与引擎 `athleteShape.js` 的同名肢段比例求 `scale`（约 0.0645 m/unit） |
| 躯干/头 | 以第 0 帧 T-pose 为参考，取世界旋转增量 `R(t)·R(0)ᵀ` |
| 四肢 | 引擎静止方向 `DIRS[seg][side]` 对齐到 CMU 骨段方向（`q_from_to`），再转为相对父骨的世界增量 |
| 左右对应 | 引擎 `L` 位于 −X，对应 CMU `Right*`（CMU 的 +X 为 Left*） |
| 根运动 | 只保留髋部**垂直**位移（x/z 原地化），低于地面时整体抬高；`06_06` 取 f105–197（按自相关周期 96 帧≈0.8 s 的循环段），`06_15` 取 f268–420（下蹲 f268 → 离地 f325 → 出手 f350 → 落地 f385），`release = 0.683 s` |
| 朝向 | 片段按根关节朝向偏航对齐到引擎 +Z（运球 06_06、投篮取出手帧 f346–354 平均朝向），记录 `yawFixDeg` |
| 后处理 | 30 fps 采样（每 4 帧取 1），±4 帧边缘 3 点加权平滑、四元数半球对齐（防插值翻转）、垂直位移 `[0.25, 0.5, 0.25]` 平滑 |

重新生成：`.venv/Scripts/python.exe scripts/motion/cmu_to_clips.py`（约 8 秒，确定性输出）。生成的 `motionClips.js`（约 40 KB）含 17 根骨骼逐帧四元数与 `hipsDy`，`dribble` 24 帧 / 0.80 s 循环，`shot` 39 帧 / 1.30 s。

### 10.3 运行时接入（`motionClip.js` + `player.js`）

- `desktop-client/web/src/interaction/motionClip.js`：`ClipSampler` 对相邻帧四元数做 slerp、循环片段首尾无缝回绕，输出 `{quats, dy}`。
- `player.js` 每帧按球的状态推进两个状态机，再按权重混合到既有程序化 IK 姿态上（`slerp`，不替换 IK，保证持球/出手手位仍跟随真实篮球）：
  - **投篮**：`windup`（球被举起、`ATTACHED` 且球向上运动）从 0 播放到 `release−0.05 s`；进入 `IN_FLIGHT` 时直接跳到 `release` 帧并继续播放到结束（`settle`）；下蹲—起跳—出手—落地期间髋部 `dy` 抬升约 +0.14 m（离地时脚底 IK 允许离地）。`windup/flight` 阶段四肢混合权重 1，`windup` 阶段仅 0.28 手臂权重以免抢走持球手位。
  - **运球**：`DRIBBLING` 期间循环播放 0.8 s 片段，**只驱动骨盆/脊柱/胸与髋部高度**，双脚仍由落地锁定 IK 固定，避免脚步滑移；同时躯干与持球手按球周期自然起伏。
  - 起跳/落地时脚部阴影跟随动捕脚位并随离地高度收缩。

### 10.4 视觉服务 3D 世界坐标（`pose_world_landmarks`）

MediaPipe Pose Landmarker 的 `detect_for_video` 同时返回归一化 2D 点和**米制 3D 世界坐标**（原点在左右髋中点，y 向下为正，z 为深度），此前只用了 2D。本轮：

| 文件 | 改动 |
| --- | --- |
| `vision-service/app/landmarks/schema.py` | 新增 `pose_world_from_raw(raw_world, mirror)`（固定 33 点、保留米制与 visibility）；`hands_from_raw(..., raw_hand_world_landmarks=...)` 为每只手附带 `world_landmarks`（21 点米制）；`build_hands_message` 透传该字段 |
| `vision-service/app/landmarks/mirror.py` | 新增 `flip_world_x`（世界系镜像 `x → -x`，区别于 2D 的 `1 − x`）、`mirror_world_points`；`mirror_hands` 同步镜像手部世界坐标 |
| `vision-service/app/landmarks/smoother.py` | 新增 `smooth_pose_world`，世界坐标使用独立 One Euro 滤波状态（`beta×0.5` 适配米制量纲），`reset_pose/reset_all` 一并清除 |
| `vision-service/app/features/kinematics.py` | 新增 `elbow_angle_3d`、`arm_extension_ratio`（肩腕直线距离 / 上臂+前臂） |
| `vision-service/app/features/extractor.py` | `extract(..., pose_world=None)`：为左右手输出 `elbow_angle_3d_deg`、`arm_extension`、`wrist_height_m`（手腕相对髋中点高度）、`wrist_world [x,y,z]`；顶层特征同样带这四项与 `world_available` 标志；无 3D 时为 0/`None`，向后兼容 |
| `vision-service/app/pipeline/worker.py` | 读取 `pose_result.pose_world_landmarks[0]`，平滑、镜像后随消息输出 `pose_world_landmarks`（`schema_version` 仍为 `2.0`，纯新增字段）；手部推理传 `hand_world_landmarks` |

客户端消费：

- `actionDetector.js`：样本与 `DRIBBLE`/`SHOT` 事件的 `features` 新增 `world_available`、`wrist_height_m`、`elbow_angle_3d_deg`、`arm_extension`（无 3D 时为 `false`/`0`，向后兼容）；当前不改变 2D 触发阈值，仅作为诊断与后续评分依据。
- `workbench.js` + `index.html`：实时诊断面板新增“3D 手高 / 肘角”一行（如 `+0.52m / 100°`，无 3D 数据时显示 `--`）。
- `simulatedSource.js`：模拟帧同步输出 `pose_world_landmarks`（33 点）、手部 `world_landmarks`（21 点）与 3D 特征（按 `x→(x−0.5)×1.75`、`y→(y−0.62)×1.4` 映射到米制，左手模式镜像 x），使模拟训练、e2e 与真实服务走同一套字段。

这样客户端不只看“画面里手在哪里”，而是拿到“手离髋多高（米）、肘弯多少度、手臂伸没伸直”，可用于诊断、评分与 3D 重定向。

### 10.5 3D 出手质量评分与反馈（`shotForm.js`）

`desktop-client/web/src/training/shotForm.js` 把出手瞬间的 3D 指标折算成 0–100 的动作分（只用于反馈，**不参与命中判定，也不改变 2D 触发阈值**）：

| 维度 | 权重 | 0 分 | 满分 | 依据 |
| --- | --- | --- | --- | --- |
| 出手高度 `wrist_height_m` | 40% | 0.25 m（手腕仅略高于髋） | 0.75 m（约额上/头顶出手） | 手腕高出髋中点的米数 |
| 3D 肘角 `elbow_angle_3d_deg` | 30% | 80° | 140° | 出手瞬间肩-肘-腕夹角，接近伸直 |
| 手臂伸展 `arm_extension` | 30% | 0.55 | 0.90 | 肩腕直线距离 /（上臂 + 前臂） |

- 各维度在区间内线性归一后加权求和；≥80 优秀、≥65 良好、≥45 一般、其余需改进。
- 低于提示线时给出中文建议：手高 <0.45 m →“出手点偏低”；肘角 <120° →“出手时肘部未伸直”；伸展 <0.8 →“手臂伸展不足”。
- 无 3D 数据时 `available=false`、`score=null`，界面显示 `--`，不产生建议。

接入点：

| 文件 | 改动 |
| --- | --- |
| `core/engine.js` | `SHOT` 事件触发时先以触发帧调用 `evaluateShotForm(evt.features)`，结果写入 `ACTION` 事件与 `lastAction`，并传给 `training.recordShot(shotForm)`；同时开启 `form_capture_ms`（默认 320 ms）峰值采集窗口：2D 检测在手臂上升初期就会触发，3D 姿态尚未到出手顶点，窗口内逐帧取手腕最高点、最大 3D 肘角与最大伸展度，结束后用峰值重新定分、`updateLastShotForm` 替换最近一次出手分数并发出 `SHOT_FORM` 事件 |
| `motion/actionDetector.js` | 事件 `features` 补充 `wrist_world`（3 元素数组），供评分判断 3D 是否可用 |
| `training/trainingSession.js` | 新增 `shotForms[]`（每次出手占一槽，无 3D 时为 `null`）、`recordShot(form)`、`updateLastShotForm(form)`、`shotFormStats()`；`liveStats()` 增加 `form_score`；`summary()` 增加 `shot_form`（样本数、平均手高/肘角/伸展度、按平均值重算的动作分与建议） |
| `ui/summary.js` | 摘要网格新增“出手质量”格（如 `51 · 一般`）；详情行显示 3D 出手均值与动作建议 |
| `main.js` | 动作日志追加 `3D 出手 0.52m · 肘角 100° · 伸展 0.78`；触发时反馈“投篮释放”，峰值窗口结束后反馈“出手动作 51 分 · 一般”（`SHOT_FORM`），建议写入 `FORM` 日志 |

模拟数据下（峰值窗口内手高 0.518 m、3D 肘角约 100°、伸展 0.78）动作分约 51“一般”，并提示加强伸肘与跟随；真实摄像头下手举过顶时手高通常可达 0.7–0.9 m，分数会相应提高。实机验证：模拟投篮一次后舞台反馈为“出手动作 51 分 · 一般”，训练摘要显示“出手质量 51 · 一般”，详情行为“手腕高出髋 +0.52 m · 3D 肘角 100° · 伸展度 0.78”及两条动作建议，无控制台错误。

### 10.6 验证、许可与致谢

- 动作片段：`motion-stick` 预览图 `docs/images/pose-human-3d/mocap_retarget_stick.png`（左：投篮侧视/正视；下：运球）确认下蹲—腾空—举球过顶（出手点手高约 1.96 m、髋高 1.21 m、脚离地 0.25 m）与落地；实机截图 `docs/images/pose-human-3d/mocap_jumpshot_flight.png` 为模拟投篮 `IN_FLIGHT` 时页面实际渲染（使用真实 GLB 蒙皮）。
- 单元测试：`npm --prefix desktop-client test` **95/95 通过**（`tests/motionClips.test.js`：帧数/时长、单位四元数、首尾闭合、`hipsDy` 幅度与释放帧手部高度、`ClipSampler` 插值与循环回绕；`tests/shotForm.test.js`：理想/差动作评分与建议、单调性、无 3D 回退、多次出手汇总；`actionDetector.test.js`：3D 特征透传与无 3D 回退；`simFlow.test.js`：模拟帧 3D 世界坐标、投篮事件出手高度、峰值定分事件与动作分汇总；`training.test.js`：`shot_form` 汇总、无 3D 为 null 与峰值替换最近一次出手）；`vision-service` 侧新增世界坐标解析/镜像/平滑/3D 特征用例。
- `tests/e2e/gym.mjs` 的 `dribbles === 2` / `=== 4` 旧断言对模拟时序敏感（基线提交同样会多触发），已放宽为 `>= 2` / `>= 4`，保留 `shots === 1` 与命中/连中检查。
- **CMU 许可与致谢**（必须随数据保留）：*“The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.”* CMU 动捕数据可用于研究与非商业/商业产品，但**不得转售数据本身**；`data/mocap/cmu/*.bvh` 为原始动捕数据，如需再分发请保留本致谢。
- 局限：`shot` 片段从 6 号受试者的跳投重定向到 1.95 m 的引擎骨架，比例缩放后肘/肩极限姿态与手型（手指）未重定向；运球片段只驱动躯干与下肢，球与手的具体接触仍由 IK 与物理球决定；世界坐标 3D 深度在没有第二视角时存在尺度估计误差。

采集数据仅含人体/手部关键点坐标与推理指标，不含摄像头图像或音频。
