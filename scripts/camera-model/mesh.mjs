import { PARTS } from "./shapes.mjs";
import fs from "node:fs"; import crypto from "node:crypto"; import v8 from "node:v8";
if (process.env.DRAFT) for (const p of Object.values(PARTS)) p.step *= 1.6;
const KEY = crypto.createHash("md5").update(fs.readFileSync(new URL("./shapes.mjs", import.meta.url))).update(process.env.DRAFT || "").digest("hex").slice(0, 8);
export async function meshPart(pool, name) { // cached per version of shapes.mjs
  const f = new URL(`./cache/${name}-${KEY}.bin`, import.meta.url), P = PARTS[name];
  let d; if (fs.existsSync(f)) d = v8.deserialize(fs.readFileSync(f)); else { const m = await build(pool, name); d = { p: Float32Array.from(m.pos), n: Float32Array.from(m.nor), i: m.idx }; fs.mkdirSync(new URL("./cache/", import.meta.url), { recursive: true }); fs.writeFileSync(f, v8.serialize(d)); }
  const pbuf = new SharedArrayBuffer(d.p.byteLength), nbuf = new SharedArrayBuffer(d.n.byteLength), pos = new Float32Array(pbuf), nor = new Float32Array(nbuf); pos.set(d.p); nor.set(d.n);
  return { name, mat: P.mat, target: P.target, pbuf, nbuf, pos, nor, idx: Uint32Array.from(d.i) };
}
// naive surface nets on a shared grid, then vertices are pulled onto the exact surface
async function build(pool, name) {
  const P = PARTS[name], s = P.step, n = [0, 1, 2].map((a) => Math.ceil((P.max[a] - P.min[a]) / s) + 1), [nx, ny, nz] = n;
  const buf = new SharedArrayBuffer(nx * ny * nz * 4), g = new Float32Array(buf), tasks = [];
  for (let k = 0; k < nz; k += 16) tasks.push(pool.run({ job: "eval", part: name, buf, n, k0: k, k1: Math.min(nz, k + 16) }));
  await Promise.all(tasks);
  const slab = nx * ny; let prev = new Int32Array(slab).fill(-1), cur = new Int32Array(slab).fill(-1);
  const pos = [], idx = [], c = new Float64Array(8), E = [[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]];
  for (let k = 0; k < nz - 1; k++) { cur.fill(-1);
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const o = k * slab + j * nx + i; let m = 0;
      for (let q = 0; q < 8; q++) { c[q] = g[o + (q & 1) + (q & 2 ? nx : 0) + (q & 4 ? slab : 0)]; if (c[q] < 0) m |= 1 << q; }
      if (m === 0 || m === 255) continue;
      let x = 0, y = 0, z = 0, w = 0;
      for (const [a, b] of E) if ((c[a] < 0) !== (c[b] < 0)) { const t = c[a] / (c[a] - c[b]); x += (a & 1) + t * ((b & 1) - (a & 1)); y += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1)); z += (a >> 2) + t * ((b >> 2) - (a >> 2)); w++; }
      const v = pos.length / 3; cur[j * nx + i] = v; pos.push(P.min[0] + (i + x / w) * s, P.min[1] + (j + y / w) * s, P.min[2] + (k + z / w) * s);
      const quad = (a, b, d, e, flip) => { if (a < 0 || b < 0 || d < 0 || e < 0) return; flip ? idx.push(a, d, b, a, e, d) : idx.push(a, b, d, a, d, e); };
      const inside = c[0] < 0;
      if (j > 0 && k > 0 && inside !== (c[1] < 0)) quad(v, cur[(j - 1) * nx + i], prev[(j - 1) * nx + i], prev[j * nx + i], inside);
      if (i > 0 && k > 0 && inside !== (c[2] < 0)) quad(v, prev[j * nx + i], prev[j * nx + i - 1], cur[j * nx + i - 1], inside);
      if (i > 0 && j > 0 && inside !== (c[4] < 0)) quad(v, cur[j * nx + i - 1], cur[(j - 1) * nx + i - 1], cur[(j - 1) * nx + i], inside);
    }
    [prev, cur] = [cur, prev];
  }
  const nv = pos.length / 3, pbuf = new SharedArrayBuffer(nv * 12), nbuf = new SharedArrayBuffer(nv * 12);
  new Float32Array(pbuf).set(pos);
  await pool.split({ job: "project", part: name, pbuf, nbuf }, nv, 20000);
  const p = new Float32Array(pbuf), N = new Float32Array(nbuf);
  // winding check against the analytic normals
  let vote = 0; for (let t = 0; t < idx.length; t += 3 * 97) { const [a, b, d] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3]; const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2]; vote += Math.sign((uy * vz - uz * vy) * N[a] + (uz * vx - ux * vz) * N[a + 1] + (ux * vy - uy * vx) * N[a + 2]); }
  const I = Uint32Array.from(idx); if (vote < 0) for (let t = 0; t < I.length; t += 3) { const q = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = q; }
  return { name, mat: P.mat, target: P.target, pbuf, nbuf, pos: p, nor: N, idx: I };
}
