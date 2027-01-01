import { useEffect, useRef } from "react";
import type { Season } from "./Seasons";

// Seasonal weather over the whole Playground scene: snow, sakura petals, a light sun shower and
// falling leaves. Everything is painted on two canvases: `back`, just above the photo, holds nearly
// all of it; `front` holds a few large, soft shapes that pass in front of the camera for depth (none for rain).
// Shapes are drawn once into small sprites and then stamped, so a frame costs very little.

type Kind = {
  /** How many at 1440 x 900 (fewer on small screens). */
  back: number;
  front: number;
  /** Size in px at the far and near end of the back layer, then in the front layer. */
  size: [number, number];
  frontSize: number;
  /** Falling speed in px/s, far and near. */
  fall: [number, number];
  /** Sideways drift in px/s, and how far it sways, in px. */
  drift: number;
  sway: number;
  /** Turning speed in rad/s; `flip` tumbles the shape, `rock` swings it like a leaf instead. */
  spin: number;
  flip: boolean;
  rock: number;
  alpha: [number, number];
  frontAlpha: number;
};

const KINDS: Record<Season, Kind> = {
  winter: { back: 150, front: 7, size: [4, 12], frontSize: 26, fall: [26, 74], drift: 9, sway: 14, spin: 0, flip: false, rock: 0, alpha: [0.6, 1], frontAlpha: 0.6 },
  spring: { back: 38, front: 3, size: [12, 24], frontSize: 44, fall: [34, 66], drift: 34, sway: 22, spin: 0.9, flip: true, rock: 0, alpha: [0.8, 1], frontAlpha: 0.6 },
  summer: { back: 130, front: 0, size: [16, 34], frontSize: 0, fall: [760, 1150], drift: -120, sway: 0, spin: 0, flip: false, rock: 0, alpha: [0.24, 0.55], frontAlpha: 0 },
  autumn: { back: 20, front: 2, size: [18, 36], frontSize: 76, fall: [40, 78], drift: 16, sway: 46, spin: 0.25, flip: true, rock: 0.7, alpha: [0.92, 1], frontAlpha: 0.6 },
};

const START_DELAY = 1100; // ms; lets the scene come out of its opening blur first
const FADE = 1.4; // s; the old weather fades out while the new one fades in
const SPRITE = 96; // px

// ---------- sprites ----------

type Sprite = HTMLCanvasElement;
type Draw = (g: CanvasRenderingContext2D) => void;

/** Paints `draw` (in a -50..50 box) into a sprite. `soft` gives an out-of-focus silhouette instead. */
function sprite(draw: Draw, soft?: string): Sprite {
  const c = document.createElement("canvas");
  c.width = c.height = SPRITE;
  const g = c.getContext("2d")!;
  if (soft) {
    // The shadow of a shape painted off-canvas: a blur that also works in Safari, which has no ctx.filter.
    g.shadowColor = soft;
    g.shadowBlur = 13;
    g.shadowOffsetX = SPRITE * 4;
    g.translate(SPRITE / 2 - SPRITE * 4, SPRITE / 2);
    g.scale(0.7, 0.7);
  } else {
    g.translate(SPRITE / 2, SPRITE / 2);
    g.scale(SPRITE / 104, SPRITE / 104);
  }
  draw(g);
  return c;
}

const flake: Draw = (g) => {
  const r = g.createRadialGradient(0, 0, 0, 0, 0, 48);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.45, "rgba(255,255,255,.95)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.beginPath();
  g.arc(0, 0, 48, 0, Math.PI * 2);
  g.fill();
};

/** One sakura petal: narrow at the base, notched at the tip. */
const petal = (tip: string, base: string): Draw => (g) => {
  const fill = g.createLinearGradient(0, -46, 0, 46);
  fill.addColorStop(0, tip);
  fill.addColorStop(1, base);
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(0, 46);
  g.bezierCurveTo(-34, 24, -42, -22, -15, -46);
  g.quadraticCurveTo(-5, -44, 0, -32);
  g.quadraticCurveTo(5, -44, 15, -46);
  g.bezierCurveTo(42, -22, 34, 24, 0, 46);
  g.fill();
  g.strokeStyle = "rgba(214,96,140,.35)";
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, 38);
  g.quadraticCurveTo(3, 8, 0, -20);
  g.stroke();
};

