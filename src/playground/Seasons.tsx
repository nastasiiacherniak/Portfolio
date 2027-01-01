import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import springWide from "@/imports/playground/season-spring.avif";
import springTall from "@/imports/playground/season-spring-tall.avif";
import springPlain from "@/imports/playground/season-spring.webp";
import summerWide from "@/imports/playground/season-summer.avif";
import summerTall from "@/imports/playground/season-summer-tall.avif";
import summerPlain from "@/imports/playground/season-summer.webp";
import autumnWide from "@/imports/playground/season-autumn.avif";
import autumnTall from "@/imports/playground/season-autumn-tall.avif";
import autumnPlain from "@/imports/playground/season-autumn.webp";
import winterWide from "@/imports/playground/season-winter.avif";
import winterTall from "@/imports/playground/season-winter-tall.avif";
import winterPlain from "@/imports/playground/season-winter.webp";

// The four seasons of the Playground: the header button that steps through them and the backdrop
// that fades from one to the next. "Tall" pictures are the middle slice of the same photo, for
// phones, where the sides would be cropped away anyway. "Plain" is for browsers without AVIF.

export type Season = "spring" | "summer" | "autumn" | "winter";

const ORDER: Season[] = ["spring", "summer", "autumn", "winter"];
export const SEASONS: Record<Season, { name: string; wide: string; tall: string; plain: string }> = {
  spring: { name: "Spring", wide: springWide, tall: springTall, plain: springPlain },
  summer: { name: "Summer", wide: summerWide, tall: summerTall, plain: summerPlain },
  autumn: { name: "Autumn", wide: autumnWide, tall: autumnTall, plain: autumnPlain },
  winter: { name: "Winter", wide: winterWide, tall: winterTall, plain: winterPlain },
};
export const nextSeason = (s: Season) => ORDER[(ORDER.indexOf(s) + 1) % ORDER.length];

const TALL = "(max-aspect-ratio: 3/4)";
const FADE_S = 1.2;

/** The season by the calendar (northern hemisphere, whole months): spring starts on 1 March, and so on. */
export const seasonOn = (date: Date): Season => ORDER[Math.floor(((date.getMonth() + 10) % 12) / 3)];

// A visit opens on today's season. One picked with the button is kept for the visit, so coming back
// from a case study shows the same season.
const KEY = "playground-season";
export function savedSeason(): Season {
  try {
    const s = sessionStorage.getItem(KEY) as Season | null;
    if (s && ORDER.includes(s)) return s;
  } catch { /* storage blocked */ }
  return seasonOn(new Date());
}
export function saveSeason(s: Season) {
  try { sessionStorage.setItem(KEY, s); } catch { /* storage blocked */ }
}

// The weather effect is on unless the visitor turned it off (or prefers reduced motion).
const WEATHER_KEY = "playground-weather";
export function savedWeather(byDefault: boolean) {
  try { const v = sessionStorage.getItem(WEATHER_KEY); return v ? v === "on" : byDefault; } catch { return byDefault; }
}
export function saveWeather(on: boolean) {
  try { sessionStorage.setItem(WEATHER_KEY, on ? "on" : "off"); } catch { /* storage blocked */ }
}

