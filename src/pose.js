// 3D-to-2D articulated character mannequin & proportion guide (inspired by pixelfx's 3D skeleton rig).
// Projects fixed-length 3D bones with 2-bone analytic IK onto 2D canvas coordinates for consistent character drawing.

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const POSE_PRESETS = ['stand', 'walk', 'run', 'jump', 'sit', 'wave', 'action_slash', 'cast_spell', 'bow', 'dance', 'off'];
export const PROPORTIONS = ['realistic', 'anime', 'chibi'];

const PROPORTION_SPECS = {
  realistic: {
    pelvisY: 0.51, torsoH: 0.28, neckH: 0.055, headRx: 0.058, headRy: 0.072,
    shoulderW: 0.115, hipW: 0.068, upperArm: 0.165, forearm: 0.155, thigh: 0.26, shin: 0.25,
    limbScale: 1.0,
  },
  anime: {
    pelvisY: 0.52, torsoH: 0.26, neckH: 0.055, headRx: 0.068, headRy: 0.080,
    shoulderW: 0.098, hipW: 0.062, upperArm: 0.16, forearm: 0.15, thigh: 0.265, shin: 0.255,
    limbScale: 0.88,
  },
  chibi: {
    pelvisY: 0.31, torsoH: 0.22, neckH: 0.035, headRx: 0.155, headRy: 0.165,
    shoulderW: 0.095, hipW: 0.068, upperArm: 0.115, forearm: 0.105, thigh: 0.155, shin: 0.15,
    limbScale: 1.15,
  },
};

// Local 3D body-space presets (x = character's left, y = up from feet, z = forward out of chest).
// Hand/foot offsets are relative to neutral standing height (1.0).
const PRESET_DATA = {
  stand: {
    yaw: 18, lean: 0, crouch: 0, headYaw: -8, headTilt: 0,
    lHand: [0.16, 0.46, 0.03], rHand: [-0.16, 0.46, 0.03],
    lFoot: [0.08, 0.0, 0.02], rFoot: [-0.08, 0.0, -0.02],
  },
  walk: {
    yaw: 35, lean: 6, crouch: 0.05, headYaw: -10, headTilt: 0,
    lHand: [0.15, 0.48, -0.14], rHand: [-0.15, 0.52, 0.18],
    lFoot: [0.07, 0.03, 0.20], rFoot: [-0.07, 0.0, -0.18],
  },
  run: {
    yaw: 48, lean: 20, crouch: 0.14, headYaw: -12, headTilt: 4,
    lHand: [0.14, 0.58, -0.20], rHand: [-0.14, 0.62, 0.24],
    lFoot: [0.07, 0.14, 0.28], rFoot: [-0.07, 0.16, -0.26],
  },
  jump: {
    yaw: 24, lean: -6, crouch: 0.0, lift: 0.14, headYaw: -8, headTilt: -8,
    lHand: [0.28, 0.92, 0.10], rHand: [-0.26, 0.86, -0.06],
    lFoot: [0.10, 0.22, 0.16], rFoot: [-0.10, 0.12, -0.14],
  },
  sit: {
    yaw: 28, lean: -4, crouch: 0.42, headYaw: -12, headTilt: 4,
    lHand: [0.16, 0.44, 0.16], rHand: [-0.14, 0.40, 0.18],
    lFoot: [0.08, 0.04, 0.28], rFoot: [-0.08, 0.04, 0.22],
  },
  wave: {
    yaw: 12, lean: -3, crouch: 0, headYaw: 0, headTilt: 8,
    lHand: [0.15, 0.46, 0.02], rHand: [-0.26, 0.90, 0.08],
    lFoot: [0.09, 0.0, 0.02], rFoot: [-0.08, 0.0, -0.02],
  },
  action_slash: {
    yaw: 55, lean: 18, crouch: 0.22, headYaw: -20, headTilt: 5,
    lHand: [0.18, 0.52, -0.16], rHand: [-0.22, 0.66, 0.30],
    lFoot: [0.10, 0.0, 0.28], rFoot: [-0.12, 0.0, -0.24],
  },
  cast_spell: {
    yaw: 22, lean: -8, crouch: 0.08, headYaw: -10, headTilt: -6,
    lHand: [0.26, 0.72, 0.20], rHand: [-0.24, 0.76, 0.22],
    lFoot: [0.11, 0.0, 0.10], rFoot: [-0.11, 0.0, -0.08],
  },
  bow: {
    yaw: 30, lean: 34, crouch: 0.08, headYaw: 0, headTilt: 18,
    lHand: [0.12, 0.36, 0.12], rHand: [-0.12, 0.36, 0.12],
    lFoot: [0.07, 0.0, 0.0], rFoot: [-0.07, 0.0, 0.0],
  },
  dance: {
    yaw: -22, lean: -8, crouch: 0.06, headYaw: 14, headTilt: -10,
    lHand: [0.30, 0.86, 0.08], rHand: [-0.24, 0.56, 0.16],
    lFoot: [0.14, 0.06, 0.10], rFoot: [-0.06, 0.0, -0.04],
  },
};

