// Signed-distance definitions of the sculpted camera parts. Units: 13.6 = camera width.
// x right, y up, z towards the viewer. Measurements were read off the reference photos.
export const W = 13.6, H = 11.74, D = 3.63, F = D / 2, B = -D / 2;
export const LENS = [1.1, -1.05];
export const BTN = [-5.08, 1.06];
export const FLASH = [5.12, 4.86];
export const LED = [-2.98, 4.2];
export const VF = [-4.62, 4.4];
export const PANEL = { x: 0.33, z: -0.24, w: 11.1, d: 1.62, slotX: 1.0, slotW: 7.7, slotD: 0.36 };
const { abs, min, max, hypot, sqrt, atan2, PI, floor, round, cos, sin } = Math;

export const smin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * 0.25; };
export const smax = (a, b, k) => -smin(-a, -b, k);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ss = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rrect = (x, y, hw, hh, r) => { const qx = abs(x) - hw + r, qy = abs(y) - hh + r; return min(max(qx, qy), 0) + hypot(max(qx, 0), max(qy, 0)) - r; };
const extrude = (d2, z, hz, r) => { const a = d2 + r, b = abs(z) - hz + r; return min(max(a, b), 0) + hypot(max(a, 0), max(b, 0)) - r; };
const segd = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1); return hypot(px - ax - dx * t, py - ay - dy * t); };
const groove = (d, hw, depth) => (d > hw ? 0 : depth * (1 - ss(hw * 0.25, hw, d)));

