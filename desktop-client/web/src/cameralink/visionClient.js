/** 视觉服务 HTTP 客户端（健康、设备、摄像头控制、配置、预览地址）。 */
import { requestJSON } from '../core/http.js';

export class VisionClient {
  constructor(baseUrl = 'http://127.0.0.1:8765') {
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
  }

  setBaseUrl(url) {
    this.baseUrl = String(url).replace(/\/$/, '');
  }

  health() {
    return requestJSON(`${this.baseUrl}/health`, { timeoutMs: 2000 });
  }

  cameras() {
    return requestJSON(`${this.baseUrl}/v1/cameras`, { timeoutMs: 8000 });
  }

  startCamera(params = {}) {
    return requestJSON(`${this.baseUrl}/v1/camera/start`, { method: 'POST', body: params, timeoutMs: 12000 });
  }

  stopCamera() {
    return requestJSON(`${this.baseUrl}/v1/camera/stop`, { method: 'POST', body: {}, timeoutMs: 6000 });
  }

  config() {
    return requestJSON(`${this.baseUrl}/v1/config`, { timeoutMs: 3000 });
  }

  previewUrl(seq = 0) {
    return `${this.baseUrl}/v1/preview.jpg?seq=${seq}`;
  }
}