const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vMul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vLen = (a) => Math.hypot(a[0], a[1], a[2]);
const vNorm = (a) => { const l = vLen(a); return l > 1e-6 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0]; };
const vCross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function rotY(p, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
}
function rotX(p, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
}
function rotZ(p, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
}

/** Analytic 2-bone 3D IK solver keeping fixed limb lengths l1, l2 with natural bend toward poleDir. */
function solveIK2(root, target, l1, l2, poleDir) {
  const diff = vSub(target, root);
  const rawDist = vLen(diff);
  const maxReach = Math.max(1e-4, l1 + l2 - 1e-4);
  const minReach = Math.abs(l1 - l2) + 1e-4;
  const d = clamp(rawDist, minReach, maxReach);
  const dir = rawDist > 1e-6 ? vMul(diff, 1 / rawDist) : [0, -1, 0];
  const end = vAdd(root, vMul(dir, d));

  // Orthogonalize pole vector against limb axis dir.
  const proj = vDot(poleDir, dir);
  let bend = vSub(poleDir, vMul(dir, proj));
  if (vLen(bend) < 1e-4) {
    bend = vCross(dir, [1, 0, 0]);
    if (vLen(bend) < 1e-4) bend = vCross(dir, [0, 0, 1]);
  }
  bend = vNorm(bend);

  const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const joint = vAdd(root, vAdd(vMul(dir, l1 * cosA), vMul(bend, l1 * sinA)));
  return { joint, end };
}

/**
 * Compute full 3D skeleton and projected 2D canvas coordinates for a character pose guide.
 */
