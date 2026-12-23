/** HTTP 请求封装：统一超时与错误载荷（error_code / message / recovery_hint）。 */
export class HttpError extends Error {
  constructor(status, payload) {
    const code = payload?.error_code || 'HTTP_ERROR';
    super(payload?.message || `${code} (HTTP ${status})`);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.payload = payload || {};
    this.recoveryHint = payload?.recovery_hint || '';
  }
}

export function offlineError(detail) {
  return {
    error_code: 'VISION_SERVICE_OFFLINE',
    message: detail || '无法连接视觉服务',
    recovery_hint: '请确认已运行 start_windows.bat，或查看 logs/vision-service.log。',
  };
}

export async function requestJSON(url, { method = 'GET', body, timeoutMs = 5000, fetchImpl = null } = {}) {
  const f = fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await f(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
    let payload = null;
    const text = await res.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!res.ok) {
      if (payload && payload.error_code) {
        throw new HttpError(res.status, payload);
      }
      throw new HttpError(res.status, {
        error_code: 'HTTP_ERROR',
        message: `请求失败 (HTTP ${res.status})`,
        recovery_hint: '',
      });
    }
    return payload;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err?.name === 'AbortError') {
      throw new HttpError(0, { error_code: 'REQUEST_TIMEOUT', message: '请求超时', recovery_hint: '请检查服务是否运行。' });
    }
    throw new HttpError(0, offlineError(err?.message));
  } finally {
    clearTimeout(timer);
  }
}

export function describeError(err) {
  if (err instanceof HttpError) {
    return { code: err.code, message: err.message, hint: err.recoveryHint || err.payload?.recovery_hint || '' };
  }
  return { code: 'ERROR', message: err?.message || String(err), hint: '' };
}
