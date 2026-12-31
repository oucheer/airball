/** 训练摘要弹窗：显示本次/最近训练摘要与本地已保存摘要列表。 */
import { formatDuration } from '../core/clock.js';
import { listSummaries, saveSummary } from '../training/summaryStore.js';
import { modeText } from './labels.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

export class SummaryModal {
  constructor(app) {
    this.app = app;
    this.body = document.getElementById('summary-body');
    this.subtitle = document.getElementById('summary-subtitle');
    this.savedItems = [];
    this.isOpen = false;
  }

  open() {
    this.isOpen = true;
    this.render();
    this.refreshSaved();
  }

  close() {
    this.isOpen = false;
  }

  render() {
    const summary = this.app.getSummary();
    this.body.innerHTML = '';
    if (!summary) {
      this.subtitle.textContent = '暂无训练记录：完成一次训练后会自动生成摘要';
      this.body.appendChild(el('div', 'setting-note', '当前还没有训练摘要。请选择「空气运球练习」或「定点投篮练习」并点击「开始训练」，结束后会自动生成摘要。'));
    } else {
      const simulated = Boolean(summary.simulated);
      this.subtitle.textContent = `${modeText(summary.mode)} · ${summary.status === 'ended' ? '已完成' : '进行中 / 最近一次'} · 默认只保存摘要，不录制视频`;
      const title = el('div', 'summary-section-title', '本次训练摘要');
      this.body.appendChild(title);
      const grid = el('div', 'summary-grid');
      const cells = [
        ['训练时长', formatDuration(summary.duration_sec), ''],
        ['有效运球', String(summary.dribbles), 'accent'],
        ['出手', String(summary.shots), ''],
        ['命中', String(summary.makes), 'good'],
        ['命中率', summary.accuracy === null || summary.accuracy === undefined ? '--' : `${Math.round(summary.accuracy * 100)}%`, 'accent'],
        ['追踪质量', `${Math.round((summary.tracking_quality || 0) * 100)}%`, ''],
        ['未命中', String(summary.misses), ''],
        ['出手质量', summary.shot_form ? `${summary.shot_form.score} · ${summary.shot_form.level}` : '--', 'accent'],
        ['数据来源', simulated ? '模拟数据' : '真实摄像头', simulated ? 'accent' : ''],
      ];
      for (const [k, v, cls] of cells) {
        const cell = el('div', 'summary-cell');
        cell.style.animationDelay = `${grid.childElementCount * 55}ms`;
        cell.appendChild(el('span', 'k', k));
        cell.appendChild(el('span', `v mono ${cls}`, v));
        grid.appendChild(cell);
      }
      this.body.appendChild(grid);

      const meta = el('div', 'summary-meta');
      const lines = [];
      lines.push(`模式：<b>${modeText(summary.mode)}</b>　状态：<b>${summary.status}</b>　数据来源：<b>${simulated ? '模拟数据（演示/开发）' : '真实摄像头'}</b>`);
      if (summary.started_at) lines.push(`开始：<b>${new Date(summary.started_at).toLocaleString('zh-CN', { hour12: false })}</b>　结束：<b>${summary.ended_at ? new Date(summary.ended_at).toLocaleString('zh-CN', { hour12: false }) : '进行中'}</b>`);
      if (summary.calibration) lines.push(`校准：优势手 <b>${summary.calibration.dominant_hand === 'Left' ? '左手' : '右手'}</b> · 肩宽 <b>${Number(summary.calibration.shoulder_width).toFixed(2)}</b> · 有效半宽 <b>${Number(summary.calibration.half_width).toFixed(2)}</b>`);
      const perf = summary.performance || {};
      lines.push(`性能：Camera <b>${perf.camera_fps ?? '--'} FPS</b> · 推理 <b>${perf.inference_ms ?? '--'} ms</b> · 关键点 <b>${perf.landmark_hz ?? '--'} Hz</b> · 预览 <b>${perf.preview_fps ?? '--'} FPS</b> · 渲染 <b>${perf.render_fps ?? '--'} FPS</b>`);
      lines.push(`动作→对象延迟：P50 <b>${perf.action_latency_p50_ms ?? '--'} ms</b> · P95 <b>${perf.action_latency_p95_ms ?? '--'} ms</b>（样本 ${perf.action_latency_samples ?? 0}）`);
      if (summary.shot_form) {
        const sf = summary.shot_form;
        lines.push(`出手动作（3D，${sf.samples} 次）：手腕高出髋 <b>${sf.avg_wrist_height_m >= 0 ? '+' : ''}${Number(sf.avg_wrist_height_m).toFixed(2)} m</b> · 3D 肘角 <b>${Math.round(sf.avg_elbow_angle_3d_deg)}°</b> · 伸展度 <b>${Number(sf.avg_arm_extension).toFixed(2)}</b>`);
        if (sf.tips && sf.tips.length) lines.push(`动作建议：<b>${sf.tips.join('；')}</b>`);
      }
      lines.push('说明：持球是软件定义的虚拟附着状态，不代表摄像头识别到真实抓握；命中由物理碰撞与得分 Trigger 判定。');
      meta.innerHTML = lines.join('<br/>');
      this.body.appendChild(meta);
    }

    const savedTitle = el('div', 'summary-section-title', '已保存摘要（本地 data/training_summaries.jsonl）');
    this.body.appendChild(savedTitle);
    const list = el('div', 'summary-list');
    list.id = 'summary-saved-list';
    list.appendChild(el('div', 'summary-row', '正在读取已保存摘要…'));
    this.body.appendChild(list);
  }

