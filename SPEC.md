# AI Air Basketball — 技术规格说明书（SPEC）

- 文档版本：2.0
- 对应 PRD：`PRD.md` 2.0
- 目标平台：Windows 10/11 x64
- 部署形态：Unity 桌面客户端 + Python 本地视觉服务
- 核心范式：2D UI + 极简 3D 交互对象

---

## 1. 技术目标与硬边界

### 1.1 技术目标

- 普通 RGB 摄像头实时采集人体/手部动作。
- 将关键点、运动学特征和追踪状态传输给 Unity。
- 在 2D UI 中显示同步视频/骨架/状态。
- 将优势手动作映射到独立 3D 交互平面，驱动篮球对象。
- 通过物理引擎实现下落、反弹、投篮飞行、篮筐碰撞和得分判定。
- 全流程本地运行，动作主循环不依赖云端。

### 1.2 硬边界

- 不使用 XR/VR/MR/AR SDK、头显、空间锚点或手柄。
- 不使用智能手套、触觉设备、穿戴式 IMU、真实篮球或智能篮筐。
- 不实现完整 3D 球馆/球场/观众席/环境。
- 不实现 3D 人物 Avatar 和人体骨骼重定向。
- 不把单摄像头相对深度估计描述成真实世界米制坐标。
- 不上传原始视频或关键点到外部服务。

## 2. 总体架构

### 2.1 逻辑数据流

```text
┌────────────────────────── Windows PC ──────────────────────────┐
│                                                                │
│  RGB Camera                                                    │
│      │                                                         │
│      ▼                                                         │
│  Python Vision Service                                         │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ Capture → Resize/Preprocess → MediaPipe Pose + Hands     │  │
│  │       → Landmark Smoothing → Motion Features             │  │
│  │       → 2D Skeleton Overlay → JPEG Preview Cache          │  │
│  └──────────────────────────────────────────────────────────┘  │
│       │ HTTP preview/control       │ WebSocket landmarks        │
│       ▼                            ▼                            │
│  Unity Desktop Client                                           │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ 2D Canvas UI                                              │  │
│  │  - Camera Preview / Status / Metrics / Controls           │  │
│  │                                                          │  │
│  │ Motion & Calibration                                      │  │
│  │  - Coordinate Mapping / Action State Machine              │  │
│  │                                                          │  │
│  │ 3D Interaction Stage (RenderTexture)                      │  │
│  │  - Basketball / Hoop / Backboard / Minimal Colliders      │  │
│  │  - Rigidbody / Trigger / Scoring                          │  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                │
│  Local Settings / Logs / Optional Training Summary             │
└────────────────────────────────────────────────────────────────┘
```

### 2.2 进程与模块职责

**Python Vision Service**
- 独占摄像头设备生命周期。
- 运行 Pose/Hand 推理与关键点平滑。
- 计算基础运动学特征。
- 生成叠加骨架的低频 JPEG 预览。
- 提供 HTTP 控制/健康接口和 WebSocket 关键点流。

**Unity Client**
- 不直接打开摄像头，避免与 Python 抢占设备。
- 显示 2D UI 和视觉服务的预览。
- 管理校准、坐标映射和动作状态机。
- 显示独立 3D Interaction Stage。
- 负责篮球的跟随、释放、物理、碰撞和命中结算。
- 管理训练流程和本地摘要。

### 2.3 推荐项目目录

