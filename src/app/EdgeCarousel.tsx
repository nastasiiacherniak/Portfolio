import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion, type MotionValue } from "motion/react";
import { loadImage } from "./FabricImage";

// NOT IN USE: tried on the homepage and taken off as too unusual for the site, kept in case it comes back.
// To restore it: commit 334e17c has the homepage as it was then. In Works() in App.tsx, close the
// max-w-[1440px] container before the row, so it runs from one edge of the screen to the other, and use
//   <div ref={marqueeRef} className="pt-[40px] pb-[76px] md:py-[80px]">
//     <EdgeCarousel images={selectedWork} x={marqueeX} trackRef={trackRef} />
//   </div>
// with marqueeRef, trackRef and the scroll effect that sets marqueeX from that commit. The "Selected work"
// caption for phones then needs its own container: <div className="px-4 pb-[60px] md:pb-[24px]">, and the
// first container pt-[60px] md:pt-[24px] instead of py-.

/**
 * A row of pictures that is flat in the middle and flares open towards both edges of the screen, like
 * the mouth of a horn, with the colours splitting where it bends. The page moves the row by `x`.
 * The real <img> row stays underneath for layout, hover, search engines and screen readers; it shows
 * by itself where WebGL2 is missing or motion is reduced.
 */
const FLARE = 0.72; // extra height at the very edge, as a share of the row's height
const ROOM = 0.4; // canvas above and below the row, same unit; must be at least FLARE / 2
const MAX = 32; // most pictures in a row, copies included

const VERT = `#version 300 es
in vec2 p; out vec2 v; void main() { v = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float; precision highp sampler2DArray;
in vec2 v; out vec4 o; uniform sampler2DArray img; uniform vec2 size, item; uniform float x, pitch, count, layers, zone, dpr; uniform float light[${MAX}];
vec4 row(vec2 p) {
  float i = floor(p.x / pitch), at = p.x - i * pitch;
  // The bend looks a little past both ends of the row: carry on with the pictures from the other end.
  float a = clamp(min(min(at, item.x - at), min(p.y, item.y - p.y)) * dpr + .5, 0., 1.) * light[int(mod(i, count))];
  return vec4(textureLod(img, vec3(vec2(at, p.y) / item, mod(i, layers)), 0.).rgb * a, a);
}
vec2 bend(vec2 px, float side, float t, float more) {
  return vec2(px.x - x + side * zone * t * (.42 + more * .06), (px.y - size.y * .5) / (1. + ${FLARE.toFixed(2)} * t * (1. + more * .09)) + item.y * .5);
}
void main() {
  vec2 px = v * size;
  float side = px.x < size.x * .5 ? -1. : 1., t = 1. - clamp(min(px.x, size.x - px.x) / zone, 0., 1.);
  t = t * t * (3. - 2. * t);
  if (t < .002) { o = row(bend(px, side, t, 0.)); return; }
  // Steps through the spectrum, each bent a little differently.
  vec3 sum = vec3(0.), all = vec3(0.); float a = 0.;
  for (int k = -7; k <= 7; k++) {
    float f = float(k) / 7.;
    vec3 w = max(vec3(0.), 1. - abs(f - vec3(-.8, 0., .8)) * 1.3);
    vec4 c = row(bend(px, side, t, f));
    sum += c.rgb * w; all += w; a += c.a;
  }
  o = vec4(sum / all, a / 15.);
  o.a = max(o.a, max(o.r, max(o.g, o.b)));
}`;

