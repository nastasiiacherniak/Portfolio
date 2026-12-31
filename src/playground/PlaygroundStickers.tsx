import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { animate, motion, useAnimationControls, useMotionValue } from "motion/react";
import flashSvg from "../../Stickers/Flash.svg";
import flowerSvg from "../../Stickers/Flower.svg";
import heartSvg from "../../Stickers/Heart.svg";
import planeSvg from "../../Stickers/Plane.svg";
import starSvg from "../../Stickers/Star.svg";
import { stickerDrop, stickerPickup } from "./sound";

type StickerSpec = {
  id: string;
  label: string;
  src: string;
  posClass: string;
  rotate: number;
  hoverRotate: number;
  dragRotate: number;
  delay: number;
};

// Positioned to match Stickers/Example Mobile.jpg (< md) and Stickers/Example Playground.jpg (md+).
const STICKERS: StickerSpec[] = [
  {
    id: "flash",
    label: "Lightning sticker",
    src: flashSvg,
    posClass: "left-[calc(50%+60px)] top-[92px] md:left-[calc(50%+264px)] md:top-[clamp(68px,9.2svh,110px)]",
    rotate: 0,
    hoverRotate: 7,
    dragRotate: -6,
    delay: 1.02,
  },
  {
    id: "heart",
    label: "Heart sticker",
    src: heartSvg,
    posClass: "left-[max(12px,calc(50%-164px))] top-[188px] md:left-[14%] lg:left-[20.1%] md:top-[37.5%]",
    rotate: 8,
    hoverRotate: 14,
    dragRotate: 2,
    delay: 1.1,
  },
  {
    id: "flower",
    label: "Flower sticker",
    src: flowerSvg,
    posClass: "left-[max(12px,calc(50%-160px))] bottom-[216px] md:bottom-auto md:left-[6.5%] md:top-[52.3%]",
    rotate: 0,
    hoverRotate: -10,
    dragRotate: 8,
    delay: 1.18,
  },
  {
    id: "plane",
    label: "Paper plane sticker",
    src: planeSvg,
    posClass: "hidden md:block right-[14.8%] top-[31.9%]",
    rotate: 0,
    hoverRotate: 8,
    dragRotate: -5,
    delay: 1.26,
  },
  {
    id: "star",
    label: "Star sticker",
    src: starSvg,
    posClass: "left-[min(calc(50%+126px),calc(100%-56px))] bottom-[114px] md:left-auto md:right-[21%] md:bottom-[24.3%]",
    rotate: 8,
    hoverRotate: 16,
    dragRotate: -4,
    delay: 1.34,
  },
];

export const stickerPosition = (id: string) => STICKERS.find((s) => s.id === id)!.posClass;

// A loop-the-loop for the plane: it sets off where its nose points (up and right), climbs over backwards
// and lands exactly where it started. Offsets in px, nose following the path.
const LOOP = Array.from({ length: 25 }, (_, i) => {
  const t = i / 24;
  const turn = (t * t * (3 - 2 * t)) * Math.PI * 2;
  const from = Math.PI / 4;
  return { x: 32 * (Math.cos(from - turn) - Math.cos(from)), y: 32 * (Math.sin(from - turn) - Math.sin(from)), rotate: (-turn * 180) / Math.PI };
});

// Little performances the stickers repeat while they lie on the page (times in ms, counted from when the
// sticker has appeared). The first ones are spread out so that stickers rarely move together.
type Controls = ReturnType<typeof useAnimationControls>;
const PERFORMANCES: Record<string, { firstAfter: number; every: number; play: (c: Controls) => Promise<unknown> }> = {
  // winds back a little, whips round once, overshoots and settles
  star: {
    firstAfter: 700,
    every: 30_000,
    play: async (c) => {
      await c.start({ rotate: [0, -12, 374, 360], transition: { duration: 1.2, times: [0, 0.16, 0.72, 1], ease: ["easeOut", [0.5, 0, 0.2, 1], "easeInOut"] } });
      c.set({ rotate: 0 }); // same angle, ready for the next turn
    },
  },
  // the same pop it makes when it first appears, starting from a quick shrink instead of from nothing
  heart: {
    firstAfter: 30_000,
    every: 30_000,
    play: async (c) => {
      await c.start({ scale: 0.6, rotate: -10, transition: { duration: 0.18, ease: [0.4, 0, 0.6, 1] } });
      await c.start({ scale: 1, rotate: 0, transition: { type: "spring", stiffness: 320, damping: 14 } });
    },
  },
  // a strike: two bright flickers with a jolt, then it calms down
  flash: {
    firstAfter: 8_000,
    every: 20_000,
    play: async (c) => {
      await c.start({
        filter: ["brightness(1)", "brightness(1.7)", "brightness(0.95)", "brightness(1.9)", "brightness(1)"],
        scale: [1, 1.16, 1.02, 1.2, 1],
        rotate: [0, -7, 6, -4, 0],
        x: [0, -2, 3, -2, 0],
        transition: { duration: 0.75, times: [0, 0.12, 0.28, 0.42, 1], ease: ["easeOut", "easeInOut", "easeOut", [0.3, 0, 0.2, 1]] },
      });
      c.set({ filter: "none" });
    },
  },
  // rocks in a passing breeze, each swing smaller than the last
  flower: {
    firstAfter: 17_000,
    every: 20_000,
    play: (c) =>
      c.start({
        rotate: [0, 22, -16, 10, -5, 0],
        scale: [1, 1.07, 1.04, 1.02, 1.01, 1],
        transition: { duration: 2.4, times: [0, 0.18, 0.4, 0.61, 0.8, 1], ease: "easeInOut" },
      }),
  },
  plane: {
    firstAfter: 12_000,
    every: 40_000,
    play: async (c) => {
      await c.start({ x: LOOP.map((p) => p.x), y: LOOP.map((p) => p.y), rotate: LOOP.map((p) => p.rotate), transition: { duration: 1.5, ease: "linear" } });
      c.set({ x: 0, y: 0, rotate: 0 });
    },
  },
};

