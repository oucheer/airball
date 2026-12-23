# 实现说明（IMPLEMENTATION NOTES）

本文记录与 `SPEC.md` 对应的关键实现细节、数据契约与调参依据，便于后续维护和二次开发。

## 1. 进程与端口

| 进程 | 入口 | 端口 | 说明 |
|---|---|---|---|
| 视觉服务 | `vision-service/run.py` → `app.main:app` | `127.0.0.1:8765`（`config/vision.yaml`） | 独占摄像头；HTTP 控制/预览 + WS 关键点流；只允许回环绑定 |
| 桌面客户端壳 | `desktop-client/main.py` | `127.0.0.1:8770`（自动顺延） | 静态资源（`web/`）+ 训练摘要 API + 启动 Edge 应用窗口 |
| Edge 应用窗口 | `msedge.exe --app=http://127.0.0.1:8770/` | — | Chromium 内核；`AAB_REMOTE_DEBUG_PORT` 可开启远程调试（测试用） |

启动顺序：`start_windows.bat` 先清理旧进程 → 启动视觉服务并轮询 `/health` 直到 `models.pose_loaded=true` → 启动客户端壳。视觉服务端口被占用时 `run.py` 直接打印明确错误并以退出码 2 退出。

## 2. 视觉服务

### 2.1 线程模型

- **采集线程**（`app/camera/manager.py`）：`cv2.VideoCapture(device, CAP_DSHOW)` 循环读帧，维护 `FramePacket(frame_id, frame, capture_ts_ms, capture_mono)` 最新帧；`frame_id` 单调递增；连续读失败达到 `read_fail_limit` 判定 `CAMERA_DISCONNECTED` 并释放设备。
- **推理线程**（`app/pipeline/worker.py`）：等待新帧（不排队，只取最新）；`PoseLandmarker` 每帧推理，`HandLandmarker` 按 `hand_inference_interval` 推理；`parallel_inference=true` 时两者通过 `ThreadPoolExecutor(2)` 并行（实测串行约 20 FPS、并行约 29 FPS）。解析 → One Euro 平滑 → 特征提取 → 输出镜像 → 组装消息 → WS 广播。
- **预览线程**：只渲染最新的待处理快照（骨架叠加 + HUD + JPEG 编码），避免编码阻塞推理循环。
- **WS 广播**（`app/transport/ws_hub.py`）：每客户端容量为 1 的 `asyncio.Queue`，满则丢弃旧消息，保证只发最新帧。

### 2.2 坐标系与镜像（单一处理点：`app/landmarks/mirror.py`）

1. 推理在**未镜像**的原始采集帧上进行。
2. MediaPipe Hand Landmarker 的 handedness 假设输入为自拍镜像画面，因此对原始帧结果**交换 Left/Right**，得到“用户真实左右手”。
3. 若 `camera.mirror_preview=true`（默认）：预览图水平翻转，所有输出坐标 `x' = 1 - x`，速度 `vx' = -vx`；**左右手标签不随镜像变化**（始终代表用户真实左右手）。
4. 客户端（映射、动作检测、UI）直接使用输出坐标，不再做二次镜像。
5. Pose 左右肩/肘/腕标签不用于决定优势手侧别：特征提取用“与手部手腕最近的一侧 Pose 手腕”解析手臂（`features/kinematics.resolve_arm_side`），避免 Pose 左右语义歧义。

### 2.3 Landmark Schema（`schema_version: "2.0"`）

- `pose_landmarks`：检测到人体时固定 33 点（`id,name,x,y,z,visibility`），缺失点 `visibility=0`，不删除元素；未检测到人体时为 `[]`。
- `hands[]`：`handedness`（`Left`/`Right`，用户真实左右手）、`confidence`、`landmarks`（固定 21 点）、`palm_center`（手腕 0 + 四个 MCP 5/9/13/17 的均值）。
- `features`：顶层为优势手（默认 `Right`）特征；`features.hands.Left/Right` 给出每只手的特征，客户端按所选优势手读取，因此切换优势手无需视觉服务重启。
  - `source`: `hand` | `pose_wrist_fallback` | `none`
  - `confidence`: 手部为 Hand 置信度；Pose 回退为 `visibility × pose_fallback_confidence_scale (0.6)`
  - `wrist_velocity_2d` / `palm_velocity_2d`（归一化坐标/秒，x 向右、y 向下）、`elbow_angle_deg`（0–180，180 为伸直）、`hand_open_score`（[0,1]）
