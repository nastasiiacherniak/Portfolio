import { useEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion } from "motion/react";
import paint from "@/imports/playground/secret-paint.webp";
import scooter from "@/imports/playground/secret-scooter.webp";
import dumbbell from "@/imports/playground/secret-dumbbell.webp";
import candy from "@/imports/playground/secret-candy.webp";
import mat from "@/imports/playground/secret-mat.webp";
import coffee from "@/imports/playground/secret-coffee.webp";
import helloPhoto from "@/imports/playground/secret-photo.webp";
import { stickerPosition } from "./PlaygroundStickers";

/* The hunt: six hobbies hidden on the page. One is half tucked behind the "Playground" label and shows
 * how it works, a bit of another shows behind the camera, four are under stickers and give nothing away
 * until the sticker is moved off them. A found one bursts into
 * rays and flies to the collection; the full set makes the camera print one more photo. */

export type SecretId = "paint" | "scooter" | "dumbbell" | "candy" | "mat" | "coffee";
type SecretSpec = { id: SecretId; name: string; src: string; sticker?: string };

export const SECRETS: SecretSpec[] = [
  { id: "paint", name: "Painting", src: paint },
  { id: "scooter", name: "Scooter", src: scooter },
  { id: "dumbbell", name: "Gym", src: dumbbell, sticker: "flash" },
  { id: "candy", name: "Sweets", src: candy, sticker: "heart" },
  { id: "mat", name: "Stretching", src: mat, sticker: "flower" },
  { id: "coffee", name: "Coffee", src: coffee, sticker: "star" },
];
const byId = (id: SecretId) => SECRETS.find((s) => s.id === id)!;

/** The photo the camera prints for the full set. */
export const HELLO = { id: "hello", title: "You found me!", type: "Let's work together", photo: helloPhoto };

export type FindSecret = (id: SecretId, from: DOMRect) => void;

export function Secret({ id, found, onFind, delay, reduce, className = "", hint, belowCamera, covered }: {
  id: SecretId;
  found: SecretId[];
  onFind: FindSecret;
  delay: number; // seconds until it shows up: once whatever hides it is in place
  reduce: boolean;
  className?: string;
  hint?: boolean; // wiggles now and then to catch the eye
  belowCamera?: boolean;
  covered?: boolean; // still under its sticker: invisible, unless reached with the keyboard
}) {
  const s = byId(id);
  const [focused, setFocused] = useState(false);
  const shown = !covered || focused;
  if (found.includes(id)) return null;
  return (
    <motion.button
      type="button"
      data-below-camera={belowCamera || undefined}
      data-cursor-label="Collect me"
      aria-label={`Collect a secret: ${s.name}`}
      onClick={(e) => onFind(id, e.currentTarget.querySelector("img")!.getBoundingClientRect())}
      onFocus={(e) => setFocused(e.currentTarget.matches(":focus-visible"))}
      onBlur={() => setFocused(false)}
      initial={covered ? { opacity: 0, scale: reduce ? 1 : 0.5 } : reduce ? false : { opacity: 0 }}
      animate={{ opacity: shown ? 1 : 0, scale: shown || reduce ? 1 : 0.5 }}
      transition={covered === undefined ? { delay, duration: 0.3 } : { type: "spring", stiffness: 320, damping: 20, opacity: { duration: 0.15 } }}
      className={`pg-secret ${covered ? "pointer-events-none" : "pointer-events-auto"} ${hint ? "is-hint" : ""} ${className}`}
    >
      <img src={s.src} alt="" draggable={false} className="block w-full h-auto" />
    </motion.button>
  );
}

/** The four under the stickers, in a layer of their own right below them. `moved`: stickers that are off their places. */
export function SecretsUnderStickers({ moved, ...props }: { moved: string[]; found: SecretId[]; onFind: FindSecret; delay: number; reduce: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[35]">
      {SECRETS.filter((s) => s.sticker).map((s) => (
        <div key={s.id} className={`absolute size-[48px] md:size-[72px] ${stickerPosition(s.sticker!)}`}>
          <Secret id={s.id} {...props} covered={!moved.includes(s.sticker!)} className="absolute left-[8%] top-[8%] w-[84%]" />
        </div>
      ))}
    </div>
  );
}