```text
AI-Air-Basketball/
├─ README.md
├─ start_windows.bat
├─ stop_windows.bat
├─ scripts/
│  ├─ check_environment.ps1
│  ├─ bootstrap_windows.ps1
│  └─ package_windows.ps1
├─ vision-service/
│  ├─ app/
│  │  ├─ main.py
│  │  ├─ camera/
│  │  ├─ pipeline/
│  │  ├─ landmarks/
│  │  ├─ features/
│  │  ├─ preview/
│  │  ├─ transport/
│  │  ├─ config/
│  │  └─ diagnostics/
│  ├─ models/
│  ├─ tests/
│  ├─ requirements.in
│  └─ requirements-lock.txt
├─ unity-client/
│  ├─ Assets/
│  │  ├─ Scenes/               # 仅一个主工作台和极简对象舞台
│  │  ├─ Scripts/
│  │  │  ├─ Core/
│  │  │  ├─ CameraLink/
│  │  │  ├─ Motion/
│  │  │  ├─ Calibration/
│  │  │  ├─ CoordinateMapping/
│  │  │  ├─ InteractionStage/
│  │  │  ├─ Basketball/
│  │  │  ├─ Training/
│  │  │  ├─ UI/
│  │  │  └─ Diagnostics/
│  │  ├─ Prefabs/
│  │  ├─ Materials/
│  │  └─ Tests/
│  └─ ProjectSettings/
├─ config/
│  ├─ vision.yaml
│  ├─ motion.yaml
│  ├─ mapping.yaml
│  └─ basketball.yaml
├─ logs/
└─ tests/
   ├─ integration/
   └─ acceptance/
```

目录可按 Unity 工程模板调整，但职责边界必须保持。不需要 `Avatar`、`CharacterRig`、`CourtEnvironment` 等必需模块。

## 3. 视觉服务规格

### 3.1 摄像头采集

初始配置建议：

- 分辨率：1280×720；低性能降级为 640×480。
- 摄像头目标帧率：30 FPS。
- 支持设备索引/设备名称选择。
- 采集线程、推理线程和 HTTP/WS 发送不能相互阻塞。
- 使用 latest-frame 策略；处理速度跟不上时覆盖旧帧，不建立长队列。
- 摄像头停止/异常时必须释放设备并更新健康状态。

### 3.2 模型输出

优先使用 MediaPipe Tasks Vision：

**Pose Landmarker**
- 输出人体关键点索引、名称、归一化 `x/y`、相对 `z`、visibility/presence 或等价置信度。
- 重点使用肩、肘、腕、髋、膝、踝等关键点。

**Hand Landmarker**
- 输出左右手标签及分类置信度。
- 输出每只手 21 个关键点、掌心/手腕估算位置。
- 手部推理可在低性能模式下按需降频。

Python 和 MediaPipe 的确切版本必须在目标 Windows 环境中验证兼容后锁定。模型文件应提供校验和、来源及离线放置说明；不能在运行时静默依赖网络下载。

### 3.3 平滑与特征

关键点建议使用 One Euro Filter 或指数平滑，参数可配置。输出特征至少包含：

- 优势手腕/掌心位置；
- 手腕/掌心在图像平面内的速度和加速度；
- 左右肘角度；
- 手部可见性、左右手分类和置信度；
- 人体追踪状态；
- 摄像头 FPS、推理耗时和丢帧计数。

对低置信度关键点不得进行大幅更新。短时丢失可保持最后可信位置并衰减置信度；超过超时后必须标记无效。

### 3.4 2D 预览与骨架叠加

为保证预览和骨架处于同一帧，建议由 Python 在相同采集帧上绘制骨架/手部关键点后生成 JPEG。Unity 通过 HTTP 低频获取最新 annotated preview；关键点数据仍通过 WebSocket 高频发送。

- 预览目标：10–15 FPS。
- JPEG 尺寸/质量可配置，默认不超过原采集分辨率。
- 预览包含 `frame_id` 和 capture timestamp 响应头/元信息，便于诊断。
- 预览不可用时保留状态 UI，不得让整个客户端卡死。
- 若未来改成 Unity 自己绘制骨架，必须对齐 preview 的 frame_id，避免错位。

## 4. 本地 API 与通信协议

### 4.1 网络安全边界

- HTTP 和 WebSocket 均只绑定 `127.0.0.1`，禁止 `0.0.0.0`。
- 默认端口从配置读取，启动时检查占用；冲突时提供清晰错误。
- 不使用认证密钥也不开放外部网络入口；本地接口只供本机 Unity 客户端使用。

### 4.2 HTTP 接口

建议同一 ASGI 服务提供以下接口：

