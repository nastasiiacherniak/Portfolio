import { useEffect, useRef, useState } from "react";
import { motion, useMotionValue } from "motion/react";
import { useMediaQuery } from "./App";

const FULL = 1.36; // width of the whole picture for a height of 1; at rest a tile is square
const START = 0.1; // the row waits until it is fully in view with this much of the screen's height below it
const MOVE = "duration-[450ms] ease-[cubic-bezier(0.25,0.6,0.3,1)] motion-reduce:transition-none";

/**
 * Row of project pictures without gaps, each cropped to a square. The one under the pointer widens to
 * show the whole picture, at the same scale, and pushes its neighbours along. Scrolling the page moves
 * the row; the pictures come round a second time, so it stays filled while every one of them passes.
 * Touch screens open the picture in the middle instead.
 */
export function UncropCarousel({ images }: { images: { src: string; alt: string }[] }) {
  const touch = useMediaQuery("(hover: none)");
  const wrapRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const row = [...images, ...images];
  const [open, setOpen] = useState<number | null>(null);
  const [nudge, setNudge] = useState(0); // keeps an open picture inside the row when it sits near an end

  useEffect(() => {
    const update = () => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      // All from the sizes at rest, so opening a picture never makes the row jump.
      const size = wrap.offsetHeight, width = wrap.clientWidth, travel = Math.max(0, Math.min(size * row.length, size * FULL * images.length) - width);
      // Moves from there until the row is half gone at the top, far enough to bring in the last picture.
      const vh = window.innerHeight, start = vh * (1 - START) - size, span = Math.max(1, start + size / 2);
      const progress = Math.min(1, Math.max(0, (start - wrap.getBoundingClientRect().top) / span));
      const shift = Math.round(progress * Math.max(travel * Math.min(1, span / vh), size * images.length - width, 0)); // whole pixels: no hairlines between the tiles
      x.set(-shift);
      const i = touch ? Math.min(row.length - 1, Math.floor((shift + width / 2) / size)) : open;
      if (touch) setOpen(i);
      if (i === null) { setNudge(0); return; }
      const left = i * size - shift, right = left + size * FULL;
      setNudge(Math.round(left < 0 ? -left : right > width ? Math.max(width - right, -left) : 0));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [images.length, row.length, open, touch, x]);

  return (
    <div className="py-[40px] md:py-[80px]">
      <div ref={wrapRef} className="h-[var(--tile)] overflow-hidden [--tile:180px] md:[--tile:300px]" onMouseLeave={() => { if (!touch) setOpen(null); }}>
        <div className={`h-full transition-transform ${MOVE}`} style={{ transform: `translateX(${nudge}px)` }}>
          <motion.div className="flex h-full" style={{ x }}>
            {row.map((w, i) => (
              <div
                key={i}
                aria-hidden={i >= images.length || undefined}
                onMouseEnter={() => { if (!touch) setOpen(i); }}
                className={`relative h-full shrink-0 overflow-hidden transition-[width,opacity] ${MOVE} ${open === i ? "opacity-100" : "opacity-70"}`}
                style={{ width: open === i ? `calc(var(--tile) * ${FULL})` : "var(--tile)" }}
              >
                {/* Always at full width and centred: only the crop around it changes. */}
                <img
                  src={w.src}
                  alt={i < images.length ? w.alt : ""}
                  loading="lazy"
                  decoding="async"
                  className="absolute left-1/2 top-0 h-full max-w-none -translate-x-1/2 object-cover"
                  style={{ width: `calc(var(--tile) * ${FULL})` }}
                />
              </div>
            ))}
          </motion.div>
        </div>
      </div>
    </div>
  );
}
