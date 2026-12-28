// Final step: simplify, colour-code and compress the baked parts into the GLB.
// Run on its own (`npm run pack`) it reuses the last bake, so DETAIL (allowed error, higher = lighter) is quick to tune.
import fs from "node:fs"; import v8 from "node:v8"; import { pathToFileURL } from "node:url";
import * as THREE from "three";
import { MeshoptEncoder } from "meshoptimizer";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt } from "@gltf-transform/functions";
import { Pool } from "./pool.mjs";
import { H, F, LENS, FLASH, FZ, PANEL, BTN_P, BTN_N } from "./shapes.mjs";
// DETAIL loosens the shape only; SMOOTH is how far a surface normal may drift, which is what the eye catches.
const DETAIL = +(process.env.DETAIL || 4), SMOOTH = +(process.env.SMOOTH || 0.03), OUT = process.argv[2] || "../../src/imports/playground/camera-detailed.glb", BAKED = new URL("./cache/baked.bin", import.meta.url);
const L = [LENS[0], LENS[1], F], t0 = Date.now(), log = (...a) => console.log("pack " + ((Date.now() - t0) / 1000).toFixed(1) + "s", ...a);
export const saveBaked = (parts, shadow) => fs.writeFileSync(BAKED, v8.serialize({ shadow, parts: parts.map(({ name, mat, target, fixed, uv, idx, pos, nor, ao }) => ({ name, mat, target, fixed, uv, idx: Uint32Array.from(idx), pos: Float32Array.from(pos), nor: Float32Array.from(nor), ao: Float32Array.from(ao) })) }));
const share = (a) => { const b = new SharedArrayBuffer(a.byteLength); new Float32Array(b).set(a); return b; };
const take = (p, r) => Object.assign(p, { idx: r.idx, pbuf: r.pbuf, nbuf: r.nbuf, pos: new Float32Array(r.pbuf), nor: new Float32Array(r.nbuf), ao: r.ao || p.ao });
export async function packModel(pool) {
await MeshoptEncoder.ready;
const { parts: baked, shadow } = v8.deserialize(fs.readFileSync(BAKED));
for (const p of baked) { p.pbuf = share(p.pos); p.nbuf = share(p.nor); p.abuf = share(p.ao); p.pos = new Float32Array(p.pbuf); p.nor = new Float32Array(p.nbuf); p.ao = new Float32Array(p.abuf); }
const parts = baked.filter((p) => p.idx.length);
async function simplify(p, cell, shift, opt) {
  const bins = new Map(), P = p.pos, I = p.idx, q = (v, a) => Math.floor((P[v * 3 + a] + 20 + shift) / cell);
  for (let t = 0; t < I.length; t += 3) { const v = I[t], k = q(v, 0) * 10000 + q(v, 1) * 100 + q(v, 2); let b = bins.get(k); if (!b) bins.set(k, (b = [])); b.push(v, I[t + 1], I[t + 2]); }
  const res = await Promise.all([...bins].map(([k, b]) => pool.run({ job: "chunk", idx: Uint32Array.from(b), pbuf: p.pbuf, nbuf: p.nbuf, ...opt })));
  const idx = new Uint32Array(res.reduce((s, r) => s + r.length, 0)); let o = 0; for (const r of res) { idx.set(r, o); o += r.length; }
  return pool.run({ job: "pack", idx, pbuf: p.pbuf, nbuf: p.nbuf, abuf: opt.abuf });
}
// final simplification keeps shading (normals + AO) as well as shape
await Promise.all(parts.map(async (p) => {
  await pool.run({ job: "smooth", idx: p.idx, nbuf: p.nbuf, abuf: p.abuf, passes: p.name === "shell" ? 5 : 2 });
  if (!p.fixed) take(p, await simplify(p, 3.3, 1.1, { abuf: p.abuf, err: p.target * DETAIL, w: (p.target * DETAIL) / SMOOTH, wa: (p.target * DETAIL) / 0.012 }));
}));
log(parts.map((p) => p.name + ":" + p.idx.length / 3).join(" "));

// ---- write GLB ----
const PBR = { Body: [0xe6e5e0, 0.5, 0], Black: [0x17171a, 0.5, 0], BlackSatin: [0x141416, 0.38, 0], BlackGloss: [0x0a0a0c, 0.1, 0], Felt: [0x050506, 1, 0], Chrome: [0xf2f3f0, 0.12, 1], Steel: [0xb9bdbd, 0.3, 1], Mirror: [0xffffff, 0.04, 1], LensGlass: [0x05070c, 0.03, 0], Amber: [0xff7a18, 0.2, 0], Acrylic: [0xdfe6bd, 0.05, 0, 0.35], Fresnel: [0xffffff, 0.15, 0, 0.3], WindowGlass: [0x202830, 0.03, 0, 0.35], TubeGlass: [0xffffff, 0.04, 0, 0.4] };
const doc = new Document(), bufr = doc.createBuffer(), scene = doc.createScene("camera"), mats = {}, root = doc.createNode("InstantCamera"); scene.addChild(root);
for (const [k, [c, r, m, a]] of Object.entries(PBR)) { const col = new THREE.Color(c); mats[k] = doc.createMaterial(k).setBaseColorFactor([col.r, col.g, col.b, a ?? 1]).setRoughnessFactor(r).setMetallicFactor(m); if (a) mats[k].setAlphaMode("BLEND"); }
const acc = (T, a) => doc.createAccessor().setType(T).setArray(a).setBuffer(bufr);
for (const p of parts) { const n = p.ao.length, col = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { const v = Math.round(255 * Math.min(1, Math.max(0, p.ao[i]))); col.set([v, v, v, 255], i * 4); }
  const pr = doc.createPrimitive().setIndices(acc("SCALAR", n < 65536 ? Uint16Array.from(p.idx) : Uint32Array.from(p.idx))).setAttribute("POSITION", acc("VEC3", Float32Array.from(p.pos))).setAttribute("NORMAL", acc("VEC3", Float32Array.from(p.nor))).setAttribute("COLOR_0", acc("VEC4", col).setNormalized(true)).setMaterial(mats[p.mat]);
  if (p.uv) pr.setAttribute("TEXCOORD_0", acc("VEC2", p.uv));
  root.addChild(doc.createNode(p.name).setMesh(doc.createMesh(p.name).addPrimitive(pr))); }
mats.Shadow = doc.createMaterial("Shadow");
root.addChild(doc.createNode("shadow").setMesh(doc.createMesh("shadow").addPrimitive(doc.createPrimitive().setIndices(acc("SCALAR", Uint32Array.from(shadow.idx))).setAttribute("POSITION", acc("VEC3", Float32Array.from(shadow.pos))).setMaterial(mats.Shadow))));
log("shadow", shadow.idx.length / 3, "tris");
root.setExtras({ buttonNormal: BTN_N, buttonAt: BTN_P, lens: L, flash: [...FLASH, FZ], slot: [PANEL.slotX, H / 2, PANEL.z] });
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "high", quantizePosition: 16, quantizeNormal: 10, quantizeColor: 8, quantizeTexcoord: 12 }));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
await io.write(OUT, doc); 
log("written", OUT, (fs.statSync(OUT).size / 1024).toFixed(0) + "kB", parts.reduce((s, p) => s + p.idx.length / 3, 0), "tris", parts.reduce((s, p) => s + p.ao.length, 0), "verts");

}
if (import.meta.url === pathToFileURL(process.argv[1]).href) { const pool = new Pool(12); await packModel(pool); pool.close(); }
