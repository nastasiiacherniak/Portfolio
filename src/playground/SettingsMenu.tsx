import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Liquid } from "liquid-gooey";
import { SEASONS, SeasonIcon, nextSeason, type Season } from "./Seasons";

/* The settings menu in the top-right corner: one button that turns into a close button while three more
 * flow out of it like drops (liquid-gooey draws the merging surface, the icons stay crisp on top) and
 * settle on a quarter circle around the corner: season, weather effect and sounds. */

export const WEATHER_NAMES: Record<Season, string> = { spring: "Petals", summer: "Rain", autumn: "Leaves", winter: "Snow" };
export const weatherLabel = (season: Season, on: boolean) => `${WEATHER_NAMES[season]} ${on ? "on" : "off"}`;
export const soundLabel = (on: boolean) => `Sound ${on ? "on" : "off"}`;

const SIZE = 44;
const RADIUS = 74; // from the corner button to the others, centre to centre
const arc = (deg: number) => ({ x: Math.round(Math.cos((deg * Math.PI) / 180) * RADIUS), y: Math.round(Math.sin((deg * Math.PI) / 180) * RADIUS) });
const PLACES = [180, 135, 90].map(arc); // left, diagonal, down

const SEAT = { position: "absolute", right: 0, top: 0, width: SIZE, height: SIZE } as const;

const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** A cloud with what falls from it this season; crossed out while the effect is off. */
function WeatherIcon({ season, on }: { season: Season; on: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" {...line} className="pg-weather" data-on={on} aria-hidden="true">
      <path d="M7.2 14.2a3.9 3.9 0 0 1-.4-7.8 5.5 5.5 0 0 1 10.6 1.1 3.4 3.4 0 0 1-.3 6.7Z" />
      <g className="pg-weather-drops">
        {[7.6, 12, 16.4].map((x, i) => {
          const y = i === 1 ? 20 : 18.6;
          if (season === "winter") return <path key={x} d={`M${x} ${y}h.01`} strokeWidth="2.8" />;
          if (season === "summer") return <path key={x} d={`M${x + 0.5} ${y - 1.5}l-1 3`} />;
          if (season === "spring") return <ellipse key={x} cx={x} cy={y} rx="1.9" ry="1.1" fill="currentColor" stroke="none" transform={`rotate(${i === 1 ? 30 : -35} ${x} ${y})`} />;
          return <path key={x} d={`M${x + 1.8} ${y - 1.8}c-3-.4-4 1.3-3.3 3.3 2 .7 3.7-.3 3.3-3.3Z`} fill="currentColor" stroke="none" />;
        })}
      </g>
      <path className="pg-weather-slash" d="M4 21.5L20.5 3" pathLength={1} />
    </svg>
  );
}

function Tool({ open, label, aria, pressed, onClick, children }: { open: boolean; label: string; aria: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={aria} aria-pressed={pressed} data-cursor-label={label} data-cursor-side="left" data-shown={open} className="pg-tool">
      <span className="pg-tool-icon">{children}</span>
    </button>
  );
}

export default function SettingsMenu({ season, onSeason, weather, onWeather, sound, onSound, reduce }: {
  season: Season;
  onSeason: () => void;
  weather: boolean;
  onWeather: () => void;
  sound: boolean;
  onSound: () => void;
  reduce: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (root.current?.contains(document.activeElement)) toggle.current?.focus();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown, true); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const tools = [
    <Tool key="season" open={open} label={SEASONS[season].name} aria={`Season: ${SEASONS[season].name}. Switch to ${SEASONS[nextSeason(season)].name.toLowerCase()}`} onClick={onSeason}>
      <SeasonIcon season={season} reduce={reduce} />
    </Tool>,
    <Tool key="weather" open={open} label={weatherLabel(season, weather)} aria={`Weather effect: ${WEATHER_NAMES[season].toLowerCase()}`} pressed={weather} onClick={onWeather}>
      <WeatherIcon season={season} on={weather} />
    </Tool>,
    <Tool key="sound" open={open} label={soundLabel(sound)} aria="Sound" pressed={sound} onClick={onSound}>
      {/* waveform; the bars sink to a row of dots when the sound is off */}
      <span data-muted={!sound} className="pg-wave"><i /><i /><i /><i /><i /></span>
    </Tool>,
  ];

  return (
    <div ref={root} className="pg-tools" style={{ ["--reach" as string]: `${RADIUS}px` }} role="group" aria-label="Scene settings">
      {/* the surface of .pg-btn-light, as on Back Home and Reset (its translucency is set in the CSS) */}
      <svg width="0" height="0" className="absolute" aria-hidden="true">
        <linearGradient id="pg-tools-surface" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f5f5f5" />
          <stop offset="1" stopColor="#ededed" />
        </linearGradient>
      </svg>
      <Liquid
        blur={6}
        contrast={18}
        fill="url(#pg-tools-surface)"
        shadow="0 2px 2px rgba(0,0,0,0.125)" // 10% once the surface's 80% is applied
        style={{ width: RADIUS + SIZE, height: RADIUS + SIZE, pointerEvents: "none" }}
      >
        <Liquid.Item style={{ ...SEAT, zIndex: 1 }}>
          <button
            ref={toggle}
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={open ? "Close settings" : "Open settings"}
            data-cursor-label={open ? undefined : "Settings" /* the tag would cover the other icons */}
            data-cursor-side="left"
            data-shown="true"
            className="pg-tool"
          >
            <span className="relative block size-[20px]" aria-hidden="true">
              <AnimatePresence initial={false}>
                <motion.svg
                  key={open ? "close" : "settings"}
                  width="20" height="20" viewBox="0 0 24 24" {...line}
                  className="absolute inset-0"
                  initial={reduce ? false : { opacity: 0, scale: 0.6, rotate: open ? -90 : 90 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0, transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] } }}
                  exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.6, rotate: open ? 90 : -90, transition: { duration: 0.18 } }}
                >
                  {open
                    ? <path d="M6 6l12 12M18 6L6 18" />
                    : <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>}
                </motion.svg>
              </AnimatePresence>
            </span>
          </button>
        </Liquid.Item>
        {tools.map((t, i) => (
          <Liquid.Item
            key={t.key}
            x={open ? PLACES[i].x : 0}
            y={open ? PLACES[i].y : 0}
            transition={open ? "bouncy" : "snappy"}
            delay={(open ? i : 2 - i) * 40}
            style={{ ...SEAT, ["--i" as string]: i }}
          >
            {t}
          </Liquid.Item>
        ))}
      </Liquid>
    </div>
  );
}