const veins = (g: CanvasRenderingContext2D, color: string, lines: number[][]) => {
  g.strokeStyle = color;
  g.lineCap = "round";
  lines.forEach(([x1, y1, x2, y2], i) => {
    g.lineWidth = i ? 2 : 3.4;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  });
};

/** A birch-like leaf with a stalk. */
const birch = (light: string, dark: string, vein: string): Draw => (g) => {
  const fill = g.createLinearGradient(-30, -20, 30, 20);
  fill.addColorStop(0, light);
  fill.addColorStop(1, dark);
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(0, -48);
  g.bezierCurveTo(30, -26, 36, 10, 0, 30);
  g.bezierCurveTo(-36, 10, -30, -26, 0, -48);
  g.fill();
  veins(g, vein, [[0, 48, 0, -38], [0, 14, 17, 0], [0, 14, -17, 0], [0, -4, 16, -17], [0, -4, -16, -17]]);
};

/** A five-pointed maple leaf. */
const MAPLE = [[0, -48], [8, -28], [20, -34], [18, -14], [44, -18], [36, -4], [46, 6], [22, 14], [24, 26], [4, 22], [0, 28]];
const maple = (light: string, dark: string, vein: string): Draw => (g) => {
  const fill = g.createLinearGradient(-30, -40, 30, 30);
  fill.addColorStop(0, light);
  fill.addColorStop(1, dark);
  g.fillStyle = g.strokeStyle = fill;
  g.lineJoin = "round";
  g.lineWidth = 3;
  g.beginPath();
  MAPLE.forEach(([x, y]) => g.lineTo(x, y));
  [...MAPLE].reverse().forEach(([x, y]) => g.lineTo(-x, y));
  g.closePath();
  g.fill();
  g.stroke();
  veins(g, vein, [[0, 48, 0, -36], [0, 20, 34, -10], [0, 20, -34, -10], [0, 22, 18, 20], [0, 22, -18, 20]]);
};

/** The sprites of a season: [sharp ones, soft ones]. Rain is drawn as plain lines and needs none. */
function sprites(season: Season): [Sprite[], Sprite[]] {
  if (season === "winter") return [[sprite(flake)], [sprite(flake)]];
  if (season === "spring") {
    const shapes = [petal("#ffdbe7", "#f59bbb"), petal("#fff0f4", "#f8b4cb"), petal("#fcc3d6", "#ec83aa")];
    return [shapes.map((d) => sprite(d)), [sprite(shapes[0], "#f9bdd1")]];
  }
  if (season === "autumn") {
    const m = maple("#ef8a3a", "#c4481c", "rgba(110,36,10,.45)"), b = birch("#f6c65a", "#d98a22", "rgba(130,74,10,.45)");
    return [
      [m, b, maple("#d9542f", "#96281b", "rgba(80,14,10,.45)"), birch("#e79a43", "#b45a1e", "rgba(96,40,8,.45)")].map((d) => sprite(d)),
      [sprite(m, "#d8692c"), sprite(b, "#e3a53c")],
    ];
  }
  return [[], []];
}

// ---------- particles ----------

type Particle = { x: number; y: number; depth: number; front: boolean; seed: number; turn: number; spin: number; sprite: number };
/** One season's particles. While `leaving` it only fades out. */
type Fall = { season: Season; kind: Kind; art: [Sprite[], Sprite[]]; list: Particle[]; alpha: number; leaving: boolean };

const mix = ([a, b]: [number, number], t: number) => a + (b - a) * t;

