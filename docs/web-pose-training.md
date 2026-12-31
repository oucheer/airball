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

采集数据仅含人体/手部关键点坐标与推理指标，不含摄像头图像或音频。
