// Pictures that behave like cloth. A pointer moving over one leaves a raised path in a small height
// map; the picture is drawn through it, pushed aside and lit by its slopes, so folds run through it
// and its edges bend, then settle. Pictures appear by blooming from the middle with a torn, cloudy
// edge, over whatever was there. Plain WebGL2, no library; the loop sleeps when nothing moves.

export const FABRIC_MARGIN = 96; // px of canvas around the picture, for bent edges and strokes that start outside it

const APPEAR = 0.85; // s
const VANISH = 0.5; // s
const SETTLE = 3.6; // s without a stroke after which the cloth counts as flat

const QUAD = `#version 300 es
in vec2 p; out vec2 v; uniform float flip;
void main() { v = p * .5 + .5; if (flip > .5) v.y = 1. - v.y; gl_Position = vec4(p, 0., 1.); }`;

// Height (z) and drift (xy, px/s) of the cloth. Drift carries the height along, which bunches slopes
// up into creases instead of leaving a plain dent.
const CLOTH = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 v; out vec4 o; uniform sampler2D cloth; uniform vec2 size, a, b, speed; uniform float radius, push, dt;
void main() {
  vec2 px = v * size, e = 1.5 / vec2(textureSize(cloth, 0));
  vec2 at = (px - texture(cloth, v).xy * dt) / size;
  vec4 c = texture(cloth, at);
  vec4 near = texture(cloth, at + vec2(e.x, 0.)) + texture(cloth, at - vec2(e.x, 0.)) + texture(cloth, at + vec2(0., e.y)) + texture(cloth, at - vec2(0., e.y));
  c = mix(c, near * .25, .07);
  c.xy *= exp(-3.2 * dt);
  c.z *= exp(-1.45 * dt);
  vec2 ab = b - a;
  float d = distance(px, a + ab * clamp(dot(px - a, ab) / max(dot(ab, ab), 1e-4), 0., 1.));
  float f = (1. - smoothstep(radius * .4, radius, d)) * push;
  c.z += (1. - c.z) * f;
  c.xy += (speed - c.xy) * f * .5;
  o = c;
}`;

const PICTURE = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 v; out vec4 o; uniform sampler2D cloth, img; uniform vec2 size; uniform vec4 box; uniform vec2 origin; uniform float bloom, seed, dpr;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f *= f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float fbm(vec2 p) { float s = 0., k = .5; for (int i = 0; i < 5; i++) { s += k * noise(p); p = p * 2.07 + 17.3; k *= .5; } return s; }
void main() {
  vec2 px = v * size, e = 1.5 / vec2(textureSize(cloth, 0)), w = 2. * e * size;
  vec2 slope = vec2(texture(cloth, v + vec2(e.x, 0.)).z - texture(cloth, v - vec2(e.x, 0.)).z, texture(cloth, v + vec2(0., e.y)).z - texture(cloth, v - vec2(0., e.y)).z) / w;
  // The edges bend freely; further in the picture moves less, so a face stays a face under a fold.
  vec2 rim = min(px - box.xy, box.xy + box.zw - px);
  float give = mix(230., 85., smoothstep(0., 64., min(rim.x, rim.y)));
  vec2 q = (px + slope * give - box.xy) / box.zw, edge = min(q, 1. - q) * box.zw;
  float a = clamp(min(edge.x, edge.y) * dpr + .5, 0., 1.);
  if (a <= 0.) { o = vec4(0.); return; }
  vec3 col = texture(img, q).rgb;
  // Light from the lower right: the far slope of a fold falls into shade, the near one catches it.
  float lit = dot(slope, normalize(vec2(-.55, -.83))) * 17.;
  col = lit < 0. ? col * (1. + max(lit, -1.) * .62) : col + (1. - col) * min(lit, 1.) * .3 * (.35 + .65 * dot(col, vec3(.3, .59, .11)));
  if (bloom < 1.) {
    // Measured in the picture's own size, up to a point: a large one gets more torn edge, not a coarser one.
    float unit = min(min(box.z, box.w), 460.);
    vec2 c = (px - box.xy - origin) / unit;
    float far = length(max(origin, box.zw - origin)) / unit;
    float torn = (fbm(c * 5. + seed) - .5) * .5 + (fbm(vec2(c.x * 26., c.y * 13.) + seed * 3.) - .5) * .22;
    float reach = bloom * (far + .42) - .16;
    float soft = mix(.14, .035, smoothstep(0., .5, bloom));
    a *= 1. - smoothstep(reach - soft, reach + .012, length(c) + torn);
  }
  o = vec4(col * a, a);
}`;

type Layer = { tex: WebGLTexture; source: HTMLImageElement; bloom: number; seconds: number; origin?: [number, number]; seed: number; leaving: boolean };
type Program = { program: WebGLProgram; at: Record<string, WebGLUniformLocation | null> };

const easeOut = (t: number) => 1 - Math.pow(1 - t, 2.4);

