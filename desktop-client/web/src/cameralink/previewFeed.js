/** 低频 HTTP 预览拉取（目标 10–15 FPS）：读取最新骨架叠加 JPEG 并统计实际预览帧率。 */
export class PreviewFeed {
  constructor({ baseUrl, targetFps = 12, onFrame = null, onError = null } = {}) {
    this.baseUrl = String(baseUrl || '').replace(/\/$/, '');
    this.targetFps = targetFps;
    this.onFrame = onFrame;
    this.onError = onError;
    this.running = false;
    this.fps = 0;
    this._frameTimes = [];
    this._currentUrl = null;
    this._lastErrorCode = null;
    this._token = 0;
    this._timer = null;
    this._seq = 0;
  }

  setTargetFps(fps) {
    this.targetFps = Math.max(1, Math.min(30, Number(fps) || 12));
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._token += 1;
    const token = this._token;
    this._loop(token);
  }

  stop() {
    this.running = false;
    this._token += 1;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this._frameTimes = [];
    this.fps = 0;
  }

  async _loop(token) {
    while (this.running && token === this._token) {
      const started = performance.now();
      try {
        await this._fetchOnce();
      } catch (err) {
        if (err?.name === 'AbortError') {
          // 忽略超时
        } else if (err?.code && err.code !== this._lastErrorCode) {
          this._lastErrorCode = err.code;
          if (this.onError) this.onError(err);
        }
      }
      if (!this.running || token !== this._token) break;
      const elapsed = performance.now() - started;
      const interval = 1000 / this.targetFps;
      const wait = Math.max(0, interval - elapsed);
      await new Promise((resolve) => {
        this._timer = setTimeout(resolve, wait);
      });
    }
  }

  async _fetchOnce() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      this._seq += 1;
      const res = await fetch(`${this.baseUrl}/v1/preview.jpg?seq=${this._seq}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) {
        let payload = null;
        try {
          payload = await res.json();
        } catch {
          /* ignore */
        }
        const err = new Error(payload?.message || `preview HTTP ${res.status}`);
        err.code = payload?.error_code || 'PREVIEW_NOT_AVAILABLE';
        err.recovery_hint = payload?.recovery_hint || '';
        throw err;
      }
      this._lastErrorCode = null;
      const frameId = Number(res.headers.get('X-Frame-Id') || 0);
      const captureTsMs = Number(res.headers.get('X-Capture-Timestamp-Ms') || 0);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const now = performance.now();
      this._frameTimes.push(now);
      while (this._frameTimes.length && now - this._frameTimes[0] > 1000) this._frameTimes.shift();
      this.fps = this._frameTimes.length;
      const old = this._currentUrl;
      this._currentUrl = url;
      if (this.onFrame) {
        this.onFrame({
          url,
          frameId,
          captureTsMs,
          receivedAt: now,
          wallAt: Date.now(),
          fps: this.fps,
        });
      }
      if (old) setTimeout(() => URL.revokeObjectURL(old), 500);
    } finally {
      clearTimeout(timer);
    }
  }
}
