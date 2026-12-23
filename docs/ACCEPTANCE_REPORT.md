# 验收报告（ACCEPTANCE REPORT）

- 日期：2026-12-23
- 版本：1.0.0
- 测试机：Lenovo 笔记本，Windows 11 企业版 26200 x64，11 代 Intel 低功耗 CPU（约 1.7 GHz，集显 Intel UHD），Integrated Camera（1280×720），Python 3.13.14，MediaPipe 1.5.0，Node.js 22.23.4，Microsoft Edge（应用窗口模式）
- 结论：**Gate A–E 的工程、自动化与模拟/真机链路均已验证通过；真人全身动作调优与 30 分钟稳定性未执行，已在 §6 明确列出。**

---

## 1. Gate 完成情况

| Gate | 目标 | 状态 | 证据 |
|---|---|---|---|
| **A 工程与服务骨架** | 视觉服务与客户端均可启动；HTTP 健康/设备列表/WS 连通；README、依赖锁定、日志、错误处理齐备 | ✅ 完成 | `start_windows.bat` 实测启动成功；`/health`、`/v1/cameras`、WS 连通；`requirements-lock.txt`；`logs/`；错误码统一载荷；桌面窗口 E2E 15/15 |
| **B 真实摄像头 2D 监控** | 打开/关闭真实摄像头；实时预览叠加骨架/手部关键点；异常/人体丢失可恢复 | ✅ 完成（真机验证启动/预览/关键点/停止释放/追踪丢失状态） | 集成测试 3/3；桌面 E2E「真实摄像头启动 / 预览 + 关键点流 / 停止释放」；`docs/screenshots/d08_real_camera.png`、`11_desktop_camera.png` |
| **C 动作特征与校准** | 优势手、位置、速度、肘角度稳定输出；镜像/左右手/映射经实际动作验证；低置信度不误触发 | ✅ 逻辑与模拟端到端通过；真机全身动作验证**部分完成**（见 §6） | 特征/校准/动作检测单元测试；模拟端到端（校准→举手校验→运球→投篮）；真机确认手部/人体检测与追踪丢失保护；`docs/screenshots/d03_calibrated.png` |
| **D 3D 篮球交互** | 持球跟随；运球下落/反弹/重接；投篮释放/飞行/篮筐碰撞/进球判定；调试区可查状态原因/球坐标/速度 | ✅ 完成 | 物理与控制器测试 14 项；模拟端到端命中；桌面窗口 E2E「空气运球×2 + 投篮命中」；3D 视口截图 `d04_attached.png`、`d05_scored.png`、`05_after_shot.png` |
| **E MVP 可交付** | 运球/投篮训练完整可用；训练汇总与本地记录正常；Windows 启停脚本可用；自动化与真人测试完成/未完成项列明 | ✅ 完成（真人验收清单见 `docs/MANUAL_ACCEPTANCE_CHECKLIST.md`，未执行项已列明） | 桌面 E2E 15/15；摘要写入 `data/training_summaries.jsonl`；`start_windows.bat` / `stop_windows.bat` 实测；打包 `dist/AI-Air-Basketball-1.0.0.zip` |

---

## 2. 自动化测试结果

