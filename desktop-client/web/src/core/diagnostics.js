/** 客户端诊断：错误列表、事件日志、动作→对象延迟统计。 */
import { median, p95 } from './clock.js';

export class Diagnostics {
  constructor({ maxErrors = 30, maxEvents = 150, maxLatency = 300 } = {}) {
    this.maxErrors = maxErrors;
    this.maxEvents = maxEvents;
    this.maxLatency = maxLatency;
    this.errors = [];
    this.events = [];
    this.latencySamples = [];
    this.wsHz = 0;
    this.previewFps = 0;
    this.renderFps = 0;
  }

  addError(error, source = '') {
    const item = {
      timestamp: Date.now(),
      source,
      code: error?.code || error?.error_code || 'ERROR',
      message: error?.message || String(error),
      hint: error?.hint || error?.recovery_hint || '',
    };
    // 相同 code+source 的重复错误合并计数，避免刷屏
    const existing = this.errors.find((e) => e.code === item.code && e.source === item.source && e.message === item.message);
    if (existing) {
      existing.count = (existing.count || 1) + 1;
      existing.timestamp = item.timestamp;
    } else {
      item.count = 1;
      this.errors.unshift(item);
      if (this.errors.length > this.maxErrors) this.errors.pop();
    }
    return item;
  }

  clearErrors() {
    this.errors = [];
  }

  logEvent(type, detail = '') {
    this.events.unshift({ timestamp: Date.now(), type, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
    if (this.events.length > this.maxEvents) this.events.pop();
  }

  recordLatency(ms) {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.latencySamples.push(ms);
    if (this.latencySamples.length > this.maxLatency) this.latencySamples.shift();
  }

  latencyStats() {
    if (this.latencySamples.length === 0) return { count: 0, p50: null, p95: null, last: null };
    return {
      count: this.latencySamples.length,
      p50: Math.round(median(this.latencySamples) * 10) / 10,
      p95: Math.round(p95(this.latencySamples) * 10) / 10,
      last: Math.round(this.latencySamples[this.latencySamples.length - 1] * 10) / 10,
    };
  }

  resetLatency() {
    this.latencySamples = [];
  }

  snapshot() {
    return {
      ws_hz: this.wsHz,
      preview_fps: this.previewFps,
      render_fps: this.renderFps,
      latency: this.latencyStats(),
      errors: this.errors.slice(0, 10),
      events: this.events.slice(0, 40),
    };
  }
}