function startFall(season: Season, w: number, h: number, share: number): Fall {
  const kind = KINDS[season];
  const make = (front: boolean): Particle => ({
    x: Math.random() * w,
    y: Math.random() * h,
    depth: front ? 1 : Math.random(),
    front,
    seed: Math.random() * Math.PI * 2,
    turn: Math.random() * Math.PI * 2,
    spin: (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.8),
    sprite: Math.floor(Math.random() * 12),
  });
  const list = [
    ...Array.from({ length: Math.round(kind.back * share) }, () => make(false)),
    ...Array.from({ length: Math.ceil(kind.front * share) }, () => make(true)),
  ];
  return { season, kind, art: sprites(season), list, alpha: 0, leaving: false };
}

/** `season` follows the backdrop (`null`: the weather clears up); `paused` freezes it while a project window covers it. */
export function Weather({ season, paused }: { season: Season | null; paused: boolean }) {
  const back = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  const api = useRef<{ show: (s: Season | null) => void; pause: (p: boolean) => void }>();
  const first = useRef({ season, paused });

  useEffect(() => {
    const layers = [back.current!, front.current!];
    const ctx = layers.map((c) => c.getContext("2d")!);
    if (!ctx[0] || !ctx[1]) return;
    // Soft moving shapes don't need full sharpness, and the front layer is blurred anyway.
    const scales = [Math.min(1.5, window.devicePixelRatio || 1), 1];
    let w = 0, h = 0, raf = 0, last = 0, time = 0;
    let falls: Fall[] = [];
    let season = first.current.season, stopped = first.current.paused, ready = false;
    let frames = 0, spent = 0, settle = 3, thin = 1;

    /** Share of the full number of particles: fewer on small screens, and after a slowdown. */
    const share = () => Math.min(1.3, Math.max(0.4, (w * h) / (1440 * 900))) * thin;

    const resize = () => {
      const nw = layers[0].clientWidth, nh = layers[0].clientHeight;
      if (!nw || !nh || (nw === w && nh === h)) return;
      falls.forEach((f) => f.list.forEach((p) => { p.x *= nw / (w || nw); p.y *= nh / (h || nh); }));
      w = nw;
      h = nh;
      layers.forEach((c, i) => { c.width = Math.round(w * scales[i]); c.height = Math.round(h * scales[i]); });
    };

    // If the device can't keep up, thin the weather out: to half below ~42 fps, to a quarter below ~25.
    const watchSpeed = (dt: number) => {
      if (settle > 0) { settle -= dt; return; }
      frames++;
      spent += dt;
      if (spent < 2) return;
      const ms = (spent / frames) * 1000;
      frames = spent = 0;
      const next = ms > 40 ? 0.25 : ms > 24 ? 0.5 : 1;
      if (next >= thin) return;
      falls.forEach((f) => { f.list = f.list.filter(() => Math.random() < next / thin); });
      thin = next;
    };

    const move = (f: Fall, p: Particle, dt: number) => {
      const k = f.kind, near = p.front ? 1.5 : 0.55 + p.depth * 0.45;
      p.y += mix(k.fall, p.depth) * (p.front ? 1.35 : 1) * dt;
      // A slow breeze, shared by everything, that comes and goes.
      p.x += k.drift * near * (0.7 + 0.5 * Math.sin(time * 0.23)) * dt;
      p.turn += k.spin * p.spin * dt;
      const m = (p.front ? k.frontSize : k.size[1]) + k.sway;
      if (p.y > h + m) { p.y = -m; p.x = Math.random() * w; }
      if (p.x > w + m) p.x = -m;
      else if (p.x < -m) p.x = w + m;
    };

    const paintRain = (f: Fall) => {
      // Three passes by depth, each one path: far cheaper than a stroke per drop. All of it stays
      // behind the title, where a streak would look like a scratch on the letters.
      const k = f.kind, g = ctx[0], lean = k.drift / mix(k.fall, 0.5);
      g.strokeStyle = "#f4faff";
      for (let band = 0; band < 3; band++) {
        const t = (band + 0.5) / 3;
        g.globalAlpha = f.alpha * mix(k.alpha, t);
        g.lineWidth = 0.8 + t * 0.7;
        g.beginPath();
        for (const p of f.list) {
          if (Math.min(2, Math.floor(p.depth * 3)) !== band) continue;
          const len = mix(k.size, p.depth);
          g.moveTo(p.x, p.y);
          g.lineTo(p.x - lean * len, p.y - len);
        }
        g.stroke();
      }
    };

    const paint = (f: Fall) => {
      const k = f.kind;
      for (const p of f.list) {
        const i = p.front ? 1 : 0, g = ctx[i], s = scales[i], art = f.art[i];
        const swing = time * (0.7 + (p.seed % 1) * 0.5) + p.seed;
        const size = (p.front ? k.frontSize : mix(k.size, p.depth)) / SPRITE * s;
        const angle = p.turn + Math.cos(swing) * k.rock;
        // Tumbling: the shape narrows as it turns edge-on, but never quite disappears.
        const flat = k.flip ? 0.35 + 0.65 * Math.abs(Math.cos(swing * 0.8 + p.seed)) : 1;
        const cos = Math.cos(angle) * size, sin = Math.sin(angle) * size;
        g.globalAlpha = f.alpha * (p.front ? k.frontAlpha : mix(k.alpha, p.depth));
        g.setTransform(cos * flat, sin * flat, -sin, cos, (p.x + Math.sin(swing) * k.sway) * s, p.y * s);
        g.drawImage(art[p.sprite % art.length], -SPRITE / 2, -SPRITE / 2);
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const gap = last ? (now - last) / 1000 : 0;
      last = now;
      const dt = Math.min(0.05, gap); // after a hiccup, carry on instead of jumping
      time += dt;
      if (gap > 0 && gap < 0.5) watchSpeed(gap);
      ctx.forEach((g, i) => {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, layers[i].width, layers[i].height);
      });
      falls = falls.filter((f) => !f.leaving || f.alpha > 0);
      if (!falls.length) { cancelAnimationFrame(raf); return; } // clear sky: nothing to paint
      for (const f of falls) {
        f.alpha = Math.min(1, Math.max(0, f.alpha + (f.leaving ? -dt : dt) / FADE));
        ctx.forEach((g, i) => g.setTransform(scales[i], 0, 0, scales[i], 0, 0));
        f.list.forEach((p) => move(f, p, dt));
        if (f.season === "summer") paintRain(f);
        else paint(f);
      }
    };

    const run = () => {
      cancelAnimationFrame(raf);
      last = 0;
      frames = spent = 0;
      if (ready && !stopped && !document.hidden && falls.length) raf = requestAnimationFrame(frame);
    };
    const show = (s: Season | null) => {
      season = s;
      if (!ready || falls.some((f) => f.season === s && !f.leaving)) return;
      const idle = !falls.length;
      falls.forEach((f) => { f.leaving = true; });
      if (s) falls.push(startFall(s, w, h, share()));
      if (idle) run();
    };

    resize();
    const size = new ResizeObserver(resize);
    size.observe(layers[0]);
    document.addEventListener("visibilitychange", run);
    const start = window.setTimeout(() => { ready = true; show(season); }, START_DELAY);
    api.current = { show, pause: (p) => { if (p !== stopped) { stopped = p; run(); } } };
    return () => {
      window.clearTimeout(start);
      cancelAnimationFrame(raf);
      size.disconnect();
      document.removeEventListener("visibilitychange", run);
      api.current = undefined;
    };
  }, []);

  useEffect(() => { api.current?.show(season); }, [season]);
  useEffect(() => { api.current?.pause(paused); }, [paused]);

  return (
    <>
      <canvas ref={back} aria-hidden="true" className="pg-weather absolute inset-0 z-[1] w-full h-full pointer-events-none" />
      <canvas ref={front} aria-hidden="true" className="pg-weather absolute inset-0 z-[12] w-full h-full pointer-events-none" />
    </>
  );
}
