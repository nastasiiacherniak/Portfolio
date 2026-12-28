import { Worker } from "node:worker_threads";
export class Pool {
  constructor(n = 10) { this.ws = Array.from({ length: n }, () => { const w = new Worker(new URL("./worker.mjs", import.meta.url)); w.idle = true; w.on("message", (r) => { w.idle = true; const d = w.done; d(r); this.next(); }); w.on("error", (e) => { console.error(e); process.exit(1); }); return w; }); this.q = []; }
  run(m) { return new Promise((r) => { this.q.push([m, r]); this.next(); }); }
  next() { for (const w of this.ws) if (w.idle && this.q.length) { const [m, r] = this.q.shift(); w.idle = false; w.done = r; w.postMessage(m); } }
  all(m) { return Promise.all(this.ws.map((w) => new Promise((r) => { w.idle = false; w.done = r; w.postMessage(m); }))); }
  split(m, n, chunk) { const t = []; for (let a = 0; a < n; a += chunk) t.push(this.run({ ...m, a, b: Math.min(n, a + chunk) })); return Promise.all(t); }
  close() { this.ws.forEach((w) => w.terminate()); }
}