export function buildPoseGuide(opts = {}, canvasW = 512, canvasH = 512) {
  const preset = opts.preset || 'stand';
  if (preset === 'off') return null;
  if (!PRESET_DATA[preset]) {
    throw new Error(`Unknown pose preset "${preset}". Choose one of: ${POSE_PRESETS.join(', ')}`);
  }
  const proportion = opts.proportion || 'anime';
  if (!PROPORTION_SPECS[proportion]) {
    throw new Error(`Unknown proportion "${proportion}". Choose one of: ${PROPORTIONS.join(', ')}`);
  }

  const spec = PROPORTION_SPECS[proportion];
  const base = PRESET_DATA[preset];
  const anchorX = opts.x != null ? +opts.x : canvasW / 2;
  const anchorY = opts.y != null ? +opts.y : canvasH * 0.88;
  const height = Math.max(32, +(opts.height ?? canvasH * 0.72));
  const flip = opts.flip ? -1 : 1;
  const yaw = ((opts.yaw != null ? +opts.yaw : base.yaw) * flip) * DEG;
  const lean = (opts.lean != null ? +opts.lean : base.lean) * DEG;
  const crouch = clamp(opts.crouch != null ? +opts.crouch : base.crouch, 0, 0.75);
  const lift = opts.lift != null ? +opts.lift : (base.lift || 0);
  const headYaw = ((opts.headYaw != null ? +opts.headYaw : base.headYaw) * flip) * DEG;
  const headTilt = ((opts.headTilt != null ? +opts.headTilt : base.headTilt) * flip) * DEG;

  // Build torso spine in body-local space before global yaw.
  const pelY = spec.pelvisY * (1 - crouch * 0.42) + lift;
  const pelvisL = [0, pelY, 0];
  const spineVec = rotX([0, spec.torsoH, 0], lean);
  const chestL = vAdd(pelvisL, spineVec);
  const neckVec = rotX([0, spec.neckH, 0], lean * 0.7);
  const neckL = vAdd(chestL, neckVec);
  const headCenterOffset = rotZ(rotX([0, spec.headRy * 0.92, 0.01], lean * 0.4), headTilt);
  const headL = vAdd(neckL, headCenterOffset);
  const headFwdL = vNorm(rotY(rotX([0, 0, 1], lean * 0.35), headYaw));

  // Shoulders & hips (x+ is character's left, x- is character's right).
  const shoulderLL = vAdd(chestL, [spec.shoulderW, -0.015, 0]);
  const shoulderRL = vAdd(chestL, [-spec.shoulderW, -0.015, 0]);
  const hipLL = vAdd(pelvisL, [spec.hipW, -0.02, 0]);
  const hipRL = vAdd(pelvisL, [-spec.hipW, -0.02, 0]);

  const toLocalWorld = (pt) => rotY([pt[0] * flip, pt[1], pt[2]], yaw);
  const toCanvas = (w) => {
    // Subtle perspective foreshortening along z.
    const persp = 1 + w[2] * 0.16;
    return [+(anchorX + w[0] * height * persp).toFixed(1), +(anchorY - w[1] * height * persp).toFixed(1), +w[2].toFixed(3)];
  };
  const canvasToWorld = (pt2d, fallbackZ = 0.05) => {
    const persp = 1 + fallbackZ * 0.16;
    return [(+pt2d[0] - anchorX) / (height * persp), (anchorY - +pt2d[1]) / (height * persp), fallbackZ];
  };

  // Scale preset limb targets cleanly for chibi vs realistic/anime proportions.
  const scalePresetLimb = (pt, isLeg) => {
    const yScale = isLeg ? (spec.pelvisY / 0.51) : (spec.pelvisY + spec.torsoH) / 0.79;
    return [pt[0] * (spec.shoulderW / 0.11), pt[1] * yScale + (isLeg ? 0 : (crouch * -0.12)), pt[2]];
  };

  const pelvis = toLocalWorld(pelvisL);
  const chest = toLocalWorld(chestL);
  const neck = toLocalWorld(neckL);
  const head = toLocalWorld(headL);
  const headFwd = rotY([headFwdL[0] * flip, headFwdL[1], headFwdL[2]], yaw);
  const shoulderL = toLocalWorld(shoulderLL);
  const shoulderR = toLocalWorld(shoulderRL);
  const hipL = toLocalWorld(hipLL);
  const hipR = toLocalWorld(hipRL);

  const worldFwd = rotY([0, 0, 1], yaw);
  const worldBack = vMul(worldFwd, -1);
  const worldLeft = rotY([flip, 0, 0], yaw);
  const worldRight = vMul(worldLeft, -1);

  const lHandTarget = Array.isArray(opts.leftHand) ? canvasToWorld(opts.leftHand, 0.08) : toLocalWorld(scalePresetLimb(base.lHand, false));
  const rHandTarget = Array.isArray(opts.rightHand) ? canvasToWorld(opts.rightHand, 0.08) : toLocalWorld(scalePresetLimb(base.rHand, false));
  const lFootTarget = Array.isArray(opts.leftFoot) ? canvasToWorld(opts.leftFoot, 0.04) : toLocalWorld(scalePresetLimb(base.lFoot, true));
  const rFootTarget = Array.isArray(opts.rightFoot) ? canvasToWorld(opts.rightFoot, 0.04) : toLocalWorld(scalePresetLimb(base.rFoot, true));

  const armL = solveIK2(shoulderL, lHandTarget, spec.upperArm, spec.forearm, vNorm(vAdd(worldBack, vMul(worldLeft, 0.55))));
  const armR = solveIK2(shoulderR, rHandTarget, spec.upperArm, spec.forearm, vNorm(vAdd(worldBack, vMul(worldRight, 0.55))));
  const legL = solveIK2(hipL, lFootTarget, spec.thigh, spec.shin, vNorm(vAdd(worldFwd, vMul(worldLeft, 0.2))));
  const legR = solveIK2(hipR, rFootTarget, spec.thigh, spec.shin, vNorm(vAdd(worldFwd, vMul(worldRight, 0.2))));

  const joints3D = {
    pelvis, chest, neck, head,
    shoulderL, elbowL: armL.joint, handL: armL.end,
    shoulderR, elbowR: armR.joint, handR: armR.end,
    hipL, kneeL: legL.joint, footL: legL.end,
    hipR, kneeR: legR.joint, footR: legR.end,
  };

  const joints = {};
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [k, v] of Object.entries(joints3D)) {
    const p = toCanvas(v);
    joints[k] = [p[0], p[1]];
    if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
  }
  const headRxPx = +(spec.headRx * height).toFixed(1);
  const headRyPx = +(spec.headRy * height).toFixed(1);
  minX = +(minX - headRxPx).toFixed(1);
  maxX = +(maxX + headRxPx).toFixed(1);
  minY = +(minY - headRyPx).toFixed(1);
  maxY = +(maxY + height * 0.04).toFixed(1);

  const zOf = (k) => joints3D[k][2];
  const ls = spec.limbScale * height;
  const parts = [
    { name: 'thighL', a: joints.hipL, b: joints.kneeL, ra: 0.036 * ls, rb: 0.025 * ls, z: (zOf('hipL') + zOf('kneeL')) / 2 },
    { name: 'shinL', a: joints.kneeL, b: joints.footL, ra: 0.024 * ls, rb: 0.016 * ls, z: (zOf('kneeL') + zOf('footL')) / 2 },
    { name: 'thighR', a: joints.hipR, b: joints.kneeR, ra: 0.036 * ls, rb: 0.025 * ls, z: (zOf('hipR') + zOf('kneeR')) / 2 },
    { name: 'shinR', a: joints.kneeR, b: joints.footR, ra: 0.024 * ls, rb: 0.016 * ls, z: (zOf('kneeR') + zOf('footR')) / 2 },
    { name: 'pelvis', a: joints.hipL, b: joints.hipR, ra: 0.044 * ls, rb: 0.044 * ls, z: zOf('pelvis') - 0.01 },
    { name: 'torso', a: joints.pelvis, b: joints.chest, ra: 0.052 * ls, rb: 0.072 * ls, z: (zOf('pelvis') + zOf('chest')) / 2 },
    { name: 'shoulders', a: joints.shoulderL, b: joints.shoulderR, ra: 0.022 * ls, rb: 0.022 * ls, z: (zOf('shoulderL') + zOf('shoulderR')) / 2 - 0.005 },
    { name: 'neck', a: joints.chest, b: joints.neck, ra: 0.022 * ls, rb: 0.019 * ls, z: (zOf('chest') + zOf('neck')) / 2 },
    { name: 'head', kind: 'head', c: joints.head, rx: headRxPx, ry: headRyPx, fwd: headFwd, z: zOf('head') + 0.02 },
    { name: 'upperArmL', a: joints.shoulderL, b: joints.elbowL, ra: 0.024 * ls, rb: 0.019 * ls, z: (zOf('shoulderL') + zOf('elbowL')) / 2 },
    { name: 'forearmL', a: joints.elbowL, b: joints.handL, ra: 0.018 * ls, rb: 0.013 * ls, z: (zOf('elbowL') + zOf('handL')) / 2 },
    { name: 'upperArmR', a: joints.shoulderR, b: joints.elbowR, ra: 0.024 * ls, rb: 0.019 * ls, z: (zOf('shoulderR') + zOf('elbowR')) / 2 },
    { name: 'forearmR', a: joints.elbowR, b: joints.handR, ra: 0.018 * ls, rb: 0.013 * ls, z: (zOf('elbowR') + zOf('handR')) / 2 },
  ].sort((u, v) => u.z - v.z);

  return {
    preset, proportion, anchor: [anchorX, anchorY], height,
    yaw: +(yaw / DEG).toFixed(1), lean: +(lean / DEG).toFixed(1), crouch,
    joints,
    headOval: { cx: joints.head[0], cy: joints.head[1], rx: headRxPx, ry: headRyPx },
    bounds: { x: minX, y: minY, width: +(maxX - minX).toFixed(1), height: +(maxY - minY).toFixed(1) },
    parts,
  };
}