- `metrics`：`capture_fps`、`inference_ms`、`pose_ms`、`hand_ms`、`landmark_hz`、`dropped_frames`、`hand_inferred`。
- 速度计算：相邻帧位置差 / dt（dt 钳制在 1/240–0.25 s，超 0.5 s 间隔视为重置），再按 `motion.features.velocity_ema`（0.55）做指数平滑；NaN/Inf 一律归零。

### 2.4 One Euro 平滑

- 参数（`config/motion.yaml` → `smoothing`）：`min_cutoff=2.0`、`beta=2.0`、`d_cutoff=1.0`。
- 说明：SPEC 示例值为 1.0 / 0.03（适用于像素坐标）；本项目坐标为归一化 [0,1]，实测该参数下 0.6/s 移动的滞后约 0.11 s。调高 beta 后，快速动作时截止频率随速度上升：抖动标准差降到输入的约 0.45 倍，0.6/s 移动滞后约 1 帧（~0.03 s）。
- 每点每轴独立滤波；手部间隔 > 0.4 s 或人体丢失 > `smoother_reset_ms` 时重置。

### 2.5 预览

- 预览与关键点来自同一采集帧；渲染分辨率 `preview_max_width=640`、质量 70、目标 10 FPS（独立线程）。
- `GET /v1/preview.jpg` 响应头：`X-Frame-Id`、`X-Capture-Timestamp-Ms`、`X-Preview-Seq`；摄像头未连接或尚未生成预览时返回 503 + 标准错误对象（`PREVIEW_NOT_AVAILABLE`）。

## 3. 客户端核心逻辑（`desktop-client/web/src`）

### 3.1 模块职责

| 目录 | 职责 |
|---|---|
| `core/` | 配置（默认值/服务端合并/本地覆盖）、HTTP、WS 客户端（重连、过期检测）、诊断（错误/事件/延迟统计）、`engine.js` 编排 |
| `cameralink/` | 视觉服务 HTTP 客户端、低频预览拉取（fetch blob + 帧率统计） |
| `motion/` | `stateMachine.js`（集中状态转换 + 原因记录）、`actionDetector.js`（运球/投篮规则） |
| `calibration/` | 站立稳定采样 + 举手校验 + 映射档案生成 |
| `mapping/` | `coordinateMapper.js`（2D→虚拟平面）、`shotVector.js`（虚拟 3D 释放向量） |
| `basketball/` | `physicsWorld.js`（cannon-es 世界）、`basketballController.js`（持球/运球/飞行/重置）、`scoring.js`（得分判定） |
| `interaction/` | `stage.js`（Three.js 极简 3D 视口、程序化篮球/篮筐/篮网/篮板、轨迹、锚点、阴影、命中闪光） |
| `training/` | 训练会话（计时/计数/摘要）、摘要本地保存（本地服务 → localStorage 回退） |
| `ui/` | 工作台 DOM 更新、2D 叠加层（`overlay.js`）、设置/诊断抽屉、摘要弹窗、中文标签 |
| `sim/` | 模拟数据源（8 s 周期：站立 → 举手校验 → 运球×2 → 准备 → 投篮 → 跟随），每帧 `simulated: true` |

### 3.2 动作状态机（SPEC §7.2）

状态：`NO_CAMERA / NO_PERSON / TRACKING / CALIBRATING / READY / BALL_ATTACHED / DRIBBLING / BALL_IN_FLIGHT / SCORED / MISSED / TRACKING_LOST / PAUSED / ERROR`。