/** The picture at w×h device px, cropped like `object-fit: cover`. */
async function fitted(img: HTMLImageElement, w: number, h: number): Promise<TexImageSource> {
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight), sw = w / k, sh = h / k, sx = (img.naturalWidth - sw) / 2, sy = (img.naturalHeight - sh) / 2;
  try {
    // From the file, not the <img>: only then do browsers decode and resize away from the main thread.
    const file = await (await fetch(img.src)).blob();
    const b = await createImageBitmap(file, Math.round(sx), Math.round(sy), Math.round(sw), Math.round(sh), { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
    if (b.width === w && b.height === h) return b;
  } catch { /* older browsers */ }
  const c = document.createElement("canvas"), g = c.getContext("2d")!;
  c.width = w; c.height = h; g.imageSmoothingQuality = "high";
  g.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return c;
}
const nextFrame = () => new Promise<void>((r) => { requestAnimationFrame(() => r()); });

function createRow(canvas: HTMLCanvasElement, onLost: () => void) {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(program, s);
  }
  gl.bindAttribLocation(program, 0, "p");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const at = (n: string) => gl.getUniformLocation(program, n);
  const u = { size: at("size"), item: at("item"), x: at("x"), pitch: at("pitch"), count: at("count"), layers: at("layers"), zone: at("zone"), dpr: at("dpr"), light: at("light") };
  let tex: WebGLTexture | null = null, texKey = "", job = 0, dead = false;
  const lost = () => { if (!dead) { dead = true; onLost(); } };
  canvas.addEventListener("webglcontextlost", lost);
  return {
    /** Sizes in CSS px. */
    layout(w: number, h: number, item: [number, number], pitch: number, count: number, layers: number) {
      if (dead) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(u.size, w, h); gl.uniform2f(u.item, ...item);
      gl.uniform1f(u.pitch, pitch); gl.uniform1f(u.count, count); gl.uniform1f(u.layers, layers); gl.uniform1f(u.dpr, dpr);
      gl.uniform1f(u.zone, Math.min(260, Math.max(64, w * 0.17)));
    },
    /** Uploads the pictures at the size they appear, one per frame so scrolling stays smooth. True once new ones are in use. */
    async paint(item: [number, number], pictures: HTMLImageElement[]) {
      const dpr = Math.min(2, window.devicePixelRatio || 1), tw = Math.round(item[0] * dpr), th = Math.round(item[1] * dpr), key = `${tw}x${th}`;
      if (dead || key === texKey) return false;
      texKey = key;
      const mine = ++job, sources = await Promise.all(pictures.map((p) => fitted(p, tw, th)));
      if (dead || mine !== job) return false;
      const next = gl.createTexture()!, old = tex;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, next);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, tw, th, pictures.length);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
      for (let i = 0; i < sources.length; i++) {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, next);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, tw, th, 1, gl.RGBA, gl.UNSIGNED_BYTE, sources[i]);
        if ("close" in sources[i]) (sources[i] as ImageBitmap).close();
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, old); // the previous size stays in use meanwhile
        await nextFrame();
        if (dead) return false;
        if (mine !== job) { gl.deleteTexture(next); return false; }
      }
      if (old) gl.deleteTexture(old);
      tex = next;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      return true;
    },
    draw(x: number, light: Float32Array) {
      if (dead) return;
      gl.uniform1f(u.x, x); gl.uniform1fv(u.light, light);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    destroy() {
      canvas.removeEventListener("webglcontextlost", lost);
      if (!dead) gl.getExtension("WEBGL_lose_context")?.loseContext();
      dead = true;
    },
  };
}

const REST = 0.7; // brightness of a picture that isn't hovered

