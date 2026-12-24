/** 设置 / 诊断抽屉：阈值、映射、物理参数与运行诊断。 */
const SCHEMA = [
  {
    title: '场馆与镜头',
    fields: [
      { path: 'client.quality', label: '画质', options: { high: '高 · 1440p', medium: '中 · 1080p', low: '低 · 720p' } },
      { path: 'client.adaptive', label: '自动降低分辨率', type: 'bool' },
      { path: 'client.fixedCamera', label: '固定镜头', type: 'bool' },
    ],
  },
  {
    title: '动作识别阈值',
    note: '所有阈值可配置并即时生效。数值为初始调参起点，需按实际环境与个人动作幅度继续调优。',
    fields: [
      { path: 'motion.actions.dribble.min_downward_displacement', label: '运球最小向下位移（归一化）', step: 0.01 },
      { path: 'motion.actions.dribble.min_downward_speed', label: '运球最小向下速度（/s）', step: 0.05 },
      { path: 'motion.actions.dribble.cooldown_ms', label: '运球冷却（ms）', step: 50 },
      { path: 'motion.actions.dribble.window_ms', label: '运球判定窗口（ms）', step: 20 },
      { path: 'motion.actions.dribble.rearm_upward_displacement', label: '运球重臂上移量', step: 0.01 },
      { path: 'motion.actions.shot.min_elbow_extension_delta_deg', label: '投篮最小伸肘角度（°）', step: 1 },
      { path: 'motion.actions.shot.min_upward_wrist_speed', label: '投篮最小向上速度（/s）', step: 0.05 },
      { path: 'motion.actions.shot.min_upward_displacement', label: '投篮最小向上位移', step: 0.01 },
      { path: 'motion.actions.shot.cooldown_ms', label: '投篮冷却（ms）', step: 50 },
      { path: 'motion.actions.shot.window_ms', label: '投篮判定窗口（ms）', step: 20 },
    ],
  },
  {
    title: '追踪与置信度门控',
    fields: [
      { path: 'motion.tracking.min_pose_confidence', label: 'Pose 最低置信度', step: 0.01 },
      { path: 'motion.tracking.min_hand_confidence', label: '手部最低置信度', step: 0.01 },
      { path: 'motion.tracking.min_action_confidence', label: '动作触发最低置信度', step: 0.01 },
      { path: 'motion.tracking.lost_timeout_ms', label: '追踪丢失判定超时（ms）', step: 50 },
      { path: 'motion.tracking.allow_pose_fallback_actions', label: '允许 Pose 手腕回退触发动作', type: 'bool' },
    ],
  },
  {
    title: '校准',
    fields: [
      { path: 'motion.calibration.stable_duration_ms', label: '站姿稳定采样时长（ms）', step: 100 },
      { path: 'motion.calibration.timeout_ms', label: '校准超时（ms）', step: 500 },
      { path: 'motion.calibration.min_visibility', label: '关键点最低可见度', step: 0.01 },
      { path: 'motion.calibration.raise_hand_hold_ms', label: '举手校验保持时长（ms）', step: 50 },
      { path: 'motion.calibration.max_shoulder_std', label: '肩宽波动上限（归一化）', step: 0.005 },
      { path: 'motion.calibration.max_center_std', label: '躯干中心波动上限（归一化）', step: 0.005 },
    ],
  },
  {
    title: '坐标映射（2D → 虚拟交互平面）',
    note: '单摄像头 Z 轴为虚拟映射/相对估计，不是真实距离；stageZ 默认固定为 control_plane_z。',
    fields: [
      { path: 'mapping.interaction_plane.range_x', label: '水平半范围 range_x', step: 0.1 },
      { path: 'mapping.interaction_plane.range_y', label: '垂直半范围 range_y', step: 0.1 },
      { path: 'mapping.interaction_plane.offset_y', label: '中心高度 offset_y', step: 0.05 },
      { path: 'mapping.interaction_plane.control_plane_z', label: '控制平面 Z', step: 0.05 },
      { path: 'mapping.interaction_plane.use_relative_depth', label: '叠加相对深度（有限比例）', type: 'bool' },
      { path: 'mapping.interaction_plane.relative_depth_scale', label: '相对深度比例', step: 0.01 },
      { path: 'mapping.interaction_plane.max_depth_offset', label: '相对深度最大偏移', step: 0.01 },
      { path: 'mapping.calibration.half_width_shoulder_factor', label: '半宽 = 肩宽 × 系数', step: 0.05 },
      { path: 'mapping.calibration.half_height_ratio', label: '半高比例（含宽高比）', step: 0.05 },
      { path: 'mapping.calibration.center_y_offset', label: '映射中心垂直偏移', step: 0.01 },
    ],
  },
  {
    title: '篮球物理与投篮',
    note: '球半径/质量/重力/弹性等刚体参数在重启客户端后生效；投篮/运球/得分参数即时生效。所有数值为虚拟尺度，非真实世界米制承诺。',
    fields: [
      { path: 'basketball.shot.forward_speed', label: '投篮前向基准速度', step: 0.1 },
      { path: 'basketball.shot.vertical_gain', label: '竖直速度增益', step: 0.05 },
      { path: 'basketball.shot.base_upward_speed', label: '竖直基准速度', step: 0.05 },
      { path: 'basketball.shot.lateral_gain', label: '横向速度增益', step: 0.05 },
      { path: 'basketball.shot.min_vertical_speed', label: '最小竖直速度', step: 0.1 },
      { path: 'basketball.shot.max_vertical_speed', label: '最大竖直速度', step: 0.1 },
      { path: 'basketball.shot.max_lateral_speed', label: '最大横向速度', step: 0.1 },
      { path: 'basketball.shot.min_launch_speed', label: '最小发射速度', step: 0.1 },
      { path: 'basketball.shot.max_launch_speed', label: '最大发射速度', step: 0.1 },
      { path: 'basketball.dribble.initial_down_speed', label: '运球初始向下速度', step: 0.1 },
      { path: 'basketball.dribble.hand_speed_gain', label: '运球手速增益', step: 0.05 },
      { path: 'basketball.ball.follow_smoothing', label: '持球跟随时间常数（s）', step: 0.01 },
      { path: 'basketball.ball.reacquire_radius', label: '重新接球半径', step: 0.01 },
      { path: 'basketball.ball.reset_timeout_ms', label: '运球重置超时（ms）', step: 100 },
      { path: 'basketball.ball.max_speed', label: '球最大速度', step: 0.5 },
      { path: 'basketball.hoop.score_radius', label: '得分半径', step: 0.01 },
      { path: 'basketball.hoop.score_trigger_enabled', label: '启用得分 Trigger', type: 'bool' },
      { path: 'basketball.hoop.require_downward_crossing', label: '要求自上向下穿过', type: 'bool' },
    ],
  },
  {
    title: '显示与调试',
    fields: [
      { path: 'client.previewFps', label: '预览目标帧率（FPS）', step: 1 },
      { path: 'client.showTrajectory', label: '显示飞行轨迹线', type: 'bool' },
      { path: 'client.showAnchor', label: '显示 3D 手部锚点', type: 'bool' },
      { path: 'client.showHandLandmarks', label: '显示 2D 手部锚点叠加', type: 'bool' },
      { path: 'client.showDebugPanel', label: '显示舞台调试数据', type: 'bool' },
    ],
  },
  {
    title: '本地服务地址',
    note: '仅允许本机回环地址（127.0.0.1）。修改后点击应用会重新连接视觉服务。',
    fields: [
      { path: 'client.visionHttp', label: 'HTTP 地址', type: 'text' },
      { path: 'client.visionWs', label: 'WebSocket 地址', type: 'text' },
    ],
  },
];

