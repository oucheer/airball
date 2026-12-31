/** 测试辅助：构造与视觉服务 schema 2.0 一致的 landmark 帧。 */
export function makeFeatureFrame({
  x = 0.62,
  y = 0.55,
  vx = 0,
  vy = 0,
  elbow = 120,
  handConfidence = 0.95,
  poseConfidence = 0.95,
  source = 'hand',
  openScore = 0.7,
  dominant = 'Right',
  includeHand = true,
  simulated = false,
  world = false,
  heightM = 0.1,
  elbow3d = 150,
  extension = 0.9,
  now = 0,
} = {}) {
  const confidence = source === 'hand' ? handConfidence : Math.min(handConfidence, poseConfidence * 0.6);
  const handFeature = {
    source,
    confidence,
    wrist: { x, y: y + 0.05, z: 0 },
    anchor: { x, y, z: 0, source: source === 'hand' ? 'palm_center' : 'pose_wrist_fallback' },
    wrist_velocity_2d: [vx, vy],
    palm_velocity_2d: [vx, vy],
    elbow_angle_deg: elbow,
    hand_open_score: source === 'hand' ? openScore : 0,
  };
  if (world) {
    handFeature.world_available = true;
    handFeature.wrist_height_m = heightM;
    handFeature.elbow_angle_3d_deg = elbow3d;
    handFeature.arm_extension = extension;
    handFeature.wrist_world = [0.2, -heightM, 0.1];
  }
  const hands = includeHand ? { [dominant]: handFeature } : {};
  return {
    schema_version: '2.0',
    type: 'landmarks',
    simulated,
    frame_id: Math.round(now),
    capture_timestamp_ms: now,
    image: { width: 1280, height: 720, mirrored: true },
    tracking: {
      person_detected: true,
      pose_confidence: poseConfidence,
      left_hand_detected: dominant === 'Left' && includeHand,
      right_hand_detected: dominant === 'Right' && includeHand,
    },
    pose_landmarks: [],
    hands: includeHand
      ? [{ handedness: dominant, confidence: handConfidence, landmarks: [], palm_center: { x, y, z: 0 } }]
      : [],
    features: {
      dominant_hand: dominant,
      dominant_source: includeHand ? source : 'none',
      wrist_velocity_2d: includeHand ? [vx, vy] : [0, 0],
      palm_velocity_2d: includeHand ? [vx, vy] : [0, 0],
      elbow_angle_deg: includeHand ? elbow : 0,
      hand_open_score: includeHand ? openScore : 0,
      hand_confidence: includeHand ? confidence : 0,
      pose_confidence: poseConfidence,
      anchor_2d: includeHand ? handFeature.anchor : null,
      ...(world ? {
        world_available: true,
        wrist_height_m: heightM,
        elbow_angle_3d_deg: elbow3d,
        arm_extension: extension,
        wrist_world: [0.2, -heightM, 0.1],
      } : { world_available: false }),
      hands,
    },
    metrics: { capture_fps: 30, inference_ms: 20, dropped_frames: 0 },
  };
}

/** 构造 33 点 pose（用于校准器测试）。 */
export function makePose({ shoulderX = 0.5, shoulderY = 0.36, shoulderHalfWidth = 0.15, hipY = 0.66, visibility = 0.95 } = {}) {
  const pts = Array.from({ length: 33 }, (_, i) => ({ id: i, name: `p${i}`, x: shoulderX, y: shoulderY, z: 0, visibility }));
  pts[11] = { id: 11, name: 'left_shoulder', x: shoulderX - shoulderHalfWidth, y: shoulderY, z: 0, visibility };
  pts[12] = { id: 12, name: 'right_shoulder', x: shoulderX + shoulderHalfWidth, y: shoulderY, z: 0, visibility };
  pts[13] = { id: 13, name: 'left_elbow', x: shoulderX - shoulderHalfWidth - 0.04, y: shoulderY + 0.14, z: 0, visibility };
  pts[14] = { id: 14, name: 'right_elbow', x: shoulderX + shoulderHalfWidth + 0.04, y: shoulderY + 0.14, z: 0, visibility };
  pts[15] = { id: 15, name: 'left_wrist', x: shoulderX - shoulderHalfWidth - 0.05, y: shoulderY + 0.26, z: 0, visibility };
  pts[16] = { id: 16, name: 'right_wrist', x: shoulderX + shoulderHalfWidth + 0.05, y: shoulderY + 0.26, z: 0, visibility };
  pts[23] = { id: 23, name: 'left_hip', x: shoulderX - shoulderHalfWidth * 0.8, y: hipY, z: 0, visibility };
  pts[24] = { id: 24, name: 'right_hip', x: shoulderX + shoulderHalfWidth * 0.8, y: hipY, z: 0, visibility };
  return pts;
}

export function makeCalibrationFrame({ now = 0, hand = null, otherHand = null, pose = null, poseConfidence = 0.95 } = {}) {
  const hands = [];
  if (hand) hands.push(hand);
  if (otherHand) hands.push(otherHand);
  return {
    frame_id: Math.round(now),
    image: { width: 1280, height: 720, mirrored: true },
    tracking: {
      person_detected: true,
      pose_confidence: poseConfidence,
      left_hand_detected: hands.some((h) => h.handedness === 'Left'),
      right_hand_detected: hands.some((h) => h.handedness === 'Right'),
    },
    pose_landmarks: pose || makePose(),
    hands,
    features: { hands: {} },
  };
}

export function makeHandDetected(handedness, palmY, confidence = 0.95, palmX = 0.62) {
  return { handedness, confidence, landmarks: [], palm_center: { x: palmX, y: palmY, z: 0 } };
}
