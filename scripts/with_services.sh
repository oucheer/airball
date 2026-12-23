#!/usr/bin/env bash
# 开发/测试辅助：在单次命令生命周期内启动视觉服务 + 客户端本地服务，执行给定命令后清理进程。
# 用法：scripts/with_services.sh <command...>
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$ROOT/.venv/Scripts/python.exe"
VISION_PORT=8765
CLIENT_PORT=8770

cleanup() {
  for port in "$VISION_PORT" "$CLIENT_PORT"; do
    pid=$(netstat -ano 2>/dev/null | grep "127.0.0.1:$port" | grep LISTENING | awk '{print $NF}' | head -1 || true)
    if [ -n "${pid:-}" ]; then taskkill //PID "$pid" //F >/dev/null 2>&1 || true; fi
  done
}
trap cleanup EXIT

if ! netstat -ano 2>/dev/null | grep -q "127.0.0.1:$VISION_PORT.*LISTENING"; then
  (cd "$ROOT/vision-service" && "$PY" run.py > "$ROOT/logs/e2e_vision.log" 2>&1) &
fi
if ! netstat -ano 2>/dev/null | grep -q "127.0.0.1:$CLIENT_PORT.*LISTENING"; then
  "$PY" "$ROOT/desktop-client/main.py" --server-only --port "$CLIENT_PORT" > "$ROOT/logs/e2e_client.log" 2>&1 &
fi

ready=0
for _ in $(seq 1 60); do
  if curl -s -m 1 -o /dev/null "http://127.0.0.1:$VISION_PORT/health" && curl -s -m 1 -o /dev/null "http://127.0.0.1:$CLIENT_PORT/api/health"; then
    ready=1
    break
  fi
  sleep 0.5
done
if [ "$ready" != "1" ]; then
  echo "[with_services] services did not become ready" >&2
  tail -20 "$ROOT/logs/e2e_vision.log" 2>/dev/null || true
  exit 1
fi
# 等待模型加载完成
for _ in $(seq 1 40); do
  if curl -s -m 1 "http://127.0.0.1:$VISION_PORT/health" | grep -q '"pose_loaded":true'; then break; fi
  sleep 0.25
done

"$@"
status=$?
exit $status