export class SettingsPanel {
  constructor(app) {
    this.app = app;
    this.body = document.getElementById('settings-body');
    this.isOpen = false;
  }

  open() {
    this.isOpen = true;
    this.render();
  }

  close() {
    this.isOpen = false;
  }

  render() {
    const config = this.app.config;
    this.body.innerHTML = '';
    for (const section of SCHEMA) {
      const wrap = document.createElement('section');
      wrap.className = 'settings-section';
      const h4 = document.createElement('h4');
      h4.textContent = section.title;
      wrap.appendChild(h4);
      if (section.note) {
        const note = document.createElement('div');
        note.className = 'setting-note';
        note.style.marginBottom = '8px';
        note.textContent = section.note;
        wrap.appendChild(note);
      }
      const grid = document.createElement('div');
      grid.className = 'settings-grid';
      for (const field of section.fields) {
        const value = config.get(field.path);
        const label = document.createElement('label');
        label.className = 'setting-field';
        if (field.type === 'bool') {
          const sw = document.createElement('label');
          sw.className = 'switch';
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.checked = Boolean(value);
          input.dataset.path = field.path;
          input.dataset.kind = 'bool';
          const span = document.createElement('span');
          span.textContent = field.label;
          sw.appendChild(input);
          sw.appendChild(span);
          label.appendChild(sw);
        } else {
          const span = document.createElement('span');
          span.textContent = field.label;
          label.appendChild(span);
          const input = document.createElement(field.options ? 'select' : 'input');
          if (field.options) {
            for (const [key, name] of Object.entries(field.options)) input.add(new Option(name, key));
            input.value = value;
          } else if (field.type === 'text') {
            input.type = 'text';
            input.value = value ?? '';
            input.dataset.kind = 'text';
          } else {
            input.type = 'number';
            input.step = String(field.step ?? 1);
            input.value = value ?? '';
            input.dataset.kind = 'number';
          }
          input.dataset.path = field.path;
          label.appendChild(input);
        }
        const pathEl = document.createElement('span');
        pathEl.className = 'path';
        pathEl.textContent = field.path;
        label.appendChild(pathEl);
        grid.appendChild(label);
      }
      wrap.appendChild(grid);
      this.body.appendChild(wrap);
    }

    // 诊断区块
    const diag = document.createElement('section');
    diag.className = 'settings-section';
    diag.innerHTML = `
      <h4>运行诊断</h4>
      <div class="diag-block">
        <h5>错误 / 提示</h5>
        <div class="diag-list" id="settings-errors"></div>
      </div>
      <div class="diag-block" style="margin-top:10px">
        <h5>事件与状态转换记录</h5>
        <div class="diag-list" id="settings-events"></div>
      </div>
      <div class="setting-note" id="settings-extra" style="margin-top:10px"></div>
    `;
    this.body.appendChild(diag);
    this.refreshDiagnostics();
  }

