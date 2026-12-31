/**
 * 模拟数据源（开发/演示/自动化验证用）。
 * 所有帧都带 simulated: true，UI 必须持续显示“模拟数据”标识，不得与真实摄像头混淆。
 * 周期 8s：站立 → 举起优势手(校准校验) → 两次空气运球 → 准备 → 投篮释放 → 跟随 → 回到站立。
 */
export const SIM_PERIOD = 8.0;
export const SIM_FPS = 30;

const FINGER_DIRS = [
  [-0.85, 0.35],
  [-0.35, -0.8],
  [0.0, -1.0],
  [0.35, -0.8],
  [0.75, -0.45],
];
const HAND_SCALE = 0.07;
const HAND_NAMES = [
  'wrist', 'thumb_cmc', 'thumb_mcp', 'thumb_ip', 'thumb_tip',
  'index_finger_mcp', 'index_finger_pip', 'index_finger_dip', 'index_finger_tip',
  'middle_finger_mcp', 'middle_finger_pip', 'middle_finger_dip', 'middle_finger_tip',
  'ring_finger_mcp', 'ring_finger_pip', 'ring_finger_dip', 'ring_finger_tip',
  'pinky_mcp', 'pinky_pip', 'pinky_dip', 'pinky_tip',
];
const POSE_NAMES = [
  'nose', 'left_eye_inner', 'left_eye', 'left_eye_outer', 'right_eye_inner', 'right_eye', 'right_eye_outer',
  'left_ear', 'right_ear', 'mouth_left', 'mouth_right', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_pinky', 'right_pinky', 'left_index', 'right_index', 'left_thumb', 'right_thumb',
  'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle', 'left_heel', 'right_heel',
  'left_foot_index', 'right_foot_index',
];

// [t, palmX, palmY, elbowX, elbowY]
const KEYS = [
  [0.0, 0.64, 0.52, 0.77, 0.55],
  [1.6, 0.64, 0.52, 0.77, 0.55],
  [2.0, 0.64, 0.26, 0.68, 0.3], // 举起优势手（校准校验）
  [2.4, 0.64, 0.26, 0.68, 0.3],
  [2.9, 0.64, 0.54, 0.77, 0.55],
  [3.0, 0.64, 0.54, 0.77, 0.55],
  [3.22, 0.64, 0.8, 0.79, 0.68], // 运球 1 下压
  [3.7, 0.64, 0.78, 0.79, 0.67], // 手保持低位等待球反弹回手
  [3.95, 0.64, 0.54, 0.77, 0.55], // 回到准备位
  [4.1, 0.64, 0.54, 0.77, 0.55],
  [4.32, 0.64, 0.8, 0.79, 0.68], // 运球 2 下压
  [4.8, 0.64, 0.78, 0.79, 0.67],
  [5.05, 0.64, 0.54, 0.77, 0.55],
  [5.2, 0.64, 0.54, 0.77, 0.55],
  [5.7, 0.52, 0.54, 0.73, 0.55], // 手移向身体中线（瞄准）
  [6.5, 0.52, 0.54, 0.73, 0.55],
  [6.65, 0.52, 0.6, 0.74, 0.59], // 投篮准备（屈肘下压）
  [6.86, 0.5, 0.2, 0.63, 0.3], // 投篮释放（抬臂 + 伸肘，手在身体中线出手）
  [7.5, 0.5, 0.2, 0.63, 0.3], // 跟随保持
  [7.85, 0.64, 0.52, 0.77, 0.55],
  [8.0, 0.64, 0.52, 0.77, 0.55],
];

function lerp(a, b, k) {
  return a + (b - a) * k;
}

export function sampleSimPose(phase) {
  const t = ((phase % SIM_PERIOD) + SIM_PERIOD) % SIM_PERIOD;
  for (let i = 0; i < KEYS.length - 1; i += 1) {
    const a = KEYS[i];
    const b = KEYS[i + 1];
    if (t >= a[0] && t <= b[0]) {
      const k = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
      return {
        palmX: lerp(a[1], b[1], k),
        palmY: lerp(a[2], b[2], k),
        elbowX: lerp(a[3], b[3], k),
        elbowY: lerp(a[4], b[4], k),
      };
    }
  }
  return { palmX: 0.64, palmY: 0.52, elbowX: 0.77, elbowY: 0.55 };
}

