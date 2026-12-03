import { useEffect, useRef, useState, type RefObject } from "react";
import { motion } from "motion/react";
import { useMediaQuery } from "./App";
import tapIcon from "../../Isons_svg/one-finger-short-tap.svg";
import playIcon from "../../Isons_svg/guidance_play.svg";
import pauseIcon from "../../Isons_svg/guidance_pause.svg";

export const TOUCH_OR_MOBILE_QUERY = "(max-width: 768px), (hover: none)";

/**
 * Non-blocking 44x44px tap hint badge shown at the bottom-right corner of interactive
 * wireframe/mockup showcases on touch/mobile devices once scrolled into view (threshold 0.5).
 */
export function MockupTapHint({ targetRef }: { targetRef: RefObject<HTMLElement | null> }) {
  const isTouchOrMobile = useMediaQuery(TOUCH_OR_MOBILE_QUERY);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!isTouchOrMobile || shown || !targetRef.current) return;
    const el = targetRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { threshold: 0.5 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isTouchOrMobile, shown, targetRef]);

  if (!isTouchOrMobile || !shown) return null;

  return (
    <motion.div
      aria-hidden="true"
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-none absolute right-[8px] bottom-[8px] z-10 size-[44px] rounded-full bg-[#C39E7B] flex items-center justify-center shadow-[0_4px_12px_rgba(0,0,0,0.25)]"
    >
      <img src={tapIcon} alt="" width={16} height={16} draggable={false} className="size-[16px] pointer-events-none select-none" />
    </motion.div>
  );
}

/**
 * Approach-section video for Jukrassic Pork & BrushBuddy:
 * - Desktop: click-to-play (no autoplay) with the custom cursor showing play/pause.
 * - Touch/mobile: no autoplay; displays a 44x44px #C39E7B play/pause button
 *   with a 16px #33323B icon at the bottom-right (8px inset) to play/pause on tap.
 */
export function ApproachVideo({ src, poster, className = "" }: { src: string; poster?: string; className?: string }) {
  const isTouchOrMobile = useMediaQuery(TOUCH_OR_MOBILE_QUERY);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  const toggle = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
    } else {
      v.pause();
    }
  };

  return (
    <div className={`relative ${className}`}>
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        muted
        loop
        playsInline
        preload="metadata"
        data-cursor={isTouchOrMobile ? undefined : (playing ? "pause" : "play")}
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        className="w-full block cursor-pointer"
      />
      {isTouchOrMobile && (
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pause video" : "Play video"}
          className="absolute right-[8px] bottom-[8px] z-10 size-[44px] rounded-full bg-[#C39E7B] flex items-center justify-center shadow-[0_4px_12px_rgba(0,0,0,0.28)] active:scale-95 transition-transform"
        >
          <img
            src={playing ? pauseIcon : playIcon}
            alt=""
            width={16}
            height={16}
            draggable={false}
            className="size-[16px] pointer-events-none select-none"
          />
        </button>
      )}
    </div>
  );
}
