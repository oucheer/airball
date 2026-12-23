/** 状态/原因中文标签。 */
export const STATE_META = {
  NO_CAMERA: { zh: '未启动摄像头', en: 'NO_CAMERA', tone: 'idle' },
  NO_PERSON: { zh: '未检测到人体', en: 'NO_PERSON', tone: 'warn' },
  TRACKING: { zh: '人体追踪中', en: 'TRACKING', tone: 'info' },
  CALIBRATING: { zh: '校准中', en: 'CALIBRATING', tone: 'warn' },
  READY: { zh: '就绪', en: 'READY', tone: 'ok' },
  BALL_ATTACHED: { zh: '虚拟持球', en: 'BALL_ATTACHED', tone: 'active' },
  DRIBBLING: { zh: '空气运球', en: 'DRIBBLING', tone: 'active' },
  BALL_IN_FLIGHT: { zh: '投篮飞行', en: 'BALL_IN_FLIGHT', tone: 'active' },
  SCORED: { zh: '命中', en: 'SCORED', tone: 'ok' },
  MISSED: { zh: '未命中', en: 'MISSED', tone: 'warn' },
  TRACKING_LOST: { zh: '追踪丢失', en: 'TRACKING_LOST', tone: 'warn' },
  PAUSED: { zh: '已暂停', en: 'PAUSED', tone: 'warn' },
  ERROR: { zh: '错误', en: 'ERROR', tone: 'err' },
};

export const BALL_META = {
  ATTACHED: { zh: '附着', en: 'ATTACHED', tone: 'info' },
  DRIBBLING: { zh: '下落 / 反弹', en: 'DRIBBLING', tone: 'active' },
  IN_FLIGHT: { zh: '飞行', en: 'IN_FLIGHT', tone: 'active' },
  SCORED: { zh: '命中', en: 'SCORED', tone: 'ok' },
  MISSED: { zh: '未命中', en: 'MISSED', tone: 'warn' },
};

export const MODE_META = {
  MONITOR: { zh: '动作监控', en: 'MONITOR' },
  DRIBBLE: { zh: '空气运球练习', en: 'DRIBBLE' },
  SHOOTING: { zh: '定点投篮练习', en: 'SHOOTING' },
};

export const REASON_ZH = {
  init: '初始化',
  attach: '附着到锚点',
  reacquired: '反弹后重新接住',
  dribble_timeout: '运球超时重置',
  reset_after_result: '结算后重置',
  manual_reset: '手动重置',
  downward_gesture: '空气运球（向下手势）',
  upward_release_with_elbow_extension: '投篮释放（向上 + 伸肘）',
  score_trigger: '得分 Trigger（向下穿过篮筐）',
  floor_contact: '球落地，未命中',
  out_of_bounds: '飞出有效区域',
  timeout: '飞行超时',
  tracking_recovered: '追踪恢复',
  camera_ready: '摄像头就绪',
  camera_stopped: '摄像头停止',
  person_detected: '检测到人体',
  person_lost: '人体离开画面',
  calibration_requested: '请求校准',
  calibration_succeeded: '校准成功',
  calibration_failed: '校准失败',
  calibration_cancelled: '取消校准',
  calibration_profile_loaded: '已加载校准档案',
  training_started: '开始训练',
  training_ended: '结束训练',
  user_paused: '用户暂停',
  user_resumed: '用户继续',
  tracking_lost: '追踪丢失',
  ball_attached: '虚拟持球',
  ball_reacquired: '重新接球',
  shot_release: '投篮释放',
  ball_reset: '重置篮球',
  dribble_timeout_reset: '运球超时重置',
  manual_reset: '手动重置',
  error: '错误',
  error_cleared: '错误恢复',
  training_resume_after_tracking: '追踪恢复后继续持球',
};

export function reasonText(reason) {
  return REASON_ZH[reason] || reason || '--';
}

export function stateMeta(state) {
  return STATE_META[state] || { zh: state || '--', en: state || '--', tone: 'idle' };
}

export function ballMeta(state) {
  return BALL_META[state] || { zh: state || '--', en: state || '--', tone: 'idle' };
}

export function modeText(mode) {
  return MODE_META[mode]?.zh || mode || '--';
}