| Method | Path | 用途 |
|---|---|---|
| GET | `/health` | 服务、摄像头、模型运行状态 |
| GET | `/v1/cameras` | 可用摄像头列表 |
| POST | `/v1/camera/start` | 启动选定摄像头 |
| POST | `/v1/camera/stop` | 停止并释放摄像头 |
| GET | `/v1/preview.jpg` | 获取最新骨架叠加预览 JPEG |
| GET | `/v1/config` | 获取当前非敏感运行配置 |

`POST /v1/camera/start` 请求示例：

```json
{
  "device_id": 0,
  "width": 1280,
  "height": 720,
  "target_fps": 30,
  "mirror_preview": true
}
```

`GET /health` 响应示例：

```json
{
  "status": "running",
  "camera": {
    "connected": true,
    "device_id": 0,
    "width": 1280,
    "height": 720,
    "fps": 29.7
  },
  "models": {
    "pose_loaded": true,
    "hand_loaded": true
  },
  "errors": []
}
```

摄像头列表、控制接口返回标准 JSON 错误对象，字段建议为 `error_code`、`message` 和 `recovery_hint`。

### 4.3 WebSocket

地址：

`ws://127.0.0.1:<configured_port>/v1/landmarks`

每条消息为一帧完整 JSON，结构示例：

```json
{
  "schema_version": "2.0",
  "type": "landmarks",
  "frame_id": 1024,
  "capture_timestamp_ms": 1730000000123,
  "image": {
    "width": 1280,
    "height": 720,
    "mirrored": true
  },
  "tracking": {
    "person_detected": true,
    "pose_confidence": 0.94,
    "left_hand_detected": true,
    "right_hand_detected": true
  },
  "pose_landmarks": [
    {
      "id": 16,
      "name": "right_wrist",
      "x": 0.62,
      "y": 0.48,
      "z": 0.01,
      "visibility": 0.98
    }
  ],
  "hands": [
    {
      "handedness": "Right",
      "confidence": 0.96,
      "landmarks": [
        {"id": 0, "name": "wrist", "x": 0.62, "y": 0.48, "z": 0.01},
        {"id": 9, "name": "middle_mcp", "x": 0.64, "y": 0.44, "z": 0.00}
      ],
      "palm_center": {"x": 0.63, "y": 0.45, "z": 0.00}
    }
  ],
  "features": {
    "dominant_hand": "Right",
    "wrist_velocity_2d": [0.12, -0.54],
    "palm_velocity_2d": [0.10, -0.48],
    "elbow_angle_deg": 162.4,
    "hand_open_score": 0.72
  },
  "metrics": {
    "capture_fps": 29.7,
    "inference_ms": 23.1,
    "dropped_frames": 2
  }
}
```

说明：示例只用于定义字段。实际 landmarks 数组应输出所选模型定义的完整点集；缺失点使用 `null` 或 visibility=0，不得删除元素造成索引错位。`z` 为模型相对深度，不是米制坐标。

### 4.4 Health/事件消息

可通过 WS `type=health` 或 HTTP `/health` 提供状态。异常包括摄像头断开、模型未加载、人体丢失和服务重启。Unity 必须能够区分“没有检测到人”和“视觉服务断开”。

### 4.5 传输规则

- 关键点流目标 30 Hz，消息尽量轻量。
- 预览 JPEG 通过 HTTP 获取，目标 10–15 FPS；不要把高频 JPEG Base64 塞进 landmarks JSON。
- Unity 消费最新完整消息，过期帧直接丢弃。
- `frame_id` 单调递增；所有处理耗时使用单调时钟。
- 不能用不同进程的绝对时钟直接计算端到端差值，除非已建立时钟同步；可以记录采集时间、推理耗时、到达时间和客户端处理时间分别统计。

## 5. 坐标系与交互平面映射

### 5.1 输入坐标

- 图像 `x`：从左到右，归一化 `[0,1]`。
- 图像 `y`：从上到下，归一化 `[0,1]`。
- 模型 `z`：相对深度，不代表真实距离。

### 5.2 Unity 交互空间

Unity 3D 视口使用一个局部、固定尺度的虚拟交互空间：

- `X`：虚拟左右方向。
- `Y`：虚拟上下方向。
- `Z`：虚拟前后方向。
- 项目固定 `1 Unity unit` 的语义；建议可按虚拟物理参数配置，不得把它直接表述为真人实际位移米数。