function angleAtElbow(shoulder, elbow, wrist) {
  const ax = shoulder.x - elbow.x;
  const ay = shoulder.y - elbow.y;
  const bx = wrist.x - elbow.x;
  const by = wrist.y - elbow.y;
  const na = Math.hypot(ax, ay);
  const nb = Math.hypot(bx, by);
  if (na < 1e-6 || nb < 1e-6) return 0;
  const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (na * nb)));
  return Math.round((Math.acos(cos) * 180) / Math.PI * 100) / 100;
}

function buildHand(palmX, palmY) {
  const wrist = { x: palmX, y: palmY + HAND_SCALE * 0.45, z: 0 };
  const pts = [wrist];
  for (const [dx, dy] of FINGER_DIRS) {
    for (let seg = 0; seg < 4; seg += 1) {
      const reach = 0.4 + 0.45 * (seg + 1);
      pts.push({ x: palmX + dx * HAND_SCALE * reach, y: palmY + dy * HAND_SCALE * reach, z: 0 });
    }
  }
  const landmarks = pts.map((p, i) => ({ id: i, name: HAND_NAMES[i], x: round5(p.x), y: round5(p.y), z: 0 }));
  const palmIdx = [0, 5, 9, 13, 17];
  const palm = {
    x: round5(palmIdx.reduce((s, i) => s + landmarks[i].x, 0) / palmIdx.length),
    y: round5(palmIdx.reduce((s, i) => s + landmarks[i].y, 0) / palmIdx.length),
    z: 0,
  };
  // 手掌张开分数（与视觉服务公式一致）
  const tipIdx = [4, 8, 12, 16, 20];
  const tipDist = tipIdx.reduce((s, i) => s + Math.hypot(landmarks[i].x - palm.x, landmarks[i].y - palm.y), 0) / tipIdx.length;
  const palmScale = Math.hypot(landmarks[9].x - landmarks[0].x, landmarks[9].y - landmarks[0].y);
  const ratio = palmScale > 1e-6 ? tipDist / palmScale : 0;
  const openScore = Math.round(Math.max(0, Math.min(1, (ratio - 0.75) / 1.25)) * 10000) / 10000;
  return { landmarks, palm, openScore };
}

function buildPose(palmX, palmY, elbowX, elbowY) {
  const base = { x: 0.5, y: 0.4, z: 0, visibility: 0.95 };
  const pts = Array.from({ length: 33 }, (_, i) => ({ id: i, name: POSE_NAMES[i], ...base }));
  const set = (i, x, y, vis = 0.95) => {
    pts[i] = { id: i, name: POSE_NAMES[i], x: round5(x), y: round5(y), z: 0, visibility: vis };
  };
  set(0, 0.5, 0.24);
  set(1, 0.47, 0.22); set(2, 0.46, 0.22); set(3, 0.45, 0.22);
  set(4, 0.53, 0.22); set(5, 0.54, 0.22); set(6, 0.55, 0.22);
  set(7, 0.42, 0.24); set(8, 0.58, 0.24);
  set(9, 0.48, 0.27); set(10, 0.52, 0.27);
  set(11, 0.38, 0.4); set(12, 0.62, 0.4);
  set(13, 0.26, 0.54, 0.9); set(14, elbowX, elbowY, 0.9);
  set(15, 0.28, 0.66, 0.9); set(16, palmX, palmY + 0.05, 0.92);
  set(17, 0.25, 0.68); set(18, palmX - 0.01, palmY + 0.07);
  set(19, 0.27, 0.67); set(20, palmX + 0.01, palmY + 0.06);
  set(21, 0.27, 0.65); set(22, palmX, palmY + 0.04);
  set(23, 0.4, 0.62); set(24, 0.6, 0.62);
  set(25, 0.4, 0.78); set(26, 0.6, 0.78);
  set(27, 0.4, 0.93); set(28, 0.6, 0.93);
  set(29, 0.4, 0.95); set(30, 0.6, 0.95);
  set(31, 0.41, 0.96); set(32, 0.61, 0.96);
  return pts;
}

