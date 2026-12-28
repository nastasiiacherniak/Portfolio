import fs from "node:fs";
import * as THREE from "three";
import { MeshoptSimplifier, MeshoptEncoder } from "meshoptimizer";
import { Pool } from "./pool.mjs"; import { meshPart } from "./mesh.mjs"; import { packModel, saveBaked } from "./pack.mjs";
import { PARTS, F, H, LENS, FLASH, FZ, FACE, SENSOR, MIRROR, SLOT, PANEL, BTN_P, BTN_N } from "./shapes.mjs";
const OUT = process.argv[2] || "../../src/imports/playground/camera-detailed.glb", DETAIL = +(process.env.DETAIL || 2.4), RAYS = +(process.env.RAYS || 64), t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + "s", ...a);
await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const pool = new Pool(12), parts = [];

// ---- turned parts: a profile of [radius, z, fillet] corners, spun around the lens axis ----
function lathe(name, mat, prof, { at = [0, 0, 0], seg = 112, maxLen = 0.6, axis } = {}) {
  const pts = [];
  prof.forEach((c, i) => {
    const [r, z, f = 0] = c, a = prof[i - 1], b = prof[i + 1];
    if (!f || !a || !b) { pts.push([r, z]); return; }
    const u = new THREE.Vector2(a[0] - r, a[1] - z), v = new THREE.Vector2(b[0] - r, b[1] - z), lu = u.length(), lv = v.length(); u.normalize(); v.normalize();
    const ang = Math.acos(THREE.MathUtils.clamp(u.dot(v), -1, 1)), cut = Math.min(f / Math.tan(ang / 2), lu * 0.499, lv * 0.499), rad = cut * Math.tan(ang / 2);
    const bis = u.clone().add(v).normalize(), c0 = new THREE.Vector2(r, z).addScaledVector(bis, rad / Math.sin(ang / 2));
    const p0 = new THREE.Vector2(r, z).addScaledVector(u, cut).sub(c0), p1 = new THREE.Vector2(r, z).addScaledVector(v, cut).sub(c0);
    let da = p1.angle() - p0.angle(); if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    const n = Math.max(3, Math.ceil(Math.abs(da) / 0.16)); for (let k = 0; k <= n; k++) { const q = p0.angle() + (da * k) / n; pts.push([c0.x + Math.cos(q) * rad, c0.y + Math.sin(q) * rad]); }
  });
  const fine = [pts[0]]; for (let i = 1; i < pts.length; i++) { const [r0, z0] = pts[i - 1], [r1, z1] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(r1 - r0, z1 - z0) / maxLen)); for (let k = 1; k <= n; k++) fine.push([r0 + ((r1 - r0) * k) / n, z0 + ((z1 - z0) * k) / n]); }
  // per-segment normals, split at hard corners
  const pos = [], nor = [], idx = [], rows = [];
  const sn = (i) => { const d = [fine[i + 1][0] - fine[i][0], fine[i + 1][1] - fine[i][1]], l = Math.hypot(...d) || 1; return [d[1] / l, -d[0] / l]; };
  const push = (p, n) => { rows.push(pos.length / 3); for (let k = 0; k <= seg; k++) { const a = (k / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); pos.push(p[0] * c, p[0] * s, p[1]); nor.push(n[0] * c, n[0] * s, n[1]); } };
  for (let i = 0; i < fine.length - 1; i++) {
    const n = sn(i), a = i > 0 ? sn(i - 1) : n, b = i < fine.length - 2 ? sn(i + 1) : n;
    const sm = (m) => { const q = m[0] * n[0] + m[1] * n[1] > 0.9 ? [m[0] + n[0], m[1] + n[1]] : n, l = Math.hypot(...q); return [q[0] / l, q[1] / l]; };
    push(fine[i], sm(a)); push(fine[i + 1], sm(b));
    const r0 = rows[rows.length - 2], r1 = rows[rows.length - 1]; for (let k = 0; k < seg; k++) idx.push(r0 + k, r1 + k, r0 + k + 1, r1 + k, r1 + k + 1, r0 + k + 1);
  }
  finish(name, mat, pos, nor, idx, at, axis);
}
function finish(name, mat, pos, nor, idx, at, axis, uv) {
  const M = new THREE.Matrix4(); if (axis) M.makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...axis)));
  const n = pos.length / 3, pbuf = new SharedArrayBuffer(n * 12), nbuf = new SharedArrayBuffer(n * 12), P = new Float32Array(pbuf), N = new Float32Array(nbuf), v = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < n; i++) { v.fromArray(pos, i * 3).applyMatrix4(M); w.fromArray(nor, i * 3).transformDirection(M); P.set([v.x + at[0], v.y + at[1], v.z + at[2]], i * 3); N.set([w.x, w.y, w.z], i * 3); }
  // orient faces to the normals, and flip normals that point into the solid (profiles run front/outside-first)
  const I = Uint32Array.from(idx); for (let t = 0; t < I.length; t += 3) { const [a, b, c] = [I[t], I[t + 1], I[t + 2]]; const A = new THREE.Vector3().fromArray(P, a * 3), e1 = new THREE.Vector3().fromArray(P, b * 3).sub(A), e2 = new THREE.Vector3().fromArray(P, c * 3).sub(A); if (e1.cross(e2).dot(new THREE.Vector3().fromArray(N, a * 3)) < 0) { I[t + 1] = c; I[t + 2] = b; } }
  parts.push({ name, mat, pbuf, nbuf, pos: P, nor: N, idx: I, uv: uv && Float32Array.from(uv), fixed: true });
}
const plane = (name, mat, w, h, at, nx = 24, axis) => { const g = new THREE.PlaneGeometry(w, h, nx, Math.max(1, Math.round((nx * h) / w))); finish(name, mat, [...g.attributes.position.array], [...g.attributes.normal.array], [...g.index.array], at, axis, g.attributes.uv.array); };
const dome = (name, mat, r, rise, at, seg = 64, axis) => { // shallow spherical cap, planar UVs
  const R = (r * r + rise * rise) / (2 * rise), pos = [0, 0, rise], nor = [0, 0, 1], uv = [0.5, 0.5], idx = [], K = 14;
  for (let k = 1; k <= K; k++) { const q = (r * k) / K; for (let s = 0; s < seg; s++) { const a = (s / seg) * 2 * Math.PI, x = q * Math.cos(a), y = q * Math.sin(a), z = Math.sqrt(R * R - q * q) - (R - rise); pos.push(x, y, z); nor.push(x / R, y / R, (z + R - rise) / R); uv.push(0.5 + x / r / 2, 0.5 + y / r / 2); } }
  for (let s = 0; s < seg; s++) idx.push(0, 1 + s, 1 + ((s + 1) % seg)); for (let k = 1; k < K; k++) for (let s = 0; s < seg; s++) { const a = 1 + (k - 1) * seg + s, b = 1 + (k - 1) * seg + ((s + 1) % seg), c = a + seg, d = b + seg; idx.push(a, c, b, b, c, d); }
  finish(name, mat, pos, nor, idx, at, axis, uv);
};
const L = [LENS[0], LENS[1], F], at = (x, y, z) => [L[0] + x, L[1] + y, L[2] + z];
const FZ0 = 3.72, FT = FZ0 + FACE.z1; // lens-face base and front, from the body front
// profiles run from the outside-back towards the inside-front, so normals face out
lathe("barrel", "Body", [[4.17, -0.54], [4.17, 2.12], [4.145, 2.15], [4.17, 2.18], [4.17, 2.72, 0.42], [3.71, 2.72, 0.06], [3.71, 2.0]], { at: L });
lathe("step", "Black", [[3.64, 1.9], [3.64, 3.54, 0.03], [3.5, 3.54]], { at: L });
lathe("trim", "Body", [[3.6, 3.5], [3.6, 3.56], [3.64, 3.56, 0.02], [3.64, 3.8, 0.075], [3.16, 3.8, 0.05], [3.16, 3.4]], { at: L });
lathe("inner", "BlackSatin", [[0.6, FT - 0.7], [0.585, FT - 0.76, 0.02], [0.52, FT - 0.79, 0.02], [0.52, FT - 0.87], [0.49, FT - 0.88, 0.01], [0.455, FT - 0.96, 0.02], [0.455, FT - 1.1]], { at: L, seg: 72 });
dome("lensGlass", "LensGlass", 0.47, 0.16, at(0, 0, FT - 1.02), 72);
dome("sensorA", "LensGlass", 0.2, 0.07, at(SENSOR[0], 0.27, FT - 0.36), 40);
dome("sensorB", "LensGlass", 0.15, 0.06, at(SENSOR[0], -0.27, FT - 0.4), 40);
lathe("sensorRing", "BlackSatin", [[0.235, FT - 0.34], [0.15, FT - 0.34, 0.01], [0.14, FT - 0.42]], { at: at(SENSOR[0], -0.27, 0), seg: 48 });
dome("mirror", "Mirror", 0.565, 0.035, at(MIRROR[0], MIRROR[1], FT - 0.075), 72);
const na = -46 * Math.PI / 180; lathe("nub", "BlackSatin", [[0.17, FT - 0.22], [0.17, FT + 0.06, 0.04], [0, FT + 0.06]], { at: at(Math.cos(na) * SLOT.R, Math.sin(na) * SLOT.R, 0), seg: 48 });
const fz = FZ - 0.17; lathe("tube", "TubeGlass", [[0.085, -0.92], [0.085, 0.92]], { at: [FLASH[0], FLASH[1], fz - 0.4], axis: [1, 0, 0], seg: 28 });
for (const s of [-1, 1]) lathe("electrode" + (s < 0 ? "L" : "R"), "Steel", [[0.1, -0.09, 0.01], [0.1, 0.09, 0.02], [0, 0.09]], { at: [FLASH[0] + s * 0.86, FLASH[1], fz - 0.4], axis: [-s, 0, 0], seg: 28 });
plane("fresnel", "Fresnel", 2.3, 1.12, [FLASH[0], FLASH[1], FZ - 0.145], 4);
plane("vfGlass", "WindowGlass", 0.74, 0.74, [-4.6, 4.42, F - 0.78], 2);
dome("vfLens", "LensGlass", 0.23, 0.09, [-4.6, 4.42, F - 1.28], 40);
plane("slotFloor", "Felt", 8.2, 0.6, [PANEL.slotX, H / 2 - 0.42, PANEL.z], 40, [0, 1, 0]);
dome("eyepiece", "LensGlass", 0.4, 0.05, [-4.62, 4.4, -F + 0.3], 40, [0, 0, -1]);

