# AI Air Basketball — 普通摄像头体感篮球（Windows 本地软件）

> 版本：1.0.0（MVP / 第一阶段）　对应文档：`PRD.md` 2.0、`SPEC.md` 2.0、`AGENT_DEVELOPMENT_PROMPT.md` 2.0
>
> 核心闭环：**普通 RGB 摄像头 → 人体/手部关键点 → 动作特征 → 动作状态机 → 虚拟篮球 3D 物理 → 2D UI 反馈**

用户站在普通摄像头前，不拿真实篮球、不戴手套、不用手柄或头显。摄像头识别身体与手部动作；左侧 2D 工作台显示实时画面、骨架/手部关键点、校准与动作状态；右侧极简 3D 视口只显示篮球、篮筐/篮板与必要参考线，根据动作完成**虚拟持球 → 空气运球 → 空气投篮 → 物理飞行 → 命中/未命中**。全部在本机处理，默认不录制、不上传。

![桌面应用窗口](docs/screenshots/10_desktop_window.jpg)

---

## 1. 交付内容

| 交付物 | 位置 |
|---|---|
| Python 视觉服务（摄像头、MediaPipe Pose/Hand、平滑、特征、预览、HTTP/WS） | `vision-service/` |
| 桌面客户端（2D 工作台 + 3D Interaction Stage + 动作状态机/校准/映射/物理/训练） | `desktop-client/` |
| 配置模板（视觉/动作/映射/物理） | `config/*.yaml` |
| MediaPipe 模型与校验说明（已离线放置） | `vision-service/models/` |
| Windows 启动/停止脚本 | `start_windows.bat`、`stop_windows.bat` |
| 环境安装/自检/打包脚本 | `scripts/`（`.ps1` + `.py`） |
| 自动化测试（Python 单元/集成、JS 单元、浏览器与真实桌面窗口 E2E） | `vision-service/tests/`、`desktop-client/tests/`、`tests/` |
| 验收报告、实现说明、已知限制、人工验收清单 | `docs/` |
| 可分发打包产物 | `dist/AI-Air-Basketball-1.0.0.zip`（`scripts/package_windows.ps1` 可复现） |

---

## 2. 技术栈与对 SPEC 的实现说明（重要）

`SPEC.md` 建议 Unity LTS + C#。**本机未安装 Unity，也没有 .NET SDK**，属于 `AGENT_DEVELOPMENT_PROMPT.md` §3 中“现有环境存在明确兼容性理由”的情形。在不改变产品契约与模块职责的前提下，桌面客户端采用等价实现：

| SPEC 约定 | 本实现 | 说明 |
|---|---|---|
| Unity 2D Canvas UI | HTML/CSS/JS 2D 工作台（WebView 内核） | 一屏工作台，左侧 2D 动作监控、右侧 3D 视口、底部控制/训练/诊断 |
| Unity 3D Interaction Stage / RenderTexture | Three.js 独立 3D 视口（独立 canvas + 独立渲染循环） | 只含篮球、篮筐/篮板/支柱、地面参考线、手部锚点、轨迹线；无完整球场/人物/环境 |
| Unity Rigidbody / SphereCollider / Trigger | cannon-es 刚体物理（Rigidbody、Sphere、静态碰撞体）+ 独立得分判定（向下穿越 + 穿越确认） | 下落、反弹、飞行、篮筐/篮板碰撞均为真实物理模拟，非预设动画 |
| Unity 模块：CameraLink / Motion / Calibration / CoordinateMapping / InteractionStage / Basketball / Training / UI / Diagnostics | `web/src/cameralink`、`motion`、`calibration`、`mapping`、`interaction`、`basketball`、`training`、`ui`、`core` | 职责边界保持一致 |
| 桌面窗口 | Python 本地壳（静态服务 + 摘要 API）+ **Edge 应用窗口模式**（`msedge.exe --app`，Chromium/WebView2 同内核，无地址栏的独立窗口） | 先尝试 pywebview，但其 WebView2 在目标机器上导航不生效（窗口空白），故改用 Edge `--app`；找不到 Edge 时回退 Chrome/默认浏览器 |

