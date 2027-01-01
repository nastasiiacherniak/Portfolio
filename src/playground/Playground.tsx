import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { Link } from "react-router";
import { AnimatePresence, MotionConfig, animate, cubicBezier, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import CameraDetailed from "./CameraDetailed";
import type { CameraHandle, SlotPoint } from "./Camera3D";
import FigmaCursor from "./FigmaCursor";
import PlaygroundStickers from "./PlaygroundStickers";
import { PROJECTS, CAMERA_COLORS, type CameraColorId, type PlaygroundProject } from "./projects";
import { shutter as shutterSound, eject as ejectSound, develop as developSound, found as foundSound, stickerPickup, stickerDrop, isMuted, setMuted } from "./sound";
import dragDots from "../../Isons_svg/re-order-dots-horizontal-16-regular.svg";
import { SEASONS, SeasonBackdrop, nextSeason, savedSeason, savedWeather, saveSeason, saveWeather, type Season } from "./Seasons";
import SettingsMenu, { soundLabel, weatherLabel } from "./SettingsMenu";
import { playSeason } from "./ambience";
import { Weather } from "./Weather";
import { HELLO, SECRETS, Secret, SecretFlight, SecretTray, SecretsUnderStickers, useRoomForCorner, type SecretId } from "./Secrets";
import imgHello from "../../images/Hero.webp";
import "./playground.css";

/* Playground: a playful second portfolio. A 3D instant camera hangs in the air over a meadow; each Snap
 * (the button, or a click on the camera itself) prints the next project as an instant photo that slides
 * out of the camera, develops, and joins a fanned row in the bottom-left corner. Opening a photo zooms
 * it to the centre over a blurred scene, with the project image on the left and its story (Project
 * Info / Approach / Results) on the right. Each printed photo has a tab with a drag handle, so it can be
 * moved anywhere on the page. Six secrets are hidden around the page (see Secrets.tsx); whoever finds them
 * all gets one more photo from the camera, with a hello. The page uses its own Figma-style cursor, which names the control under
 * the pointer. */

const TILTS = [-6, 4, -3, 5]; // each photo's resting angle in the row
const EJECT_MS = 1100;
const DEVELOP_MS = 3400;

// Photo size in the row (and while ejecting, so the hand-off is seamless), and how much they overlap.
const PHOTO_W = "w-[84px] md:w-[108px] lg:w-[96px] xl:w-[140px] hd:w-[170px] 2xl:w-[180px]";
const PHOTO_OVERLAP = "-ml-[12px] lg:-ml-[14px] xl:-ml-[40px] hd:-ml-[50px] 2xl:-ml-[54px]";
// On phones the secret photo joins the row: five photos move closer together to fit the screen.
const PHOTO_OVERLAP_FIVE = "-ml-[clamp(18px,calc((432px-100vw)/4),30px)]";

type Print = Pick<PlaygroundProject, "id" | "title" | "type" | "photo">; // what an instant photo shows
const HELLO_TILT = 4;

type Toast = { id: number; text: string } | null;

const HEADING_WORDS = ["Snap", "my", "work"];

// A print sliding out of the film slot. It follows the camera as it floats, at the slot's own angle, and
// straightens up once it's free, just before it flies to the row.
function EjectingPhoto({ p, reduce, slot }: { p: Print; reduce: boolean; slot: () => SlotPoint }) {
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0), y = useMotionValue(0), rotate = useMotionValue(0), skewX = useMotionValue(0);
  const clipPath = useMotionValue("inset(0 0 100% 0)");
  useLayoutEffect(() => {
    const el = ref.current!;
    const place = (out: number, free: number) => {
      const s = slot(), w = el.offsetWidth, h = el.offsetHeight;
      const angle = s.angle ?? 0, lean = s.lean ?? 0;
      const up = ((angle + lean) * Math.PI) / 180; // direction it travels, clockwise from straight up
      const d = (1 - out) * h - free * h * 0.08; // how far its foot is still inside the camera
      x.set(s.x - w / 2 - Math.sin(up) * d);
      y.set(s.y - h + Math.cos(up) * d);
      rotate.set(angle * (1 - free * 0.5));
      skewX.set(-lean * (1 - free));
      clipPath.set(free > 0 ? "none" : `inset(-20% -20% ${(1 - out) * 100}% -20%)`);
    };
    if (reduce) { place(1, 1); return; }
    place(0, 0);
    const slide = cubicBezier(0.45, 0, 0.25, 1), start = performance.now();
    let raf = requestAnimationFrame(function step(now) {
      const t = Math.max(0, now - start);
      place(slide(Math.min(1, t / EJECT_MS)), easeOutCubic(Math.min(1, Math.max(0, (t - EJECT_MS) / 230))));
      if (t < EJECT_MS + 400) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={`fixed left-0 top-0 z-30 pointer-events-none ${PHOTO_W}`}>
      <motion.div
        ref={ref}
        layoutId={`photo-${p.id}`}
        className="pg-photo p-[7%] pb-[4%]"
        style={{ x, y, rotate, skewX, clipPath, originX: 0.5, originY: 1 }}
      >
        <PhotoFace p={p} developing compact />
      </motion.div>
    </div>
  );
}
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

// ---------- the heading ----------
// The letter under the pointer squashes down onto the baseline and its neighbours follow halfway, so a
// dent runs along the words with the pointer; letters it has passed spring back a touch too tall.
function TitleLetter({ char, press, onEnter, onTap }: { char: string; press: number; onEnter: () => void; onTap: () => void }) {
  const amount = useMotionValue(0); // 0 = at rest, 1 = under the pointer, below 0 = stretched
  const scaleY = useTransform(amount, (a) => 1 - 0.31 * a);
  const scaleX = useTransform(amount, (a) => 1 - 0.12 * a);
  const skewX = useTransform(amount, (a) => -10 * Math.max(0, a - 0.5));
  useEffect(() => {
    const down = press > amount.get();
    const run = animate(amount, press, { type: "spring", stiffness: down ? 900 : 420, damping: down ? 46 : 16, restDelta: 0.001 });
    return () => run.stop();
  }, [press, amount]);
  // The outer box keeps its size and catches the pointer, so a shrinking letter can't slip away from it.
  return (
    <span className="inline-block cursor-default select-none" onPointerEnter={onEnter} onPointerDown={onTap}>
      <motion.span className="inline-block pointer-events-none will-change-transform" style={{ scaleX, scaleY, skewX, transformOrigin: "50% 72.5%" }}>
        {char}
      </motion.span>
    </span>
  );
}

function SquashTitle({ words, reduce }: { words: string[]; reduce: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const release = useRef(0);
  useEffect(() => () => window.clearTimeout(release.current), []);
  const at = (i: number) => {
    if (reduce) return;
    window.clearTimeout(release.current);
    setActive(i);
  };
  let n = 0;
  return (
    <span aria-hidden="true" className="pointer-events-auto" onPointerLeave={(e) => { if (e.pointerType !== "touch") setActive(null); }}>
      {words.map((word, w) => (
        <span key={word}>
          <span className="inline-block whitespace-nowrap">
            {word.split("").map((char) => {
              const i = n++;
              const d = active === null ? 9 : Math.abs(active - i);
              return (
                <TitleLetter
                  key={i}
                  char={char}
                  press={d === 0 ? 1 : d === 1 ? 0.48 : 0}
                  onEnter={() => at(i)}
                  onTap={() => {
                    at(i);
                    release.current = window.setTimeout(() => setActive(null), 220);
                  }}
                />
              );
            })}
          </span>
          {w < words.length - 1 && " "}
        </span>
      ))}
    </span>
  );
}

// ---------- an instant photo ----------
// `covered`: the next photo in the row overlaps this one, so the caption keeps clear of that edge.
function PhotoFace({ p, developing, compact, covered }: { p: Print; developing: boolean; compact?: boolean; covered?: boolean }) {
  return (
    <>
      <div className={`aspect-square overflow-hidden bg-[#1c1f17] ${compact ? "rounded-[2px] xl:rounded-[3px]" : "rounded-[2px]"}`}>
        <img src={p.photo} alt="" draggable={false} data-developing={developing} className="pg-photo-image w-full h-full object-cover" />
      </div>
      <div className={`${compact ? "pt-[6px] pb-[4px] hd:pt-[9px]" : "pt-[10px] pb-[6px]"} ${covered ? "pr-[8%] xl:pr-[31%]" : ""} text-left`}>
        <p className={`pg-hand leading-none text-[var(--pg-ink)] whitespace-nowrap overflow-hidden text-ellipsis ${compact ? "text-[14px] md:text-[17px] lg:text-[16px] xl:text-[20px] hd:text-[23px]" : "text-[22px]"}`}>{p.title}</p>
        <p className={`mt-[3px] uppercase tracking-[0.1em] leading-[1.25] text-[var(--pg-ink-soft)] ${compact ? "text-[8px] md:text-[9px] hd:text-[10px] min-h-[2.5em]" : "text-[10px]"}`}>{p.type.replace(/-/g, "‑") /* non-breaking hyphen: keeps "E-commerce" on one line */}</p>
      </div>
    </>
  );
}

// ---------- a printed photo ----------
// The photo sits in the row until it's moved by the drag handle on its tab (pointer drag, or focus the
// handle and use the arrow keys). A moved photo leaves the row (the others close the gap), keeps its
// place on the page when the row shifts or the window resizes, and always stays inside the page.
const EDGE = 6; // px kept between a moved photo and the page edge
const TAB_ROOM = 44; // px above the card for its tab (and hover lift), so the handle can't be pushed off the top

type PhotoSlotProps = {
  p: Print;
  tilt: number;
  z: number;
  isOpen: boolean;
  developing: boolean;
  covered: boolean;
  free: boolean; // moved out of the row
  lead: boolean; // first photo still in the row (no overlap margin)
  overlap: string;
  reduce: boolean;
  boundsRef: RefObject<HTMLElement | null>;
  cardRef: (el: HTMLButtonElement | null) => void;
  onOpen: () => void;
  onLift: () => void;
};

function PhotoSlot({ p, tilt, z, isOpen, developing, covered, free, lead, overlap, reduce, boundsRef, cardRef, onOpen, onLift }: PhotoSlotProps) {
  const liRef = useRef<HTMLLIElement>(null);
  const offset = useRef({ x: 0, y: 0 }); // how far the photo has been moved from its slot in the row
  const anchor = useRef<{ x: number; y: number } | null>(null); // the slot's last page position
  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  // The slot's position in the viewport, ignoring the photo's own move (and its lift while dragged).
  const slotBox = () => {
    const li = liRef.current, row = li?.offsetParent as HTMLElement | null;
    if (!li || !row) return null;
    const r = row.getBoundingClientRect();
    return { x: r.left + li.offsetLeft, y: r.top + li.offsetTop, w: li.offsetWidth, h: li.offsetHeight };
  };
  const clampOffset = (x: number, y: number) => {
    const s = slotBox(), b = boundsRef.current?.getBoundingClientRect();
    if (!s || !b) return { x, y };
    return {
      x: Math.min(Math.max(x, b.left + EDGE - s.x), b.right - EDGE - s.w - s.x),
      y: Math.min(Math.max(y, b.top + TAB_ROOM - s.y), b.bottom - EDGE - s.h - s.y),
    };
  };
  const apply = () => {
    const li = liRef.current, { x, y } = offset.current;
    if (li) li.style.translate = x || y ? `${x}px ${y}px` : "";
  };
  // The slot moved under the photo (a photo left the row, a new print re-centred it on phones, the
  // window resized): a moved photo stays where it was dropped; one still in the row glides along.
  const resync = (onResize = false) => {
    const s = slotBox();
    if (!s) return;
    const pos = { x: s.x + window.scrollX, y: s.y + window.scrollY };
    const prev = anchor.current;
    anchor.current = pos;
    if (!prev) return;
    const dx = pos.x - prev.x, dy = pos.y - prev.y;
    const shifted = Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5;
    const o = offset.current;
    if (!o.x && !o.y) {
      if (shifted && !onResize && !reduce) {
        liRef.current?.animate([{ translate: `${-dx}px ${-dy}px` }, { translate: "0px 0px" }], { duration: 340, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      }
      return;
    }
    if (!shifted && !onResize) return;
    const next = clampOffset(o.x - dx, o.y - dy);
    if (drag.current) { drag.current.ox += next.x - o.x; drag.current.oy += next.y - o.y; } // mid-drag
    offset.current = next;
    apply();
  };
  useLayoutEffect(() => resync());
  useEffect(() => {
    const onResize = () => resync(true);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: offset.current.x, oy: offset.current.y, moved: false };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 3) return;
      d.moved = true;
      setDragging(true);
      onLift();
      stickerPickup();
    }
    offset.current = clampOffset(d.ox + dx, d.oy + dy);
    apply();
  };
  const endDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (d.moved) { setDragging(false); stickerDrop(); }
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 48 : 12;
    const move = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
    if (!move) return;
    e.preventDefault();
    onLift();
    offset.current = clampOffset(offset.current.x + move[0], offset.current.y + move[1]);
    apply();
  };

  return (
    <li
      ref={liRef}
      data-dragging={dragging || undefined}
      className={`pg-slot ${PHOTO_W} ${free ? "absolute left-0 bottom-0" : `relative ${lead ? "" : overlap}`} ${dragging ? "z-50" : "z-[var(--z)] hover:z-30 focus-within:z-30"}`}
      style={{ ["--z" as string]: z }}
    >
      {isOpen ? (
        // keeps the slot's exact size while the photo is open
        <div aria-hidden="true" className="invisible p-[7%] pb-[4%]">
          <PhotoFace p={p} developing={false} compact covered={covered} />
        </div>
      ) : (
        <motion.div
          layoutId={`photo-${p.id}`}
          initial={{ rotate: tilt }}
          animate={{ rotate: tilt }}
          whileHover={reduce ? undefined : { y: -12, rotate: tilt * 0.4, transition: { duration: 0.25 } }}
          transition={{ type: "spring", stiffness: 210, damping: 26 }}
          className="pg-photo relative"
        >
          <button
            ref={cardRef}
            type="button"
            onClick={onOpen}
            aria-label={`Open ${p.title}, ${p.type}`}
            aria-haspopup="dialog"
            data-cursor-label={p.id === HELLO.id ? "Open photo" : `Open ${p.title}`}
            className="block w-full p-[7%] pb-[4%] rounded-[4px]"
          >
            <PhotoFace p={p} developing={developing} compact covered={covered} />
          </button>
          {/* folder-style tab on the card's top edge: the drag handle */}
          <button
            type="button"
            aria-label={`Move ${p.title}`}
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
            data-cursor-label="Drag"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onKeyDown={onKeyDown}
            className="pg-drag"
          >
            <span className="pg-tab" aria-hidden="true">
              <img src={dragDots} alt="" draggable={false} />
            </span>
          </button>
        </motion.div>
      )}
    </li>
  );
}

// ---------- slideshow in the opened photo ----------
// Cross-fades through the project's images. The active dot stretches into a pill whose fill shows the
// time left; when it fills up the next image comes in. Hovering or focusing the slideshow pauses it,
// the dots jump to an image, and with reduced motion it doesn't advance on its own.
const SLIDE_MS = 4000;

function Slideshow({ slides }: { slides: { src: string; alt: string }[] }) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const n = slides.length;
  const paused = hovered || focused;
  return (
    <div
      className="relative w-full h-full"
      onPointerEnter={(e) => { if (e.pointerType === "mouse") setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false); }}
    >
      {slides.map((s, i) => (
        <img
          key={s.src}
          src={s.src}
          alt={s.alt}
          aria-hidden={i !== index}
          decoding="async"
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 motion-reduce:transition-none ${i === index ? "opacity-100" : "opacity-0"}`}
        />
      ))}
      {n > 1 && (
        <div role="group" aria-label="Project images" className="pg-dots absolute z-10 bottom-[12px] md:bottom-[16px] left-1/2 -translate-x-1/2 flex items-center rounded-full px-[5px]">
          {slides.map((s, i) => (
            <button
              key={s.src}
              type="button"
              aria-label={`Image ${i + 1} of ${n}`}
              aria-current={i === index ? "true" : undefined}
              onClick={() => setIndex(i)}
              data-cursor-label="Click on me"
              className="pg-dot-hit"
            >
              <span className={`pg-dot ${i === index ? "is-active" : ""}`}>
                {i === index && (
                  <span
                    className="pg-dot-progress"
                    style={{ animationDuration: `${SLIDE_MS}ms`, animationPlayState: paused ? "paused" : "running" }}
                    onAnimationEnd={() => setIndex((index + 1) % n)}
                  />
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- opened photo ----------
// The photo grown into a dialog: a picture on the left, `children` on the right.
function PhotoDialog({ id, tilt, closeLabel, picture, onClose, children }: { id: string; tilt: number; closeLabel: string; picture: ReactNode; onClose: () => void; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab" || !dialogRef.current) return;
      // keep keyboard focus inside the dialog
      const items = [...dialogRef.current.querySelectorAll<HTMLElement>("button, a[href], [tabindex]:not([tabindex='-1'])")].filter((el) => !el.hasAttribute("disabled"));
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-8">
      <motion.button
        type="button"
        aria-label={closeLabel}
        tabIndex={-1}
        className="pg-backdrop absolute inset-0 cursor-default"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.35 }}
        onClick={onClose}
      />
      <motion.div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`pg-title-${id}`}
        layoutId={`photo-${id}`}
        initial={{ rotate: tilt }}
        animate={{ rotate: 0 }}
        exit={{ rotate: tilt }}
        transition={{ type: "spring", stiffness: 210, damping: 28 }}
        className="pg-photo relative w-full max-w-[1000px] max-h-[92svh] flex flex-col overflow-hidden"
      >
        {/* Close stays pinned to the card's corner while the content scrolls (mobile). */}
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close"
          data-cursor-label="Close"
          data-cursor-side="left"
          className="pg-btn-light absolute z-10 top-[18px] right-[18px] md:top-[26px] md:right-[26px] size-[44px] md:size-[40px] rounded-full flex items-center justify-center"
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
        </button>
        <div className="overflow-y-auto overscroll-contain p-[10px] md:p-[16px] flex flex-col md:grid md:grid-cols-[1.05fr_1fr] gap-[16px] md:gap-[28px]">
          <motion.div layout="position" className="shrink-0 overflow-hidden rounded-[3px] bg-[#1c1f17] aspect-[4/3] md:aspect-auto md:min-h-[460px]">
            {picture}
          </motion.div>
          <motion.div
            className="flex flex-col px-[6px] pb-[8px] md:py-[12px] md:pr-[12px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 0.22, duration: 0.3 } }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
          >
            {children}
          </motion.div>
        </div>
      </motion.div>
    </div>
  );
}

function PhotoDetail({ p, tilt, onClose }: { p: PlaygroundProject; tilt: number; onClose: () => void }) {
  const [tab, setTab] = useState(0);
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const onTabKey = (e: ReactKeyboardEvent) => {
    const n = p.sections.length;
    const next = e.key === "ArrowRight" ? (tab + 1) % n : e.key === "ArrowLeft" ? (tab - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    setTab(next);
    tabsRef.current[next]?.focus();
  };

  return (
    <PhotoDialog id={p.id} tilt={tilt} closeLabel="Close project" onClose={onClose} picture={<Slideshow slides={[{ src: p.hero, alt: p.alt }, ...p.gallery]} />}>
            <p className="uppercase tracking-[0.14em] text-[11px] md:text-[12px] text-[var(--pg-ink-soft)] pt-[2px] md:pt-[16px] md:pr-[56px]">{p.type} · {p.year}</p>
            <h2 id={`pg-title-${p.id}`} className="pg-display text-[34px] md:text-[48px] leading-[1.02] font-[650] mt-[6px]">{p.title}</h2>

            <div role="tablist" aria-label={`${p.title} sections`} className="flex flex-wrap gap-[8px] mt-[18px] md:mt-[22px]" onKeyDown={onTabKey}>
              {p.sections.map((s, i) => (
                <button
                  key={s.id}
                  ref={(el) => { tabsRef.current[i] = el; }}
                  role="tab"
                  id={`pg-tab-${p.id}-${s.id}`}
                  aria-selected={tab === i}
                  aria-controls={`pg-panel-${p.id}-${s.id}`}
                  tabIndex={tab === i ? 0 : -1}
                  onClick={() => setTab(i)}
                  data-cursor-label="Click on me"
                  className={`h-[34px] px-[16px] rounded-full text-[11px] md:text-[12px] uppercase tracking-[0.12em] font-medium pg-btn-light`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {/* All three sections share one grid cell, so the card keeps the height of the longest
                one and doesn't jump when switching tabs; only the selected one is visible. */}
            <div className="grid mt-[20px] md:mt-[24px]">
              {p.sections.map((s, i) => (
                <div
                  key={s.id}
                  id={`pg-panel-${p.id}-${s.id}`}
                  role="tabpanel"
                  aria-labelledby={`pg-tab-${p.id}-${s.id}`}
                  className={`col-start-1 row-start-1 transition-[opacity,transform,visibility] duration-200 ${tab === i ? "opacity-100 translate-y-0 visible" : "opacity-0 translate-y-[4px] invisible"}`}
                >
                  <h3 className="pg-display text-[20px] md:text-[24px] leading-[1.2] font-[560]">{s.heading}</h3>
                  <div className="mt-[10px] space-y-[12px] text-[15px] md:text-[16px] leading-[1.6] text-[var(--pg-ink-soft)]">
                    {s.body.map((t, j) => <p key={j}>{t}</p>)}
                  </div>
                </div>
              ))}
            </div>

            <Link to={p.to} data-cursor-label="Click on me" className="mt-auto pt-[24px] self-start text-[14px] font-medium underline underline-offset-4 decoration-[var(--pg-ink)]/40 hover:decoration-[var(--pg-ink)]">
              Open the full case study →
            </Link>
    </PhotoDialog>
  );
}

// The prize for the full set of secrets.
function HelloDetail({ onClose }: { onClose: () => void }) {
  return (
    <PhotoDialog
      id={HELLO.id}
      tilt={HELLO_TILT}
      closeLabel="Close photo"
      onClose={onClose}
      picture={
        <div className="relative w-full h-full">
          <img src={imgHello} alt="Anastasiia Cherniak sitting on stone steps by a river" className="absolute inset-0 w-full h-full object-cover object-[50%_27%] md:object-[50%_60%]" />
        </div>
      }
    >
      <p className="uppercase tracking-[0.14em] text-[11px] md:text-[12px] text-[var(--pg-ink-soft)] pt-[2px] md:pt-[16px] md:pr-[56px]">Secret photo</p>
      <h2 id={`pg-title-${HELLO.id}`} className="pg-display text-[34px] md:text-[48px] leading-[1.02] font-[650] mt-[6px]">You found me!</h2>
      <p className="mt-[14px] md:mt-[18px] text-[17px] md:text-[19px] leading-[1.5]">Let's work together.</p>
      <p className="mt-[22px] md:mt-[30px] text-[14px] text-[var(--pg-ink-soft)]">You also found a few things I love:</p>
      <ul className="mt-[12px] grid grid-cols-3 gap-x-[8px] gap-y-[14px]">
        {SECRETS.map((s) => (
          <li key={s.id} className="flex flex-col items-center gap-[4px] text-[12px] md:text-[13px] font-medium">
            <img src={s.src} alt="" className="size-[56px] md:size-[68px] object-contain [filter:drop-shadow(0_2px_4px_rgba(20,40,10,0.18))]" />
            {s.name}
          </li>
        ))}
      </ul>
      <div className="mt-auto pt-[24px]">
        <a href="https://www.linkedin.com/in/stasiiacher" target="_blank" rel="noopener noreferrer" data-cursor-label="Click on me" className="pg-btn-dark inline-flex items-center h-[46px] px-[24px] rounded-full text-[13px] uppercase tracking-[0.12em] font-medium">Write to me on LinkedIn</a>
      </div>
    </PhotoDialog>
  );
}

// ---------- page ----------
export default function Playground() {
  const reduce = useReducedMotion();
  const mainRef = useRef<HTMLElement>(null);
  const cameraRef = useRef<CameraHandle>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [color, setColor] = useState<CameraColorId>("misty-white");
  const [printed, setPrinted] = useState<string[]>([]);
  const [ejecting, setEjecting] = useState<string | null>(null);
  const [developing, setDeveloping] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [landing, setLanding] = useState(false); // a new print is flying from the camera to the row
  const [lifted, setLifted] = useState<string[]>([]); // moved photos, most recently moved last (on top)
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const [sound, setSound] = useState(!isMuted()); // one switch for the effects and the season's nature sounds
  const [weather, setWeather] = useState(() => savedWeather(!reduce));
  const [season, setSeason] = useState(savedSeason); // what the button shows
  const [scene, setScene] = useState(season); // what the backdrop shows (follows once the photo is ready)
  const [tipFor, setTipFor] = useState<string | null>(null); // swatch name shown briefly after a tap
  const [found, setFound] = useState<SecretId[]>([]);
  const [movedStickers, setMovedStickers] = useState<string[]>([]); // these show what is under them
  const [landed, setLanded] = useState<SecretId[]>([]); // found ones that have reached the collection
  const [flights, setFlights] = useState<{ id: SecretId; from: DOMRect }[]>([]);
  const [hello, setHello] = useState<"no" | "due" | "printing" | "printed">("no"); // the secret photo
  const [round, setRound] = useState(0); // goes up with every reset
  const corner = useRoomForCorner();
  const timers = useRef<number[]>([]);
  const finish = CAMERA_COLORS.find((c) => c.id === color)!;

  useEffect(() => {
    const prev = document.title;
    document.title = "Playground - Anastasiia Cherniak";
    window.scrollTo(0, 0);
    // The site reserves a scrollbar gutter; this full-bleed scene paints edge to edge instead.
    const html = document.documentElement;
    const prevGutter = html.style.scrollbarGutter;
    html.style.scrollbarGutter = "auto";
    const t = window.setTimeout(() => say("Press Snap to print my projects"), 1650);
    return () => { document.title = prev; html.style.scrollbarGutter = prevGutter; window.clearTimeout(t); timers.current.forEach(clearTimeout); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const later = (ms: number, fn: () => void) => { timers.current.push(window.setTimeout(fn, ms)); };
  const toastSeq = useRef(0);
  const say = useCallback((text: string) => {
    const id = ++toastSeq.current;
    setToast({ id, text });
    window.setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), 3600);
  }, []);

  // Latest state for the camera's click handler (registered once inside the 3D scene).
  const stateRef = useRef({ busy, printed, openId });
  stateRef.current = { busy, printed, openId };

  const slotOnScreen = useCallback((): SlotPoint => {
    const slot = cameraRef.current?.slotPoint();
    const stage = stageRef.current?.getBoundingClientRect();
    return { ...slot, x: (stage?.left ?? 0) + (slot?.x ?? 0), y: (stage?.top ?? 0) + (slot?.y ?? 0) };
  }, []);

  const snap = () => {
    const { busy, printed, openId } = stateRef.current;
    if (busy || openId) return;
    const next = PROJECTS.find((p) => !printed.includes(p.id));
    cameraRef.current?.shutter();
    shutterSound();
    if (!next) { say("All four are printed — tap a photo to open"); return; }
    say(`Printing “${next.title}”…`);
    print(next, () => setPrinted((p) => [...p, next.id]), `“${next.title}” is ready — tap to open`);
  };
  // Runs a photo through the camera; `onOut` adds it to the page once it has left the slot.
  const print = (next: Print, onOut: () => void, readyText: string) => {
    setBusy(true);
    setPrintingId(next.id);
    later(reduce ? 0 : 260, () => {
      ejectSound(EJECT_MS);
      setEjecting(next.id);
    });
    // the photo leaves the camera and flies to the row, still blank; then it develops
    later((reduce ? 0 : 260) + EJECT_MS + 250, () => {
      setDeveloping((d) => [...d, next.id]);
      onOut();
      setEjecting(null);
      setPrintingId(null);
      setBusy(false);
      setLanding(true);
    });
    later((reduce ? 0 : 260) + EJECT_MS + 250 + 900, () => setLanding(false));
    later((reduce ? 0 : 260) + EJECT_MS + 1100, () => setDeveloping((d) => d.filter((x) => x !== next.id)));
    later((reduce ? 0 : 260) + EJECT_MS + 1100 + (reduce ? 600 : DEVELOP_MS), () => {
      developSound();
      say(readyText);
    });
  };

  const findSecret = (id: SecretId, from: DOMRect) => {
    if (found.includes(id) || openId) return;
    const n = found.length + 1;
    foundSound();
    setFound([...found, id]);
    setFlights((f) => [...f, { id, from }]);
    say(n === SECRETS.length ? "All six secrets found! One more photo is coming" : n === 1 ? "1 of 6 secrets found. Look under the stickers" : `${n} of ${SECRETS.length} secrets found`);
  };
  const stickerMoved = useCallback((id: string, off: boolean) => setMovedStickers((m) => (off ? [...m.filter((x) => x !== id), id] : m.filter((x) => x !== id))), []);
  const secretLanded = (id: SecretId) => {
    setFlights((f) => f.filter((x) => x.id !== id));
    setLanded((l) => (l.includes(id) ? l : [...l, id]));
  };
  useEffect(() => {
    if (landed.length === SECRETS.length) setHello((h) => (h === "no" ? "due" : h));
  }, [landed]);
  // The secret photo waits until the camera is free and no photo is open.
  useEffect(() => {
    if (hello !== "due" || busy || openId) return;
    const t = window.setTimeout(() => {
      setHello("printing");
      cameraRef.current?.shutter();
      shutterSound();
      print(HELLO, () => setHello("printed"), "A photo just for you — tap to open");
    }, 700);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hello, busy, openId]);

  const close = useCallback(() => {
    const id = openId;
    setOpenId(null);
    if (id) window.setTimeout(() => cardRefs.current[id]?.focus({ preventScroll: true }), 50);
  }, [openId]);

  useEffect(() => {
    if (!openId) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [openId]);

  // Radio group keyboard pattern: arrows move the selection, only the checked swatch is tabbable.
  const swatchRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onSwatchKey = (e: ReactKeyboardEvent) => {
    const i = CAMERA_COLORS.findIndex((c) => c.id === color), n = CAMERA_COLORS.length;
    const next = ["ArrowRight", "ArrowDown"].includes(e.key) ? (i + 1) % n : ["ArrowLeft", "ArrowUp"].includes(e.key) ? (i - 1 + n) % n : -1;
    if (next < 0) return;
    e.preventDefault();
    const id = CAMERA_COLORS[next].id;
    setColor(id);
    swatchRefs.current[id]?.focus();
  };
  // On touch there's no hover, so a tapped swatch shows its name for a moment.
  const tipTimer = useRef(0);
  const lastPointer = useRef<string | undefined>(undefined);
  const pickColor = (id: CameraColorId, pointerType?: string) => {
    setColor(id);
    if (pointerType === "touch" || pointerType === "pen") {
      setTipFor(id);
      window.clearTimeout(tipTimer.current);
      tipTimer.current = window.setTimeout(() => setTipFor(null), 1400);
    }
  };

  const lift = (id: string) => setLifted((l) => (l[l.length - 1] === id ? l : [...l.filter((x) => x !== id), id]));

  // With a mouse the cursor's name tag tells what a press did; on touch screens a short message does.
  const tell = (text: string) => { if (window.matchMedia("(hover: none)").matches) say(text); };
  const changeSeason = () => {
    const s = nextSeason(season);
    setSeason(s);
    saveSeason(s);
    tell(SEASONS[s].name);
  };
  const toggleWeather = () => { const on = !weather; setWeather(on); saveWeather(on); tell(weatherLabel(season, on)); };
  const changeSound = () => {
    const on = !sound;
    setMuted(!on);
    setSound(on);
    playSeason(on ? season : null);
    tell(soundLabel(on));
  };
  // The season's sounds follow the season. Browsers allow sound only after a press, so they begin with the
  // visitor's first one anywhere on the page.
  const pressed = useRef(false);
  useEffect(() => { if (sound && pressed.current) playSeason(season); }, [season, sound]);
  const wanted = useRef<Season | null>(null);
  wanted.current = sound ? season : null;
  useEffect(() => {
    const first = (e: Event) => {
      if ((e as KeyboardEvent).key === "Escape") return; // doesn't count as a press for browsers
      pressed.current = true;
      if (wanted.current) playSeason(wanted.current);
    };
    window.addEventListener("click", first);
    window.addEventListener("keydown", first);
    return () => {
      window.removeEventListener("click", first);
      window.removeEventListener("keydown", first);
      playSeason(null); // silence after leaving the page
    };
  }, []);
  const reset = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setRound((r) => r + 1); // stickers go back to their places
    setFound([]);
    setMovedStickers([]);
    setLanded([]);
    setFlights([]);
    setHello("no");
    if (found.length === 0 && printed.length === 0 && !busy && !ejecting) {
      say("Press Snap to print my projects");
      return;
    }
    setPrinted([]);
    setLifted([]);
    setLanding(false);
    setEjecting(null);
    setDeveloping([]);
    setPrintingId(null);
    setOpenId(null);
    setBusy(false);
    say("Reset — press Snap to print again");
  };
  const open = PROJECTS.find((p) => p.id === openId);
  const prints: Print[] = [...PROJECTS, HELLO];
  const ejectProject = prints.find((p) => p.id === ejecting);
  const lensProject: Print =
    (printingId ? prints.find((p) => p.id === printingId) : undefined) ??
    PROJECTS.find((p) => !printed.includes(p.id)) ??
    PROJECTS[PROJECTS.length - 1];

  // The secret photo lies in the bottom-right corner; phones have no room there, so it ends the row.
  const helloOut = hello === "printed";
  const row = helloOut && !corner ? [...printed, HELLO.id] : printed;
  const photo = (id: string, group: string[]) => {
    const inRow = group.filter((x) => !lifted.includes(x));
    const top = lifted.indexOf(id), free = top >= 0, i = group.indexOf(id);
    return (
      <PhotoSlot
        key={id}
        p={prints.find((x) => x.id === id)!}
        tilt={id === HELLO.id ? HELLO_TILT : TILTS[i % TILTS.length]}
        z={free ? 10 + top : i + 1}
        isOpen={openId === id}
        developing={developing.includes(id)}
        covered={!free && inRow[inRow.length - 1] !== id}
        free={free}
        lead={inRow[0] === id}
        overlap={group.length > PROJECTS.length ? PHOTO_OVERLAP_FIVE : PHOTO_OVERLAP}
        reduce={!!reduce}
        boundsRef={mainRef}
        cardRef={(el) => { cardRefs.current[id] = el; }}
        onOpen={() => setOpenId(id)}
        onLift={() => lift(id)}
      />
    );
  };
  const secret = { found, onFind: findSecret, delay: round ? 0.6 : 1.9, reduce: !!reduce };

  const easeOut = [0.22, 1, 0.36, 1] as const;

  return (
    <MotionConfig reducedMotion="user">
    <main ref={mainRef} data-season={scene} className="pg-root relative min-h-[100svh] overflow-hidden">
      {/* backdrop: starts blurred, transitions into a clear image; blurs again when a project is open */}
      <motion.div
        aria-hidden="true"
        data-below-camera
        className="pg-bg absolute inset-0"
        initial={reduce ? false : { filter: "blur(24px)", scale: 1.06, opacity: 0.85 }}
        animate={openId ? { filter: "blur(10px)", scale: 1.03, opacity: 1 } : { filter: "blur(0px)", scale: 1, opacity: 1 }}
        transition={{ duration: openId ? 0.35 : 0.9, ease: easeOut }}
      >
        <SeasonBackdrop season={season} onShow={setScene} />
      </motion.div>

      {/* snow, petals, rain or leaves, matching the backdrop; starts off for reduced motion */}
      <Weather season={weather ? scene : null} paused={!!openId} />

      {/* top bar: the way home; the settings menu lies over the stickers, so they never cover it */}
      <header className="relative z-20 flex items-center justify-between px-4 md:px-[40px] pt-4 md:pt-[24px] pointer-events-none [&>*]:pointer-events-auto">
        <motion.div
          initial={reduce ? false : { opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.98, duration: 0.5, ease: easeOut }}
        >
          <Link
            to="/"
            data-cursor-label="Click on me"
            className="pg-btn-light inline-flex items-center gap-[8px] h-[44px] px-[18px] rounded-full text-[11px] md:text-[12px] uppercase tracking-[0.12em] font-medium"
          >
            <span aria-hidden="true">←</span> Back Home
          </Link>
        </motion.div>
      </header>
      <motion.div
        initial={reduce ? false : { opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.08, duration: 0.5, ease: easeOut }}
        className="absolute z-[42] right-4 md:right-[40px] top-4 md:top-[24px] pointer-events-none"
      >
        <SettingsMenu season={season} onSeason={changeSeason} weather={weather} onWeather={toggleWeather} sound={sound} onSound={changeSound} reduce={!!reduce} />
      </motion.div>

      {/* headline: text elements appear one by one */}
      <section className="relative z-10 text-center px-4 mt-[18px] md:mt-[8px] pointer-events-none">
        <span className="relative inline-block">
        {/* the first secret, half tucked behind the label */}
        <Secret key={round} id="paint" {...secret} hint className="absolute right-full top-1/2 -mr-[16px] md:-mr-[20px] -mt-[26px] md:-mt-[33px] w-[40px] md:w-[48px]" />
        <motion.span
          initial={reduce ? false : { opacity: 0, y: 12, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ delay: 0.65, duration: 0.45, ease: easeOut }}
          className="relative inline-block -rotate-3 text-[22px] font-bold leading-[1.2] select-none"
          style={{ filter: "drop-shadow(0 3px 8px rgba(20, 40, 10, 0.16))" }}
        >
          <span aria-hidden="true" className="invisible whitespace-nowrap">Playground</span>
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          >
            <text
              x="50%"
              y="50%"
              dominantBaseline="central"
              textAnchor="middle"
              fontSize="22"
              fontWeight="700"
              fill="var(--pg-ink)"
              stroke="var(--pg-lime)"
              strokeWidth="8"
              strokeLinejoin="round"
              strokeLinecap="round"
              paintOrder="stroke"
              style={{
                fontFamily: "inherit",
                letterSpacing: "inherit",
              }}
            >
              Playground
            </text>
          </svg>
          <span className="sr-only">Playground</span>
        </motion.span>
        </span>
        <motion.h1
          aria-label="Snap my work"
          initial={reduce ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.76, duration: 0.5, ease: easeOut }}
          className="pg-display mt-[8px] text-[44px] md:text-[clamp(52px,8.4svh,76px)] leading-[1] font-[700] pg-scene-text [text-shadow:0_1px_24px_var(--pg-scene-glow)]"
        >
          <SquashTitle words={HEADING_WORDS} reduce={!!reduce} />
        </motion.h1>
        <motion.p
          initial={reduce ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.87, duration: 0.5, ease: easeOut }}
          className="mt-[14px] md:mt-[18px] mx-auto max-w-[440px] text-[15px] md:text-[17px] leading-[1.45] font-medium pg-scene-text [text-shadow:0_0_14px_var(--pg-scene-glow)]"
        >
          Pick a camera colour, press Snap and collect my four projects as instant photos.
        </motion.p>
      </section>

      {/* the camera: moves down from above */}
      <motion.div
        ref={stageRef}
        initial={reduce ? false : { opacity: 0, y: -110 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.22, duration: 0.85, ease: easeOut }}
        className="pg-stage relative z-10 mx-auto aspect-[1.22/1] pointer-events-none"
      >
        {/* only a bit of this one shows from behind the camera */}
        <Secret key={round} id="scooter" {...secret} belowCamera className="absolute left-[14.5%] top-[27%] w-[15%] -rotate-6" />
        <CameraDetailed
          ref={cameraRef}
          body={finish.detailed}
          previewImage={lensProject?.photo}
          label={`Instant camera in ${finish.name}`}
          onActivate={snap}
          activateLabel="Snap"
          paused={!!openId}
          className="absolute inset-0"
        />
      </motion.div>

      {/* camera colours: compact swatches on a blurred semi-transparent gray panel, centered on the season button's vertical axis */}
      <div className="absolute z-20 right-4 md:right-[40px] top-[40%] md:top-1/2 -translate-y-1/2 w-[48px] flex justify-center pointer-events-none">
        <motion.div
          role="radiogroup"
          aria-label="Camera colour"
          aria-orientation="vertical"
          onKeyDown={onSwatchKey}
          initial={reduce ? false : { opacity: 0, x: 18 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 1.18, duration: 0.5, ease: easeOut }}
          className="pg-picker-panel pointer-events-auto flex flex-col items-center gap-[10px] rounded-full px-[8px] py-[10px]"
        >
          {CAMERA_COLORS.map((c, idx) => (
            <motion.div
              key={c.id}
              className="relative flex"
              initial={reduce ? false : { opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 1.24 + idx * 0.06, duration: 0.35, ease: easeOut }}
            >
              <button
                type="button"
                role="radio"
                aria-checked={color === c.id}
                aria-label={c.name}
                tabIndex={color === c.id ? 0 : -1}
                ref={(el) => { swatchRefs.current[c.id] = el; }}
                data-cursor-label={c.name}
                data-cursor-side="left"
                onPointerDown={(e) => { lastPointer.current = e.pointerType; }}
                onClick={() => { pickColor(c.id, lastPointer.current); lastPointer.current = undefined; }}
                className={`pg-picker-swatch peer size-[26px] rounded-full transition-transform duration-200 ${color === c.id ? "is-active scale-110" : "hover:scale-110"}`}
                style={{ "--swatch-bg": c.body } as React.CSSProperties}
              />
              <span aria-hidden="true" className={`pg-tip ${tipFor === c.id ? "is-shown" : ""}`}>{c.name}</span>
            </motion.div>
          ))}
        </motion.div>
      </div>

      {/* controls: toast above the Snap button */}
      <div className="relative z-20 flex flex-col items-center gap-[12px] pb-[150px] md:pb-[176px] lg:pb-[28px] pointer-events-none">
        <div className="relative h-[40px] w-full flex justify-center" aria-live="polite" aria-atomic="true">
          <AnimatePresence>
            {toast && (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, y: -16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4, ease: easeOut }}
                className="absolute top-0 max-w-[90vw] rounded-full bg-[var(--pg-ink)] text-[var(--pg-paper)] text-[13px] md:text-[14px] px-[16px] py-[9px] shadow-[0_8px_20px_rgba(20,40,10,0.25)] whitespace-nowrap overflow-hidden text-ellipsis"
              >
                {toast.text}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <motion.div
          initial={reduce ? false : { opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ delay: 1.38, duration: 0.5, ease: easeOut }}
          className="pg-snap-dock pointer-events-auto inline-flex items-center gap-[6px] rounded-full p-[5px]"
        >
          <button
            type="button"
            onClick={snap}
            disabled={busy}
            aria-label={printed.length < PROJECTS.length ? "Snap: print the next project" : "Snap"}
            data-cursor-label="Click on me"
            className="pg-btn-dark h-[48px] md:h-[52px] min-w-[156px] md:min-w-[172px] px-[32px] rounded-full text-[13px] md:text-[14px] uppercase tracking-[0.16em] font-medium"
          >
            Snap
          </button>
          <button
            type="button"
            onClick={reset}
            aria-label="Reset printed projects"
            data-cursor-label="Reset"
            className="pg-btn-light size-[48px] md:size-[52px] rounded-full flex items-center justify-center shrink-0"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </svg>
          </button>
        </motion.div>
        <motion.p
          initial={reduce ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 1.48, duration: 0.45, ease: easeOut }}
          className="pg-scene-count text-[12px] font-medium"
        >
          {printed.length} of {PROJECTS.length} printed
          {found.length > 0 && <span data-secret-slot="any" className="md:hidden"> · {found.length} of {SECRETS.length} secrets</span>}
        </motion.p>
      </div>

      {/* the photo sliding out of the camera's film slot */}
      {ejectProject && <EjectingPhoto key={ejectProject.id} p={ejectProject} reduce={!!reduce} slot={slotOnScreen} />}

      {/* printed photos: centered on mobile, fanned row in the bottom-left corner on tablet/desktop.
          They lie under the camera, controls and stickers; only a new print flying from the camera to
          the row passes over them. */}
      <ol aria-label="Printed projects" data-below-camera className={`absolute ${landing ? "z-30" : "z-[5]"} left-1/2 -translate-x-1/2 md:left-[24px] md:translate-x-0 lg:left-[16px] xl:left-[32px] bottom-[16px] md:bottom-[28px] flex items-end`}>
        {row.map((id) => photo(id, row))}
      </ol>
      {helloOut && corner && (
        <ol aria-label="Secret photo" data-below-camera className={`absolute ${landing ? "z-30" : "z-[5]"} right-[24px] lg:right-[40px] bottom-[28px] flex items-end`}>
          {photo(HELLO.id, [HELLO.id])}
        </ol>
      )}

      <SecretsUnderStickers key={round} moved={movedStickers} {...secret} />
      <PlaygroundStickers constraintsRef={mainRef} reduce={!!reduce} home={round} onMoved={stickerMoved} />
      <SecretTray found={found} landed={landed} shown={found.length > 0 && (hello === "no" || hello === "due")} reduce={!!reduce} />
      {flights.map((f) => <SecretFlight key={f.id} id={f.id} from={f.from} reduce={!!reduce} onLand={() => secretLanded(f.id)} />)}

      <AnimatePresence>
        {open && <PhotoDetail key={open.id} p={open} tilt={TILTS[printed.indexOf(open.id) % TILTS.length] ?? 0} onClose={close} />}
        {openId === HELLO.id && <HelloDetail key={HELLO.id} onClose={close} />}
      </AnimatePresence>

      <FigmaCursor />
    </main>
    </MotionConfig>
  );
}