- 合法转换表集中在 `motion/stateMachine.js`；非法转换被拒绝并记入历史（`ILLEGAL_TRANSITION`）。
- 每次转换记录 `from/to/reason/detail/timestamp`；UI 按钮只调用引擎高层方法，不直接改写状态或物理。
- 追踪丢失：手部/人体连续无效达到 `tracking.lost_timeout_ms`（900 ms）→ 进入 `TRACKING_LOST`（动作输入禁用、球保持最后位置）；若球已在飞行中则物理继续、仅禁用输入，结算后进入 `TRACKING_LOST`。恢复后回到 `READY` 并自动重新持球（训练仍进行时）。
- 暂停/继续：`PAUSED` 记录 `pausedFrom`，继续时回到暂停前状态；若为 `BALL_ATTACHED` 则重新附着。
- 手动重置：`manualReset` 从运球/飞行/结算回到 `BALL_ATTACHED`（训练中）或 `READY`。

### 3.3 动作检测（`motion/actionDetector.js`）

仅当状态为 `BALL_ATTACHED`、训练运行中、追踪有效时检测；使用滑动窗口样本（时间戳、锚点 y、手腕/掌心速度、肘角度、置信度）。

**门控**：
- 非手部来源（`pose_wrist_fallback`）默认禁止触发（`allow_pose_fallback_actions=false`）；
- 手部置信度 ≥ `min_hand_confidence` 且 `min(hand, pose) ≥ min_action_confidence`；
- 状态非 `BALL_ATTACHED` 时清空历史，避免重新接球瞬间用陈旧样本误触发。

**空气运球**：
- 冷却 `cooldown_ms=450`；触发后需手臂上移 `rearm_upward_displacement=0.03` 才重新武装；
- 窗口 `window_ms=400` 内最高点到当前点的向下位移 ≥ `min_downward_displacement=0.10`；
- 窗口内最大向下速度 ≥ `min_downward_speed=0.65 /s`，且当前仍向下（≥ 阈值 35%）；
- 触发后球以 `-(initial_down_speed + clamp(手速×hand_speed_gain, 0, 1.5))` 向下进入动态物理。

**空气投篮**（仅定点投篮模式启用）：
- 冷却 `cooldown_ms=700`；
- 窗口 `window_ms=450` 内最低点到当前点的向上位移 ≥ `min_upward_displacement=0.08`；
- 窗口内最大向上速度 ≥ `min_upward_wrist_speed=0.80 /s`，且当前处于上升阶段；
- 窗口内最小肘角到当前肘角的增量 ≥ `min_elbow_extension_delta_deg=18°`（伸肘）；
- 释放向量（`mapping/shotVector.js`）：
  `vx = clamp(vx × lateral_gain, ±max_lateral_speed)`；
  `vy = clamp(upward × vertical_gain + base_upward_speed, min_vertical_speed, max_vertical_speed)`；
  `vz = forward_speed`；总速度按 `min/max_launch_speed` 限幅。

### 3.4 校准（`calibration/calibrator.js`）

1. **sampling**：要求 Pose 有效，且 11/12/13/14/15/16/23/24 可见度 ≥ `min_visibility`；采样躯干中心（肩中点与髋中点均值）与肩宽；最近 `stable_duration_ms` 窗口内肩宽/中心标准差 ≤ `max_shoulder_std`/`max_center_std` 且持续 ≥ 1.5 s 后进入下一步。波动过大会重置窗口并提示。
2. **verify_hand**：所选优势手置信度达标且掌心高于同侧肩 `0.05` 并保持 `raise_hand_hold_ms`（600 ms）→ 成功；持续 1.2 s 只举起另一只手 → `HANDEDNESS_MISMATCH`；整体超时 `timeout_ms=10000` → 失败（未检测到手 → `HAND_NOT_DETECTED`）。
3. 生成档案：`center_x = 躯干中心 x`，`center_y = 躯干中心 y + center_y_offset(0.10)`，`half_width = clamp(肩宽 × 1.9, 0.25, 0.45)`，`half_height = clamp(half_width × 画面宽高比 × 0.75, 0.25, 1.0)`；保存到 `localStorage['aab.profile.v1']`。

### 3.5 映射（`mapping/coordinateMapper.js`）

```
u = (x - center_x) / half_width
v = (center_y - y) / half_height
stageX = clamp(u, -1, 1) × range_x
stageY = clamp(v, -1, 1) × range_y + offset_y
stageZ = control_plane_z (+ 可选相对深度，限幅 max_depth_offset)
```
默认 `range_x=2.0, range_y=1.0, offset_y=1.15, control_plane_z=0`；附着时球心 y 下限为 `floor_y + radius + 0.12`。