其余技术栈按 SPEC 执行：**Python 视觉服务**（FastAPI + uvicorn + MediaPipe Tasks Vision Pose/Hand Landmarker + OpenCV）、**HTTP 控制/预览 + WebSocket 关键点流**（仅 `127.0.0.1`）、**One Euro 平滑**、**本地 JSONL 训练摘要**、**配置驱动阈值**。

---

## 3. 目录结构

```text
basketball/
├─ README.md / PRD.md / SPEC.md / AGENT_DEVELOPMENT_PROMPT.md
├─ start_windows.bat / stop_windows.bat
├─ config/                     vision.yaml · motion.yaml · mapping.yaml · basketball.yaml
├─ vision-service/
│  ├─ run.py                   启动入口（端口占用检查，仅 127.0.0.1）
│  ├─ app/
│  │  ├─ main.py               FastAPI HTTP + WebSocket
│  │  ├─ camera/               设备枚举、采集线程（latest-frame）、错误分类
│  │  ├─ pipeline/             推理主循环（Pose/Hand 并行）+ 独立预览线程
│  │  ├─ landmarks/            schema、镜像/左右手语义、One Euro 平滑
│  │  ├─ features/             肘角度/速度/掌心/张掌分数/特征提取
│  │  ├─ preview/              骨架叠加 JPEG 渲染 + 最新帧缓存
│  │  ├─ transport/            WebSocket 广播（每客户端容量 1 的队列，最新帧优先）
│  │  ├─ config/ diagnostics/  配置加载校验、错误码、日志、指标
│  ├─ models/                  模型文件 + checksums.json + MODELS.md
│  ├─ tests/                   pytest 单元/接口测试
│  ├─ requirements.in / requirements-lock.txt
├─ desktop-client/
│  ├─ main.py                  本地静态/API 服务（127.0.0.1:8770）+ Edge 应用窗口
│  ├─ web/                     index.html · css/app.css · vendor/(three,cannon-es) · src/
│  │  └─ src/ core/ cameralink/ motion/ calibration/ mapping/ interaction/ basketball/ training/ ui/ sim/
│  ├─ tests/                   Node 单元测试 + E2E（e2e_ui.mjs、e2e_desktop.mjs）
│  └─ package.json             three 0.188.0 · cannon-es 0.20.0 · playwright-core 1.66.1（仅测试）
├─ scripts/                    bootstrap/check_environment/package(.ps1/.py)、app_window.py、stop_all.py、wait_ready.py、check_models.py
├─ tests/integration/          真实摄像头集成测试（pytest，需 AAB_RUN_CAMERA_TESTS=1）
├─ tests/acceptance/           桌面窗口冒烟（整屏截图 + 真机指标）
├─ docs/                       IMPLEMENTATION_NOTES.md · ACCEPTANCE_REPORT.md · KNOWN_LIMITATIONS.md · MANUAL_ACCEPTANCE_CHECKLIST.md · screenshots/
├─ data/                       training_summaries.jsonl（运行后生成）
├─ logs/                       vision-service.log · client.log · e2e_*.log
└─ dist/                       打包产物
```

---

## 4. 环境要求

- Windows 10/11 x64（本机实测：Windows 11 企业版 26200）。
- Python 3.13（实测 3.13.14；`vision-service/requirements-lock.txt` 已锁定全部传递依赖）。
- Microsoft Edge（Win10/11 自带；用于应用窗口）或 Chrome；Node.js 22 仅运行前端单测/E2E 时需要。
- 一台普通 RGB 摄像头（本机实测：Integrated Camera，1280×720）。
- 不需要：Unity、.NET SDK、GPU 独显、XR/VR 设备、手套、真实篮球。

### 4.1 一键安装（推荐）

```powershell
# 仓库根目录；创建 .venv → 安装锁定依赖 → 校验/下载模型 → 环境自检
powershell -ExecutionPolicy Bypass -File scripts\bootstrap_windows.ps1
```

