import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { motion } from "motion/react";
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

const DRAG_SESSION_KEY = "pg-sticker-dragged";
const HINT_STICKER_ID = "heart";

type DraggableStickerProps = {
  sticker: StickerSpec;
  zIndex: number;
  constraintsRef: RefObject<HTMLElement | null>;
  reduce: boolean;
  hintActive: boolean;
  onHintTargetEntered?: () => void;
  onHintComplete?: () => void;
  onInteract: (id: string) => void;
};

function DraggableSticker({
  sticker,
  zIndex,
  constraintsRef,
  reduce,
  hintActive,
  onHintTargetEntered,
  onHintComplete,
  onInteract,
}: DraggableStickerProps) {
  const [entered, setEntered] = useState(reduce);
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);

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
      onDragEnd={() => {
        setDragging(false);
        stickerDrop();
      }}
      data-cursor-label={dragging ? undefined : "Drag me"}
      aria-label={`${sticker.label}, draggable`}
      role="img"
      style={{ zIndex }}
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
        <img src={sticker.src} alt="" draggable={false} className="w-full h-full block pointer-events-none select-none" />
      </motion.div>
    </motion.div>
  );
}

export default function PlaygroundStickers({
  constraintsRef,
  reduce,
}: {
  constraintsRef: RefObject<HTMLElement | null>;
  reduce: boolean;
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
            hintActive={isHintTarget && hintActive}
            onHintTargetEntered={isHintTarget ? scheduleHint : undefined}
            onHintComplete={isHintTarget ? () => setHintActive(false) : undefined}
            onInteract={handleInteract}
          />
        );
      })}
    </div>
  );
}