### 3.6 篮球控制器与物理（`basketball/`）

- 世界：`cannon-es`，重力 `-9.81`，固定步长 `1/120`，每帧最多 8 子步（累加器，防死亡螺旋）。
- 篮球：`Sphere(0.12)`，质量 0.62，线性阻尼 0.01，角阻尼 0.12，`allowSleep=false`；附着时 `KINEMATIC` 并平滑跟随锚点（时间常数 `follow_smoothing=0.08 s`，最大速度 `max_speed`），释放/运球时切换 `DYNAMIC` 并赋速度（不瞬移）。
- 篮筐：16 个静态小球沿半径 0.27 圆环布置（管半径 0.022）；篮板 `Box(1.8×1.05×0.06)` 位于 `z=3.28`；支柱静态盒体；地面为无限平面。球-表面接触：弹性 0.62、摩擦 0.4。
- 运球重接：球离开手部 ≥ `reacquire_min_air_time_ms=180 ms`、`|vy| ≤ reacquire_max_vertical_speed=0.6`（顶点附近接球窗口）、球心距锚点 ≤ `reacquire_radius=0.35`、锚点有效 → 重新附着；`reset_timeout_ms=4000` 未接住则重置回手中。
- 投篮结果：飞行中球触地（`y ≤ floor + radius + 0.01` 且飞行 >120 ms）、出界、或超过 `miss_timeout_ms=4500` → `MISSED`；`SCORED` 后 `reset_delay_ms=1100` 且允许重接时回到手中。
- **得分判定（`scoring.js`）**：
  1. 球心必须从篮筐平面（`y=2.75`）上方、向下穿过，且在穿越插值点水平偏移 ≤ `score_radius=0.23` → 记为候选；
  2. 候选后球心必须在 `score_confirm_timeout_ms=450` 内继续下降到 `y ≤ rim_y - score_confirm_depth(0.12)` → 确认 `SCORED`；
  3. 球弹回 `y > rim_y + 0.15` 或超时 → 取消候选（`bounced_out`/`confirm_timeout`）；从下方穿过、水平偏移过大不计分；每次投篮仅结算一次。
- **参数调优依据**：使用物理仿真脚本扫描“出手高度 × 向上速度 × 横向速度”，选择使典型投篮区间（出手高度 1.4–1.7、向上速度 1.6–2.2/s、横向 |v| ≤ 0.5/s）有较高命中率且保留“高出手更省力、偏左/偏右会偏出”的手感参数：`forward_speed=4.3, vertical_gain=1.1, base_upward_speed=3.2, lateral_gain=0.45, rim_radius=0.27, score_radius=0.23`。这些是**虚拟尺度调参值**，不是真实篮球物理参数。

### 3.7 训练与摘要

- 模式：`MONITOR`（仅监控，不启动篮球）、`DRIBBLE`（统计有效运球；不释放投篮）、`SHOOTING`（运球 + 投篮；统计出手/命中/未命中）。
- 计时只累计运行时间（暂停不计）；`tracking_quality = 有效帧 / 总帧`（有效 = 人体 Pose 达标且优势手检测达标）。
- 摘要字段：`id, mode, status, simulated, started_at, ended_at, duration_sec, dribbles, shots, makes, misses, accuracy, tracking_quality, frames, valid_tracking_frames, calibration{...}, performance{camera_fps, inference_ms, landmark_hz, preview_fps, render_fps, action_latency_p50_ms, action_latency_p95_ms, action_latency_samples, capture_to_receive_ms, simulated}, created_at, saved_at`。
- 保存：`POST /api/summaries` 追加到 `data/training_summaries.jsonl`；本地服务不可用时回退 `localStorage`。

### 3.8 3D Interaction Stage（`interaction/stage.js`）

- 独立 canvas + `WebGLRenderer`（ACES 色调映射、sRGB、像素比上限 2）；相机 `(0, 2.55, -3.45)` 看向 `(0, 1.95, 2.2)`，FOV 46。
- 程序化篮球纹理（Canvas 1024×512：橙褐渐变 + 确定性颗粒 + 沟槽线）、`TorusGeometry` 篮筐、线框篮网、半透明篮板 + 边框 + 瞄准框、支柱/支臂/底座、地面 + 网格 + 出手基准线。
- 手部虚拟锚点（青色脉冲圆环）、飞行/运球轨迹线（最多 96 点）、简化接触阴影、命中/未命中时篮筐发光反馈。
- 每帧由主循环 `engine.updatePhysics(dt)` 后调用 `stage.update(...)` 与 `stage.render()`；UI 文本刷新限制为 10 Hz。