// 米制世界坐标映射（与视觉服务 MediaPipe world landmarks 约定一致：原点在髋中点，y 向下为正）
const WORLD_SCALE_X = 1.75;
const WORLD_SCALE_Y = 1.4;
const WORLD_HIP_Y = 0.62;

function toWorldX(x) { return round5((x - 0.5) * WORLD_SCALE_X); }
function toWorldY(y) { return round5((y - WORLD_HIP_Y) * WORLD_SCALE_Y); }

function buildPoseWorld(pose) {
  return pose.map((p) => ({
    id: p.id,
    name: p.name,
    x: toWorldX(p.x),
    y: toWorldY(p.y),
    z: 0,
    visibility: p.visibility,
  }));
}

function buildHandWorld(hand, palmX, palmY) {
  return hand.landmarks.map((p) => ({
    id: p.id,
    name: p.name,
    x: round5((p.x - palmX) * WORLD_SCALE_X),
    y: round5((p.y - palmY) * WORLD_SCALE_Y),
    z: 0,
  }));
}

function angleAtElbow3d(shoulder, elbow, wrist) {
  const ax = shoulder.x - elbow.x, ay = shoulder.y - elbow.y, az = shoulder.z - elbow.z;
  const bx = wrist.x - elbow.x, by = wrist.y - elbow.y, bz = wrist.z - elbow.z;
  const na = Math.hypot(ax, ay, az);
  const nb = Math.hypot(bx, by, bz);
  if (na < 1e-6 || nb < 1e-6) return 0;
  const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (na * nb)));
  return Math.round((Math.acos(cos) * 180 / Math.PI) * 100) / 100;
}

function armExtension3d(shoulder, elbow, wrist) {
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const upper = d(shoulder, elbow);
  const fore = d(elbow, wrist);
  if (upper + fore < 1e-6) return 0;
  return Math.round(Math.max(0, Math.min(1, d(shoulder, wrist) / (upper + fore))) * 10000) / 10000;
}

/** 纯函数：按周期相位生成一帧模拟 landmarks。 */
export function buildSimFrame(phase, { frameId = 0, nowMs = Date.now(), dominant = 'Right' } = {}) {
  const cur = sampleSimPose(phase);
  const prev = sampleSimPose(phase - 1 / SIM_FPS);
  const hand = buildHand(cur.palmX, cur.palmY);
  const pose = buildPose(cur.palmX, cur.palmY, cur.elbowX, cur.elbowY);
  const shoulder = { x: 0.62, y: 0.4 };
  const wrist = { x: cur.palmX, y: cur.palmY + 0.05 };
  const elbow = { x: cur.elbowX, y: cur.elbowY };
  const elbowAngle = angleAtElbow(shoulder, elbow, wrist);
  // 以掌心中心计算速度（与视觉服务一致，锚点=掌心中心）
  const prevHand = buildHand(prev.palmX, prev.palmY);
  const vx = (hand.palm.x - prevHand.palm.x) * SIM_FPS;
  const vy = (hand.palm.y - prevHand.palm.y) * SIM_FPS;
  const left = dominant === 'Left';
  const vxR = Math.round(vx * (left ? -1 : 1) * 10000) / 10000;
  const vyR = Math.round(vy * 10000) / 10000;
  const handFeature = {
    source: 'hand',
    confidence: 0.96,
    wrist: { x: round5(cur.palmX), y: round5(cur.palmY + 0.05), z: 0 },
    anchor: { x: hand.palm.x, y: hand.palm.y, z: 0, source: 'palm_center' },
    wrist_velocity_2d: [vxR, vyR],
    palm_velocity_2d: [vxR, vyR],
    elbow_angle_deg: elbowAngle,
    hand_open_score: hand.openScore,
  };
  if (left) {
    const reverse = p => { p.x = round5(1 - p.x); };
    for (const p of [...hand.landmarks, hand.palm, handFeature.anchor, handFeature.wrist]) reverse(p);
    // Keep anatomical IDs while exchanging the two sides of the mirrored pose.
    const original = pose.slice();
    for (let i = 0; i < pose.length; i++) {
      const pair = !i ? i : i < 7 ? i + (i < 4 ? 3 : -3) : i + (i % 2 ? 1 : -1);
      pose[i] = { ...original[pair], id: i, name: POSE_NAMES[i] };
      reverse(pose[i]);
    }
  }
  // 3D 世界坐标（米制，原点在髋中点）与对应特征
  const poseWorld = buildPoseWorld(pose);
  const handWorld = buildHandWorld(hand, cur.palmX, cur.palmY);
  const [shIdx, elIdx, wrIdx] = left ? [11, 13, 15] : [12, 14, 16];
  const wSh = poseWorld[shIdx], wEl = poseWorld[elIdx], wWr = poseWorld[wrIdx];
  const hipMidY = (poseWorld[23].y + poseWorld[24].y) * 0.5;
  const world3d = {
    elbow_angle_3d_deg: angleAtElbow3d(wSh, wEl, wWr),
    arm_extension: armExtension3d(wSh, wEl, wWr),
    wrist_height_m: Math.round((hipMidY - wWr.y) * 10000) / 10000,
    wrist_world: [wWr.x, wWr.y, wWr.z],
  };
  Object.assign(handFeature, world3d);
  return {
    schema_version: '2.0',
    type: 'landmarks',
    simulated: true,
    frame_id: frameId,
    capture_timestamp_ms: nowMs,
    image: { width: 1280, height: 720, mirrored: true },
    tracking: {
      person_detected: true,
      pose_confidence: 0.95,
      left_hand_detected: left,
      right_hand_detected: !left,
      left_hand_confidence: left ? 0.96 : 0,
      right_hand_confidence: left ? 0 : 0.96,
    },
    pose_landmarks: pose,
    pose_world_landmarks: poseWorld,
    hands: [
      {
        handedness: dominant,
        confidence: 0.96,
        landmarks: hand.landmarks,
        world_landmarks: handWorld,
        palm_center: hand.palm,
      },
    ],
    features: {
      dominant_hand: dominant,
      dominant_source: 'hand',
      wrist_velocity_2d: [vxR, vyR],
      palm_velocity_2d: [vxR, vyR],
      elbow_angle_deg: elbowAngle,
      hand_open_score: hand.openScore,
      hand_confidence: 0.96,
      pose_confidence: 0.95,
      anchor_2d: { ...handFeature.anchor },
      world_available: true,
      ...world3d,
      hands: { [dominant]: handFeature },
    },
    metrics: { capture_fps: SIM_FPS, inference_ms: 0, dropped_frames: 0, simulated: true },
  };
}