// ---- body ----
const GX = -5.0, GZ = F + 0.22, GR = 1.8;
export function solid(x, y, z) {
  // gently crowned faces: dead-flat plastic reads as CG
  const zz = z - 0.0032 * (46 - x * x) * ss(-1, 1.6, z) - 0.0022 * (34 - y * y) * ss(-1, 1.6, z) + 0.12 * ss(-1, 1.6, z);
  const r = y > 0 ? (x < 0 ? 1.5 : 1.0) : 0.42;
  const main = extrude(rrect(x, y, W / 2, H / 2, r), zz, D / 2, 0.52);
  // grip: one upright wall running from the back, along the flank and round the front, with a domed top,
  // a flat base and a small even edge radius
  const up = max(y - 0.62, 0) / 1.12, across = hypot(x - GX, up), e = 0.24, rr = 0.56;
  const qx = across - GR + rr, qz = -z - D / 2 - 0.06 + rr;
  const plan = z > GZ ? hypot(across, z - GZ) - GR : min(max(qx, qz), 0) + hypot(max(qx, 0), max(qz, 0)) - rr;
  const a = plan + e, b = -(y + H / 2) + e;
  const grip = min(max(a, b), 0) + hypot(max(a, 0), max(b, 0)) - e;
  // soft where the dome meets the front, tighter further down, none where both share the flank or base
  const k = (0.3 + 0.65 * ss(-1, 1.4, y)) * ss(-6.85, -5.1, x) * ss(-H / 2, -H / 2 + 0.8, y);
  return smin(main, grip, max(k, 0.001));
}
const g3 = (f, x, y, z, e = 0.004) => {
  const a = f(x + e, y, z) - f(x - e, y, z), b = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e);
  const l = hypot(a, b, c) || 1; return [a / l, b / l, c / l];
};
// button axis: the surface normal under the button centre
let bz = F + 2.4; for (let i = 0; i < 40; i++) bz -= solid(BTN[0], BTN[1], bz) * 0.9;
const nRaw = g3(solid, BTN[0], BTN[1], bz); const nl = hypot(nRaw[1], nRaw[2]);
export const BTN_P = [BTN[0], BTN[1], bz], BTN_N = [0, nRaw[1] / nl, nRaw[2] / nl];
const btnRad = (x, y, z) => { // distance from the axis, height along it
  const dx = x - BTN_P[0], dy = y - BTN_P[1], dz = z - BTN_P[2], h = dy * BTN_N[1] + dz * BTN_N[2];
  return [sqrt(max(0, dx * dx + dy * dy + dz * dz - h * h)), h];
};
// unrolled horizontal coordinate around the grip (0 = straight ahead, negative = outer flank)
const gripU = (x, z) => (z >= GZ || x > GX ? atan2(x - GX, max(z - GZ, 0.0001)) * GR : -PI / 2 * GR - (GZ - z));
const PITCH = 0.262;
export function gripGrooves(x, y, z) {
  if (x > -2.9 || y > 1.7 || z < -1.05) return 0;
  const u = gripU(x, z);
  if (u > 1.95) return 0;
  const i = round(u / PITCH), uc = i * PITCH;
  // tops: under the cover line on the flank, level beside the button, notched below it
  let top = uc < -1.44 ? 0.86 + min(0.62, (-1.44 - uc) * 0.17) : 0.82;
  const xb = GX + sin(clamp(uc / GR, -1.5, 1.5)) * GR - BTN[0];
  if (abs(xb) < 1.0) top = min(top, BTN[1] - 0.02 - sqrt(1.0 - xb * xb) * 1.0);
  const bot = -5.42;
  const d = hypot(u - uc, max(y - top, 0, bot - y));
  return groove(d, 0.064, 0.066) * (0.25 + 0.75 * ss(bot, bot + 0.4, y));
}
function seams(x, y, z) {
  let s = groove(abs(z + 1.0), 0.034, 0.045);
  if (x < -4 && y < 1.75 && z > -1.0) { // battery-cover line on the grip flank
    const u = gripU(x, z);
    s = max(s, groove(segd(u, y, -5.2, 1.6, -1.441, 0.98), 0.032, 0.045), groove(segd(u, y, -1.441, 0.98, -1.441, -6.2), 0.03, 0.03));
  }
  return s;
}
function pocket(x, y, z) { // tapered viewfinder scoop, window towards its upper right
  const t = (F + 0.02 - z) / 0.8;
  const l = -6.02 + t * 0.86, r = -3.55 - t * 0.5, b = 3.12 + t * 0.78, u = 5.32 - t * 0.38;
  const k = 0.34;
  let d = smax(smax(l - x, x - r, k), smax(b - y, y - u, k), k) * 0.72;
  return smax(d, F - 0.8 - z, 0.12);
}
const stadium = (x, y, hw, hh) => hypot(max(abs(x) - hw + hh, 0), y) - hh;
export function shell(x, y, z) {
  let d = solid(x, y, z);
  if (d > 0.6) return d;
  d += gripGrooves(x, y, z) + seams(x, y, z);
  if (z > 0.3) {
    d = smax(d, -pocket(x, y, z), 0.16);
    d = smax(d, -max(rrect(x + 4.6, y - 4.42, 0.44, 0.44, 0.1), F - 1.6 - z), 0.03);           // viewfinder shaft
    d = smax(d, -max(hypot(x - LENS[0], y - LENS[1]) - 4.235, F - 0.55 - z), 0.05);        // lens well
    d = smax(d, -max(stadium(x - FLASH[0], y - FLASH[1], 1.6, 0.8), F - 0.7 - z), 0.05);     // flash bed
    d = smax(d, -max(rrect(x - LED[0], y - LED[1], 0.19, 0.43, 0.19), F - 0.3 - z), 0.04);
    const [r, h] = btnRad(x, y, z);
    if (h > -0.4) d = smax(d, -max(r - 0.822, -0.3 - h), 0.045);
  }
  if (y > 5) {
    d = smax(d, -max(rrect(x - PANEL.x, z - PANEL.z, PANEL.w / 2 + 0.03, PANEL.d / 2 + 0.03, 0.62), H / 2 - 0.16 - y), 0.03);
    d = smax(d, -max(rrect(x - PANEL.slotX, z - PANEL.z, 4.1, 0.3, 0.28), H / 2 - 1.6 - y), 0.03);
  }
  if (x < -6) for (const ez of [-0.45, 0.02]) d = smax(d, -(hypot(y - 2.35, z - ez) - 0.115), 0.05);
  if (x > 6) d = smax(d, -max(hypot(y - 0.95, z + 0.35) - 0.15, 6.62 - x), 0.03);
  if (z < -1.2) { // film door, latch and eyepiece on the back
    d = smin(d, extrude(rrect(x - 1.4, y + 0.1, 4.15, 4.95, 0.35), z - B, 0.2, 0.1), 0.05);
    d = smax(d, -max(rrect(x - 0.4, y - 3.7, 0.72, 0.3, 0.2), z - (B - 0.12)), 0.03);
    d = smin(d, extrude(rrect(x - 0.4, y - 3.7, 0.6, 0.2, 0.14), z - B, 0.16, 0.06), 0.03);
    d = smin(d, extrude(hypot(x - VF[0], y - VF[1]) - 0.95, z - B, 0.22, 0.1), 0.12);
    d = smax(d, -(hypot(x - VF[0], y - VF[1]) - 0.55 + (B - z) * -0.6), 0.05);
  }
  if (y < -5.5) for (const fx of [-5, 5.8]) d = smin(d, max(hypot(x - fx, z) - 0.16, abs(y + H / 2) - 0.08), 0.05);
  return d;
}
export function button(x, y, z) {
  const [r, h] = btnRad(x, y, z);
  const s = solid(x, y, z) + 0.035 * (1 - (r / 0.8) ** 2) - 0.03;  // a hair proud, faintly dished
  return smax(smax(s, r - 0.77, 0.09), -0.28 - h, 0.02);
}

