/** 2D 预览叠加层：校准有效范围、中线、优势手锚点；模拟模式下绘制骨架与手部关键点。 */

export const POSE_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10],
  [11, 12], [11, 23], [12, 24], [23, 24],
  [11, 13], [13, 15], [12, 14], [14, 16],
  [15, 17], [15, 19], [15, 21], [17, 19],
  [16, 18], [16, 20], [16, 22], [18, 20],
  [23, 25], [25, 27], [27, 29], [29, 31], [27, 31],
  [24, 26], [26, 28], [28, 30], [30, 32], [28, 32],
];

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export function computeContainRect(canvasW, canvasH, imageAspect) {
  if (!imageAspect || imageAspect <= 0) return { x: 0, y: 0, w: canvasW, h: canvasH };
  const canvasAspect = canvasW / Math.max(1, canvasH);
  if (imageAspect > canvasAspect) {
    const w = canvasW;
    const h = w / imageAspect;
    return { x: 0, y: (canvasH - h) / 2, w, h };
  }
  const h = canvasH;
  const w = h * imageAspect;
  return { x: (canvasW - w) / 2, y: 0, w, h };
}

export function drawOverlay(canvas, { frame = null, profile = null, dominantHand = 'Right', simMode = false, showAnchor = true, showGuide = true } = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w <= 0 || h <= 0) return;
  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const aspect = frame?.image?.width && frame?.image?.height ? frame.image.width / frame.image.height : 16 / 9;
  const rect = simMode ? { x: 0, y: 0, w, h } : computeContainRect(w, h, aspect);
  const px = (nx) => rect.x + nx * rect.w;
  const py = (ny) => rect.y + ny * rect.h;

  if (simMode) {
    // 模拟模式背景（无真实摄像头画面）
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0c1a2d');
    g.addColorStop(1, '#060c16');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(56, 214, 196, 0.07)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
      ctx.stroke();
    }
  }

  if (!frame) return;

  // 校准有效范围与中线（瞄准参考）
  if (profile && showGuide) {
    const x0 = px(profile.center_x - profile.half_width);
    const x1 = px(profile.center_x + profile.half_width);
    const y0 = py(profile.center_y - profile.half_height);
    const y1 = py(profile.center_y + profile.half_height);
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 138, 61, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 5]);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255, 176, 102, 0.9)';
    ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText('有效活动范围', x0 + 6, Math.max(14, y0 - 6));

    // 身体中线（投篮时手部靠近此线更易命中）
    ctx.strokeStyle = 'rgba(56, 214, 196, 0.55)';
    ctx.setLineDash([3, 7]);
    ctx.beginPath();
    ctx.moveTo(px(profile.center_x), rect.y + 10);
    ctx.lineTo(px(profile.center_x), rect.y + rect.h - 10);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(125, 232, 220, 0.85)';
    ctx.font = '600 10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText('瞄准中线', px(profile.center_x) + 6, rect.y + rect.h - 16);
    ctx.restore();
  }

  // 模拟模式：绘制骨架与手部关键点
  if (simMode) {
    const pose = frame.pose_landmarks || [];
    if (pose.length >= 33) {
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(245, 190, 80, 0.92)';
      for (const [a, b] of POSE_CONNECTIONS) {
        const pa = pose[a];
        const pb = pose[b];
        if (!pa || !pb || (pa.visibility ?? 0) < 0.25 || (pb.visibility ?? 0) < 0.25) continue;
        ctx.beginPath();
        ctx.moveTo(px(pa.x), py(pa.y));
        ctx.lineTo(px(pb.x), py(pb.y));
        ctx.stroke();
      }
      for (const p of pose) {
        if ((p.visibility ?? 0) < 0.25) continue;
        ctx.fillStyle = '#fff5eb';
        ctx.beginPath();
        ctx.arc(px(p.x), py(p.y), 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    for (const hand of frame.hands || []) {
      const color = hand.handedness === 'Left' ? '#7ce07c' : '#6fb1ff';
      ctx.save();
      ctx.strokeStyle = 'rgba(212, 214, 56, 0.92)';
      ctx.lineWidth = 1.6;
      for (const [a, b] of HAND_CONNECTIONS) {
        const pa = hand.landmarks?.[a];
        const pb = hand.landmarks?.[b];
        if (!pa || !pb) continue;
        ctx.beginPath();
        ctx.moveTo(px(pa.x), py(pa.y));
        ctx.lineTo(px(pb.x), py(pb.y));
        ctx.stroke();
      }
      for (const p of hand.landmarks || []) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px(p.x), py(p.y), 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (hand.palm_center) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px(hand.palm_center.x), py(hand.palm_center.y), 10, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.save();
    ctx.fillStyle = 'rgba(233, 239, 249, 0.65)';
    ctx.font = '11px "Cascadia Code", Consolas, monospace';
    ctx.fillText(`SIMULATED FRAME #${frame.frame_id}`, 12, h - 12);
    ctx.restore();
  }

  // 优势手锚点
  if (showAnchor) {
    const hf = frame.features?.hands?.[dominantHand];
    if (hf?.anchor) {
      const ax = px(hf.anchor.x);
      const ay = py(hf.anchor.y);
      const color = hf.source === 'hand' ? '#38d6c4' : '#fbbf24';
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ax, ay, 13, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ax - 20, ay);
      ctx.lineTo(ax + 20, ay);
      ctx.moveTo(ax, ay - 20);
      ctx.lineTo(ax, ay + 20);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.font = '600 11px "Cascadia Code", Consolas, monospace';
      const tag = `${dominantHand === 'Left' ? 'L' : 'R'} ${hf.source === 'hand' ? 'ANCHOR' : 'WRIST FALLBACK'}`;
      ctx.fillText(tag, Math.min(ax + 18, w - 110), Math.max(16, ay - 14));
      ctx.restore();
    }
  }
}