// Strokes of a hand-drawn sun: angle, inner and outer radius, thickness (in a 100-unit box).
const RAYS = [[-88, 31, 45, 6], [-48, 30, 47, 6.5], [-8, 32, 46, 5.5], [30, 30, 44, 6.5], [68, 31, 46, 6], [110, 30, 45, 7], [152, 32, 44, 5.5], [192, 30, 47, 6], [232, 31, 45, 6.5]];

/** A found secret on its way: it swells inside a burst of rays, then flies to its place in the collection. */
export function SecretFlight({ id, from, reduce, onLand }: { id: SecretId; from: DOMRect; reduce: boolean; onLand: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const rays = useRef<SVGSVGElement>(null);
  const land = useRef(onLand);
  land.current = onLand;
  useEffect(() => {
    if (reduce) { land.current(); return; }
    let alive = true;
    const running: { stop: () => void }[] = [];
    const run = <T extends { stop: () => void }>(a: T) => { running.push(a); return a; };
    void (async () => {
      const el = ref.current!;
      run(animate(rays.current!, { scale: [0.55, 1.08, 1, 0.7], rotate: [-10, 4, 0, 6], opacity: [1, 1, 1, 0] }, { duration: 0.55, times: [0, 0.35, 0.75, 1] }));
      await run(animate(el, { scale: [1, 1.32, 1.25], rotate: [0, -8, 0] }, { duration: 0.5, times: [0, 0.45, 1] }));
      if (!alive) return;
      // the collection shows pictures on large screens and only a count on phones
      const slot = [...document.querySelectorAll<HTMLElement>(`[data-secret-slot="${id}"], [data-secret-slot="any"]`)].find((n) => n.getClientRects().length);
      const to = slot?.getBoundingClientRect();
      if (to) {
        const x = to.left + to.width / 2 - (from.left + from.width / 2), y = to.top + to.height / 2 - (from.top + from.height / 2);
        const scale = Math.min(28, to.height) / from.height;
        run(animate(el, { x }, { duration: 0.65, ease: [0.4, 0, 0.3, 1] }));
        run(animate(el, { scale, rotate: 0 }, { duration: 0.65, ease: "easeInOut" }));
        await run(animate(el, { y }, { duration: 0.65, ease: [0.55, -0.35, 0.5, 1] })); // lifts a little before it drops in
      }
      if (alive) land.current();
    })();
    return () => { alive = false; running.forEach((a) => a.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (reduce) return null;
  return (
    <div ref={ref} aria-hidden="true" className="fixed z-[45] pointer-events-none" style={{ left: from.left, top: from.top, width: from.width, height: from.height }}>
      <svg ref={rays} viewBox="0 0 100 100" className="absolute -inset-[60%] overflow-visible">
        {RAYS.map(([a, r0, r1, w]) => {
          const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180);
          return <line key={a} x1={50 + c * r0} y1={50 + s * r0} x2={50 + c * r1} y2={50 + s * r1} stroke="var(--pg-lime)" strokeWidth={w} strokeLinecap="round" />;
        })}
      </svg>
      <img src={byId(id).src} alt="" className="relative w-full h-full object-contain" />
    </div>
  );
}

/** The collection in the bottom-right corner (from tablets up): appears with the first find. */
export function SecretTray({ found, landed, shown, reduce }: { found: SecretId[]; landed: SecretId[]; shown: boolean; reduce: boolean }) {
  return (
    <AnimatePresence>
      {shown && (
        <motion.div
          initial={reduce ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.3 } }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="hidden md:flex absolute z-20 right-[24px] lg:right-[40px] bottom-[28px] flex-col items-center gap-[8px] pointer-events-none"
        >
          <div aria-hidden="true" className="pg-snap-dock flex items-center gap-[6px] rounded-full px-[12px] h-[44px]">
            {SECRETS.map((s) => (
              <span key={s.id} data-secret-slot={s.id} className="relative size-[28px] flex items-center justify-center">
                <span className={`pg-secret-dot ${landed.includes(s.id) ? "opacity-0" : ""}`} />
                {landed.includes(s.id) && <img src={s.src} alt="" className="absolute inset-0 w-full h-full object-contain" />}
              </span>
            ))}
          </div>
          <p className="pg-scene-count text-[12px] font-medium">{found.length} of {SECRETS.length} secrets</p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** True from tablets up, where there is room for the collection and the secret photo in the corner. */
export function useRoomForCorner() {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 768px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const onChange = () => setWide(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return wide;
}