/** One photo of the backdrop. It fades in over the previous one once it is ready to paint. */
function Layer({ season, first, onShow, onCovered, onFail }: { season: Season; first: boolean; onShow: () => void; onCovered: () => void; onFail: () => void }) {
  const img = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(first);
  useEffect(() => {
    if (first) return;
    let live = true;
    const show = () => { if (live) { setReady(true); onShow(); } };
    const el = img.current!;
    // A picture that fails to load is dropped: the previous season simply stays.
    el.decode().then(show, () => { if (!live) return; if (el.complete && el.naturalWidth) show(); else onFail(); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <motion.picture
      className="absolute inset-0"
      initial={{ opacity: first ? 1 : 0 }}
      animate={{ opacity: ready ? 1 : 0 }}
      transition={{ duration: FADE_S, ease: [0.45, 0, 0.55, 1] }}
      onAnimationComplete={() => { if (ready && !first) onCovered(); }}
    >
      <source type="image/avif" media={TALL} srcSet={SEASONS[season].tall} />
      <source type="image/avif" srcSet={SEASONS[season].wide} />
      <img ref={img} src={SEASONS[season].plain} alt="" draggable={false} className="pg-bg-img" />
    </motion.picture>
  );
}

/** The backdrop photos. `onShow` fires when a season starts to appear, so text colours can follow. */
export function SeasonBackdrop({ season, onShow }: { season: Season; onShow: (s: Season) => void }) {
  const [layers, setLayers] = useState([{ key: 0, season }]);
  const seq = useRef(0);
  const wanted = useRef(season);

  useEffect(() => {
    if (wanted.current === season) return;
    wanted.current = season;
    setLayers((l) => [...l, { key: ++seq.current, season }]);
  }, [season]);

  // Fetch the next season quietly, so the first press doesn't have to wait for it.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const next = SEASONS[nextSeason(season)];
      new Image().src = window.matchMedia(TALL).matches ? next.tall : next.wide;
    }, 1800);
    return () => window.clearTimeout(t);
  }, [season]);

  return (
    <>
      {layers.map((l) => (
        <Layer
          key={l.key}
          season={l.season}
          first={l.key === 0}
          onShow={() => { if (l.key === seq.current) onShow(l.season); }}
          onFail={() => setLayers((all) => all.filter((x) => x.key !== l.key))}
          onCovered={() => setLayers((all) => all.filter((x) => x.key >= l.key))}
        />
      ))}
    </>
  );
}

const PETAL = "M12 10.4C9.3 9 7.6 6.7 7.9 4.4C8.2 2.3 10.5 1.6 12 3.2C13.5 1.6 15.8 2.3 16.1 4.4C16.4 6.7 14.7 9 12 10.4Z";
const each = (n: number) => Array.from({ length: n }, (_, i) => (360 / n) * i);

function Glyph({ season }: { season: Season }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {season === "spring" && (
        <>
          {each(5).map((a) => <path key={a} d={PETAL} transform={`rotate(${a} 12 12)`} />)}
          <circle cx="12" cy="12" r="1.15" />
        </>
      )}
      {season === "summer" && (
        <>
          <circle cx="12" cy="12" r="5.6" />
          {each(8).map((a) => <path key={a} d="M12 3.1V1.9" fill="none" stroke="currentColor" strokeWidth="1.8" transform={`rotate(${a} 12 12)`} />)}
        </>
      )}
      {season === "autumn" && (
        <>
          <path d="M20.4 4C13.6 3.3 7.6 4 5.3 8.3C3.4 11.9 4.7 15.7 7.6 17.7C10.9 20 15.9 19 18.3 15.2C20.4 11.9 20.9 8 20.4 4Z" />
          <path d="M7.4 16.9L4.6 20.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </>
      )}
      {season === "winter" && (
        <g fill="none" stroke="currentColor" strokeWidth="1.7">
          {each(6).map((a) => <path key={a} d="M12 12V2.4M9.4 4.2L12 6.8L14.6 4.2" transform={`rotate(${a} 12 12)`} />)}
        </g>
      )}
    </svg>
  );
}

/** The season's icon: straight at rest, tilted while the button is hovered. On a change the old one shrinks, turns and blurs; the new one sharpens out of the blur. */
export function SeasonIcon({ season, reduce }: { season: Season; reduce: boolean }) {
  if (reduce) return <Glyph season={season} />;
  return (
    <span className="relative block size-[20px]">
      <AnimatePresence initial={false}>
        <motion.span
          key={season}
          className="absolute inset-0"
          initial={{ opacity: 0, scale: 0.8, rotate: -24, filter: "blur(5px)" }}
          animate={{ opacity: 1, scale: 1, rotate: 0, filter: "blur(0px)", transition: { delay: 0.16, duration: 0.5, ease: [0.22, 1, 0.36, 1] } }}
          exit={{ opacity: 0, scale: 0.65, rotate: 24, filter: "blur(4px)", transition: { duration: 0.28, ease: [0.4, 0, 0.7, 1] } }}
        >
          <Glyph season={season} />
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