  apply() {
    const inputs = this.body.querySelectorAll('[data-path]');
    let applied = 0;
    let invalid = 0;
    for (const input of inputs) {
      const path = input.dataset.path;
      const kind = input.dataset.kind;
      if (kind === 'bool') {
        this.app.config.set(path, input.checked);
        applied += 1;
      } else if (kind === 'number') {
        const v = Number(input.value);
        if (input.value === '' || !Number.isFinite(v)) {
          invalid += 1;
          continue;
        }
        this.app.config.set(path, v);
        applied += 1;
      } else {
        const v = String(input.value || '').trim();
        if (!v) {
          invalid += 1;
          continue;
        }
        this.app.config.set(path, v);
        applied += 1;
      }
    }
    this.app.applyConfig();
    this.app.ui.showToast(invalid > 0 ? `已应用 ${applied} 项，${invalid} 项无效被忽略` : `已应用 ${applied} 项设置`, invalid > 0 ? 'error' : 'ok');
  }

  reset() {
    this.app.config.reset();
    this.app.ui.preview.state = {};
    this.app.ui.preview.layout();
    this.app.applyConfig();
    this.render();
    this.app.ui.showToast('已恢复默认设置', 'ok');
  }

  refreshDiagnostics() {
    if (!this.isOpen) return;
    const diag = this.app.diag;
    const errorsEl = document.getElementById('settings-errors');
    const eventsEl = document.getElementById('settings-events');
    const extraEl = document.getElementById('settings-extra');
    if (!errorsEl || !eventsEl) return;
    errorsEl.innerHTML = '';
    if (diag.errors.length === 0) {
      const item = document.createElement('div');
      item.className = 'diag-item';
      item.textContent = '暂无错误';
      errorsEl.appendChild(item);
    } else {
      for (const err of diag.errors.slice(0, 8)) {
        const item = document.createElement('div');
        item.className = 'diag-item err';
        const t = new Date(err.timestamp).toLocaleTimeString('zh-CN', { hour12: false });
        item.textContent = `${t} [${err.code}] ${err.message}${err.count > 1 ? ` ×${err.count}` : ''}${err.hint ? ` — ${err.hint}` : ''}`;
        errorsEl.appendChild(item);
      }
    }
    eventsEl.innerHTML = '';
    for (const evt of diag.events.slice(0, 24)) {
      const item = document.createElement('div');
      item.className = 'diag-item';
      const t = new Date(evt.timestamp).toLocaleTimeString('zh-CN', { hour12: false });
      item.textContent = `${t} ${evt.type} · ${evt.detail}`;
      eventsEl.appendChild(item);
    }
    if (extraEl) {
      const view = this.app.lastView || {};
      const lat = diag.latencyStats();
      const profile = this.app.engine?.profile;
      extraEl.textContent = [
        `视觉服务：${view.socketStatus || '--'} · 摄像头：${view.camera?.connected ? '已连接' : '未连接'}`,
        `动作→对象延迟：样本 ${lat.count} · P50 ${lat.p50 ?? '--'} ms · P95 ${lat.p95 ?? '--'} ms`,
        `采集→到达（同机时钟，仅参考）：${view.captureLatencyMs != null ? `${view.captureLatencyMs.toFixed(0)} ms` : '--'}`,
        `校准档案：${profile ? `优势手 ${profile.dominant_hand} · center(${profile.center_x}, ${profile.center_y}) · 半宽 ${profile.half_width} · 半高 ${profile.half_height}` : '未校准'}`,
        `日志目录：${this.app.clientInfo?.logDir || 'logs/'} · 训练摘要：${this.app.clientInfo?.dataDir || 'data/'}training_summaries.jsonl`,
        `模型：Pose ${this.app.lastHealth?.models?.pose_model || '--'} / Hand ${this.app.lastHealth?.models?.hand_model || '--'}`,
      ].join('\n');
    }
  }
}