export class Fabric {
  private gl: WebGL2RenderingContext;
  private programs: { cloth: Program; picture: Program };
  private maps: { tex: WebGLTexture; fbo: WebGLFramebuffer }[] = [];
  private mapSize = [0, 0];
  private layers: Layer[] = [];
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private calm = Infinity; // seconds since the last stroke
  private strokes: { a: [number, number]; b: [number, number]; ms: number }[] = [];
  private from: { x: number; y: number; t: number } | null = null;
  private sweepTimer = 0;
  private dead = false;

  /** Called whenever the cloth is flat and no picture is appearing or leaving. */
  onRest?: () => void;
  /** Called if the browser takes the graphics context away. */
  onLost?: () => void;

  /** Returns null where WebGL2 or float render targets are missing; show a plain image then. */
  static create(canvas: HTMLCanvasElement, radius: number): Fabric | null {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl || !(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"))) return null;
    try { return new Fabric(canvas, gl, radius); } catch { return null; }
  }

  private constructor(private canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, private radius: number) {
    this.gl = gl;
    const compile = (frag: string): Program => {
      const program = gl.createProgram()!;
      for (const [type, src] of [[gl.VERTEX_SHADER, QUAD], [gl.FRAGMENT_SHADER, frag]] as const) {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        gl.attachShader(program, s);
      }
      gl.bindAttribLocation(program, 0, "p");
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("fabric shader");
      const at: Program["at"] = {};
      for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(program, i)!.name; at[n] = gl.getUniformLocation(program, n); }
      return { program, at };
    };
    this.programs = { cloth: compile(CLOTH), picture: compile(PICTURE) };
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    canvas.addEventListener("webglcontextlost", this.lost);
  }

  private lost = () => { if (this.dead) return; cancelAnimationFrame(this.raf); this.dead = true; this.onLost?.(); };

