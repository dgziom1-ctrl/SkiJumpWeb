import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { broadcastAudio, type Options } from "../audio/broadcast-audio";
import { ONLINE_TEXT } from "../text/online-text";
const A = ONLINE_TEXT.audio;
export function AudioSliders() {
  const v = useSyncExternalStore(broadcastAudio.subscribe, broadcastAudio.snapshot);
  return (
    <div className="tv13-sliders">
      {A.channels.map(([k, label]) => (
        <label key={k}>
          <span>
            {label}
            <output>{A.percent(v[k])}</output>
          </span>
          <input
            aria-label={label}
            type="range"
            min="0"
            max="1"
            step=".05"
            value={v[k]}
            onChange={(e) => broadcastAudio.configure({ [k]: Number(e.currentTarget.value) } as Partial<Options>)}
          />
        </label>
      ))}
    </div>
  );
}
export function BroadcastAudioSettings() {
  const [status, setStatus] = useState("");
  return (
    <fieldset className="settings-group">
      <legend>{A.legend}</legend>
      <AudioSliders />
      <button
        type="button"
        className="pixel-button small-button"
        onClick={() => {
          void broadcastAudio.testVoice().then((ok) => setStatus(ok ? A.playing : A.silent));
        }}
      >
        {A.test}
      </button>
      {status && (
        <p className="note" role="status">
          {status}
        </p>
      )}
      <p className="note">{A.note}</p>
    </fieldset>
  );
}
export function QuickAudio({
  player = false,
  placement = "tv",
}: {
  player?: boolean;
  placement?: "tv" | "board" | "lobby";
}) {
  const [open, setOpen] = useState(false),
    [locked, setLocked] = useState(!!document.pointerLockElement);
  const ref = useRef<HTMLDivElement>(null);
  const v = useSyncExternalStore(broadcastAudio.subscribe, broadcastAudio.snapshot);
  useEffect(() => {
    const lock = () => {
      const active = !!document.pointerLockElement;
      setLocked(active);
      if (active) setOpen(false);
    };
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerlockchange", lock);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("pointerlockchange", lock);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  if (player && locked) return null;
  return (
    <div
      ref={ref}
      className={"tv13-audio tv13-" + placement + (player ? " tv13-player" : "")}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") setOpen(false);
      }}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="tv13-toggle"
        title={A.volume}
        aria-label={A.settings}
        aria-expanded={open}
        onClick={() => setOpen((x) => !x)}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 9h4l5-4v14l-5-4H3z" />
          {v.music === 0 && v.sfx === 0 && v.commentary === 0 ? (
            <path d="m16 9 5 6m0-6-5 6" />
          ) : (
            <>
              <path d="M15.5 8a6 6 0 0 1 0 8" />
              <path d="M18 5a10 10 0 0 1 0 14" />
            </>
          )}
        </svg>
        <span aria-hidden="true">{ONLINE_TEXT.chevron}</span>
      </button>
      {open && (
        <div className="tv13-popover">
          <div className="tv13-title">
            {A.heading}
            <button type="button" aria-label={A.close} onClick={() => setOpen(false)}>
              {ONLINE_TEXT.cross}
            </button>
          </div>
          <AudioSliders />
          <small>{A.muteNote}</small>
        </div>
      )}
    </div>
  );
}