### 4.2 手动安装

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r vision-service\requirements-lock.txt
.venv\Scripts\python.exe scripts\check_models.py
.venv\Scripts\python.exe scripts\check_environment.py
cd desktop-client; npm install; cd ..   # 仅运行前端单测/E2E 需要
```

---

## 5. 启动与停止

**双击 `start_windows.bat`**：清理旧进程 → 启动视觉服务（`127.0.0.1:8765`，最小化窗口）→ 等待模型加载就绪 → 启动桌面客户端（本地服务 `127.0.0.1:8770` + Edge 应用窗口）。日志写入 `logs/`，失败时窗口不闪退并显示原因。

**停止**：关闭桌面应用窗口，或双击 `stop_windows.bat`（关闭应用窗口并结束占用 8765/8770/9222 的进程）。

手动启动（调试）：

```powershell
# 终端 1
cd vision-service; ..\.venv\Scripts\python.exe run.py
# 终端 2（桌面窗口）
.venv\Scripts\python.exe desktop-client\main.py
# 或仅本地服务（浏览器调试 / 自动化测试）
.venv\Scripts\python.exe desktop-client\main.py --server-only --port 8770
```

> 端口冲突：视觉服务启动时检查 `127.0.0.1:8765`，被占用会给出明确错误并退出（日志写入 `logs/vision-service.log`）；客户端服务在 8770–8789 自动选择空闲端口。

---

## 6. 使用流程

1. **启动摄像头**：顶部「设备与训练控制」选择摄像头与分辨率（1280×720 / 640×480），点击「启动摄像头」。左侧显示实时画面与骨架/手部关键点叠加；失败时显示错误码与恢复建议（权限/占用/拔出/无设备）。
2. **站位校准**：点击「站位校准」，自然站立约 1.5 秒（采样肩宽、躯干中心、有效活动范围），然后**举起优势手**保持约 0.6 秒完成左右手校验。失败会给出具体原因（未检测到人体/置信度不足/站姿波动/左右手不一致/超时）。校准档案保存在本地，下次启动自动加载。
3. **选择优势手与练习模式**：右手/左手；模式：动作监控（只看骨架与特征，不启动篮球）/ 空气运球练习 / 定点投篮练习。
4. **开始训练**：篮球出现在优势手锚点（**虚拟持球**）。
   - **空气运球**：优势手向下挥动 → 球脱离手部，物理下落、碰地反弹；球回到手部接球区域（|竖直速度| 较小且距离 ≤ 0.35）时自动重新接住。
   - **空气投篮**（定点投篮模式）：持球后向上抬臂并伸展肘部 → 释放篮球，依据手腕/掌心速度与肘部伸展估算虚拟 3D 发射向量，进入物理飞行；命中由“球心自上向下穿过篮筐平面 + 继续下降穿过篮筐”确认。
   - **瞄准提示**：2D 画面中的青色虚线为身体中线，3D 视口中青色圆环为手部锚点；投篮时手靠近中线更容易命中。
5. **暂停 / 继续 / 结束 / 重置篮球**：结束训练自动弹出「训练摘要」，可保存到 `data/training_summaries.jsonl`。
6. **设置 / 诊断**：抽屉内可调动作阈值、置信度门控、校准参数、映射范围、投篮/物理参数、显示选项与服务地址；下方显示错误列表、状态转换记录、延迟统计、校准档案与模型信息。
7. **模拟数据模式**：勾选后周期自动演示「站立 → 举手校验 → 运球×2 → 投篮」，界面顶栏、2D 预览水印、训练摘要都会持续标注「模拟数据」。仅用于演示/开发验证，默认关闭。

---

## 7. 摄像头权限与常见问题

| 现象 | 原因与处理 |
|---|---|
| 启动摄像头提示 `CAMERA_NOT_FOUND` | 未检测到摄像头。检查设备连接，确认 Windows 设置 → 隐私和安全性 → 相机 已启用。 |
| `CAMERA_BUSY` | 被会议/相机/浏览器占用。关闭占用程序后重试。 |
| `CAMERA_PERMISSION_DENIED` | Windows 拒绝了桌面应用相机权限。到系统设置中允许桌面应用访问相机。 |
| `CAMERA_DISCONNECTED` | 采集中设备被拔出/中断；界面提示后重新点击「启动摄像头」即可恢复。 |
| `MODEL_LOAD_FAILED` | 模型缺失或损坏。运行 `scripts\check_models.py`，按 `vision-service/models/MODELS.md` 重新放置。 |
| `VISION_SERVICE_OFFLINE` / `WS_CONNECTION_LOST` | 视觉服务未运行或中断。重新运行 `start_windows.bat`；WS 会自动重连，断开期间训练自动暂停、动作不触发。 |
| 界面提示“追踪丢失 · 动作已暂停” | 人体或优势手离开画面/遮挡超过 0.9 秒；回到画面并稳定后自动恢复持球。 |
| 校准提示“左右手校验不一致” | 举起了另一只手，或镜像/优势手设置与动作不符。按提示举起所选优势手，或切换优势手后重试。 |
| 识别率低 / 易误触发 | 打开「设置 / 诊断」调整 `motion.actions.*` 阈值；确保光线充足、上半身与手完整入镜、背景不过于杂乱。所有阈值为初始调参值，见 §10。 |
| 端口被占用 | 运行 `stop_windows.bat`，或修改 `config/vision.yaml` 的 `server.port` 后重启。 |

**隐私**：HTTP/WS 仅绑定 `127.0.0.1`；不录制视频、不上传画面或关键点；训练摘要默认不保存视频，仅在用户点击保存时写入本地 JSONL。

---

## 8. 配置说明

| 文件 | 内容 |
|---|---|
| `config/vision.yaml` | 服务端口、摄像头默认参数、模型路径与推理阈值、手部推理间隔、预览帧率/质量/宽度、日志级别 |
| `config/motion.yaml` | 追踪置信度门控、丢失超时、One Euro 平滑、校准参数、运球/投篮动作阈值与冷却 |
| `config/mapping.yaml` | 2D→虚拟交互平面映射范围/偏移、相对深度开关、校准有效范围计算参数 |
| `config/basketball.yaml` | 篮球质量/半径/重力/阻尼/弹性、持球跟随、重新接球条件、篮筐与篮板尺寸、得分半径/穿越确认、投篮向量增益、发射速度上下限、运球初速度 |

- 服务启动时读取 `config/*.yaml`，通过 `GET /v1/config` 下发给客户端；客户端「设置」修改保存在浏览器本地存储（`localStorage`）并即时生效，可用「恢复默认」清除本地覆盖。
- 物理刚体参数（球半径/质量/重力/弹性/篮筐碰撞体几何）修改后需重启客户端生效；动作阈值、映射、投篮/运球/得分参数即时生效。
- 单摄像头 Z 轴为**虚拟映射/相对估计**（默认固定 `control_plane_z=0`，可开启有限比例相对深度），不代表真实距离；`stageZ` 与投篮前向速度均为虚拟物理参数，不宣称真实空间速度。

---

## 9. 测试与验收

所有命令在仓库根目录执行（PowerShell 或 bash 均可）。

```powershell
# 1) 视觉服务单元 + 接口测试（假摄像头，真实模型）
cd vision-service; ..\.venv\Scripts\python.exe -m pytest tests -q; cd ..

# 2) 前端逻辑单元测试（映射/投篮向量/动作检测/状态机/校准/得分/物理/训练/模拟端到端）
cd desktop-client; node --test "tests/*.test.js"; cd ..

# 3) 真实摄像头集成测试（启动视觉服务 → 设备/启动/WS/预览/指标/停止释放）
$env:AAB_RUN_CAMERA_TESTS="1"; .venv\Scripts\python.exe -m pytest tests\integration -s -q

# 4) 浏览器端 E2E（模拟数据全流程 + 可选真实摄像头）
bash scripts/with_services.sh bash -c "cd desktop-client && node tests/e2e/e2e_ui.mjs --camera"

# 5) 真实桌面应用窗口 E2E（CDP 连接 Edge 应用窗口，15 项检查，含真机摄像头）
bash scripts/run_desktop_e2e.sh --camera

# 6) 桌面窗口整屏截图冒烟
.venv\Scripts\python.exe tests\acceptance\desktop_smoke.py
```

测试结果、实测性能与证据截图见 **`docs/ACCEPTANCE_REPORT.md`**；人工真人验收步骤见 **`docs/MANUAL_ACCEPTANCE_CHECKLIST.md`**。

---

## 10. 实测性能（目标 ≠ 实测）

测试机：Lenovo 11 代 Intel 低功耗 CPU（约 1.7 GHz，集显 Intel UHD）、8 GB 级内存、Windows 11、Python 3.13.14、MediaPipe 1.5.0、1280×720 Integrated Camera。

| 指标 | 目标（SPEC） | 实测 | 说明 |
|---|---|---|---|
| Camera FPS | 30 | 24–38 FPS | 摄像头采集线程实测，随系统负载波动 |
| Pose 推理（lite） | — | 约 27–44 ms | 与 Hand 并行执行 |
| Hand 推理 | — | 约 24–62 ms | 检测到手时更慢；无人/无手时约 22–32 ms |
| 关键点频率 | 30 Hz | 无界面 17.7–24.7 Hz；桌面窗口+真机 7–9 Hz | **未达 30 Hz 目标**；低功耗 CPU + 同机渲染/预览竞争，见限制说明 |
| 预览 FPS | 10–15 | 7.4–10 FPS | 目标 10，实测 7.4–10 |
| 客户端渲染 FPS | 60 | 60–61 FPS（前台桌面窗口） | 窗口被完全遮挡时 Chromium 会节流 rAF；客户端已用定时器兜底推进物理与计时 |
| 动作→3D 对象反馈延迟 | P95 < 100 ms | P95 约 12.7–15.4 ms | 动作事件到控制器状态更新并渲染一帧（同进程单调时钟） |
| 采集→到达（同机时钟参考） | — | 约 15–30 ms | 仅作参考，不作为跨进程端到端承诺 |
| 30 分钟稳定性 | 无崩溃/无持续泄漏 | **未执行** | 见 `docs/KNOWN_LIMITATIONS.md` |

> 以上均为本机实测，不代表其他设备。目标值来自 SPEC，仅用于对照。

---

## 11. 已知限制（摘要，详见 `docs/KNOWN_LIMITATIONS.md`）

- 关键点频率在本机低功耗 CPU 上未达 30 Hz；可通过降低预览、手部推理间隔（`models.hand_inference_interval`）或使用低分辨率摄像头缓解。
- 动作阈值（运球/投篮）为初始调参值，**尚未完成多人/多场景真人统计调优**；投篮命中窗口偏严（需手靠近中线、向上速度合适）。
- 投篮瞄准依赖“手部靠近身体中线”；当前以 2D 中线 + 3D 锚点提示辅助，无自动瞄准。
- 真实摄像头路径的“真人完成校准 → 运球 → 投篮”全流程在本机**未由真人完整执行**（测试时摄像头前为近景人脸，人体 Pose 置信度不足）；逻辑与物理闭环已由模拟数据端到端 + 真实摄像头启动/预览/关键点/追踪丢失保护验证。
- 30 分钟连续稳定性、CPU/内存长时占用、多人/复杂背景准确率：**未执行**。
- 打包产物不包含 `.venv` 与 `node_modules`，接收方需运行 `scripts\bootstrap_windows.ps1`。
- 物理刚体参数修改需重启客户端生效。

---

## 12. 后续方向（不属于本期）

更丰富的动作识别与 AI Coach；空气传球、移动投篮等玩法；第二摄像头/更可靠的深度估计；可选触觉硬件（保持纯摄像头版本独立可用）；多人/场馆版与云端训练档案。

---

## 13. 素材与许可

- 3D 篮球、篮筐、篮板、篮网、地面均为 Three.js 程序化几何体与 Canvas 程序化纹理，无外部模型/贴图依赖。
- `desktop-client/web/vendor/`：Three.js r188（MIT，`THREE_LICENSE.txt`）、cannon-es 0.20.0（MIT，`CANNON_ES_LICENSE.txt`）。
- MediaPipe 模型：Google MediaPipe Models（Apache License 2.0），来源与校验见 `vision-service/models/MODELS.md`。
