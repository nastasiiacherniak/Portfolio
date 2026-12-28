import { parentPort, workerData } from "node:worker_threads";
import { PARTS, grad } from "./shapes.mjs";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { MeshoptSimplifier } from "meshoptimizer";
await MeshoptSimplifier.ready;
let bvh = null;
if (process.env.DRAFT) for (const p of Object.values(PARTS)) p.step *= 1.6;
const compact = ({ idx, pos, nor, ao }) => { const map = new Int32Array(pos.length / 3).fill(-1); let c = 0; const I = new Uint32Array(idx.length); for (let k = 0; k < idx.length; k++) { const v = idx[k]; if (map[v] < 0) map[v] = c++; I[k] = map[v]; } const pbuf = new SharedArrayBuffer(c * 12), nbuf = new SharedArrayBuffer(c * 12), P = new Float32Array(pbuf), N = new Float32Array(nbuf), A = ao && new Float32Array(c); for (let v = 0; v < map.length; v++) { const m = map[v]; if (m < 0) continue; for (let k = 0; k < 3; k++) { P[m * 3 + k] = pos[v * 3 + k]; N[m * 3 + k] = nor[v * 3 + k]; } if (A) A[m] = ao[v]; } return { idx: I, pbuf, nbuf, ao: A }; };
const jobs = {
  light({ idx, pbuf, err }) { return MeshoptSimplifier.simplify(idx, new Float32Array(pbuf), 3, 0, err, ["ErrorAbsolute"])[0]; },
  // simplify one spatial chunk; its border is locked so neighbouring chunks still meet
  chunk({ idx, pbuf, nbuf, abuf, err, w, wa }) {
    const pos = new Float32Array(pbuf), nor = new Float32Array(nbuf), ao = abuf && new Float32Array(abuf), back = [], map = new Map(), I = new Uint32Array(idx.length);
    for (let k = 0; k < idx.length; k++) { const v = idx[k]; let m = map.get(v); if (m === undefined) { m = back.length; map.set(v, m); back.push(v); } I[k] = m; }
    const n = back.length, s = ao ? 4 : 3, P = new Float32Array(n * 3), A = new Float32Array(n * s);
    for (let i = 0; i < n; i++) { const v = back[i]; for (let q = 0; q < 3; q++) { P[i * 3 + q] = pos[v * 3 + q]; A[i * s + q] = nor[v * 3 + q]; } if (ao) A[i * s + 3] = ao[v]; }
    const r = MeshoptSimplifier.simplifyWithAttributes(I, P, 3, A, s, ao ? [w, w, w, wa] : [w, w, w], null, 0, err, ["ErrorAbsolute", "LockBorder"])[0];
    return r.map((i) => back[i]);
  },
  // split long edges at their midpoint (shared edges split alike, so it stays watertight): flat faces
  // need points for the baked shading too
  dice({ idx, pbuf, nbuf, len }) {
    const pos = Array.from(new Float32Array(pbuf)), nor = Array.from(new Float32Array(nbuf)); let I = Array.from(idx);
    const L2 = len * len, far = (a, b) => (pos[a * 3] - pos[b * 3]) ** 2 + (pos[a * 3 + 1] - pos[b * 3 + 1]) ** 2 + (pos[a * 3 + 2] - pos[b * 3 + 2]) ** 2 > L2;
    for (let pass = 0; pass < 7; pass++) {
      const mids = new Map(), out = []; let split = 0;
      const mid = (a, b) => { const k = a < b ? a * 4194304 + b : b * 4194304 + a; let m = mids.get(k); if (m === undefined) { m = pos.length / 3; mids.set(k, m); const n = [0, 1, 2].map((q) => nor[a * 3 + q] + nor[b * 3 + q]), l = Math.hypot(...n) || 1; for (let q = 0; q < 3; q++) { pos.push((pos[a * 3 + q] + pos[b * 3 + q]) / 2); nor.push(n[q] / l); } } return m; };
      for (let t = 0; t < I.length; t += 3) { let a = I[t], b = I[t + 1], c = I[t + 2]; let x = far(a, b), y = far(b, c), z = far(c, a); const n = x + y + z;
        if (!n) { out.push(a, b, c); continue; } split++;
        if (n === 3) { const p = mid(a, b), q = mid(b, c), r = mid(c, a); out.push(a, p, r, p, b, q, r, q, c, p, q, r); continue; }
        if (n === 1) { while (!x) { [a, b, c] = [b, c, a]; [x, y, z] = [y, z, x]; } const p = mid(a, b); out.push(a, p, c, p, b, c); continue; }
        while (z) { [a, b, c] = [b, c, a]; [x, y, z] = [y, z, x]; } const p = mid(a, b), q = mid(b, c); out.push(p, b, q, a, p, q, a, q, c); }
      I = out; if (!split) break;
    }
    const P = new SharedArrayBuffer(pos.length * 4), N = new SharedArrayBuffer(nor.length * 4); new Float32Array(P).set(pos); new Float32Array(N).set(nor);
    return { idx: Uint32Array.from(I), pbuf: P, nbuf: N };
  },
  smooth({ idx, nbuf, abuf, passes = 2 }) {
    const nor = new Float32Array(nbuf), ao = new Float32Array(abuf), n = ao.length;
    for (let it = 0; it < passes; it++) { const s = Float32Array.from(ao), c = new Float32Array(n).fill(1); for (let t = 0; t < idx.length; t += 3) for (let q = 0; q < 3; q++) { const u = idx[t + q], v = idx[t + ((q + 1) % 3)]; let w = Math.max(0, nor[u * 3] * nor[v * 3] + nor[u * 3 + 1] * nor[v * 3 + 1] + nor[u * 3 + 2] * nor[v * 3 + 2]); w *= w; w *= w; s[u] += ao[v] * w; c[u] += w; s[v] += ao[u] * w; c[v] += w; } for (let i = 0; i < n; i++) ao[i] = s[i] / c[i]; }
  },
  pack({ idx, pbuf, nbuf, abuf }) { return compact({ idx, pos: new Float32Array(pbuf), nor: new Float32Array(nbuf), ao: abuf && new Float32Array(abuf) }); },
  pre({ idx, pbuf, nbuf, err }) { const pos = new Float32Array(pbuf), nor = new Float32Array(nbuf), w = 0.005; return compact({ idx: MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, nor, 3, [w, w, w], null, 0, err, ["ErrorAbsolute"])[0], pos, nor }); },
  final({ idx, pbuf, nbuf, abuf, err, fixed }) {
    const pos = new Float32Array(pbuf), nor = new Float32Array(nbuf), ao = new Float32Array(abuf), n = ao.length;
    for (let it = 0; it < 2; it++) { const s = Float32Array.from(ao), c = new Float32Array(n).fill(1); for (let t = 0; t < idx.length; t += 3) for (let q = 0; q < 3; q++) { const u = idx[t + q], v = idx[t + ((q + 1) % 3)]; let w = Math.max(0, nor[u * 3] * nor[v * 3] + nor[u * 3 + 1] * nor[v * 3 + 1] + nor[u * 3 + 2] * nor[v * 3 + 2]); w *= w; w *= w; s[u] += ao[v] * w; c[u] += w; s[v] += ao[u] * w; c[v] += w; } for (let i = 0; i < n; i++) ao[i] = s[i] / c[i]; }
    if (fixed) return null;
    const A = new Float32Array(n * 4); for (let i = 0; i < n; i++) { A[i * 4] = nor[i * 3]; A[i * 4 + 1] = nor[i * 3 + 1]; A[i * 4 + 2] = nor[i * 3 + 2]; A[i * 4 + 3] = ao[i]; }
    const w = 0.012; return compact({ idx: MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, A, 4, [w, w, w, 0.02], null, 0, err, ["ErrorAbsolute"])[0], pos, nor, ao });
  },
  // evaluate z-slices [k0,k1) of the grid, skipping blocks that are far from the surface
  eval({ part, buf, n, k0, k1 }) {
    const P = PARTS[part], g = new Float32Array(buf), [nx, ny, nz] = n, s = P.step, B = 8;
    for (let kb = k0; kb < k1; kb += B) for (let jb = 0; jb < ny; jb += B) for (let ib = 0; ib < nx; ib += B) {
      const ke = Math.min(kb + B, k1), je = Math.min(jb + B, ny), ie = Math.min(ib + B, nx);
      const c = P.f(P.min[0] + (ib + 4) * s, P.min[1] + (jb + 4) * s, P.min[2] + (kb + 4) * s);
      const far = Math.abs(c) > s * B * 1.9;
      for (let k = kb; k < ke; k++) for (let j = jb; j < je; j++) { let o = (k * ny + j) * nx + ib;
        for (let i = ib; i < ie; i++, o++) g[o] = far ? c : P.f(P.min[0] + i * s, P.min[1] + j * s, P.min[2] + k * s); }
    }
  },
  project({ part, pbuf, nbuf, a, b }) {
    const f = PARTS[part].f, p = new Float32Array(pbuf), N = new Float32Array(nbuf);
    for (let v = a; v < b; v++) { let x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
      for (let it = 0; it < 3; it++) { const d = Math.max(-0.02, Math.min(0.02, f(x, y, z))); const n = grad(f, x, y, z); x -= n[0] * d * 0.9; y -= n[1] * d * 0.9; z -= n[2] * d * 0.9; }
      const n = grad(f, x, y, z, 0.007); p.set([x, y, z], v * 3); N.set(n, v * 3); }
  },
  bvh({ pos, idx }) {
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
    bvh = new MeshBVH(g, { maxLeafTris: 6 });
  },
  ao({ pbuf, nbuf, abuf, a, b, rays }) {
    const p = new Float32Array(pbuf), N = new Float32Array(nbuf), A = new Float32Array(abuf);
    const ray = new THREE.Ray(), n = new THREE.Vector3(), t = new THREE.Vector3(), bt = new THREE.Vector3(), MAXD = 7;
    for (let v = a; v < b; v++) {
      n.set(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]).normalize();
      t.set(Math.abs(n.x) > 0.9 ? 0 : 1, Math.abs(n.x) > 0.9 ? 1 : 0, 0).cross(n).normalize(); bt.crossVectors(n, t);
      let occ = 0; const rot = ((v * 0.61803398875) % 1) * Math.PI * 2;
      for (let r = 0; r < rays; r++) { const u = (r + 0.5) / rays, ph = r * 2.399963 + rot, sr = Math.sqrt(u), cz = Math.sqrt(1 - u);
        ray.direction.set(0, 0, 0).addScaledVector(t, sr * Math.cos(ph)).addScaledVector(bt, sr * Math.sin(ph)).addScaledVector(n, cz);
        ray.origin.set(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]).addScaledVector(n, 0.012);
        const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, MAXD); if (h) { const q = 1 - h.distance / MAXD; occ += q * q; } }
      A[v] = 1 - occ / rays;
    }
  },
};
parentPort.on("message", (m) => { parentPort.postMessage(jobs[m.job](m)); });
