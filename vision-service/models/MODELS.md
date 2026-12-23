# MediaPipe 模型文件说明（离线放置 + 校验）

本目录包含视觉服务运行所需的 MediaPipe Tasks Vision 模型文件。**运行时不会联网下载**；如果文件缺失，`/health` 的 `models.error` 会返回 `MODEL_LOAD_FAILED`，界面显示明确错误与恢复提示。

## 文件清单

| 文件 | 大小 | 用途 | SHA-256 |
|---|---|---|---|
| `pose_landmarker_lite.task` | 5,777,746 B | 默认 Pose 模型（lite，实测更快） | `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a` |
| `pose_landmarker_full.task` | 9,398,198 B | 可选 Pose 模型（full，更重） | `4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad` |
| `hand_landmarker.task` | 7,819,105 B | Hand Landmarker（左右手 21 点） | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |

机器可读校验信息见 `checksums.json`。

## 来源与许可

- 来源：Google MediaPipe Models（`https://storage.googleapis.com/mediapipe-models/`），属于 MediaPipe 项目（Apache License 2.0）发布的预训练模型。
- 下载 URL 见 `checksums.json` 中每个模型的 `url` 字段（`float16/latest`）。
- 本项目未修改模型文件，仅离线放置并按 SHA-256 校验。

## 获取方式（仅首次部署或模型损坏时需要）

```powershell
# 在仓库根目录执行；下载后校验 SHA-256 是否与 checksums.json 一致
$base = "https://storage.googleapis.com/mediapipe-models"
Invoke-WebRequest "$base/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task" -OutFile "vision-service/models/pose_landmarker_lite.task"
Invoke-WebRequest "$base/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task" -OutFile "vision-service/models/pose_landmarker_full.task"
Invoke-WebRequest "$base/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task" -OutFile "vision-service/models/hand_landmarker.task"
Get-FileHash vision-service/models/*.task -Algorithm SHA256
```

## 离线校验

```powershell
.venv\Scripts\python.exe scripts\check_models.py
```

`scripts/check_models.py` 会比对 `checksums.json` 中的 SHA-256 与文件大小，输出每个模型是否通过。

## 切换 Pose 模型

编辑 `config/vision.yaml`：

```yaml
models:
  pose_variant: lite   # lite（默认）| full
```

修改后需重启视觉服务。在目标机器上实测：lite + hand 并行推理约 30–50 ms/帧；full + hand 约 60–90 ms/帧。