export function EdgeCarousel({ images, x, trackRef }: { images: { src: string; alt: string }[]; x: MotionValue<number>; trackRef: React.RefObject<HTMLDivElement> }) {
  const reduce = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const hot = useRef(-1);
  const wake = useRef(() => {});
  const awakeUntil = useRef(0);
  // Enough copies for the row to overflow the widest screens and still have somewhere to travel.
  const [copies, setCopies] = useState(1);
  const row = Array.from({ length: copies }, (_, c) => images.map((im, i) => ({ ...im, copy: c > 0, key: `${c}-${i}` }))).flat();

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const fit = () => {
      const a = el.children[0] as HTMLElement, b = el.children[1] as HTMLElement, set = (b.offsetLeft - a.offsetLeft) * images.length;
      if (set > 0) setCopies(Math.min(Math.floor(MAX / images.length), Math.max(1, Math.ceil((el.clientWidth + 640) / set))));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [trackRef, images.length]);

  useEffect(() => {
    const el = trackRef.current, cv = canvas.current;
    if (!el || !cv || reduce) return;
    let live = true, raf = 0, last = 0, visible = false, gl: ReturnType<typeof createRow> = null, pictures: HTMLImageElement[] = [];
    const light = new Float32Array(MAX).fill(REST);

    const frame = (now: number) => {
      raf = 0;
      if (!gl || !visible) return;
      const k = 1 - Math.exp(-Math.min(0.05, (now - last) / 1000) * 12);
      last = now;
      let busy = false;
      for (let i = 0; i < MAX; i++) {
        const to = i === hot.current ? 1 : REST, d = to - light[i];
        if (Math.abs(d) < 0.004) light[i] = to; else { light[i] += d * k; busy = true; }
      }
      gl.draw(x.get(), light);
      if (busy || now < awakeUntil.current) raf = requestAnimationFrame(frame);
    };
    const request = () => { if (!raf && gl && visible) { last = performance.now(); raf = requestAnimationFrame(frame); } };
    wake.current = request;

    const layout = () => {
      const a = el.children[0] as HTMLElement, b = el.children[1] as HTMLElement;
      if (!gl || !a?.offsetWidth || !b) return;
      const item: [number, number] = [a.offsetWidth, a.offsetHeight];
      gl.layout(cv.clientWidth, cv.clientHeight, item, b.offsetLeft - a.offsetLeft, Math.min(MAX, el.children.length), pictures.length);
      gl.draw(x.get(), light); // at once: resizing a canvas empties it
      gl.paint(item, pictures).then((done) => { if (live && done) { setReady(true); request(); } }, plain);
    };
    const plain = () => { if (live) setReady(false); gl = null; };
    const size = new ResizeObserver(layout);

    const near = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      near.disconnect();
      Promise.all(images.map((m) => loadImage(m.src))).then((p) => {
        if (!live) return;
        pictures = p;
        gl = createRow(cv, plain);
        if (!gl) return;
        size.observe(cv); // calls layout() straight away
      }, () => {});
    }, { rootMargin: "500px" });
    near.observe(el);
    const seen = new IntersectionObserver((entries) => { visible = entries[entries.length - 1].isIntersecting; request(); });
    seen.observe(cv);
    const off = x.on("change", request);
    return () => { live = false; cancelAnimationFrame(raf); near.disconnect(); seen.disconnect(); size.disconnect(); off(); gl?.destroy(); wake.current = () => {}; setReady(false); };
  }, [images, x, trackRef, reduce, copies]);

  // Safari drops what was drawn while the canvas was still transparent: keep drawing for a moment.
  useEffect(() => { if (ready) { awakeUntil.current = performance.now() + 300; wake.current(); } }, [ready]);

  return (
    <div className="relative">
      <motion.div ref={trackRef} className="flex gap-[16px] md:gap-[24px]" style={{ x, opacity: ready ? 0 : 1 }}>
        {row.map((w, i) => (
          <img
            key={w.key}
            src={w.src}
            alt={w.copy ? "" : w.alt}
            aria-hidden={w.copy || undefined}
            loading="lazy"
            decoding="async"
            onMouseEnter={() => { hot.current = i; wake.current(); }}
            onMouseLeave={() => { hot.current = -1; wake.current(); }}
            className="w-[240px] md:w-[408px] h-[180px] md:h-[300px] object-cover opacity-70 shrink-0 transition-opacity duration-300 hover:opacity-100"
          />
        ))}
      </motion.div>
      {!reduce && (
        <canvas
          key={copies}
          ref={canvas}
          aria-hidden="true"
          className="absolute left-0 w-full pointer-events-none"
          style={{ top: `${-ROOM * 100}%`, height: `${(1 + ROOM * 2) * 100}%`, opacity: ready ? 1 : 0 }}
        />
      )}
    </div>
  );
}
