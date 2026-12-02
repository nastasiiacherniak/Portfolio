import { useState, type RefObject } from "react";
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
    posClass: "left-[min(294px,calc(100%-60px))] bottom-[114px] md:left-auto md:right-[21%] md:bottom-[24.3%]",
    rotate: 8,
    hoverRotate: 16,
    dragRotate: -4,
    delay: 1.34,
  },
];

type DraggableStickerProps = {
  sticker: StickerSpec;
  zIndex: number;
  constraintsRef: RefObject<HTMLElement | null>;
  reduce: boolean;
  onBringToFront: (id: string) => void;
};

function DraggableSticker({ sticker, zIndex, constraintsRef, reduce, onBringToFront }: DraggableStickerProps) {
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
      onPointerDown={() => onBringToFront(sticker.id)}
      onPointerEnter={() => {
        setEntered(true);
        setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onDragStart={() => {
        setEntered(true);
        setDragging(true);
        onBringToFront(sticker.id);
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
          if (!entered) setEntered(true);
        }}
        transition={
          entered
            ? { type: "spring", stiffness: 360, damping: 20, mass: 0.72 }
            : {
                delay: sticker.delay,
                opacity: { delay: sticker.delay, duration: 0.35, ease: [0.22, 1, 0.36, 1] },
                scale: { delay: sticker.delay, type: "spring", stiffness: 320, damping: 20 },
                rotate: { delay: sticker.delay, type: "spring", stiffness: 320, damping: 20 },
              }
        }
        style={{
          filter: dragging ? "drop-shadow(0 14px 20px rgba(20, 40, 10, 0.24))" : "none",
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

  const bringToFront = (id: string) => {
    setOrder((prev) => (prev[prev.length - 1] === id ? prev : [...prev.filter((x) => x !== id), id]));
  };

  return (
    <div aria-label="Decorative draggable stickers" className="pointer-events-none absolute inset-0 z-40">
      {STICKERS.map((sticker) => (
        <DraggableSticker
          key={sticker.id}
          sticker={sticker}
          zIndex={order.indexOf(sticker.id) + 1}
          constraintsRef={constraintsRef}
          reduce={reduce}
          onBringToFront={bringToFront}
        />
      ))}
    </div>
  );
}