## 4. 错误处理与错误码

`vision-service/app/diagnostics/errors.py` 定义并统一返回 `{error_code, message, recovery_hint}`：`CAMERA_NOT_FOUND / CAMERA_BUSY / CAMERA_PERMISSION_DENIED / CAMERA_DISCONNECTED / CAMERA_START_FAILED / MODEL_LOAD_FAILED / VISION_SERVICE_OFFLINE / WS_CONNECTION_LOST / NO_PERSON_DETECTED / LOW_LANDMARK_CONFIDENCE / CALIBRATION_FAILED / INVALID_CONFIG / INVALID_REQUEST / PREVIEW_NOT_AVAILABLE / PORT_IN_USE / INTERNAL_ERROR`。

- 配置非法（非回环 host、端口/数值越界、YAML 解析失败）自动回退默认值并写入 `errors`（`INVALID_CONFIG`），服务继续运行。
- 客户端对 WS 断开自动重连（500 ms 起，指数退避至 3 s），断开时若训练运行中则暂停训练。
- 摄像头设备枚举不使用 OpenCV 逐个探测（避免 DSHOW 打开设备阻塞并占用 GIL 拖慢事件循环）；可用性在启动摄像头时校验并返回标准错误。

## 5. 性能与降级

- 低性能降级顺序（SPEC §12）：摄像头 640×480 → `models.hand_inference_interval=2` → 降低 `stream.preview_fps`/`preview_max_width`/`preview_jpeg_quality` → 关闭调试显示。配置项均已提供。
- 本机（低功耗 CPU）实测：推理主循环 30–50 ms/帧（Pose/Hand 并行），对应关键点 18–25 Hz（无界面）；同时打开桌面窗口渲染与真机预览时因 CPU 竞争下降到 6–9 Hz。详见 `docs/ACCEPTANCE_REPORT.md`。

## 6. 测试设计

- Python（52 项）：配置合并/回退/强制回环、landmark schema/镜像/左右手交换/重复手合并、One Euro（常量/抖动抑制/跟随/重置/间隔重置）、运动学（肘角/速度/张掌分数/NaN）、特征提取（速度方向/优势手/回退/低可见度/时间间隔重置/EMA）、预览渲染与缓存、摄像头管理（假设备：启动/帧/停止释放/无设备/占用/读失败断开/重启替换）、HTTP/WS 接口（假摄像头 + 真实模型：健康/配置/503 预览/参数校验/启动/预览头/WS 消息/停止释放）。
- JS（70 项）：映射（中心/边界钳制/深度开关）、投篮向量（典型/限幅/极值/NaN）、动作检测（运球位移/速度/置信度/回退/状态门控/冷却/重臂；投篮伸肘/速度/位移/冷却/无手）、状态机（主流程/非法转换/未校准/追踪丢失/飞行中丢失/暂停恢复/重置/错误恢复）、校准（成功/举手校验/波动/低可见度/无人/左右不一致/超时/档案计算）、得分（下穿确认/上穿不计/偏移/弹回/超时/只结算一次/关闭）、物理与控制器（世界构成/跟随/锚点无效保持/运球下落反弹重接/运球超时/投篮命中/横向偏出/出手过弱/速度限幅/结算后重置/地面下限/调试状态）、训练会话、模拟端到端（校准 → 运球×2 → 投篮命中 → 统计；追踪丢失恢复；未校准不能训练；运球模式不投篮；摄像头停止结束训练）。
- 集成（3 项，真实摄像头）：`tests/integration/test_vision_service_live.py`。
- E2E：`desktop-client/tests/e2e/e2e_ui.mjs`（浏览器）、`e2e_desktop.mjs`（真实桌面窗口，CDP）、`tests/acceptance/desktop_smoke.py`（整屏截图 + 真机指标）。
