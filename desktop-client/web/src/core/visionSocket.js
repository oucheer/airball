/** WebSocket 关键点流客户端：自动重连、过期帧检测、消息频率统计。 */
export class VisionSocket {
  constructor({ url, onFrame = null, onHealth = null, onStatus = null, onError = null, reconnect = true } = {}) {
    this.url = url;
    this.onFrame = onFrame;
    this.onHealth = onHealth;
    this.onStatus = onStatus;
    this.onError = onError;
    this.reconnect = reconnect;
    this.ws = null;
    this.status = 'disconnected';
    this.lastFrameAt = 0;
    this.lastMessageAt = 0;
    this.framesReceived = 0;
    this.messageTimes = [];
    this.messageHz = 0;
    this._closedByUser = false;
    this._reconnectTimer = null;
    this._staleTimer = null;
    this._retryDelay = 500;
    this._staleFlag = false;
  }

  _setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    if (this.onStatus) this.onStatus(status);
  }

  connect() {
    this._closedByUser = false;
    this._open();
  }

  _open() {
    this._clearReconnect();
    this._setStatus('connecting');
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch (err) {
      this._emitError({ code: 'WS_CONNECTION_LOST', message: `无法创建 WebSocket: ${err?.message || err}` });
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this._retryDelay = 500;
      this._staleFlag = false;
      this.lastFrameAt = performance.now();
      this._setStatus('connected');
      this._startStaleWatch();
    };
    ws.onmessage = (evt) => {
      if (this.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      const now = performance.now();
      this.lastMessageAt = now;
      this.messageTimes.push(now);
      while (this.messageTimes.length && now - this.messageTimes[0] > 1000) this.messageTimes.shift();
      this.messageHz = this.messageTimes.length;
      if (msg.type === 'landmarks') {
        this.framesReceived += 1;
        this.lastFrameAt = now;
        if (this._staleFlag) {
          this._staleFlag = false;
          this._setStatus('connected');
        }
        if (this.onFrame) this.onFrame(msg, now);
      } else if (msg.type === 'health') {
        if (this.onHealth) this.onHealth(msg, now);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this._stopStaleWatch();
      if (this._closedByUser) {
        this._setStatus('disconnected');
        return;
      }
      this._setStatus('reconnecting');
      if (this.onError) {
        this.onError({ code: 'WS_CONNECTION_LOST', message: '关键点数据流已断开，正在自动重连', hint: '动作触发已暂停；若持续失败请重启视觉服务。' });
      }
      this._scheduleReconnect();
    };
    ws.onerror = () => {
      // onclose 会随后触发并负责重连
    };
  }

  _emitError(err) {
    if (this.onError) this.onError(err);
  }

  _scheduleReconnect() {
    if (!this.reconnect || this._closedByUser) return;
    this._clearReconnect();
    const delay = this._retryDelay;
    this._retryDelay = Math.min(3000, Math.round(this._retryDelay * 1.6));
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (!this._closedByUser) this._open();
    }, delay);
  }

  _clearReconnect() {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  _startStaleWatch() {
    this._stopStaleWatch();
    this._staleTimer = setInterval(() => {
      if (this._closedByUser) return;
      const now = performance.now();
      // 仅当此前收到过关键点帧（摄像头曾经在推流）时才判定为过期；未启动摄像头时保持 connected
      if (this.status === 'connected' && this.framesReceived > 0 && now - this.lastFrameAt > 2000) {
        this._staleFlag = true;
        this._setStatus('stale');
      }
    }, 500);
  }

  _stopStaleWatch() {
    if (this._staleTimer) {
      clearInterval(this._staleTimer);
      this._staleTimer = null;
    }
  }

  disconnect() {
    this._closedByUser = true;
    this._clearReconnect();
    this._stopStaleWatch();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    this._setStatus('disconnected');
  }
}