const DRAG_SESSION_KEY = "pg-sticker-dragged";
const HINT_STICKER_ID = "heart";

type DraggableStickerProps = {
  sticker: StickerSpec;
  zIndex: number;
  constraintsRef: RefObject<HTMLElement | null>;
  reduce: boolean;
  home: number;
  hintActive: boolean;
  onHintTargetEntered?: () => void;
  onHintComplete?: () => void;
  onInteract: (id: string) => void;
  onMoved?: (id: string, off: boolean) => void;
};

function DraggableSticker({
  sticker,
  zIndex,
  constraintsRef,
  reduce,
  home,
  hintActive,
  onHintTargetEntered,
  onHintComplete,
  onInteract,
  onMoved,
}: DraggableStickerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [entered, setEntered] = useState(reduce);
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);

  // How far it has been dragged; it goes back to its place each time `home` changes.
  const x = useMotionValue(0), y = useMotionValue(0);
  useEffect(() => {
    if (!home) return;
    off.current = false;
    if (reduce) { x.jump(0); y.jump(0); return; }
    const runs = [x, y].map((v) => animate(v, 0, { type: "spring", stiffness: 260, damping: 26 }));
    return () => runs.forEach((r) => r.stop());
  }, [home, reduce, x, y]);

  // Tells when it leaves its place far enough to show what is under it, and when it comes back.
  const off = useRef(false);
  const checkPlace = (size: number) => {
    const now = Math.hypot(x.get(), y.get()) > size * 0.6;
    if (now !== off.current) onMoved?.(sticker.id, (off.current = now));
  };

  const performance = useAnimationControls();
  const draggingRef = useRef(false);
  draggingRef.current = dragging;
  useEffect(() => {
    const act = PERFORMANCES[sticker.id];
    if (!act || !entered || reduce) return;
    let every = 0;
    const play = () => {
      if (!document.hidden && !draggingRef.current) void act.play(performance);
    };
    const first = window.setTimeout(() => {
      play();
      every = window.setInterval(play, act.every);
    }, act.firstAfter);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
      performance.stop();
    };
  }, [sticker.id, entered, reduce, performance]);

  const visualState = dragging
    ? {
        opacity: 1,
        scale: reduce ? 1.04 : 1.16,
        y: reduce ? 0 : -6,
        rotate: reduce ? sticker.rotate : sticker.dragRotate,
      }
    : hintActive
      ? {
          opacity: 1,
          scale: [1, 1.06, 1.06, 1],
          y: [0, -3, -3, 0],
          rotate: [sticker.rotate, sticker.rotate - 6, sticker.rotate + 6, sticker.rotate],
        }
      : hovered
        ? {
            opacity: 1,
            scale: reduce ? 1.02 : 1.08,
            y: reduce ? 0 : -3,
            rotate: reduce ? sticker.rotate : sticker.hoverRotate,
          }
        : {
            opacity: 1,
            scale: 1,
            y: 0,
            rotate: sticker.rotate,
          };

  return (
    <motion.div
      ref={ref}
      drag
      dragConstraints={constraintsRef}
      dragElastic={0.08}
      dragMomentum={false}
      onPointerDown={() => onInteract(sticker.id)}
      onTouchStart={() => onInteract(sticker.id)}
      onPointerEnter={() => {
        setEntered(true);
        setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onDragStart={() => {
        setEntered(true);
        setDragging(true);
        onInteract(sticker.id);
        stickerPickup();
      }}
      onDrag={() => checkPlace(ref.current?.offsetWidth ?? 72)}
      onDragEnd={() => {
        checkPlace(ref.current?.offsetWidth ?? 72);
        setDragging(false);
        stickerDrop();
      }}
      data-cursor-label={dragging ? undefined : "Drag me"}
      aria-label={`${sticker.label}, draggable`}
      role="img"
      style={{ zIndex, x, y }}
      className={`pointer-events-auto absolute size-[48px] md:size-[72px] touch-none select-none cursor-grab active:cursor-grabbing ${sticker.posClass}`}
    >
      <motion.div
        initial={reduce ? false : { opacity: 0, scale: 0.6, rotate: sticker.rotate - 10 }}
        animate={visualState}
        onAnimationComplete={() => {
          if (!entered) {
            setEntered(true);
            onHintTargetEntered?.();
          } else if (hintActive) {
            onHintComplete?.();
          }
        }}
        transition={
          hintActive
            ? { duration: 1.2, ease: "easeInOut" }
            : entered
              ? { type: "spring", stiffness: 360, damping: 20, mass: 0.72 }
              : {
                  delay: sticker.delay,
                  opacity: { delay: sticker.delay, duration: 0.35, ease: [0.22, 1, 0.36, 1] },
                  scale: { delay: sticker.delay, type: "spring", stiffness: 320, damping: 20 },
                  rotate: { delay: sticker.delay, type: "spring", stiffness: 320, damping: 20 },
                }
        }
        style={{
          filter: dragging
            ? "drop-shadow(0 14px 20px rgba(20, 40, 10, 0.24))"
            : hintActive
              ? "drop-shadow(0 8px 14px rgba(20, 40, 10, 0.2))"
              : "none",
          transition: "filter 0.18s ease-out",
        }}
        className="w-full h-full will-change-transform"
      >
        <motion.div animate={performance} className={`w-full h-full ${PERFORMANCES[sticker.id] ? "will-change-transform" : ""}`}>
          <img src={sticker.src} alt="" draggable={false} className="w-full h-full block pointer-events-none select-none" />
        </motion.div>
      </motion.div>
    </motion.div>
  );
}

export default function PlaygroundStickers({
  constraintsRef,
  reduce,
  home = 0,
  onMoved,
}: {
  constraintsRef: RefObject<HTMLElement | null>;
  reduce: boolean;
  home?: number; // change it to send every sticker back to its place
  onMoved?: (id: string, off: boolean) => void; // a sticker has left its place, or is back on it
}) {
  const [order, setOrder] = useState<string[]>(() => STICKERS.map((s) => s.id));
  const [hintActive, setHintActive] = useState(false);
  const dismissedRef = useRef(false);
  const hintTimerRef = useRef<number | null>(null);

  const isTouchOrMobile = useCallback(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 768px), (hover: none)").matches,
    []
  );

  useEffect(() => {
    try {
      if (sessionStorage.getItem(DRAG_SESSION_KEY) === "1") {
        dismissedRef.current = true;
      }
    } catch {
      /* ignore storage errors */
    }
    return () => {
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    };
  }, []);

  const scheduleHint = useCallback(() => {
    if (reduce || dismissedRef.current || !isTouchOrMobile() || hintTimerRef.current !== null) return;
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      if (!dismissedRef.current && isTouchOrMobile()) {
        setHintActive(true);
      }
    }, 1000);
  }, [reduce, isTouchOrMobile]);

  const handleInteract = useCallback((id: string) => {
    setOrder((prev) => (prev[prev.length - 1] === id ? prev : [...prev.filter((x) => x !== id), id]));
    if (!dismissedRef.current) {
      dismissedRef.current = true;
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
      }
      setHintActive(false);
      try {
        sessionStorage.setItem(DRAG_SESSION_KEY, "1");
      } catch {
        /* ignore storage errors */
      }
    }
  }, []);

  return (
    <div aria-label="Decorative draggable stickers" className="pointer-events-none absolute inset-0 z-40">
      {STICKERS.map((sticker) => {
        const isHintTarget = sticker.id === HINT_STICKER_ID;
        return (
          <DraggableSticker
            key={sticker.id}
            sticker={sticker}
            zIndex={order.indexOf(sticker.id) + 1}
            constraintsRef={constraintsRef}
            reduce={reduce}
            home={home}
            hintActive={isHintTarget && hintActive}
            onHintTargetEntered={isHintTarget ? scheduleHint : undefined}
            onHintComplete={isHintTarget ? () => setHintActive(false) : undefined}
            onInteract={handleInteract}
            onMoved={onMoved}
          />
        );
      })}
    </div>
  );
}
