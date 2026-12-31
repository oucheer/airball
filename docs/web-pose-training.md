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

采集数据仅含人体/手部关键点坐标与推理指标，不含摄像头图像或音频。
