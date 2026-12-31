# Airball 2.0 · Motion-Controlled Basketball Gym

[简体中文](README.md) · **English**

Stand in front of an ordinary webcam and dribble or shoot with bare hands. Airball tracks your upper-body motion on-device, drives a third-person player, and plays out holding, bouncing, and shooting inside a 3D gym. No real basketball, controllers, or headset required — and **without a camera you can still try the full training flow using simulated data**.

![Live screenshot of a simulated jump shot: picture-in-picture shows the motion skeleton, the player releases the ball, and the scoreboard and right-side stats update together](docs/screenshots/airball-gym-shot.png)

[Quick Start](#quick-start) · [Training with a Camera](#training-with-a-camera) · [Scene and Controls](#scene-and-controls) · [Troubleshooting](#troubleshooting) · [Development and Testing](#development-and-testing)

## Quick Start

You need Windows 10/11 x64, Python 3.13 x64, and Microsoft Edge or Chrome with WebGL 2 support. Node.js is not required for normal use. The first install downloads Python dependencies online; once models, frontend libraries, and gym assets are in place, everything runs offline.

In PowerShell:

```powershell
git clone https://github.com/oucheer/airball.git
cd airball
powershell -ExecutionPolicy Bypass -File .\scripts\bootstrap_windows.ps1
```

The installer creates the `.venv`, installs pinned dependencies, verifies the MediaPipe models, and runs a self-check. For an existing checkout, just run the last line from the repo root.

> **Port notice:** The start and stop scripts terminate processes that occupy local ports `8765`, `8770`, and `9222`. If other apps use these ports, check first, or start the services individually as described under [Manual Startup](#manual-startup).

Double-click [start_windows.bat](start_windows.bat) and wait for the gym window. You can also open the [local gym](http://127.0.0.1:8770/) in a browser. When done, double-click [stop_windows.bat](stop_windows.bat) to stop both services.

### Try It Without a Camera

1. Enable **Simulated data** under "Motion capture" on the left. If a camera is already running, stop it first.
2. Keep the default "Spot shooting" mode and click **Start training**. First use calibrates automatically, followed by a 3-second countdown.
3. Watch the player dribble twice, then shoot. The right panel shows valid dribbles, makes, and accuracy, and the wall scoreboard updates in sync. Switch to "Dribbling" to loop dribble practice only.
4. Click **End training** to see the stats. Simulated sessions are marked as such and never overwrite a real calibration profile.

Simulated mode feeds hand and body keypoints through the same action recognition, basketball physics, and scoring logic as camera training — no outcome is predetermined.

## Training with a Camera

1. **Pick a device.** End the simulated session and turn off "Simulated data". In "Settings & diagnostics" (top right), choose the camera, resolution, and dominant hand, then click "Start camera" on the left.
2. **Calibrate your stance.** Keep shoulders, hips, elbows, and hands fully in frame. Click "Stance calibration", stand naturally for about 1.5 seconds, then raise the selected hand for about 0.6 seconds as prompted. Recalibrate after changing your position, device, or dominant hand.
3. **Choose a mode.** Use the top dropdown or the training buttons at the bottom. After clicking "Start training", wait for the countdown before moving.
4. **Review results.** You can pause, resume, or reset the ball mid-session. "Training summary" opens when you finish; the summary is only written to `data/training_summaries.jsonl` after you click "Save this summary".

| Mode | How to practice |
| --- | --- |
| Spot shooting | You may dribble first, then bring the ball near your body's midline, lift your arm, extend the elbow, and release. Watch the ball path, rim/board contacts, makes, or miss feedback. |
| Dribbling | Push down quickly with your dominant hand, move the hand back into the catch zone, and wait for the ball to bounce back. |
| Motion monitor | Select at the top to watch the skeleton, hand anchor, and tracking quality without starting a scored session. |

**Privacy:** Services listen on `127.0.0.1` by default. Camera capture, model inference, and keypoint transport all stay on this machine; no video is recorded or uploaded. Saved training summaries contain no video.

## Scene and Controls

- **Picture-in-picture:** Drag the "Motion capture" title bar to move, drag the bottom-right corner to resize, and click the arrow to collapse. The window enlarges automatically during calibration; "Reset picture-in-picture" is available in "Settings & diagnostics".
- **Camera:** Click "Skip" or press `Esc` during the intro pan. By default the camera follows the ball on release and returns behind the player after a make; enable "Gym & camera → Fixed camera" to keep the view unchanged.
- **Quality:** High, medium, and low presets cap internal 16:9 rendering at 1440p, 1080p, and 720p. In a 4K window, high renders at most 2560×1440; "Auto reduce resolution" lowers the load when FPS drops.
- **Diagnostics:** Expand "Settings & diagnostics → Live diagnostics" to see tracking confidence, inference time, keypoint rate, render FPS, action latency P95, and 3D release metrics (wrist height / elbow angle). Flight trails and the 3D hand anchor can be toggled in settings.

## Troubleshooting

| Symptom | Steps to try |
| --- | --- |
| Blank gym or WebGL init failure | Check browser hardware acceleration and GPU drivers; open the local service URL in Edge or Chrome instead of double-clicking `index.html`. |
| Camera won't start | Turn off simulated data, confirm Windows allows desktop apps to use the camera, quit meeting or camera apps that hold the device, then check device selection. |
| Calibration fails or tracking drops often | Improve front lighting and step back so shoulders, hips, and hands fit in frame. Make sure you raise the selected dominant hand, hold still, and recalibrate. |
| Action lag or stutter | Check live diagnostics. Lower quality if render FPS is low; try 640×480 capture or a lower preview rate if the keypoint rate is low. |
| Vision service not connected | Check the [service health endpoint](http://127.0.0.1:8765/health) and `logs/vision-service.log`. Training pauses while the keypoint stream is down and resumes after reconnect. |
| Model loading failed | Run `.\.venv\Scripts\python.exe .\scripts\check_models.py` from the repo root, fix per the [model notes](vision-service/models/MODELS.md), or rerun the installer. |

## Development and Testing

### Manual Startup

Open two PowerShell terminals at the repo root and run the commands below. This suits browser debugging and skips the one-click scripts' process cleanup.

```powershell
# Terminal 1: vision service
.\.venv\Scripts\python.exe .\vision-service\run.py
```

```powershell
# Terminal 2: client static server and training-summary API
.\.venv\Scripts\python.exe .\desktop-client\main.py --server-only --port 8770
```

Open the URL printed by the second terminal. The client searches for a free port starting at `8770`; the vision service uses `8765` by default. Press `Ctrl+C` in each terminal to stop.

### Code and Configuration

| Module | Responsibility |
| --- | --- |
| [Vision service](vision-service/app/) | OpenCV capture, MediaPipe pose and hand inference (including metric-scale 3D world coordinates), One Euro smoothing, HTTP preview, and the WebSocket keypoint stream `/v1/landmarks`. |
| [Interaction engine](desktop-client/web/src/core/engine.js) | Chains calibration, coordinate mapping, the action state machine, tracking recovery, training timing, and shot-form scoring. |
| [3D gym](desktop-client/web/src/interaction/) | Three.js gym, floor reflections, lighting, the realistic player (GLB skinned mesh + 17-bone IK retargeting + blended CMU mocap clips), camera, basketball, and dynamic net. |
| [Basketball physics](desktop-client/web/src/basketball/) | cannon-es flight, bounces, and collisions. A make is confirmed when the ball center passes down through the hoop and keeps falling; camera and net effects never alter the call. |
| [Training and UI](desktop-client/web/src/ui/) | Picture-in-picture, skeleton overlay, training controls, stats, diagnostics, shot quality, and summaries. See also the [simulated keypoint source](desktop-client/web/src/sim/simulatedSource.js). |

On startup the services read [vision.yaml](config/vision.yaml), [motion.yaml](config/motion.yaml), [mapping.yaml](config/mapping.yaml), and [basketball.yaml](config/basketball.yaml), serving them via `GET /v1/config`. UI settings live in the browser's `localStorage`. After editing YAML, restart the services and refresh the client — especially for initialization parameters such as ball radius, mass, and hoop colliders.

### Running Tests

Run these from the repo root. Frontend tests use Node.js 22 and npm; browser tests require Microsoft Edge.

```powershell
# Vision service unit and API tests
.\.venv\Scripts\python.exe -m pytest vision-service/tests -q

# Client logic, physics, scoring, player IK, motion clips, collision effects, camera
npm --prefix desktop-client ci
npm --prefix desktop-client test

# Start both services first; client URL is http://127.0.0.1:8770/
npm --prefix desktop-client run e2e:gym
```

The [gym end-to-end test](desktop-client/tests/e2e/gym.mjs) uses simulated data, never opens a camera, and intercepts summary-save requests so no real training records are written. It checks 1080p, 1440p, 4K, and narrow-screen rendering, picture-in-picture interactions, calibration, back-to-back shots, pause/resume, left-hand dribbling, and the summary modal. Screenshots land in `desktop-client/dist/`.

### Current Scope

Airball 2.0 is the first playable stage of the gym.

- **Realistic player model.** Player #07 is a built-in realistic athlete (`desktop-client/web/assets/athlete/athlete.glb`, ~1.9 MB) generated offline with Blender + MPFB 2 / MakeHuman CC0 assets: 1.95 m tall, with skin, hair, sneakers, and uniform textures. A procedural placeholder body stands in until the model loads, then swaps in automatically and frees the placeholder textures.
- **17-bone IK rig.** Pelvis–spine–chest–neck–head, both arms, and both legs: the torso sways with crouch/jump and shoulder-hip keypoints, legs squat with ground-locked IK, arms are retargeted from keypoints with palms facing the ball and a wrist snap on release, and the head tracks the ball. The player's materials sample a lightweight gym environment map for eye and shoe reflections.
- **CMU mocap basketball motion.** The jump shot (crouch–jump–release–land) and dribble clips come from real human captures of CMU Subject 6, retargeted offline onto the 17-bone rig and blended with IK at runtime: hips rise and the feet leave the floor on the jump, and landing locks the feet to prevent sliding (source and license under [Assets and Licenses](#assets-and-licenses)).
- **3D keypoints and shot scoring.** The vision service also emits MediaPipe metric 3D world coordinates `pose_world_landmarks` plus 3D features such as elbow angle, arm extension, and wrist height; every shot gets a 0–100 form score with coaching tips, written into the training summary (see the [training and 3D docs](docs/web-pose-training.md)).
- **Known limits.** Single-camera depth is a virtual estimate, not a real distance or release speed; the shot-form score is feedback only and never affects scoring calls.

**Stable 60 FPS is the goal.** The new gym has passed simulated training and multi-resolution browser checks; real-camera end-to-end runs, long-session frame rates, and end-to-end latency still need field testing. The [legacy acceptance report](docs/ACCEPTANCE_REPORT.md) and [legacy limitations](docs/KNOWN_LIMITATIONS.md) describe the earlier workbench and must not be read as current gym performance results.

## Assets and Licenses

The gym, basketball, procedural placeholder player, and their textures are generated by local code. Player #07's realistic model and textures are produced offline by the build script [scripts/mpfb/build_athlete.py](scripts/mpfb/build_athlete.py); the body mesh, skin, hair, eyes, and shoes come from the MakeHuman community asset packs (CC0), built with MPFB 2.0.18 (GPLv3, not distributed with this repo). Third-party assets shipped with the repo: [Three.js](desktop-client/web/vendor/THREE_LICENSE.txt), [cannon-es](desktop-client/web/vendor/CANNON_ES_LICENSE.txt), [Lucide icons](desktop-client/web/vendor/lucide/LICENSE), and [MediaPipe model provenance](vision-service/models/MODELS.md). The shot/dribble motion clips are retargeted from the CMU Graphics Lab Motion Capture Database (Subject 6, via `Shriinivas/cmubvh`; the data is free for research and commercial products but may not be resold; funded by NSF EIA-0196217).
