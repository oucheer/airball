# 环境自检：优先使用 .venv，未创建时使用系统 Python 运行 scripts/check_environment.py
$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
$Py = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $Py)) {
  $Py = "python"
  Write-Host "[check_environment] .venv 不存在，使用系统 Python：$Py"
}
& $Py (Join-Path $Root "scripts\check_environment.py")
exit $LASTEXITCODE