// ---- black lens front: ribbed face, stepped square well, sensor pill, mirror seat, mode slot ----
export const FACE = { z0: 0, z1: 1.0, r: 3.1 }; // local z along the lens axis
export const SENSOR = [-2.11, 0], MIRROR = [2.13, 0.0], SLOT = { R: 2.36, a0: -60 * PI / 180, a1: -30 * PI / 180, hw: 0.21 };
const slotD = (x, y) => { const a = clamp(atan2(y, x), SLOT.a0, SLOT.a1); return hypot(x - cos(a) * SLOT.R, y - sin(a) * SLOT.R) - SLOT.hw; };
const pillD = (x, y) => hypot(x - SENSOR[0], max(abs(y - SENSOR[1]) - 0.3, 0)) - 0.34;
const RIB = 0.232;
const ribSegs = new Map();
for (let i = -14; i <= 14; i++) {
  const x = i * RIB, segs = []; let start = null;
  const edge = sqrt(max(0, (2.88 - (i & 1 ? 0.16 : 0)) ** 2 - x * x));
  for (let y = -3; y <= 3.001; y += 0.01) {
    const ok = abs(y) < edge && hypot(x, y) > 1.44 && pillD(x, y) > 0.2 && hypot(x - MIRROR[0], y - MIRROR[1]) > 0.56 + 0.2 && slotD(x, y) > 0.17;
    if (ok && start === null) start = y;
    if (!ok && start !== null) { if (y - start > 0.18) segs.push([start, y - 0.01]); start = null; }
  }
  ribSegs.set(i, segs);
}
export function face(x, y, z) {
  const r = hypot(x, y), T = FACE.z1;
  let d = extrude(r - FACE.r, z - T / 2, T / 2, 0.075);
  if (z > T - 0.4) {
    const i = round(x / RIB), segs = ribSegs.get(i); let g = 9;
    if (segs) for (const s of segs) g = min(g, hypot(x - i * RIB, max(s[0] - y, 0, y - s[1])));
    d += groove(g, 0.062, 0.09);
  }
  // raised lip, dished collar, then a square well stepping down to the glass
  d = smin(d, hypot(r - 1.27, z - T + 0.005) - 0.055, 0.08);
  d = smax(d, -max(r - 1.2, T - 0.09 - z), 0.05);
  const st = [[0.88, 0.09, 0.42], [0.76, 0.42, 0.6], [0.655, 0.6, 0.78]];
  for (const [hw, , dep] of st) d = smax(d, -max(rrect(x, y, hw, hw, 0.13), T - dep - z), 0.035);
  d = smax(d, -max(r - 0.6, T - 1.2 - z), 0.03);
  d = smax(d, -max(pillD(x, y), T - 0.13 - z), 0.045);
  for (const [sy, sr] of [[0.27, 0.225], [-0.27, 0.235]]) d = smax(d, -max(hypot(x - SENSOR[0], y - SENSOR[1] - sy) - sr, T - 0.5 - z), 0.03);
  d = smax(d, -max(hypot(x - MIRROR[0], y - MIRROR[1]) - 0.585, T - 0.09 - z), 0.03);
  d = smax(d, -max(slotD(x, y), T - 0.2 - z), 0.045);
  return d;
}
// ---- top panel with the film slot ----
export function panel(x, y, z) {
  const px = x - PANEL.x, pz = z - PANEL.z;
  let d = extrude(rrect(px, pz, PANEL.w / 2, PANEL.d / 2, 0.6), y - (H / 2 - 0.12), 0.13, 0.04);
  d = smax(d, -max(stadium(x - PANEL.slotX, z - PANEL.z, PANEL.slotW / 2, PANEL.slotD / 2)), 0.09);
  return d;
}
// ---- small sculpted parts ----
export const FZ = F + 0.42; // front of the flash block
const FT = 0.62; // flash trough depth
const acrylic = (x, y, z) => { // clear block, hollowed from behind for the reflector
  const px = x - FLASH[0], py = y - FLASH[1];
  let d = extrude(stadium(px, py, 1.57, 0.77), z - (FZ - 0.5), 0.5, 0.15);
  return smax(d, -max(rrect(px, py, 1.19, 0.6, 0.1), z - (FZ - 0.13)), 0.04);
};
const reflector = (x, y, z) => { // chrome trough: parabolic top to bottom, facetted end walls
  const px = x - FLASH[0], py = y - FLASH[1], zz = z - (FZ - 0.17);
  let d = max(rrect(px, py, 1.17, 0.58, 0.08), max(zz, -zz - 0.95));
  const facet = 0.018 * abs(((py * 9) % 2 + 2) % 2 - 1);
  const wall = abs(px) - 1.1 - zz * 0.62 + facet;               // ends lean in towards the tube
  const bowl = (-FT + 1.75 * py * py - zz) * 0.62 ;              // parabola
  return smax(d, -max(wall * 0.84, max(abs(py) - 0.55, bowl)), 0.02);
};
const led = (x, y, z) => extrude(rrect(x - LED[0], y - LED[1], 0.165, 0.405, 0.165), z - (F - 0.08), 0.13, 0.07);
const VX = -4.6, VY = 4.42;
const vframe = (x, y, z) => {
  const zz = z - (F - 0.8);
  let d = extrude(rrect(x - VX, y - VY, 0.475, 0.475, 0.11), zz + 0.35, 0.42, 0.03);
  d = smax(d, -max(rrect(x - VX, y - VY, 0.37, 0.37, 0.05), -0.05 - zz), 0.02);
  d = smax(d, -max(rrect(x - VX, y - VY, 0.3, 0.3, 0.04), -0.3 - zz), 0.02);
  return smax(d, -max(hypot(x - VX, y - VY) - 0.235, -0.6 - zz), 0.02);
};
const screw = (x, y, z) => {
  const r = hypot(y - 0.95, z + 0.35), u = x - 6.72;
  let d = smax(r - 0.13, hypot(u + 0.36, r) - 0.4, 0.02); d = max(d, -u - 0.1);
  return smax(d, -max(min(max(abs(y - 0.95) - 0.02, abs(z + 0.35) - 0.085), max(abs(z + 0.35) - 0.02, abs(y - 0.95) - 0.085)), -0.03 - u), 0.01);
};
const around = (c, h, p = 0.06) => ({ min: c.map((v, i) => v - h[i] - p), max: c.map((v, i) => v + h[i] + p) });
export const PARTS = {
  acrylic: { f: acrylic, ...around([FLASH[0], FLASH[1], FZ - 0.5], [1.6, 0.8, 0.5]), step: 0.022, mat: "Acrylic", target: 0.0008 },
  reflector: { f: reflector, ...around([FLASH[0], FLASH[1], FZ - 0.64], [1.2, 0.6, 0.5]), step: 0.018, mat: "Chrome", target: 0.0006 },
  led: { f: led, ...around([LED[0], LED[1], F - 0.08], [0.18, 0.42, 0.14]), step: 0.015, mat: "Amber", target: 0.0006 },
  vframe: { f: vframe, ...around([VX, VY, F - 1.15], [0.5, 0.5, 0.45]), step: 0.016, mat: "BlackGloss", target: 0.0006 },
  screw: { f: screw, ...around([6.68, 0.95, -0.35], [0.1, 0.14, 0.14], 0.04), step: 0.009, mat: "Steel", target: 0.0005 },
  shell: { f: shell, min: [-7.1, -6.15, -2.5], max: [7.1, 6.15, 4.15], step: 0.026, mat: "Body", target: 0.0011 },
  button: { f: button, min: [-6.0, 0.1, 2.4], max: [-4.1, 2.0, 4.2], step: 0.02, mat: "Body", target: 0.001 },
  face: { f: face, min: [-3.2, -3.2, -0.05], max: [3.2, 3.2, 1.12], step: 0.018, mat: "Black", target: 0.0008 },
  panel: { f: panel, min: [-5.4, 5.55, -1.2], max: [6.05, 6.0, 0.7], step: 0.022, mat: "BlackSatin", target: 0.001 },
};
export const grad = g3;
