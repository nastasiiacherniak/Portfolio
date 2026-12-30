import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { Fabric, FABRIC_MARGIN } from "./fabric";

export const fabricFrame: React.CSSProperties = {
  position: "absolute", left: -FABRIC_MARGIN, top: -FABRIC_MARGIN,
  width: `calc(100% + ${FABRIC_MARGIN * 2}px)`, height: `calc(100% + ${FABRIC_MARGIN * 2}px)`,
  maxWidth: "none", pointerEvents: "none",
};
export const loadImage = (src: string) => { const i = new Image(); i.src = src; return i.decode().then(() => i); };

/** Follows the pointer across the page rather than over the element: text lies on top of the hero photo. */
function followPointer(el: HTMLElement, fabric: () => Fabric | null) {
  const move = (e: PointerEvent) => {
    const f = fabric();
    if (!f) return;
    f.stopSweep();
    const r = el.getBoundingClientRect();
    f.point(e.clientX - r.left, e.clientY - r.top);
  };
  const lift = () => fabric()?.lift();
  window.addEventListener("pointermove", move, { passive: true });
  window.addEventListener("pointercancel", lift);
  window.addEventListener("pointerup", lift);
  return () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointercancel", lift);
    window.removeEventListener("pointerup", lift);
  };
}

/**
 * A picture made of cloth (see fabric.ts). The real <img> stays in place for search engines, screen
 * readers and browsers that can't draw the effect; the canvas covers it once it is ready.
 * `appear`: "at-once", or "in-view" to bloom when it is scrolled to. `hint`: ripple once by itself.
 */
export function FabricImage({ src, alt, className = "", appear = "at-once", hint = false, priority = false }: {
  src: string; alt: string; className?: string; appear?: "at-once" | "in-view"; hint?: boolean; priority?: boolean;
}) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLCanvasElement | null>(null);
  // "wait": bloom to come, nothing shown yet. "cloth": the canvas is drawing. "plain": just the image.
  const [mode, setMode] = useState<"plain" | "wait" | "cloth">(appear === "in-view" ? "wait" : "plain");
  const [canvas, setCanvas] = useState(true);

  useEffect(() => {
    const el = box.current;
    if (!el || !host) return;
    if (reduce) { setMode("plain"); return; }
    let live = true, fabric: Fabric | null = null, timer = 0;
    const touch = window.matchMedia("(hover: none)").matches;
    const plain = () => { if (live) { setMode("plain"); setCanvas(false); } };
    const size = new ResizeObserver(() => fabric?.resize(el.clientWidth, el.clientHeight));

    const start = async () => {
      try {
        const img = await loadImage(src);
        if (!live || !el.clientWidth) return;
        fabric = Fabric.create(host, 46);
        if (!fabric) return plain();
        fabric.onLost = plain;
        fabric.resize(el.clientWidth, el.clientHeight);
        size.observe(el);
        fabric.show(img, appear === "in-view");
        setMode("cloth");
        if (hint) timer = window.setTimeout(() => { if (el.getBoundingClientRect().bottom > 0) fabric?.sweep(); }, 1300);
        // Nothing hovers on a touch screen: once a thumbnail is in, the plain image takes over again.
        if (touch && appear === "in-view") fabric.onRest = () => { fabric?.destroy(); fabric = null; plain(); };
      } catch { plain(); }
    };

    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      start();
    }, { threshold: appear === "in-view" ? 0.3 : 0 });
    seen.observe(el);
    const unfollow = followPointer(el, () => fabric);
    return () => {
      live = false;
      window.clearTimeout(timer);
      seen.disconnect();
      size.disconnect();
      unfollow();
      fabric?.destroy();
    };
  }, [host, src, appear, hint, reduce]);

  return (
    <div ref={box} className={`relative ${className}`}>
      <img
        src={src}
        alt={alt}
        decoding="async"
        {...(priority ? { fetchpriority: "high" } : { loading: "lazy" as const })}
        className="absolute inset-0 w-full h-full object-cover"
        style={{ opacity: mode === "plain" || reduce ? 1 : 0 }}
      />
      {canvas && !reduce && <canvas ref={setHost} aria-hidden="true" style={fabricFrame} />}
    </div>
  );
}

/**
 * The picture beside the project list: blooms in for the active project, and over the previous one
 * when the pointer moves on. `active` null lets it shrink away.
 */
export function FabricStage({ images, active, onEmpty }: { images: { src: string; alt: string }[]; active: number | null; onEmpty?: () => void }) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fabric = useRef<Fabric | null>(null);
  const pictures = useRef<(HTMLImageElement | null)[]>([]);
  const wanted = useRef(active);
  const empty = useRef(onEmpty);
  empty.current = onEmpty;
  const [plain, setPlain] = useState(false);
  const flat = plain || !!reduce;

  useEffect(() => {
    const el = box.current;
    if (!el || !canvas.current || reduce) return;
    let live = true;
    const show = () => { const i = wanted.current, img = i === null ? null : pictures.current[i]; if (img) fabric.current?.show(img); };
    // Started once the list comes near, so the pictures are ready before the first hover.
    const near = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      near.disconnect();
      const f = Fabric.create(canvas.current!, 44);
      if (!f) { setPlain(true); return; }
      fabric.current = f;
      f.onLost = () => setPlain(true);
      f.onRest = () => { if (f.empty) empty.current?.(); };
      f.resize(el.clientWidth, el.clientHeight);
      images.forEach((m, i) => loadImage(m.src).then((img) => { if (!live) return; pictures.current[i] = img; if (wanted.current === i) show(); }, () => {}));
    }, { rootMargin: "600px" });
    near.observe(el.closest("section") ?? el);
    const unfollow = followPointer(el, () => (wanted.current === null ? null : fabric.current));
    return () => { live = false; near.disconnect(); unfollow(); fabric.current?.destroy(); fabric.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduce]);

  useEffect(() => {
    wanted.current = active;
    const f = fabric.current;
    if (!f) { if (active === null) empty.current?.(); return; }
    if (active === null) f.hide();
    else if (pictures.current[active]) f.show(pictures.current[active]!);
  }, [active]);

  return (
    <div ref={box} role={active === null ? undefined : "img"} aria-label={active === null ? undefined : images[active].alt} className="relative w-full h-full">
      {flat
        ? images.map((m, i) => <img key={m.src} src={m.src} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover transition-opacity duration-300" style={{ opacity: active === i ? 1 : 0 }} />)
        : <canvas ref={canvas} aria-hidden="true" style={fabricFrame} />}
    </div>
  );
}