### 5.3 2D 到虚拟交互平面

主控制量来自图像平面：

```text
u = (landmark.x - calibration.center_x) / calibration.half_width
v = (calibration.center_y - landmark.y) / calibration.half_height
stageX = clamp(u, -1, 1) * mapping.range_x
stageY = clamp(v, -1, 1) * mapping.range_y + mapping.offset_y
stageZ = mapping.control_plane_z
```

说明：
- 校准范围需基于用户站位/肩宽和取景区域计算。
- `stageZ` 默认固定，不能伪装成真实前后位移。
- 如使用模型相对 `z`，只能以有限比例叠加到虚拟深度，且有上下限和可关闭选项。
- 镜像变换集中在一处；预览、左右手识别和控制映射必须采用同一约定。
- 坐标映射、镜像和边界裁剪必须有单元测试。

### 5.4 投篮方向映射

单摄像头不能可靠给出完整真实 3D 出手速度。首版通过校准后的手腕/掌心二维速度、肘部伸展特征和可配置的前向基准速度构造虚拟 3D 释放向量：

```text
vx = clamp(wrist_vx * lateral_gain, -max_lateral_speed, max_lateral_speed)
vy = clamp(upward_component * vertical_gain, min_vertical_speed, max_vertical_speed)
vz = configured_forward_speed + optional_relative_depth_component
```

向量必须限幅、平滑，并显示调试值。此向量用于虚拟物理，不得标记为用户真实空间投篮速度。

## 6. 校准规格

校准步骤：

1. 摄像头画面检测到人体，主要躯干和手臂关键点达到最低置信度。
2. 用户自然站立并保持一段稳定时间。
3. 计算肩宽、躯干比例、图像中心、有效活动范围。
4. 用户举起指定手，确认画面镜像与左右手标签。
5. 记录优势手和手部锚点基线。
6. 生成虚拟交互平面的范围和偏移。

校准失败原因至少包括：人体不完整、关键点置信度低、站姿波动过大、手部未检测、左右手校验不一致。校准信息保存在本地设置中；用户移动摄像头或改变站位时应提示重新校准。

## 7. 动作识别与状态机

### 7.1 职责

Python 输出关键点和特征，不维护最终游戏状态。Unity `MotionStateMachine` 负责动作决策；`BasketballController` 负责物理对象。

### 7.2 状态定义

```text
NO_CAMERA
  └─ camera ready → NO_PERSON
NO_PERSON
  └─ valid pose → TRACKING
TRACKING
  ├─ calibration requested → CALIBRATING
  └─ calibration valid → READY
CALIBRATING
  ├─ success → READY
  └─ timeout/invalid → TRACKING
READY
  └─ training started + valid hand anchor → BALL_ATTACHED
BALL_ATTACHED
  ├─ valid downward gesture → DRIBBLING
  ├─ valid shot release → BALL_IN_FLIGHT
  └─ tracking lost → TRACKING_LOST
DRIBBLING
  ├─ ball bounced + reacquire condition → BALL_ATTACHED
  └─ tracking lost/timeout → TRACKING_LOST
BALL_IN_FLIGHT
  ├─ valid score trigger → SCORED
  ├─ terminal miss/out of bounds/timeout → MISSED
  └─ tracking lost → ball physics continues; action input disabled
SCORED / MISSED
  └─ reset delay or user reset → BALL_ATTACHED
TRACKING_LOST
  ├─ tracking recovered and stable → READY or safe prior state
  └─ user ends session → READY
Any active training state
  └─ pause → PAUSED
PAUSED
  └─ resume + valid tracking → prior safe state
```

状态转换必须集中管理，写入时间、触发原因、置信度和相关动作特征。严禁 UI 按钮直接篡改内部物理状态。

### 7.3 虚拟持球

持球是用户启动训练后由软件创建的“球附着到优势手虚拟锚点”状态，不是摄像头检测到真实握球。

锚点默认使用 Hand Landmarker 掌心中心；Hand Landmarker 不可用时回退到 wrist 与手肘方向推算的近似点，并降低交互置信度。手部连续丢失超过配置阈值后暂停控制并进入 `TRACKING_LOST`。

