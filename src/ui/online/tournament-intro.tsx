// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState } from "react";

import { broadcastAudio } from "../../audio/broadcast-audio";
import { ONLINE_TEXT } from "../../text/online-text";
import type { IntroPhase } from "./types";

const T = ONLINE_TEXT.intro;

// The room clock, not the video ended event, controls when the competition starts.
export function TournamentIntro({ intro, onLeave }: { intro: IntroPhase; onLeave: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const clock = useRef({ elapsed: intro.elapsed, at: performance.now() });
  clock.current = { elapsed: intro.elapsed, at: performance.now() };
  const [blocked, setBlocked] = useState(false),
    [failed, setFailed] = useState(false),
    [lead, setLead] = useState(intro.elapsed < 0);
  const requested = useRef(false),
    fallbackMuted = useRef(false);
  const expected = () => clock.current.elapsed + performance.now() - clock.current.at;
  function align() {
    const v = videoRef.current,
      t = expected();
    if (!v) return false;
    if (t < 0 || t >= intro.duration) {
      v.pause();
      return false;
    }
    if (v.readyState >= 1 && Math.abs(v.currentTime - t / 1000) > 0.55) {
      try {
        v.currentTime = Math.max(0, Math.min(t / 1000, Math.max(0, v.duration - 0.04)));
      } catch {
        // Not seekable yet: the next tick tries again.
      }
    }
    return true;
  }
  function play() {
    const v = videoRef.current;
    if (!v || requested.current || !align()) return;
    requested.current = true;
    void v
      .play()
      .then(() => {
        requested.current = false;
      })
      .catch(() => {
        requested.current = false;
        setBlocked(true);
        fallbackMuted.current = true;
        v.muted = true;
        void v.play().catch(() => undefined);
      });
  }
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    broadcastAudio.stop();
    v.volume = broadcastAudio.options.music;
    const unsub = broadcastAudio.subscribe(() => {
      v.volume = broadcastAudio.options.music;
    });
    const tick = () => {
      setLead(expected() < 0);
      if (!align()) return;
      if (v.paused && !v.ended && !fallbackMuted.current) play();
    };
    const timer = window.setInterval(tick, 120);
    tick();
    return () => {
      clearInterval(timer);
      unsub();
      v.pause();
      v.muted = true;
    };
  }, []);
  return (
    <section className="tv16-intro" aria-label={T.label}>
      <video
        ref={videoRef}
        src="/intro/intro.mp4"
        preload="auto"
        playsInline
        onLoadedMetadata={() => {
          align();
          play();
        }}
        onCanPlay={() => {
          if (!fallbackMuted.current) play();
        }}
        onError={() => setFailed(true)}
      />
      {lead && <div className="tv16-intro-status">{T.soon}</div>}
      {failed && <div className="tv16-intro-status">{T.failed}</div>}
      {blocked && !failed && (
        <button
          type="button"
          className="tv16-sound"
          onClick={() => {
            const v = videoRef.current;
            if (!v || !align()) return;
            v.muted = false;
            v.volume = broadcastAudio.options.music;
            void v
              .play()
              .then(() => {
                setBlocked(false);
                fallbackMuted.current = false;
              })
              .catch(() => {
                v.muted = true;
              });
          }}
        >
          {T.sound}
        </button>
      )}
      <button type="button" className="tv16-exit" onClick={onLeave}>
        {ONLINE_TEXT.leaveRoom}
      </button>
    </section>
  );
}
