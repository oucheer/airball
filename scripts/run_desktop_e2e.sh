#!/usr/bin/env bash
# 真实桌面窗口 E2E：启动视觉服务 + 桌面客户端（Edge 应用窗口，开启远程调试）→ 聚焦窗口 → 运行 e2e_desktop.mjs → 清理
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$ROOT/.venv/Scripts/python.exe"
PORT="${AAB_CDP_PORT:-9222}"

KEEP_PID=""
APP_PID=""
cleanup() {
  if [ -n "${KEEP_PID:-}" ]; then kill "$KEEP_PID" >/dev/null 2>&1 || true; fi
  "$PY" "$ROOT/scripts/app_window.py" close-all >/dev/null 2>&1 || true
  if [ -n "${APP_PID:-}" ]; then taskkill //PID "$APP_PID" //F //T >/dev/null 2>&1 || true; fi
  # 结束 CDP 监听进程（Edge 应用窗口）的整棵进程树，避免残留浏览器进程拖慢后续测试
  cdp_pid=$(netstat -ano 2>/dev/null | grep "127.0.0.1:$PORT" | grep LISTENING | awk '{print $NF}' | head -1 || true)
  if [ -n "${cdp_pid:-}" ]; then taskkill //PID "$cdp_pid" //F //T >/dev/null 2>&1 || true; fi
  for port in 8765 8770 "$PORT"; do
    pid=$(netstat -ano 2>/dev/null | grep "127.0.0.1:$port" | grep LISTENING | awk '{print $NF}' | head -1 || true)
    if [ -n "${pid:-}" ]; then taskkill //PID "$pid" //F //T >/dev/null 2>&1 || true; fi
  done
}
trap cleanup EXIT

"$PY" "$ROOT/scripts/app_window.py" close-all >/dev/null 2>&1 || true
sleep 1

(cd "$ROOT/vision-service" && "$PY" run.py > "$ROOT/logs/e2e_vision.log" 2>&1) &
for _ in $(seq 1 60); do
  if curl -s -m 1 "http://127.0.0.1:8765/health" | grep -q '"pose_loaded":true'; then break; fi
  sleep 0.4
done

AAB_REMOTE_DEBUG_PORT="$PORT" "$PY" -u "$ROOT/desktop-client/main.py" > "$ROOT/logs/e2e_desktop_app.log" 2>&1 &
APP_PID=$!
for _ in $(seq 1 60); do
  if curl -s -m 1 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then break; fi
  sleep 0.4
done
sleep 3
"$PY" "$ROOT/scripts/app_window.py" focus || true
sleep 2

# 持续置顶，防止自动化过程中被其他窗口遮挡导致渲染节流
"$PY" "$ROOT/scripts/app_window.py" keep-top 300 >/dev/null 2>&1 &
KEEP_PID=$!
cd "$ROOT" && AAB_CDP_URL="http://127.0.0.1:$PORT" node desktop-client/tests/e2e/e2e_desktop.mjs "$@"
status=$?
exit $status