### 7.4 空气运球

运球触发至少要求：
- 当前状态为 `BALL_ATTACHED`；
- 优势手有效且置信度达标；
- 向下位移超过阈值；
- 向下速度超过阈值；
- 满足时间窗口、滞回和冷却时间；
- 不处于暂停/追踪丢失状态。

触发后将篮球从手部约束切换为动态 Rigidbody，赋予受限的初始向下速度。物理引擎计算下落和碰撞反弹。球反弹后进入手部可接区域，且手部状态符合重新接球规则时，恢复附着。

单次手臂下摆不能连续触发多次运球。必须使用状态门控和 cooldown。

### 7.5 空气投篮

投篮触发至少结合：
- 当前状态为 `BALL_ATTACHED`；
- 手部从准备位置向上运动；
- 肘角度出现有效伸展变化；
- 手腕/掌心速度超过阈值；
- 置信度达标；
- 未处于释放冷却期。

可选使用 Hand Landmarker 的手掌张开分数作为辅助条件，但不能把手掌张开作为唯一条件。

释放事件包含：优势手、球释放位置、二维腕部速度、肘角度变化、置信度、触发原因和估算的虚拟三维发射向量。释放后篮球完全由物理引擎控制。

### 7.6 规则阈值

所有阈值存于配置文件，初始数值仅为调参起点。必须用真人摄像头测试确定，不能未经测试宣称适用于所有用户。

## 8. 3D Interaction Stage 与对象规格

### 8.1 视口结构

Unity 使用单独的 `InteractionStageCamera` 渲染到 RenderTexture，再由 2D Canvas 中的 RawImage 显示。

视口内只包含：
- Basketball：球体、篮球纹理/沟槽、SphereCollider、Rigidbody。
- Hoop：篮筐/环形网格和 Collider。
- Backboard：简化平面/盒体网格和 Collider（可选但推荐）。
- Invisible/Minimal Boundaries：用于运球反弹或限制对象范围的碰撞平面。
- 可选轨迹线和手部虚拟锚点调试 Gizmo。

禁止依赖完整球场、地板纹理、观众席、灯光装饰、3D 人物或复杂环境资产。

### 8.2 对象创建

MVP 可全部使用 Unity Primitive/程序化 Mesh 创建：
- 篮球：Sphere + 程序化材质或简洁纹理。
- 篮筐：环形/分段圆环 Mesh + Collider；可用简化几何碰撞体。
- 篮板：Box/Mesh + Collider。
- 运球边界：不可见 BoxCollider/PlaneCollider，UI 可用一条简洁基准线说明高度。

外部资产不是必要条件。如引入外部模型，必须记录 license 和原始来源，并确保无网情况下运行。

### 8.3 RenderTexture 与 UI

- 3D 视口宽高比、相机参数和缩放可配置。
- UI 不得依赖 3D Stage 的世界环境；Stage 相机只渲染指定 Layer。
- UI 布局调整不能影响物理坐标和篮球状态。
- 可提供轨迹线、碰撞点和球体速度向量调试显示，默认面向用户时保持简洁。

## 9. 篮球物理与计分

### 9.1 Rigidbody

- 使用 SphereCollider + Rigidbody。
- 质量、半径、重力、阻力、弹性、摩擦和最大速度可配置。
- 持球时使用 Kinematic/约束式跟随；释放后切换动态物理。
- 从持球转入自由飞行时不得把球瞬移到固定位置。

### 9.2 跟随

- 目标位置由校准映射得到的掌心/手腕锚点计算。
- 使用平滑跟随和最大速度限制，避免明显抖动与穿透。
- 关键点短时丢失时保持最后可信锚点；超过超时进入安全状态，不继续盲目跟随。

### 9.3 运球物理

- 动作触发后切换 Rigidbody 为动态。
- 使用向下速度或力启动下落；反弹由 Collider、Physic Material 和重力产生。
- 不得使用逐帧正弦曲线或预设动画冒充物理反弹。
- 重新附着须满足球与锚点距离、球速度、动作状态及 cooldown 条件。

### 9.4 投篮物理

