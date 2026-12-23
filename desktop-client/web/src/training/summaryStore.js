/** 训练摘要本地保存：优先桌面客户端本地服务 /api/summaries，失败时回退 localStorage。 */
const LOCAL_KEY = 'aab.summaries.v1';

export async function saveSummary(summary, fetchImpl = null) {
  const f = fetchImpl || fetch;
  try {
    const res = await f('/api/summaries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(summary),
    });
    if (res.ok) {
      const payload = await res.json();
      return { saved: true, storage: 'local_server', summary: payload.summary || summary };
    }
  } catch {
    /* 回退到 localStorage */
  }
  try {
    const list = readLocal();
    list.unshift(summary);
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, 100)));
    return { saved: true, storage: 'localStorage', summary };
  } catch {
    return { saved: false, storage: 'none', summary };
  }
}

export async function listSummaries(fetchImpl = null) {
  const f = fetchImpl || fetch;
  try {
    const res = await f('/api/summaries', { cache: 'no-store' });
    if (res.ok) {
      const payload = await res.json();
      return { storage: 'local_server', items: Array.isArray(payload.summaries) ? payload.summaries : [] };
    }
  } catch {
    /* 回退 */
  }
  return { storage: 'localStorage', items: readLocal() };
}

function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