| 套件 | 命令 | 结果 |
|---|---|---|
| Python 单元 + HTTP/WS 接口（假摄像头 + 真实模型） | `cd vision-service; ..\.venv\Scripts\python.exe -m pytest tests -q` | **52 项全部通过** |
| JS 单元（Node test runner） | `cd desktop-client; node --test "tests/*.test.js"` | **70 项全部通过**（含模拟数据端到端） |
| 真实摄像头集成（pytest） | `$env:AAB_RUN_CAMERA_TESTS="1"; .venv\Scripts\python.exe -m pytest tests\integration -s -q` | **3 项全部通过**（健康/模型、设备与预览 503、启动→WS→预览→指标→停止释放） |
| 浏览器 E2E（模拟 + 真实摄像头） | `bash scripts/with_services.sh bash -c "cd desktop-client && node tests/e2e/e2e_ui.mjs --camera"` | **16/16 通过**（`docs/screenshots/e2e_result.json`） |
| 真实桌面窗口 E2E（Edge 应用窗口，CDP） | `bash scripts/run_desktop_e2e.sh --camera` | **15/15 通过**（最终代码复跑，`docs/screenshots/e2e_desktop_result.json`）；仅模拟模式 12/12 |
| 桌面窗口整屏截图冒烟 | `.venv\Scripts\python.exe tests\acceptance\desktop_smoke.py` | 通过（窗口出现、整屏截图、摄像头指标） |
| 环境与模型自检 | `scripts\check_environment.ps1` / `scripts\check_models.py` | 通过（依赖、模型 SHA-256、配置、端口、Edge、摄像头） |
| 启动/停止脚本 | `cmd /c start_windows.bat` → 验证 → `scripts\stop_all.py` | 通过（视觉服务就绪、桌面窗口出现、停止后端口全部释放） |

桌面窗口 E2E 检查项（`docs/screenshots/e2e_desktop_result.json`）：视觉服务在线、3D 舞台 WebGL（renderFps=61）、模拟数据标识常显、站位校准（含举手校验）、开始训练→虚拟持球、空气运球×2 + 投篮命中、暂停、继续、结束→训练摘要、保存摘要、设置/诊断抽屉、退出模拟数据、真实摄像头启动、真实摄像头预览+关键点流、停止摄像头并释放。

---

## 3. 实测性能（目标值来自 SPEC，实测值来自本机）

### 3.1 视觉服务（无界面，真实摄像头，`logs/integration_metrics.json`）

| 指标 | 实测 | 目标 | 备注 |
|---|---|---|---|
| Camera FPS | 24.0（集成测试记录）；多次运行 24–38 | 30 | 采集线程实测，随系统负载波动 |
| 关键点频率（WS） | 17.7 Hz（8 s 收到 141 帧）；多次运行 17.7–24.7 Hz | 30 Hz | **未达目标**；推理循环约 30–40 ms/帧 |
| 推理耗时 | 40.1 ms（Pose 34.9 ms / Hand 32.7 ms，并行）；多次运行 30–50 ms | — | 检测到手时 Hand 约 45–62 ms |
| 预览 FPS | 7.4（集成测试）；多次运行 7.4–9.0 | 10–15 | 目标 10；640×270、质量 70 |
| 丢帧 | 55（8 s 内采集 201 / 处理 146） | — | 最新帧策略，不排队旧帧 |

### 3.2 真实桌面窗口 + 真实摄像头（`docs/screenshots/desktop_camera_metrics.json`）

| 指标 | 实测（多次运行范围） | 目标 | 备注 |
|---|---|---|---|
| Camera FPS（UI 显示） | 27.8–38.5 | 30 | 服务端 capture_fps 约 24–28 |
| 关键点频率（UI 显示 / 服务端） | 7–9 Hz / 6.4–7.4 Hz | 30 Hz | **未达目标**；桌面窗口渲染 + 预览解码 + 推理同机竞争 |
| 推理耗时 | 82.7–144.2 ms | — | 受同机 CPU 竞争影响 |
| 预览 FPS | 10.0（UI）/ 5.5–5.7（服务端） | 10–15 | 目标 10 |
| 渲染 FPS | 60–61 | 60 | 前台桌面窗口；被完全遮挡时 Chromium 会节流 rAF（客户端已加定时器兜底推进物理与计时） |
| 动作→3D 对象延迟 P95 | 12.7–15.4 ms | < 100 ms | 动作事件→控制器状态切换并渲染（同进程单调时钟） |

