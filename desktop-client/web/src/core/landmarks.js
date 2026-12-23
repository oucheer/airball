/** Landmark 帧访问辅助函数（与视觉服务 schema 2.0 对齐）。 */

export function posePoint(frame, idx) {
  const arr = frame?.pose_landmarks;
  if (!Array.isArray(arr) || idx < 0 || idx >= arr.length) return null;
  return arr[idx];
}

export function findHand(frame, handedness) {
  const hands = frame?.hands || [];
  return hands.find((h) => h.handedness === handedness) || null;
}

/** 获取某只手的特征（速度/肘角度/锚点/置信度）。 */
export function handFeature(frame, handedness) {
  return frame?.features?.hands?.[handedness] || null;
}

export function personConfidence(frame) {
  return Number(frame?.tracking?.pose_confidence ?? 0);
}

export function personDetected(frame) {
  return Boolean(frame?.tracking?.person_detected) && Array.isArray(frame?.pose_landmarks) && frame.pose_landmarks.length === 33;
}

export function isSimulated(frame) {
  return Boolean(frame?.simulated);
}