  async refreshSaved() {
    const res = await listSummaries();
    this.savedItems = res.items || [];
    const list = document.getElementById('summary-saved-list');
    if (!list) return;
    list.innerHTML = '';
    const head = el('div', 'summary-row head');
    for (const h of ['时间', '模式', '时长', '运球', '出手/命中', '命中率']) head.appendChild(el('span', '', h));
    list.appendChild(head);
    if (this.savedItems.length === 0) {
      list.appendChild(el('div', 'diag-item', `暂无已保存摘要（存储：${res.storage === 'local_server' ? '本地文件' : '浏览器本地存储'}）`));
      return;
    }
    for (const s of this.savedItems.slice(0, 12)) {
      const row = el('div', 'summary-row');
      const time = s.created_at || s.started_at ? new Date(s.created_at || s.started_at).toLocaleString('zh-CN', { hour12: false }) : '--';
      row.appendChild(el('span', '', time));
      const modeSpan = el('span', '', `${modeText(s.mode)}${s.simulated ? ' · 模拟' : ''}`);
      row.appendChild(modeSpan);
      row.appendChild(el('span', 'mono', formatDuration(s.duration_sec || 0)));
      row.appendChild(el('span', 'mono', String(s.dribbles ?? 0)));
      row.appendChild(el('span', 'mono', `${s.shots ?? 0} / ${s.makes ?? 0}`));
      row.appendChild(el('span', 'mono', s.accuracy === null || s.accuracy === undefined ? '--' : `${Math.round(s.accuracy * 100)}%`));
      list.appendChild(row);
    }
  }

  async saveCurrent() {
    const summary = this.app.getSummary(true);
    if (!summary) {
      this.app.ui.showToast('暂无可保存的训练摘要', 'error');
      return;
    }
    const payload = { ...summary, created_at: new Date().toISOString() };
    const res = await saveSummary(payload);
    if (res.saved) {
      this.app.ui.showToast(res.storage === 'local_server' ? '摘要已保存到本地 data/training_summaries.jsonl' : '摘要已保存到浏览器本地存储', 'ok');
      this.app.lastSavedSummary = payload;
      this.refreshSaved();
    } else {
      this.app.ui.showToast('保存摘要失败：本地存储不可用', 'error');
    }
  }
}
