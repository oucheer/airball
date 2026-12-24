/** 客户端配置：默认值（与 config/*.yaml 保持一致）、服务端配置合并、本地覆盖持久化。 */
export const DEFAULT_CONFIG = {
  motion: {
    tracking: {
      min_pose_confidence: 0.55,
      min_hand_confidence: 0.55,
      min_action_confidence: 0.55,
      lost_timeout_ms: 900,
      allow_pose_fallback_actions: false,
      pose_fallback_confidence_scale: 0.6,
    },
    calibration: {
      stable_duration_ms: 1500,
      timeout_ms: 10000,
      min_visibility: 0.65,
      max_shoulder_std: 0.035,
      max_center_std: 0.03,
      raise_hand_hold_ms: 600,
    },
    actions: {
      dribble: {
        min_downward_displacement: 0.10,
        min_downward_speed: 0.65,
        cooldown_ms: 450,
        window_ms: 400,
        rearm_upward_displacement: 0.03,
      },
      shot: {
        min_elbow_extension_delta_deg: 18,
        min_upward_wrist_speed: 0.80,
        min_upward_displacement: 0.08,
        cooldown_ms: 700,
        window_ms: 450,
      },
    },
  },
  mapping: {
    interaction_plane: {
      range_x: 2.0,
      range_y: 1.0,
      offset_y: 1.15,
      control_plane_z: 0.0,
      use_relative_depth: false,
      relative_depth_scale: 0.1,
      max_depth_offset: 0.15,
    },
    calibration: {
      half_width_shoulder_factor: 1.9,
      half_width_min: 0.25,
      half_width_max: 0.45,
      half_height_ratio: 0.75,
      center_y_offset: 0.10,
    },
  },
  basketball: {
    ball: {
      radius: 0.12,
      mass: 0.62,
      gravity_scale: 1.0,
      max_speed: 12.0,
      follow_smoothing: 0.08,
      reacquire_radius: 0.35,
      restitution: 0.62,
      friction: 0.4,
      linear_damping: 0.01,
      angular_damping: 0.12,
      reacquire_min_air_time_ms: 180,
      reacquire_max_vertical_speed: 0.6,
      reset_timeout_ms: 4000,
      floor_y: 0.0,
    },
    hoop: {
      score_trigger_enabled: true,
      require_downward_crossing: true,
      rim_center: [0.0, 2.75, 2.9],
      rim_radius: 0.27,
      rim_tube_radius: 0.022,
      rim_segments: 16,
      backboard_z: 3.28,
      backboard_width: 1.8,
      backboard_height: 1.05,
      backboard_bottom_y: 2.6,
      score_radius: 0.23,
      score_confirm_depth: 0.12,
      score_confirm_timeout_ms: 450,
    },
    dribble: {
      initial_down_speed: 2.6,
      inherit_hand_velocity: 0.25,
      hand_speed_gain: 0.5,
    },
    shot: {
      forward_speed: 4.3,
      lateral_gain: 0.45,
      vertical_gain: 1.1,
      base_upward_speed: 3.2,
      min_vertical_speed: 1.8,
      max_vertical_speed: 7.5,
      max_lateral_speed: 2.2,
      min_launch_speed: 2.0,
      max_launch_speed: 11.0,
      miss_timeout_ms: 4500,
      reset_delay_ms: 1100,
    },
    stage: {
      gravity: -9.81,
      fixed_timestep: 0.008333,
      max_substeps: 8,
      bounds: { min_x: -3.2, max_x: 3.2, min_z: -1.2, max_z: 5.2 },
    },
  },
  client: {
    visionHttp: 'http://127.0.0.1:8765',
    visionWs: 'ws://127.0.0.1:8765/v1/landmarks',
    previewFps: 10,
    showHandLandmarks: true,
    showTrajectory: false,
    showAnchor: false,
    quality: 'high',
    fixedCamera: false,
    adaptive: true,
    showDebugPanel: true,
    simMode: false,
  },
};

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function deepClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

export function deepMerge(base, override) {
  if (!isPlainObject(base)) return deepClone(override ?? base);
  const out = deepClone(base);
  if (!isPlainObject(override)) return out;
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = deepClone(value);
    }
  }
  return out;
}

export function getPath(obj, path, fallback) {
  const parts = String(path).split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined) return fallback;
    cur = cur[p];
  }
  return cur === undefined ? fallback : cur;
}

export function setPath(obj, path, value) {
  const parts = String(path).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const p = parts[i];
    if (!isPlainObject(cur[p])) cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
  return obj;
}

export class ConfigStore {
  constructor(storageKey = 'aab.config.v1', storage = null) {
    this.storageKey = storageKey;
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.config = deepClone(DEFAULT_CONFIG);
    this.overrides = this._readOverrides();
    this.config = deepMerge(this.config, this.overrides);
  }

  _readOverrides() {
    try {
      const raw = this.storage?.getItem(this.storageKey);
      const parsed = raw ? JSON.parse(raw) : {};
      return isPlainObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  _persist() {
    try {
      this.storage?.setItem(this.storageKey, JSON.stringify(this.overrides));
    } catch {
      /* 存储不可用时忽略 */
    }
  }

  /** 合并服务端 /v1/config 返回的 motion/mapping/basketball（本地覆盖优先）。 */
  mergeServerConfig(serverConfig) {
    if (!isPlainObject(serverConfig)) return;
    const base = deepClone(DEFAULT_CONFIG);
    for (const section of ['motion', 'mapping', 'basketball']) {
      if (isPlainObject(serverConfig[section])) {
        base[section] = deepMerge(base[section], serverConfig[section]);
      }
    }
    this.serverConfig = deepClone(base);
    this.config = deepMerge(deepMerge(base, this.overrides), { client: this.config.client });
  }

  get(path, fallback) {
    return getPath(this.config, path, fallback);
  }

  set(path, value) {
    setPath(this.overrides, path, value);
    setPath(this.config, path, value);
    this._persist();
  }

  reset() {
    this.overrides = {};
    const { visionHttp, visionWs, mirrorPreview } = this.config.client;
    this.config = deepMerge(this.serverConfig || DEFAULT_CONFIG, { client: { visionHttp, visionWs, mirrorPreview } });
    this._persist();
  }

  snapshot() {
    return deepClone(this.config);
  }
}
