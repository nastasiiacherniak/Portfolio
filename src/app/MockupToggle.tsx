import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { Fabric } from "./fabric";
import { fabricFrame, loadImage } from "./FabricImage";
import { MockupTapHint } from "./TouchHints";

/**
 * Case study hero: mockup ⇄ wireframe. The affordance is the custom cursor ("Show wireframe" /
 * "Show mockup"). A click lets the other picture bloom out of that exact point, with the same torn,
 * cloudy edge as the project pictures on the homepage. The canvas only draws the change; at rest the
 * plain <img> shows. Without WebGL2, or with reduced motion, the pictures simply swap.
 */
export function MockupToggle({ mockup, wireframe, alt }: { mockup: string; wireframe: string; alt: string }) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const fabric = useRef<Fabric | null>(null);
  const pictures = useRef<Record<string, HTMLImageElement>>({});
  const busy = useRef(false);
  const [shown, setShown] = useState(mockup); // what the visitor asked for
  const [base, setBase] = useState(mockup); // what the <img> holds; follows once the bloom is done

  // Get the other picture and the graphics ready as the hero comes into view, so a click starts at once.
  useEffect(() => {
    const el = box.current;
    if (!el || !canvas.current || reduce) return;
    let live = true;
    const size = new ResizeObserver(() => fabric.current?.resize(el.clientWidth, el.clientHeight));
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      [mockup, wireframe].forEach((src) => loadImage(src).then((i) => { if (live) pictures.current[src] = i; }, () => {}));
      const f = Fabric.create(canvas.current!, 44);
      if (!f) return;
      fabric.current = f;
      f.onLost = () => { fabric.current = null; busy.current = false; setShown((s) => { setBase(s); return s; }); };
      size.observe(el);
    });
    seen.observe(el);
    return () => { live = false; seen.disconnect(); size.disconnect(); fabric.current?.destroy(); fabric.current = null; busy.current = false; };
  }, [mockup, wireframe, reduce]);

  // The <img> holds the new picture now: once it can paint, the canvas on top may go.
  useEffect(() => {
    let live = true;
    const done = () => { if (live) requestAnimationFrame(() => { if (!live) return; fabric.current?.clear(); busy.current = false; }); };
    img.current?.decode().then(done, done);
    return () => { live = false; };
  }, [base]);

  const onClick = (e: React.MouseEvent) => {
    if (busy.current || !box.current) return; // ignore clicks mid-transition
    const next = shown === mockup ? wireframe : mockup;
    const f = fabric.current, picture = pictures.current[next];
    setShown(next);
    if (!f || !picture) { setBase(next); return; }
    busy.current = true;
    const r = box.current.getBoundingClientRect();
    f.onRest = () => setBase(next);
    f.show(picture, true, { origin: [e.clientX - r.left, e.clientY - r.top], seconds: 1.1 });
  };

  return (
    <div
      ref={box}
      onClick={onClick}
      data-cursor="label"
      data-cursor-label={shown === wireframe ? "Show mockup" : "Show wireframe"}
      className="relative w-full mt-[40px] md:mt-[60px] overflow-hidden"
    >
      <img ref={img} src={base} alt={alt} className="w-full block" />
      {!reduce && <canvas ref={canvas} aria-hidden="true" style={fabricFrame} />}
      <MockupTapHint targetRef={box} />
    </div>
  );
}