> 补充：`tests/acceptance/desktop_smoke.py`（整屏截图冒烟，机器负载较高时）记录 capture 8.1 FPS、关键点 7.4 Hz、推理 137.8 ms、预览 5.7 FPS、`ws_clients=1`（桌面窗口已连接）。
> 无头浏览器 E2E 实测（`e2e_result.json`）：camfps 18.8、推理 121.6 ms、关键点 9 Hz、预览 10、渲染 60。

### 3.3 模拟数据模式（桌面窗口/浏览器 E2E 截图）

- 渲染 FPS：56–61；动作→3D 对象延迟 P95：14.1–15.4 ms；训练周期内 2 次运球 + 1 次投篮命中，命中率 100%（模拟数据，仅验证闭环，不代表识别准确率）。
- 端到端（采集→到达，同机时钟参考）：约 15–30 ms。

### 3.4 性能结论

- 3D 渲染（60 FPS）、动作→对象延迟（P95 < 100 ms）、预览（7–10 FPS）基本达标。
- **关键点频率未达 30 Hz 目标**（本机低功耗 CPU 上无界面 18–25 Hz，同时打开桌面窗口+真机预览时 6–9 Hz）。降级建议：`models.hand_inference_interval=2`、摄像头 640×480、降低预览帧率/宽度；或使用性能更好的机器。

---

## 4. 证据截图（`docs/screenshots/`）

| 文件 | 内容 |
|---|---|
| `10_desktop_window.jpg` | 真实桌面窗口整屏截图（Edge 应用窗口 + 工作台） |
| `d01_initial.png` | 桌面窗口初始状态（服务在线、3D 视口、60 FPS） |
| `d02_sim.png` | 模拟数据模式（顶栏/水印/2D 骨架） |
| `d03_calibrated.png` | 校准完成（有效范围、中线、校准档案信息） |
| `d04_attached.png` | 定点投篮训练开始（虚拟持球） |
| `d05_scored.png` | 运球×2 + 投篮命中（统计 2/1/1，命中率 100%） |
| `d06_summary.png` | 训练摘要弹窗 |
| `d07_settings.png` | 设置/诊断抽屉 |
| `d08_real_camera.png` | 真实摄像头预览 + 关键点叠加 + 真机诊断指标 |
| `11_desktop_camera.png` | 真机摄像头运行时的整屏截图 |
| `01_initial.png` … `08_real_camera.png` | 浏览器 E2E 过程截图 |
| `e2e_desktop_result.json` / `e2e_result.json` / `desktop_camera_metrics.json` | E2E 与性能原始记录 |

---

## 5. 最终验收清单（对照 `AGENT_DEVELOPMENT_PROMPT.md` §11 与 `PRD.md` §10）

- [x] 普通 RGB 摄像头即可运行，无需 XR/VR/MR、手套、手柄或真实篮球。
- [x] 2D UI 能显示实时摄像头画面和人体/手部关键点（真机预览 + 骨架叠加已验证；手部 21 点由模拟数据与接口契约验证）。
- [x] 真人动作变化能实时反映在关键点、动作状态和 3D 篮球对象上 —— **模拟数据端到端验证通过**；真人全身动作的识别准确率**未完成实测**（见 §6）。
- [x] 无需 3D Avatar 或完整 3D 球场即可完成核心交互。
- [x] 3D 视口只包含篮球、篮筐/篮板及必要碰撞边界，不依赖复杂环境资产（全部程序化生成）。
- [x] 持球跟随、空气运球、投篮释放和物理飞行可用（物理与控制器测试 + 模拟端到端 + 桌面窗口 E2E）。
- [x] 得分判定依赖真实物理碰撞/Trigger 规则（自上向下穿越 + 穿越确认；擦碰弹回/从下穿过不计分）。
- [x] 追踪丢失、遮挡、摄像头断开和低置信度时不会误触发（状态机 + 置信度门控测试；真机进入 TRACKING_LOST 已验证）。
- [x] 有校准、开始、暂停、结束和重置流程。
- [x] 实机记录 Camera FPS、推理耗时、渲染 FPS 和动作→对象延迟（见 §3）。
- [x] Windows 启动脚本、README 和测试报告齐备；`start_windows.bat` / `stop_windows.bat` 实测可用。
- [x] 所有模拟数据明确标记（顶栏「模拟数据」、预览水印、统计标题、摘要「数据来源：模拟数据」、`simulated: true` 字段）。
- [x] 未实现功能不伪装成已完成（未执行项在 §6 与 `KNOWN_LIMITATIONS.md` 列明）。