  private texture(filter: number) {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  /** Size of the picture itself, in CSS px. The canvas is FABRIC_MARGIN larger on every side. */
  resize(w: number, h: number) {
    const gl = this.gl, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.dead || !w || !h || (w === this.w && h === this.h && dpr === this.dpr)) return;
    this.w = w; this.h = h; this.dpr = dpr;
    const fw = w + FABRIC_MARGIN * 2, fh = h + FABRIC_MARGIN * 2;
    this.canvas.width = Math.round(fw * dpr);
    this.canvas.height = Math.round(fh * dpr);
    this.maps.forEach((m) => { gl.deleteTexture(m.tex); gl.deleteFramebuffer(m.fbo); });
    this.mapSize = [Math.round(fw / 2), Math.round(fh / 2)];
    this.maps = [0, 1].map(() => {
      const tex = this.texture(gl.LINEAR), fbo = gl.createFramebuffer()!;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, this.mapSize[0], this.mapSize[1], 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fbo };
    });
    this.flatten();
    this.layers.forEach((l) => this.upload(l));
    this.draw();
  }

  private flatten() {
    const gl = this.gl;
    gl.clearColor(0, 0, 0, 0);
    for (const m of this.maps) { gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo); gl.clear(gl.COLOR_BUFFER_BIT); }
    this.calm = Infinity;
  }

  /** Paints the picture at exactly its size on screen, cropped like `object-fit: cover`. */
  private upload(l: Layer) {
    const gl = this.gl, c = document.createElement("canvas"), img = l.source;
    c.width = Math.round(this.w * this.dpr);
    c.height = Math.round(this.h * this.dpr);
    const g = c.getContext("2d")!, k = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight);
    const iw = img.naturalWidth * k, ih = img.naturalHeight * k;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, (c.width - iw) / 2, (c.height - ih) / 2, iw, ih);
    gl.bindTexture(gl.TEXTURE_2D, l.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
  }

  /** Shows a decoded picture over the current one: blooming from `origin` (px, default the middle), or at once. */
  show(source: HTMLImageElement, bloom = true, { origin, seconds = APPEAR }: { origin?: [number, number]; seconds?: number } = {}) {
    if (this.dead || !this.w) return;
    const top = this.layers[this.layers.length - 1];
    if (top && top.source === source && !top.leaving) return;
    const layer: Layer = { tex: this.texture(this.gl.LINEAR), source, bloom: bloom ? 0 : 1, seconds, origin, seed: Math.random() * 40, leaving: false };
    this.upload(layer);
    this.layers.push(layer);
    if (bloom) this.wake(); else this.draw();
  }

  /** The pictures shrink away the way they came. */
  hide() {
    if (this.dead) return;
    this.layers.forEach((l) => { l.leaving = true; });
    this.wake();
  }

  /** Takes the pictures away at once. */
  clear() {
    if (this.dead) return;
    this.layers.forEach((l) => this.gl.deleteTexture(l.tex));
    this.layers = [];
    this.draw();
  }

  get empty() { return !this.layers.some((l) => !l.leaving); }

  /** Feeds the pointer's position, in px from the picture's top left corner. */
  point(x: number, y: number) {
    if (this.dead || !this.w) return;
    const m = FABRIC_MARGIN, now = performance.now(), prev = this.from;
    const near = x > -m && y > -m && x < this.w + m && y < this.h + m;
    this.from = near ? { x, y, t: now } : null;
    if (!near || !prev || now - prev.t > 250) return;
    this.strokes.push({ a: [prev.x + m, prev.y + m], b: [x + m, y + m], ms: Math.max(4, now - prev.t) });
    if (this.strokes.length > 24) this.strokes.shift();
    this.wake();
  }
  lift() { this.from = null; }

  /** One slow stroke across the picture by itself, as a hint that it is soft. A real pointer cuts it short. */
  sweep(ms = 1100) {
    const start = performance.now();
    const step = () => {
      const t = (performance.now() - start) / ms;
      if (this.dead || t > 1) { this.lift(); return; }
      const k = t * t * (3 - 2 * t);
      this.point(this.w * (-0.1 + 1.2 * k), this.h * (0.62 - 0.2 * k + 0.1 * Math.sin(k * 7)));
      this.sweepTimer = requestAnimationFrame(step);
    };
    step();
  }
  stopSweep() { if (this.sweepTimer) { cancelAnimationFrame(this.sweepTimer); this.sweepTimer = 0; this.lift(); } }

  private wake() { if (!this.raf && !this.dead) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); } }

  private frame = (now: number) => {
    this.raf = 0;
    const real = Math.max(0.001, (now - this.last) / 1000);
    const dt = Math.min(0.034, real); // the cloth needs small steps to stay stable
    const bloomDt = Math.min(0.15, real); // appearing keeps its length on slow devices
    this.last = now;
    if (this.strokes.length) this.calm = 0; else this.calm += dt;
    if (this.calm < SETTLE) this.stepCloth(dt); else if (this.calm !== Infinity) this.flatten();
    let busy = this.calm < SETTLE;
    for (const l of this.layers) {
      if (l.leaving) l.bloom -= bloomDt / VANISH; else if (l.bloom < 1) l.bloom = Math.min(1, l.bloom + bloomDt / l.seconds);
      busy = busy || l.leaving || l.bloom < 1;
    }
    // Drop pictures that are gone, or fully covered by a newer one.
    const cover = this.layers.map((l) => l.bloom >= 1 && !l.leaving).lastIndexOf(true);
    this.layers = this.layers.filter((l, i) => { const keep = l.bloom > 0 && i >= cover; if (!keep) this.gl.deleteTexture(l.tex); return keep; });
    this.draw();
    if (busy) this.raf = requestAnimationFrame(this.frame);
    else this.onRest?.();
  };

  private bind(p: Program, target: WebGLFramebuffer | null, w: number, h: number) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.program);
    gl.uniform1f(p.at.flip, target ? 0 : 1);
    gl.uniform1i(p.at.cloth, 0);
    if (p.at.size) gl.uniform2f(p.at.size, this.w + FABRIC_MARGIN * 2, this.h + FABRIC_MARGIN * 2);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.maps[0].tex);
  }

  private stepCloth(dt: number) {
    const gl = this.gl, p = this.programs.cloth;
    gl.disable(gl.BLEND);
    // One pass per stroke since the last frame, sharing the frame's time between them.
    const strokes = this.strokes.splice(0), n = Math.max(1, strokes.length);
    for (let i = 0; i < n; i++) {
      const s = strokes[i];
      this.bind(p, this.maps[1].fbo, this.mapSize[0], this.mapSize[1]);
      gl.uniform1f(p.at.dt, dt / n);
      gl.uniform1f(p.at.radius, this.radius);
      const dx = s ? s.b[0] - s.a[0] : 0, dy = s ? s.b[1] - s.a[1] : 0, len = Math.hypot(dx, dy);
      const speed = s ? Math.min(190, (len / s.ms) * 1000 * 0.16) : 0;
      gl.uniform2f(p.at.a, s ? s.a[0] : -999, s ? s.a[1] : -999);
      gl.uniform2f(p.at.b, s ? s.b[0] : -999, s ? s.b[1] : -999);
      gl.uniform2f(p.at.speed, len ? (dx / len) * speed : 0, len ? (dy / len) * speed : 0);
      gl.uniform1f(p.at.push, s ? Math.min(0.5, len / 22) : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.maps.reverse();
    }
  }

  private draw() {
    const gl = this.gl, m = FABRIC_MARGIN;
    if (this.dead || !this.w) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    const p = this.programs.picture;
    for (const l of this.layers) {
      this.bind(p, null, this.canvas.width, this.canvas.height);
      gl.uniform4f(p.at.box, m, m, this.w, this.h);
      gl.uniform1f(p.at.bloom, l.leaving ? Math.max(0, Math.min(0.999, l.bloom)) : l.bloom >= 1 ? 1 : easeOut(l.bloom));
      gl.uniform2f(p.at.origin, l.origin?.[0] ?? this.w / 2, l.origin?.[1] ?? this.h / 2);
      gl.uniform1f(p.at.seed, l.seed);
      gl.uniform1f(p.at.dpr, this.dpr);
      gl.uniform1i(p.at.img, 1);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, l.tex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  destroy() {
    if (!this.dead) this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.dead = true;
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.sweepTimer);
    this.canvas.removeEventListener("webglcontextlost", this.lost);
  }
}