- 初速度来自估算的虚拟发射向量，并使用 min/max 约束。
- 允许通过校准参数调整 forward speed、lateral gain、vertical gain 和 launch multiplier。
- 投篮过程中不再由手部位置逐帧控制球。
- 球飞出有效区域或超时未得分判为未命中。

### 9.5 得分 Trigger

- 篮筐碰撞体用于物理碰撞；独立 Trigger 用于得分检测。
- 命中判定至少检查球心/球体通过得分区域的事件顺序和方向（例如从上向下穿过）；避免球擦碰篮筐或从下方穿过误判。
- 每次投篮只结算一次。
- 必须有超时、出界、碰撞异常和重置逻辑。

## 10. Unity 模块接口

建议核心接口：

```csharp
public interface IVisionStreamClient
{
    event Action<LandmarkFrame> OnLandmarks;
    Task<bool> ConnectAsync(CancellationToken token);
    Task DisconnectAsync();
}

public interface ICoordinateMapper
{
    Vector3 MapHandToStage(HandAnchor anchor, CalibrationProfile profile);
    Vector3 MapReleaseVelocity(MotionFeatures features, ShotMappingConfig config);
}

public interface IMotionStateMachine
{
    MotionState CurrentState { get; }
    void ProcessFrame(LandmarkFrame frame);
    event Action<MotionEvent> OnMotionEvent;
}

public interface IBasketballController
{
    void AttachTo(Vector3 anchor);
    void Release(Vector3 initialVelocity);
    void BeginDribble(Vector3 initialVelocity);
    void ResetTo(Vector3 anchor);
}
```

接口可因工程结构调整，但模块职责、可测试性和事件边界必须保留。

## 11. 配置文件

### 11.1 `vision.yaml`

```yaml
server:
  host: 127.0.0.1
  port: 8765
camera:
  device_id: 0
  width: 1280
  height: 720
  target_fps: 30
  fallback_width: 640
  fallback_height: 480
models:
  pose_model_path: models/pose_landmarker.task
  hand_model_path: models/hand_landmarker.task
  enable_hand: true
stream:
  landmark_fps: 30
  preview_fps: 12
  preview_jpeg_quality: 75
```

### 11.2 `motion.yaml`

```yaml
tracking:
  min_pose_confidence: 0.55
  min_hand_confidence: 0.55
  lost_timeout_ms: 900
smoothing:
  method: one_euro
  min_cutoff: 1.0
  beta: 0.03
calibration:
  stable_duration_ms: 1500
  timeout_ms: 10000
  min_visibility: 0.65
actions:
  dribble:
    min_downward_displacement: 0.10
    min_downward_speed: 0.65
    cooldown_ms: 450
  shot:
    min_elbow_extension_delta_deg: 18
    min_upward_wrist_speed: 0.80
    cooldown_ms: 700
```

### 11.3 `mapping.yaml`

```yaml
interaction_plane:
  range_x: 2.0
  range_y: 1.5
  offset_y: 0.8
  control_plane_z: 0.0
  use_relative_depth: false
  relative_depth_scale: 0.1
  max_depth_offset: 0.15
```

### 11.4 `basketball.yaml`

```yaml
ball:
  radius: 0.12
  mass: 0.62
  gravity_scale: 1.0
  max_speed: 12.0
  follow_smoothing: 0.18
  reacquire_radius: 0.35
hoop:
  score_trigger_enabled: true
  require_downward_crossing: true
shot:
  forward_speed: 5.0
  lateral_gain: 1.2
  vertical_gain: 1.4
  min_launch_speed: 2.0
  max_launch_speed: 11.0
```

示例数值仅为初始调参值，不代表最终物理或动作阈值。单位必须在实现文档中说明。

## 12. 性能和降级

必须记录：
- Camera FPS；
- Pose/Hand inference ms；
- Landmark message rate；
- Preview FPS；
- Unity FPS；
- 输入帧到客户端收到的耗时；
- 动作事件到 3D 对象更新的可测延迟；
- CPU/内存使用情况（可选 GPU 指标）。