/** Shared anti-aliased mannequin renderer that calls `blendPx(x, y, r, g, b, alpha)` for each covered pixel. */
function renderMannequin(pose, mapPt, scale, W, H, blendPx, opacity = 0.72) {
  const drawCapsule = (p0, p1, r0, r1, col, fillA, strokeA) => {
    const [ax, ay] = mapPt(p0), [bx, by] = mapPt(p1);
    const ra = Math.max(1.2, r0 * scale), rb = Math.max(1.2, r1 * scale);
    const maxR = Math.max(ra, rb) + 2;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - maxR)), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx) + maxR));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - maxR)), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by) + maxR));
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const outlineW = Math.max(1.1, 1.35 * Math.sqrt(scale));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = len2 > 1e-4 ? clamp(((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / len2, 0, 1) : 0;
        const cx = ax + dx * t, cy = ay + dy * t;
        const r = ra + (rb - ra) * t;
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d > r + outlineW) continue;
        const bodyCov = clamp(r + 0.5 - d, 0, 1);
        const rimCov = clamp(1 - Math.abs(d - r) / outlineW, 0, 1);
        const a = Math.max(bodyCov * fillA, rimCov * strokeA) * opacity;
        if (a > 0.01) blendPx(x, y, col[0], col[1], col[2], a);
      }
    }
  };

  const drawSegment = (p0, p1, col, width = 1.4, alpha = 0.85) => {
    const [ax, ay] = mapPt(p0), [bx, by] = mapPt(p1);
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(2, Math.ceil(len * 1.5));
    const rad = Math.max(0.8, width * 0.5);
    for (let i = 0; i <= steps; i++) {
      const f = i / steps, px = ax + (bx - ax) * f, py = ay + (by - ay) * f;
      const x0 = Math.max(0, Math.floor(px - rad - 1)), x1 = Math.min(W - 1, Math.ceil(px + rad + 1));
      const y0 = Math.max(0, Math.floor(py - rad - 1)), y1 = Math.min(H - 1, Math.ceil(py + rad + 1));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
          const cov = clamp(rad + 0.6 - d, 0, 1);
          if (cov > 0.01) blendPx(x, y, col[0], col[1], col[2], cov * alpha * opacity);
        }
      }
    }
  };

  for (const part of pose.parts) {
    // Nearer parts are bright blueprint cyan; farther parts are deeper slate-blue.
    const depthK = clamp((part.z + 0.35) / 0.7, 0, 1);
    const col = [
      Math.round(52 + 24 * depthK),
      Math.round(118 + 72 * depthK),
      Math.round(195 + 60 * depthK),
    ];
    if (part.kind === 'head') {
      const [cx, cy] = mapPt(part.c);
      const rx = Math.max(3, part.rx * scale), ry = Math.max(3, part.ry * scale);
      const outlineW = Math.max(1.3, 1.5 * Math.sqrt(scale));
      const x0 = Math.max(0, Math.floor(cx - rx - outlineW - 1)), x1 = Math.min(W - 1, Math.ceil(cx + rx + outlineW + 1));
      const y0 = Math.max(0, Math.floor(cy - ry - outlineW - 1)), y1 = Math.min(H - 1, Math.ceil(cy + ry + outlineW + 1));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
          const ell = Math.hypot(nx, ny);
          const distPx = (ell - 1) * Math.min(rx, ry);
          if (distPx > outlineW) continue;
          const fill = distPx < 0 ? 0.22 : 0;
          const rim = clamp(1 - Math.abs(distPx) / outlineW, 0, 1) * 0.92;
          const a = Math.max(fill, rim) * opacity;
          if (a > 0.01) blendPx(x, y, col[0], col[1], col[2], a);
        }
      }
      // Face direction cross (brow line & vertical centerline) when facing front/3-4.
      if (part.fwd[2] > -0.25) {
        const fx = part.fwd[0] * part.rx * 0.85;
        const fy = -part.fwd[1] * part.ry * 0.5;
        drawSegment([part.c[0] + fx, part.c[1] - part.ry * 0.85], [part.c[0] + fx, part.c[1] + part.ry * 0.85], [30, 95, 220], 1.2, 0.78);
        drawSegment([part.c[0] - part.rx * 0.85, part.c[1] + fy], [part.c[0] + part.rx * 0.85, part.c[1] + fy], [30, 95, 220], 1.2, 0.78);
      }
    } else {
      drawCapsule(part.a, part.b, part.ra, part.rb, col, 0.18, 0.85);
    }
  }

  // Crisp joint dots for exact landmark reference.
  const dotR = Math.max(2, Math.min(5, pose.height * 0.012 * scale));
  for (const pt of Object.values(pose.joints)) {
    const [jx, jy] = mapPt(pt);
    const x0 = Math.max(0, Math.floor(jx - dotR - 1)), x1 = Math.min(W - 1, Math.ceil(jx + dotR + 1));
    const y0 = Math.max(0, Math.floor(jy - dotR - 1)), y1 = Math.min(H - 1, Math.ceil(jy + dotR + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - jx, y + 0.5 - jy);
        const cov = clamp(dotR + 0.5 - d, 0, 1);
        if (cov > 0.01) blendPx(x, y, 255, 110, 64, cov * 0.9 * opacity);
      }
    }
  }
}

/** Non-destructively overlay the active 3D mannequin guide onto a scaled view_canvas RGBA buffer. */
export function overlayPoseGuide(px, outW, outH, ox, oy, scale, pose) {
  if (!pose) return;
  renderMannequin(
    pose,
    ([x, y]) => [(x - ox) * scale, (y - oy) * scale],
    scale, outW, outH,
    (x, y, r, g, b, a) => {
      const i = (y * outW + x) * 4;
      px[i] = px[i] * (1 - a) + r * a;
      px[i + 1] = px[i + 1] * (1 - a) + g * a;
      px[i + 2] = px[i + 2] * (1 - a) + b * a;
      px[i + 3] = Math.max(px[i + 3], Math.round(255 * a));
    },
    0.78,
  );
}

/** Paint the 3D mannequin guide directly onto a canvas draft/underdrawing layer. */
export function paintPoseGuideOnCanvas(canvas, pose, opacity = 0.55) {
  if (!pose) return;
  const W = canvas.width, H = canvas.height;
  renderMannequin(
    pose,
    ([x, y]) => [x, y],
    1, W, H,
    (x, y, r, g, b, a) => {
      canvas.blend((y * W + x) * 4, [r, g, b, 255], a, false);
    },
    opacity,
  );
}
