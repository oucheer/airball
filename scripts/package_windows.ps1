# 打包可分发目录与 zip（dist/AI-Air-Basketball/ 与 dist/AI-Air-Basketball-1.0.0.zip）
# 用法：powershell -ExecutionPolicy Bypass -File scripts\package_windows.ps1
$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
$Py = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $Py)) { $Py = "python" }
& $Py (Join-Path $Root "scripts\package_windows.py")
exit $LASTEXITCODE