目标：Camera 30 FPS，关键点 30 Hz，预览 10–15 FPS，Unity 60 FPS，动作到对象反馈 P95 <100 ms。目标不等于实测结果。

低性能降级顺序：
1. 摄像头降至 640×480；
2. Hand Landmarker 降频，Pose 优先；
3. 预览降至 8–10 FPS 或降低 JPEG 质量；
4. 关闭非必要调试绘制；
5. 保证关键点新鲜度和 3D 交互响应优先，不积压旧帧。

## 13. 错误处理与隐私

建议错误码：

| Code | 含义 | 客户端行为 |
|---|---|---|
| `CAMERA_NOT_FOUND` | 无可用摄像头 | 提示连接设备 |
| `CAMERA_BUSY` | 摄像头被占用 | 提示关闭其他程序 |
| `CAMERA_PERMISSION_DENIED` | 权限拒绝 | 提示检查 Windows 摄像头权限 |
| `MODEL_LOAD_FAILED` | 模型加载失败 | 显示模型文件路径和校验说明 |
| `VISION_SERVICE_OFFLINE` | 视觉服务未运行 | 显示重启操作 |
| `WS_CONNECTION_LOST` | 关键点流断开 | 有限重连并暂停动作触发 |
| `NO_PERSON_DETECTED` | 未检测到人体 | 提示调整站位和光线 |
| `LOW_LANDMARK_CONFIDENCE` | 关键点置信度低 | 禁止动作触发 |
| `CALIBRATION_FAILED` | 校准失败 | 显示原因并允许重试 |
| `INVALID_CONFIG` | 配置错误 | 回退默认值并记录日志 |

隐私要求：默认只在本地处理，不录制、不上传。用户停止摄像头或关闭软件时必须释放设备。任何未来录制功能必须由用户主动开启并明确提示。

## 14. 测试规范

### 14.1 Python 单元测试

- 摄像头配置解析、设备异常和释放。
- Pose/Hand landmark schema、缺失点和低置信度处理。
- 镜像坐标和左右手语义。
- 平滑器响应、重置和延迟边界。
- 速度/加速度/肘角度计算及异常 deltaTime。
- HTTP 健康/设备/启动/停止/预览接口。
- WebSocket 消息 schema、frame_id 和断线恢复。

### 14.2 Unity EditMode/PlayMode 测试

- 坐标映射与边界裁剪。
- 镜像和左右手映射。
- 校准成功/失败。
- 动作状态机合法/非法转换。
- 低置信度和追踪丢失保护。
- 持球跟随、运球释放、反弹、重新附着。
- 投篮释放向量、球体飞行和最大速度限制。
- 篮筐碰撞、有效方向得分 Trigger、重复计分保护。
- 暂停/继续/结束训练统计。

### 14.3 集成测试

- Vision Service 启动后 Unity 可连接。
- 摄像头启动后预览与 landmarks 正常更新。
- 摄像头停止/拔出后 UI 状态正确。
- 服务重启后可重新连接。
- 模型未加载时有清晰错误。
- Unity 退出后 Vision Service/摄像头按设计停止并释放。

### 14.4 真人验收动作集

至少测试：
1. 正常站立 10 秒；
2. 左手/右手分别举起；
3. 双手同时举起；
4. 优势手连续向下做空气运球；
5. 持球姿势到投篮准备；
6. 投篮释放；
7. 手掌短暂被遮挡；
8. 手部离开画面再恢复；
9. 人体离开画面再进入；
10. 暂停/恢复与摄像头断开。

每项记录成功/误触发、关键点置信度、延迟和实际设备条件。不要用单次演示推断普遍识别准确率。

## 15. 交付验收

- Unity 2D UI 与极简 3D 对象视口可运行。
- Python 视觉服务本地可启动，依赖与模型文件可复现。
- 不依赖完整 3D 场景、3D 人物、XR/VR 或智能手套。
- 摄像头预览、Pose/Hand 关键点和动作状态可观察。
- 篮球持球、运球、投篮和物理结算闭环可用。
- 自动化测试和真人验收清单完成。
- Windows 启动/停止脚本、README、日志和故障说明齐全。
- 性能目标与实测结果分开报告，未完成项明确列出。
