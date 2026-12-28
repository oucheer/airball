# 网上视频姿态提取训练 & 实时骨骼 3D 联动验收台

本文档说明本次采集与训练的数据位置、许可边界、可视化验收台的启动方法，以及在干净 clone 下如何复现完整流程。

## 1. 数据与产物清单（已入库）

| 路径 | 内容 | 大小（约） |
| --- | --- | --- |
| `data/pose_landmarks_20261228_192338.jsonl.gz` | 本机摄像头第一轮姿态/手部关键点 JSONL（3,255 帧，无损 gzip 压缩） | 1.8 MB |
| `data/pose_landmarks_lowload_20261228_193434.jsonl.gz` | 低负载参数下第二轮本机姿态采集（3,410 帧，无损 gzip 压缩） | 2.4 MB |
| `data/pose_recorder.py` | 本机 WebSocket 关键点后台记录器（支持 `--stop-file` 优雅停止与状态落盘） | 8 KB |
| `data/lowload-config/` | 低负载采集配置副本（640×480、手部隔帧推理 interval=2、预览 6 FPS） | 20 KB |
| `data/web_videos/seq/*.json` | 33 个 Mixkit 公开篮球视频离线提取的 33 点骨骼序列（10 Hz，含 `t` / `frame_index` / 置信度代理） | 4.6 MB |
| `data/web_videos/candidates.json` | 候选视频清单，含 Mixkit CDN 直链与许可字段 | 68 KB |
| `data/web_videos/interval_verify/`、`sheets/`、`sheets_dense/` | 人工逐段审核用的骨架时间条与区间边界核验图 | ~17 MB |
| `data/web_action_dataset_v1/windows.jsonl` | 滑窗（12 帧 @10Hz = 1.2s）样本：标签、人物组、区间、104 维特征与归一化骨骼 | 3.1 MB |
| `data/web_action_dataset_v1/action_classifier.joblib` | 训练好的最佳基线模型（RandomForest） | 3.2 MB |
| `data/web_action_dataset_v1/manifest.json` | 训练/验证划分、数据增强、4 个模型指标、混淆矩阵、逐类指标与已知局限 | 13 KB |
| `data/web_pose_tools/` | 训练、可视化验收台服务、骨骼推流、视频下载复现脚本 | <100 KB |
| `desktop-client/web/src/main.js` | Airball 前端新增可选的 `?replay_ws=` 外部骨骼流接口（不影响默认行为，`npm test` 76/76 通过） | - |
| `docs/images/web-pose-training/` | 验收台与 3D 联动实测截图 | ~2 MB |

解压查看本机采集 JSONL：

```bash
gzip -dk data/pose_landmarks_20261228_192338.jsonl.gz
gzip -dk data/pose_landmarks_lowload_20261228_193434.jsonl.gz
```

## 2. 为什么没有把原始 MP4 传上 GitHub

`data/web_videos/raw/*.mp4`（33 个视频共约 137 MB）仅保留在本地，并已加入 `.gitignore`：

1. 素材适用 **Mixkit Stock Video Free License**，允许在项目里使用，但不允许把原始视频素材作为独立素材文件原样再分发到公开仓库。
2. 避免公开 Git 仓库无谓膨胀（单文件虽都小于 10 MB，但总体积大）。

训练本身只依赖已入库的 `seq/*.json`，**clone 后直接就能训练和跑 3D 骨骼联动**。如果还需要在验收台下方播放“原视频叠加骨骼与预测标签”，运行一键下载脚本即可按已记录的直链拉回视频：

```bash
python data/web_pose_tools/download_web_videos.py
```

## 3. 模型指标与已知局限（摘要）

在**演员完全隔离**的验证集上（最佳模型 RandomForest）：

- 验证总准确率 **96.25%**（77/80），macro-F1 **0.973**；严格不重叠窗口子集（n=23）macro-F1 **1.000**。
- 逐类召回：`dribble` 13/13、`shoot` 11/11（两个未见新演员 `2288` 5/5、`746` 6/6）、`distract` 30/30、`idle` 23/26。
- 局限：原型小样本（训练侧 `dribble` 主要来自单一演员 `2272`，故按演员留一 GroupKFold 仅 ~0.28）；网页视频有真实球、未镜像，与 Airball 空手镜像摄像头场景存在域差异。

## 4. 启动可视化训练与 3D 联动验收台

```bash
# 1. 启动验收台服务（默认 127.0.0.1:8772，启动后约 6~8 秒自动开始一轮约 30 秒训练）
.venv/Scripts/python.exe -u data/web_pose_tools/train_dashboard_server.py

# 2. 浏览器或 Edge 独立窗口打开
msedge --app=http://127.0.0.1:8772/#poseStageCard
```

页面包含：
- 训练实时日志、神经网络 MLP 40 轮 Loss / 验证 acc / macro-F1 曲线、4 模型对比、混淆矩阵（右上角“重新训练”可反复观看完整过程）。
- **实时骨骼 & Airball 前端动作姿态联动**：左栏 Airball 原生 3D 训练馆与 07 号球员跟随推流骨骼运动并由原生规则状态机驱动篮球物理，右栏 30 Hz 大骨骼画布 + 手腕轨迹 + 训练模型实时预测概率条。支持切换运球/投篮/对照预设、单独弹出 3D 大窗口，以及一键切换到**本机摄像头实时骨骼**（需视觉服务在 `127.0.0.1:8765` 运行）。

## 5. 复现训练脚本

```bash
# 仅用已入库的 seq/*.json 重新构建窗口并训练基线
python data/web_pose_tools/build_and_train.py
```

采集数据仅含人体/手部关键点坐标与推理指标，不含摄像头图像或音频。