const sdf = await Promise.all(["shell", "face", "panel", "button", "acrylic", "reflector", "led", "vframe", "screw"].map((n) => meshPart(pool, n)));
for (const m of sdf) { if (m.name === "face") { const p = m.pos; for (let i = 0; i < p.length; i += 3) { p[i] += L[0]; p[i + 1] += L[1]; p[i + 2] += L[2] + FZ0; } } parts.push(m); }
log("meshed", parts.reduce((s, p) => s + p.idx.length / 3, 0), "tris");

// ---- occluders: a light version of everything opaque ----
const opaque = parts.filter((p) => !["Acrylic", "Fresnel", "WindowGlass", "TubeGlass"].includes(p.mat)); const op = [], oi = []; let base = 0;
const lite = await Promise.all(opaque.map((p) => (p.fixed && p.idx.length < 6000 ? p.idx : pool.run({ job: "light", idx: p.idx, pbuf: p.pbuf, err: 0.012 }))));
opaque.forEach((p, k) => { const map = new Map(); for (const v of lite[k]) { if (!map.has(v)) { map.set(v, base++); op.push(p.pos[v * 3], p.pos[v * 3 + 1], p.pos[v * 3 + 2]); } oi.push(map.get(v)); } });
const share = (T, a) => { const b = new SharedArrayBuffer(a.length * 4); new T(b).set(a); return b; };
await pool.all({ job: "bvh", pos: share(Float32Array, op), idx: share(Uint32Array, oi) }); log("occluders", oi.length / 3);
// The shadow is drawn from its own light, closed copy, so the visible parts can drop what's never seen.
const shadow = { pos: [], idx: [] };
(await Promise.all(opaque.map((p) => pool.run({ job: "light", idx: p.idx, pbuf: p.pbuf, err: 0.03 })))).forEach((I, k) => { const map = new Map(), pos = opaque[k].pos; for (const v of I) { if (!map.has(v)) { map.set(v, shadow.pos.length / 3); shadow.pos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); } shadow.idx.push(map.get(v)); } });
// Eye positions (in model space) at the extremes of the pointer lean and sway in CameraDetailed.tsx, plus a margin.
const EYES = []; for (const rx of [0.08, 0.32]) for (const ry of [0.24, 0.68]) for (const rz of [-0.1, 0]) for (const y of [-0.1, 1.1]) EYES.push(new THREE.Vector3(0, 5.6, 47.5).sub(new THREE.Vector3(-0.75, y, 0)).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).invert()));
function cullUnseen(p) {
  const P = p.pos, out = [], a = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), d = new THREE.Vector3();
  for (let t = 0; t < p.idx.length; t += 3) { a.fromArray(P, p.idx[t] * 3); u.fromArray(P, p.idx[t + 1] * 3).sub(a); v.fromArray(P, p.idx[t + 2] * 3).sub(a); u.cross(v).normalize(); if (EYES.some((e) => d.copy(e).sub(a).normalize().dot(u) > -0.02)) out.push(p.idx[t], p.idx[t + 1], p.idx[t + 2]); }
  p.idx = Uint32Array.from(out);
}
const take = (p, r) => Object.assign(p, { idx: r.idx, pbuf: r.pbuf, nbuf: r.nbuf, pos: new Float32Array(r.pbuf), nor: new Float32Array(r.nbuf), ao: r.ao || p.ao });
async function simplify(p, cell, shift, opt) {
  const bins = new Map(), P = p.pos, I = p.idx, q = (v, a) => Math.floor((P[v * 3 + a] + 20 + shift) / cell);
  for (let t = 0; t < I.length; t += 3) { const v = I[t], k = q(v, 0) * 10000 + q(v, 1) * 100 + q(v, 2); let b = bins.get(k); if (!b) bins.set(k, (b = [])); b.push(v, I[t + 1], I[t + 2]); }
  const res = await Promise.all([...bins].map(([k, b]) => pool.run({ job: "chunk", idx: Uint32Array.from(b), pbuf: p.pbuf, nbuf: p.nbuf, ...opt })));
  const idx = new Uint32Array(res.reduce((s, r) => s + r.length, 0)); let o = 0; for (const r of res) { idx.set(r, o); o += r.length; }
  return pool.run({ job: "pack", idx, pbuf: p.pbuf, nbuf: p.nbuf, abuf: opt.abuf });
}
// AO is smooth, so it's computed on a pre-simplified mesh that still keeps every groove, then smoothed
await Promise.all(parts.map(async (p) => { if (!p.fixed) take(p, await simplify(p, 2.4, 0, { err: p.target * 0.6, w: p.name === "shell" ? 0.014 : 0.005 })); cullUnseen(p); take(p, await pool.run({ job: "pack", idx: p.idx, pbuf: p.pbuf, nbuf: p.nbuf })); if (p.name === "shell") take(p, await pool.run({ job: "dice", idx: p.idx, pbuf: p.pbuf, nbuf: p.nbuf, len: 0.13 })); if (p.name === "shell") await pool.split({ job: "project", part: "shell", pbuf: p.pbuf, nbuf: p.nbuf }, p.pos.length / 3, 8000); p.abuf = new SharedArrayBuffer((p.pos.length / 3) * 4); p.ao = new Float32Array(p.abuf); }));
log("ao verts", parts.reduce((s, p) => s + p.pos.length / 3, 0));
await Promise.all(parts.map((p) => pool.split({ job: "ao", pbuf: p.pbuf, nbuf: p.nbuf, abuf: p.abuf, rays: RAYS }, p.pos.length / 3, 3000))); log("ao done");
saveBaked(parts, shadow);
await packModel(pool); pool.close();