function round5(v) {
  return Math.round(v * 100000) / 100000;
}

export class SimulatedSource {
  constructor({ fps = SIM_FPS, onFrame = null } = {}) {
    this.fps = fps;
    this.onFrame = onFrame;
    this.running = false;
    this.frameId = 0;
    this._timer = null;
    this._t0 = 0;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.reset();
    this._timer = setInterval(() => this._tick(), 1000 / this.fps);
  }

  stop() {
    this.running = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  reset(mode = null) {
    this.pausedAt = null;
    this.mode = mode;
    this.sample = -1;
    this._t0 = performance.now();
  }

  setPaused(paused) {
    if (paused) this.pausedAt ??= performance.now();
    else if (this.pausedAt != null) {
      this._t0 += performance.now() - this.pausedAt;
      this.pausedAt = null;
    }
  }

  _tick() {
    if (this.pausedAt != null) return;
    const now = performance.now();
    // Keep landmark samples on a fixed grid despite browser timer jitter.
    // A training loop starts after the calibration hand raise.
    const start = this.mode ? 2.9 : 0;
    const end = this.mode === 'DRIBBLE' ? 5.2 : SIM_PERIOD;
    // Leave time for the physical rebound and reset before the next drill.
    const rest = !this.mode ? 0 : this.mode === 'DRIBBLE' ? 0.6 : 2;
    const count = Math.round((end - start + rest) * this.fps);
    const latest = Math.floor((now - this._t0) * this.fps / 1000);
    this.sample = Math.max(this.sample ?? -1, latest - 3);
    while (this.sample < latest) {
      const sample = ++this.sample;
      const phase = Math.min(end, start + (sample % count) / this.fps);
      const frame = buildSimFrame(phase, { frameId: ++this.frameId, dominant: this.dominant });
      this.onFrame?.(frame, this._t0 + sample * 1000 / this.fps);
      if (this.sample !== sample) break; // Calibration may reset the source in onFrame.
    }
  }
}