---

## 6. 未执行项与风险

| 项目 | 状态 | 说明 / 建议 |
|---|---|---|
| 真人完整流程验收（站立校准 → 举手校验 → 运球 → 投篮 → 摘要） | **未完成**（仅完成真机摄像头启动/预览/关键点/追踪丢失状态验证） | 测试时摄像头前为近景人脸，人体 Pose 置信度不足（0.1–0.3），无法完成全身校准与动作触发。请按 `docs/MANUAL_ACCEPTANCE_CHECKLIST.md` 在 1.5–3 m 距离、上半身入镜条件下执行并记录。 |
| 动作阈值真人调优与识别准确率统计 | **未执行** | 当前阈值为初始调参值 + 物理仿真调优；需多人多次测试确定 `motion.actions.*`。 |
| 30 分钟连续运行稳定性 / 内存泄漏 | **未执行** | 需在目标机器上长时间运行并记录 CPU/内存曲线。 |
| 关键点 30 Hz 目标 | **未达标** | 本机低功耗 CPU 实测 18–25 Hz（无界面）/ 6–9 Hz（窗口+真机）；可用降级配置或更高性能机器。 |
| 多人、复杂背景、低光照下的识别表现 | **未执行** | 依赖真人测试。 |
| Unity 客户端 | **未实现（环境限制）** | 本机无 Unity/.NET SDK；以等价桌面客户端交付（详见 README §2），模块职责与产品契约保持一致。 |
| 真实空间米制坐标 / 真实抓握力 | **不做** | 按 PRD/SPEC 硬边界：Z 轴为虚拟映射，持球为软件虚拟附着状态。 |

---

## 7. 与 SPEC 的差异清单

1. **客户端技术栈**：Unity LTS + C# → Python 桌面壳 + Edge 应用窗口（WebView/Chromium 内核）+ Three.js + cannon-es。原因：本机无 Unity 与 .NET SDK。产品范围、2D UI + 极简 3D 对象交互、模块边界、数据契约与验收行为保持一致。
2. **pywebview → Edge `--app` 窗口**：pywebview 6.2.1 的 WebView2 在目标机器上导航不生效（页面空白、target URL 为空），改用 `msedge.exe --app=<url>`；无 Edge 时回退 Chrome/默认浏览器。
3. **动作/物理默认参数**：按归一化坐标与虚拟尺度重新调参（平滑 2.0/2.0/1.0；投篮 `forward 4.3, vertical_gain 1.1, base_upward 3.2, lateral_gain 0.45`；篮筐 `rim_radius 0.27, score_radius 0.23, rim_center z=2.9`；`follow_smoothing 0.08`；映射 `range_y 1.0, offset_y 1.15, half_height_ratio 0.75`），均在 `config/*.yaml` 中可改。
4. **预览参数**：`preview_fps=10, preview_jpeg_quality=70, preview_max_width=640`（降低同机竞争）。
5. **得分判定**：在“向下穿越 + 水平偏移 ≤ score_radius”基础上增加“继续下降到篮筐平面以下才确认”，避免擦碰弹回误判。
6. **默认 Pose 模型**：`lite`（实测明显快于 `full`，`config/vision.yaml` 可切换）。
7. **摄像头枚举**：使用系统 PnP 设备名（带缓存），不在枚举时用 OpenCV 逐个探测（避免 DSHOW 阻塞事件循环）。
