# Windows 一键环境安装：创建 .venv → 安装锁定依赖 → 校验/下载 MediaPipe 模型 → 环境自检
# 用法（仓库根目录）：powershell -ExecutionPolicy Bypass -File scripts\bootstrap_windows.ps1
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Py = $null
foreach ($candidate in @("python", "py")) {
  if (Get-Command $candidate -ErrorAction SilentlyContinue) { $Py = $candidate; break }
}
if (-not $Py) {
  Write-Host "[bootstrap] 未找到 Python。请安装 Python 3.13 x64（勾选 Add python.exe to PATH）后重试。"
  exit 1
}
$argsList = @((Join-Path $Root "scripts\bootstrap_windows.py"))
if ($Py -eq "py") { $argsList = @("-3.13") + $argsList }
& $Py @argsList
exit $LASTEXITCODE
