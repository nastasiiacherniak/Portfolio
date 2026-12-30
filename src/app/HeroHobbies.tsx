import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from "react";
import { motion, AnimatePresence, useReducedMotion, type MotionValue } from "motion/react";
import scooter from "@/imports/hero/hobby-scooter.webp";
import mat from "@/imports/hero/hobby-mat.webp";
import dumbbell from "@/imports/hero/hobby-dumbbell.webp";
import paint from "@/imports/hero/hobby-paint.webp";
import coffee from "@/imports/hero/hobby-coffee.webp";
import candy from "@/imports/hero/hobby-candy.webp";
import "./hero-hobbies.css";

// NOT IN USE: taken off the homepage, kept in case it comes back. To restore it, undo the commit
// "Remove hobby objects from the homepage hero" (it only changed Intro in App.tsx and this note).

// Hobbies that surround the hero photo while it is hovered: three rows, one object on each side.
// `name` picks the object's idle loop in hero-hobbies.css.
const HOBBIES = [
  { name: "scooter", src: scooter, side: "left", row: 0 },
  { name: "paint", src: paint, side: "right", row: 0 },
  { name: "mat", src: mat, side: "left", row: 1 },
  { name: "coffee", src: coffee, side: "right", row: 1 },
  { name: "dumbbell", src: dumbbell, side: "left", row: 2 },
  { name: "candy", src: candy, side: "right", row: 2 },
] as const;

const LEAVE_DELAY = 120; // ms; the photo drifts, so its edge can slip from under a still cursor
const INTRO_DELAY = 1400; // ms; the objects first appear by themselves, once the title is in
const INTRO_LENGTH = 2900; // ms; about 0.9s to arrive, then two seconds to look at them

// The preview plays once per page load, not on every return from a project.
let previewed = false;

/**
 * Tracks whether the hero photo is hovered. It compares the pointer with the photo's box instead of
 * using the photo's own enter/leave, because the title lies over the photo and would interrupt them.
 *
 * The objects also show themselves once after the title, as a hint that the photo reacts; hovering
 * takes over from that preview. Touch screens have no hover, so there they stay, and a tap on the
 * photo toggles them.
 */
export function usePhotoHover(photoRef: RefObject<HTMLElement | null>) {
  const [shown, setShown] = useState(false);
  const over = useRef(false);
  const timer = useRef<number>();

  const later = (fn: () => void, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(fn, ms);
  };

  useEffect(() => {
    // Fetch the objects ahead of time, so they never pop in half-loaded.
    const preload = window.setTimeout(() => HOBBIES.forEach((h) => { new Image().src = h.src; }), 600);
    const touch = window.matchMedia("(hover: none)").matches;
    const intro = () => {
      if (document.hidden) return; // opened in a background tab: `onVisible` starts it later
      const r = photoRef.current?.getBoundingClientRect();
      if (touch) return setShown(true);
      // Skip the layout that isn't displayed, and a page that opened further down.
      if (previewed || !r?.width || r.bottom < window.innerHeight * 0.4) return;
      previewed = true;
      setShown(true);
      later(() => setShown(false), INTRO_LENGTH);
    };
    const onVisible = () => { if (!document.hidden && !over.current) later(intro, INTRO_DELAY); };
    if (document.hidden) document.addEventListener("visibilitychange", onVisible, { once: true });
    else later(intro, INTRO_DELAY);
    return () => {
      window.clearTimeout(preload);
      window.clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [photoRef]);

  const isOver = (e: PointerEvent) => {
    const r = photoRef.current?.getBoundingClientRect();
    return !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  };
  // Only a real change acts, so moving the mouse elsewhere leaves the preview alone.
  const setOver = (next: boolean) => {
    if (next === over.current) return;
    over.current = next;
    if (next) {
      previewed = true;
      window.clearTimeout(timer.current);
      setShown(true);
    } else later(() => setShown(false), LEAVE_DELAY);
  };

  return {
    shown,
    handlers: {
      onPointerMove: (e: PointerEvent) => { if (e.pointerType !== "touch") setOver(isOver(e)); },
      onPointerLeave: (e: PointerEvent) => { if (e.pointerType !== "touch") setOver(false); },
      // A scroll that starts on the photo ends in pointercancel, so only real taps get here.
      onPointerUp: (e: PointerEvent) => {
        if (e.pointerType !== "touch" || !isOver(e)) return;
        window.clearTimeout(timer.current);
        setShown((s) => !s);
      },
    },
  };
}

export function HeroHobbies({ shown, layout, y, opacity }: {
  shown: boolean;
  layout: "desktop" | "phone";
  y?: MotionValue<number>;
  opacity?: MotionValue<number>;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div aria-hidden="true" style={{ y, opacity }} className={`hobbies hobbies-${layout}`}>
      <AnimatePresence>
        {shown && HOBBIES.map((h, i) => (
          <motion.div
            key={h.name}
            className="hobby"
            data-side={h.side}
            data-row={h.row}
            style={{ "--row": h.row, "--i": i } as CSSProperties}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, filter: "blur(10px)" }}
            animate={{
              opacity: 1,
              y: 0,
              filter: "blur(0px)",
              transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1], delay: reduce ? 0 : h.row * 0.2 + (h.side === "right" ? 0.09 : 0) },
            }}
            exit={{ opacity: 0, y: reduce ? 0 : -6, transition: { duration: 0.2, ease: "easeIn" } }}
          >
            {h.name === "coffee" && (
              <svg className="hobby-steam" viewBox="0 0 30 34" fill="none">
                <path d="M9 32c-4-6 4-9 0-15s3-8 1-13" />
                <path d="M20 32c-4-6 4-9 0-15s3-8 1-13" />
              </svg>
            )}
            <img src={h.src} alt="" width={88} height={88} draggable={false} className={`hobby-img hobby-${h.name}`} />
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>
  );
}
