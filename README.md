# Airball 2.0 · 体感篮球训练馆

**简体中文** · [English](README.en.md)

站在普通摄像头前，空手运球、抬臂投篮。Airball 在本机识别上半身动作，驱动第三人称球员，在 3D 训练馆里完成持球、反弹和出手。无需真实篮球、手柄或头显，**没有摄像头也能用模拟数据体验完整训练流程**。

![模拟投篮实机截图：左侧画中画显示动作骨架，球员完成出手，场馆记分牌与右侧统计同步更新](docs/screenshots/airball-gym-shot.png)

[快速开始](#快速开始) · [真人训练](#真人训练) · [画面与控制](#画面与控制) · [常见问题](#常见问题) · [开发与测试](#开发与测试)

## 快速开始

准备 Windows 10/11 x64、Python 3.13 x64 和支持 WebGL 2 的 Microsoft Edge 或 Chrome。普通使用不需要 Node.js。首次安装需要联网获取 Python 依赖，模型、前端库和场馆素材就绪后可离线运行。

在 PowerShell 中执行：

```powershell
git clone https://github.com/oucheer/airball.git
cd airball
powershell -ExecutionPolicy Bypass -File .\scripts\bootstrap_windows.ps1
```

安装脚本会创建 `.venv`、安装锁定依赖、校验 MediaPipe 模型并运行环境自检。已有仓库可直接在根目录运行最后一行。

> **端口提醒：** 启动和停止脚本都会尝试结束占用本机 `8765`、`8770`、`9222` 端口的进程。若其他应用正在使用这些端口，请先检查，或按下方[手动启动](#手动启动)说明分别运行服务。

双击 [start_windows.bat](start_windows.bat)，等待场馆窗口打开。也可以在浏览器访问 [本地训练馆](http://127.0.0.1:8770/)。用完后双击 [stop_windows.bat](stop_windows.bat) 停止两个服务。

### 不开摄像头试玩

1. 打开左侧「动作采集」下方的 **模拟数据**。如果摄像头已开启，先停止摄像头。
2. 保持默认的「定点投篮训练」，点击 **开始训练**。首次使用会自动校准，随后倒计时 3 秒。
3. 观察球员连续运球两次后投篮。右侧显示有效运球、命中数和命中率，墙上记分牌同步更新。切换到「运球训练」则只循环练习运球。
4. 点击 **结束训练** 查看统计。模拟场次带有标记，不会覆盖真人校准档案。

模拟模式提供的是手部和身体关键点。动作识别、篮球物理和得分判定与真人训练共用同一套逻辑，不预设命中结果。

## 真人训练

1. **选择设备。** 结束模拟训练并关闭「模拟数据」。在右上角「设置与诊断」选择摄像头、分辨率和优势手，再点击左侧「启动摄像头」。
2. **校准站位。** 让双肩、髋部、肘部和双手完整入镜。点击「站位校准」，自然站立约 1.5 秒，再按提示举起所选优势手约 0.6 秒。更换站位、设备或优势手后建议重新校准。
3. **选择模式。** 使用顶部下拉菜单或底部训练按钮。点击「开始训练」后等倒计时结束再动作。
4. **查看结果。** 训练中可暂停、继续或重置篮球。结束时会打开「训练摘要」，点击「保存本次摘要」才会写入本机 `data/training_summaries.jsonl`。

| 模式 | 怎么练 |
| --- | --- |
| 定点投篮训练 | 可先运球，再把球收到身体中线附近，向上抬臂并伸肘出手。观察球路、碰筐、打板、命中或偏差反馈。 |
| 运球训练 | 用优势手快速向下压，再将手移回接球区域，等待篮球触地反弹。 |
| 动作监控 | 在顶部选择，观察骨架、手部锚点与追踪质量，不开始计分训练。 |

**隐私：** 默认服务仅监听 `127.0.0.1`。摄像头画面、模型推理和关键点传输均在本机完成，不录制或上传视频。保存的训练摘要不包含视频。

## 画面与控制

- **画中画：** 拖动「动作采集」标题栏移动窗口，拖动右下角缩放，点击箭头收起。校准时窗口自动放大；可在「设置与诊断」中选择「复位画中画」。
- **镜头：** 入场巡视可点击「跳过」或按 `Esc`。默认镜头在出手时跟随球路、命中后回到球员身后；希望视角不变时，开启「场馆与镜头 → 固定镜头」。
- **画质：** 高、中、低三档的 16:9 内部渲染上限分别为 1440p、1080p、720p。4K 窗口下高档最多渲染 2560×1440，开启「自动降低分辨率」可在帧率不足时降低负载。
- **诊断：** 展开「设置与诊断 → 实时诊断」查看追踪置信度、推理耗时、关键点频率、渲染 FPS、动作响应 P95 和 3D 出手指标（手高 / 肘角）。还可在设置中打开飞行轨迹线和 3D 手部锚点。

## 常见问题

| 现象 | 排查步骤 |
| --- | --- |
| 场馆空白或 WebGL 初始化失败 | 检查浏览器硬件加速和显卡驱动，用 Edge 或 Chrome 打开本地服务地址，不要直接双击 `index.html`。 |
| 摄像头无法启动 | 关闭模拟数据，确认 Windows 允许桌面应用访问相机，退出占用摄像头的会议或相机应用，再检查设备选择。 |
| 校准失败或频繁丢失追踪 | 改善正面光照，后退到肩、髋和手都在画面内的位置。确认举起的是所选优势手，保持稳定后重新校准。 |
| 动作延迟或画面卡顿 | 先看实时诊断。渲染 FPS 偏低时降低画质；关键点频率偏低时，尝试将采集分辨率改为 640×480 或降低预览帧率。 |
| 视觉服务未连接 | 检查 [服务健康状态](http://127.0.0.1:8765/health) 和 `logs/vision-service.log`。关键点流断开时训练会暂停，重连后再继续。 |
| 模型加载失败 | 在仓库根目录执行 `.\.venv\Scripts\python.exe .\scripts\check_models.py`，按[模型说明](vision-service/models/MODELS.md)修复，或重新运行安装脚本。 |

## 开发与测试

### 手动启动

在仓库根目录打开两个 PowerShell 终端，分别执行以下命令。此方式适合浏览器调试，不会调用一键脚本的进程清理步骤。

```powershell
# 终端 1：视觉服务
.\.venv\Scripts\python.exe .\vision-service\run.py
```

```powershell
# 终端 2：客户端静态服务和训练摘要 API
.\.venv\Scripts\python.exe .\desktop-client\main.py --server-only --port 8770
```

打开第二个终端打印的地址。客户端从 `8770` 开始寻找空闲端口，视觉服务默认使用 `8765`。调试结束后在两个终端分别按 `Ctrl+C`。

### 代码与配置

| 模块 | 职责 |
| --- | --- |
| [视觉服务](vision-service/app/) | OpenCV 采集、MediaPipe 姿态与手部推理（含米制 3D 世界坐标）、One Euro 平滑、HTTP 预览和 WebSocket 关键点流 `/v1/landmarks`。 |
| [交互引擎](desktop-client/web/src/core/engine.js) | 串联校准、坐标映射、动作状态机、追踪恢复、训练计时和出手动作评分。 |
| [3D 场馆](desktop-client/web/src/interaction/) | Three.js 场馆、地板反射、灯光、写实球员（GLB 蒙皮网格 + 17 骨 IK 重定向 + CMU 动捕片段混合）、镜头、篮球和动态篮网。 |
| [篮球物理](desktop-client/web/src/basketball/) | cannon-es 模拟飞行、反弹与碰撞。球心自上向下穿过篮筐并继续下降后确认得分；镜头和篮网动效不改变判定。 |
| [训练与界面](desktop-client/web/src/ui/) | 画中画、骨架叠加、训练控制、统计、诊断、出手质量与摘要。另见[模拟关键点源](desktop-client/web/src/sim/simulatedSource.js)。 |

服务启动时读取 [vision.yaml](config/vision.yaml)、[motion.yaml](config/motion.yaml)、[mapping.yaml](config/mapping.yaml) 和 [basketball.yaml](config/basketball.yaml)，通过 `GET /v1/config` 下发配置。界面设置保存在当前浏览器的 `localStorage`。修改 YAML 后重启服务并刷新客户端，尤其是球半径、质量和篮筐碰撞体等初始化参数。

### 运行测试

以下命令在仓库根目录执行。前端测试使用 Node.js 22 和 npm；浏览器测试需要 Microsoft Edge。

```powershell
# 视觉服务单元与接口测试
.\.venv\Scripts\python.exe -m pytest vision-service/tests -q

# 客户端逻辑、物理、计分、角色 IK、动作片段、碰撞动效和镜头
npm --prefix desktop-client ci
npm --prefix desktop-client test

# 先确保两个服务已启动，客户端地址为 http://127.0.0.1:8770/
npm --prefix desktop-client run e2e:gym
```

[场馆端到端测试](desktop-client/tests/e2e/gym.mjs)使用模拟数据，不开启摄像头，拦截摘要保存请求，不写入真实训练记录。它检查 1080p、1440p、4K 和窄屏画面、画中画操作、校准、连续投篮、暂停恢复、左手运球和摘要交互。截图生成在 `desktop-client/dist/`。

### 当前范围

Airball 2.0 目前是训练馆第一阶段可玩版本。

- **写实球员模型。** 07 号球员是内置写实运动员（`desktop-client/web/assets/athlete/athlete.glb`，约 1.9 MB），由 Blender + MPFB 2 / MakeHuman CC0 资产离线生成，身高 1.95 m，含皮肤、头发、球鞋与篮球服贴图。模型加载前先用程序化人体替身占位，加载完成后自动替换并释放替身贴图。
- **17 骨 IK 骨架。** 骨盆—脊柱—胸—颈—头、双臂、双腿：躯干随下蹲/起跳与肩髋关键点摆动，双腿以落地锁定的 IK 屈膝，双臂按关键点 IK 重定向、手掌朝向篮球并随出手压腕，头部注视篮球。球员材质接入一张轻量场馆环境贴图，提供眼球与鞋面的反射。
- **CMU 动捕篮球动作。** 投篮（下蹲—起跳—出手—落地）与运球片段来自 CMU 动捕库 Subject 6 的真人动作，离线重定向到 17 骨引擎骨架后，在运行时与 IK 混合播放：起跳时髋部抬升、脚底离地，落地锁定双脚避免滑步（数据来源与许可见[素材与许可](#素材与许可)）。
- **3D 关键点与出手评分。** 视觉服务同时输出 MediaPipe 米制 3D 世界坐标 `pose_world_landmarks` 与肘角、手臂伸展度、手腕高度等 3D 特征；每次出手给出 0–100 的出手动作分与改进建议，并写入训练摘要（详见[训练与 3D 联动文档](docs/web-pose-training.md)）。
- **已知边界。** 单摄像头深度为虚拟估计，不代表真实距离或出手速度；出手动作分只用于反馈，不影响命中判定。

**稳定 60 FPS 是目标。** 新场馆已通过模拟训练和多尺寸浏览器检查，真人全流程、长时间帧率与端到端延迟仍需实测。[旧版验收报告](docs/ACCEPTANCE_REPORT.md)和[旧版限制说明](docs/KNOWN_LIMITATIONS.md)记录的是早期工作台，不能作为当前场馆的性能结论。

## 素材与许可

场馆、篮球、程序化替身球员及其纹理由本地代码生成；07 号写实球员模型与贴图由构建脚本 [scripts/mpfb/build_athlete.py](scripts/mpfb/build_athlete.py) 离线生成，人体网格、皮肤、头发、眼睛、鞋子来自 MakeHuman 社区系统资产包（CC0），离线建模工具为 MPFB 2.0.18（GPLv3，不随仓库分发）。随仓库分发的第三方资源：[Three.js](desktop-client/web/vendor/THREE_LICENSE.txt)、[cannon-es](desktop-client/web/vendor/CANNON_ES_LICENSE.txt)、[Lucide 图标](desktop-client/web/vendor/lucide/LICENSE)、[MediaPipe 模型来源与校验](vision-service/models/MODELS.md)。投篮/运球动作片段重定向自 CMU Graphics Lab Motion Capture Database（Subject 6，经 `Shriinivas/cmubvh` 转换；数据免费用于研究与商业产品，不得转售，致谢 NSF EIA-0196217）。
