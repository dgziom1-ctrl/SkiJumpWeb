// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState, type RefObject } from "react";

import type { ContestJumpHud } from "../../game/competition-board";
import { OWN_HILLS } from "../../game/hill-choice";
import { isJumpOver, presentationFrame, startTrainingJump, stepTrainingJump } from "../../game/training-session";
import { drawJumpView, VIEW_HEIGHT_PX, viewWidthFor } from "../../render/jump-view";
import { ONLINE_TEXT } from "../../text/online-text";
import { QuickAudio } from "../broadcast-audio-settings";
import { makePicture } from "../jump-picture";
import { PredictionPanel } from "./prediction-panel";
import type { Attempt, ChatMessage, InputBuffer, Pick, Prediction, ReplayPhase, Score } from "./types";

const B = ONLINE_TEXT.broadcast;

export function Spectator({
  attempt,
  buffer,
  finished = false,
  onBack,
  hud,
  round = 1,
  chat = [],
  onChat,
  highlight,
  onSkip,
  score,
  waiting = false,
  onBoard,
  prediction,
  me = "",
  onPick,
}: {
  attempt: Attempt;
  buffer: RefObject<InputBuffer>;
  finished?: boolean;
  onBack?: () => void;
  hud?: ContestJumpHud;
  round?: number;
  chat?: ChatMessage[];
  onChat?: (text: string) => Promise<boolean>;
  highlight?: ReplayPhase;
  onSkip?: () => void;
  score?: Score;
  waiting?: boolean;
  onBoard?: () => void;
  prediction?: Prediction | null;
  me?: string;
  onPick?: (pick: Pick) => Promise<boolean>;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const [showChat, setShowChat] = useState(true);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const [full, setFull] = useState(false);
  const hudRef = useRef(hud);
  hudRef.current = hud;
  const clock = useRef({ elapsed: 0, at: 0 });
  if (highlight) {
    const now = performance.now(),
      old = clock.current;
    clock.current = {
      elapsed: Math.min(
        highlight.duration,
        Math.max(highlight.elapsed, old.at ? old.elapsed + Math.max(0, now - old.at) : 0),
      ),
      at: now,
    };
  }
  const isHighlight = !!highlight;
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement);
    change();
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  useEffect(() => {
    const node = messages.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [chat.length, chat.at(-1)?.id, showChat]);
  useEffect(() => {
    const canvas = ref.current,
      area = stage.current,
      hill = OWN_HILLS.find((h) => h.id === attempt.hill);
    if (!canvas || !area || !hill) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let jump = startTrainingJump(hill, attempt.seed),
      at = 0,
      last = performance.now(),
      acc = 0,
      raf = 0;
    let picture = makePicture(viewWidthFor(area.clientWidth, area.clientHeight));
    canvas.width = picture.fb.width;
    canvas.height = VIEW_HEIGHT_PX;
    let timeline: ReturnType<typeof startTrainingJump>[] | null = null;
    let takeoff = 0,
      land = 0;
    const frame = (now: number) => {
      const a = buffer.current.serial === attempt.serial ? buffer.current.inputs : [];
      if (isHighlight && a.length) {
        if (timeline === null) {
          let j = startTrainingJump(hill, attempt.seed);
          timeline = [j];
          for (const input of a) {
            j = stepTrainingJump(j, input);
            timeline.push(j);
          }
          takeoff = timeline.findIndex((j) => j.state.jumper.airborne);
          if (takeoff < 0) takeoff = Math.max(0, Math.floor(a.length * 0.4));
          land = timeline.findIndex((j, i) => i > takeoff && j.state.jumper.landed);
          if (land < 0) land = Math.max(takeoff, Math.floor(a.length * 0.82));
        }
        // Replay the recorded takeoff, flight and landing in chronological order, using the original camera.
        const elapsed = Math.min(8000, clock.current.elapsed + Math.max(0, now - clock.current.at));
        const from = Math.max(0, takeoff - 65),
          to = Math.min(timeline.length - 1, land + 60);
        const progress = Math.min(1, elapsed / 7500);
        jump = timeline[Math.round(from + (to - from) * progress)]!;
      } else {
        const available = finished ? a.length : Math.max(0, a.length - 14);
        acc = Math.min(0.12, acc + Math.max(0, (now - last) / 1000));
        last = now;
        let n = Math.min(8, Math.floor(acc * 70));
        if (available - at > 70) n = Math.max(n, Math.min(8, available - at));
        while (n-- > 0 && at < available) {
          const input = a[at++];
          if (input) jump = stepTrainingJump(jump, input);
          acc = Math.max(0, acc - 1 / 70);
        }
        if (at >= available) acc = 0;
      }
      const w = viewWidthFor(area.clientWidth, area.clientHeight);
      if (w !== picture.fb.width) {
        picture = makePicture(w);
        canvas.width = w;
        canvas.height = VIEW_HEIGHT_PX;
      }
      drawJumpView(picture.fb, {
        profile: hill.profile,
        kPointM: hill.kPointM,
        look: hill.look,
        hillName: hill.name,
        playerName: attempt.player.name,
        state: jump.state,
        controls: "mouse",
        hints: false,
        frame: presentationFrame(jump),
        over: isJumpOver(jump),
        outfit: attempt.player.outfit,
        windDriftM: jump.windDriftM,
        ...(hudRef.current ? { contest: hudRef.current } : {}),
      });
      ctx.putImageData(picture.image, 0, 0);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [attempt.serial, attempt.seed, attempt.hill, attempt.player.name, buffer, finished, isHighlight]);
  const hillLabel = OWN_HILLS.find((h) => h.id === attempt.hill);
  return (
    <section
      className={"tv3-shell" + (highlight && score ? " tv11-highlight" : "") + (prediction ? " tv15-has-typer" : "")}
      aria-label={B.label}
    >
      <div className="tv3-stage" ref={stage}>
        <canvas ref={ref} aria-label={B.preview} />
      </div>
      <div className="tv3-top" aria-hidden="true" />
      {!highlight && (
        <div
          className="tv3-target"
          aria-label={hud?.neededDistanceM != null ? B.toLead(hud.neededDistanceM) : B.noLead}
        >
          <strong>{hud?.neededDistanceM != null ? ONLINE_TEXT.metres(hud.neededDistanceM) : ONLINE_TEXT.none}</strong>
        </div>
      )}
      <img className="tv3-logo" src="/tv-assets/logo.png" alt={ONLINE_TEXT.logo} draggable={false} />
      {finished && <span className="tv3-replay-tag">{B.replayTag}</span>}
      {waiting && <span className="tv3-replay-tag tv4-wait-tag">{B.soonTag}</span>}
      {highlight &&
        score &&
        !score.fell &&
        score.distanceM >= (OWN_HILLS.find((h) => h.id === attempt.hill)?.kPointM ?? Infinity) &&
        attempt.player.celebration &&
        attempt.player.celebration !== "none" &&
        highlight.elapsed < 2600 && (
          <div aria-hidden="true" className={"tv8-celebration tv8-" + attempt.player.celebration}>
            {Array.from({ length: 16 }, (_, i) => (
              <i
                key={i}
                style={{
                  left: 8 + ((i * 37) % 85) + "%",
                  animationDelay: (i % 5) * 0.09 + "s",
                  background: ["#ffd55d", "#6cceff", "#fff", "#ee6376"][i % 4],
                }}
              />
            ))}
            <b>{B.celebrations[attempt.player.celebration]}</b>
          </div>
        )}
      {highlight && score && (
        <div className="tv11-result" aria-label={B.resultLabel}>
          <div className="tv11-result-label">
            {B.resultHeading} <small>{score.fell ? B.fall : B.series(round)}</small>
          </div>
          <div className="tv11-result-values">
            <b>
              {ONLINE_TEXT.decimal(score.distanceM)} <small>{B.metreUnit}</small>
            </b>
            <span>
              {ONLINE_TEXT.decimal(score.points)} <small>{B.pointUnit}</small>
            </span>
          </div>
        </div>
      )}
      {highlight && (
        <div className="tv4-replay-controls">
          <button type="button" disabled={highlight.voted} onClick={onSkip}>
            {highlight.voted ? B.voted : B.skip} · {highlight.votes}/{highlight.required}
          </button>
          <span>{B.seconds(Math.max(0, Math.ceil((highlight.duration - highlight.elapsed) / 1000)))}</span>
          <div className="tv4-progress">
            <i style={{ width: Math.min(100, (highlight.elapsed / highlight.duration) * 100) + "%" }} />
          </div>
        </div>
      )}
      {waiting && (
        <div className="tv4-replay-controls">
          <span>{B.atTheGate}</span>
          {onBoard && (
            <button type="button" onClick={onBoard}>
              {ONLINE_TEXT.results}
            </button>
          )}
        </div>
      )}
      <div className="tv3-bottom" aria-hidden="true" />
      <QuickAudio />
      <div className="tv3-lower">
        <span className="tv11-series">
          <b>{B.seriesShort(round)}</b>
          <i aria-hidden="true" /> {hillLabel ? ONLINE_TEXT.hillName(hillLabel.name, hillLabel.kPointM) : B.defaultHill}
        </span>
        <strong title={attempt.player.name}>
          {attempt.player.country && <small className="tv7-country">{attempt.player.country}</small>}
          {attempt.player.name}
        </strong>
        {attempt.player.sponsor && (
          <small className="tv8-sponsor" title={attempt.player.sponsor}>
            {attempt.player.sponsor}
          </small>
        )}
      </div>
      {prediction && (
        <PredictionPanel key={prediction.serial} data={prediction} me={me} {...(onPick ? { onPick } : {})} />
      )}
      <button
        type="button"
        className="tv3-full tv3-hotspot"
        aria-label={full ? ONLINE_TEXT.exitFullscreen : ONLINE_TEXT.fullscreen}
        title={full ? ONLINE_TEXT.exitFullscreen : ONLINE_TEXT.fullscreen}
        onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
          else void document.documentElement.requestFullscreen?.().catch(() => undefined);
        }}
      />
      {onChat && (
        <button
          type="button"
          className={"tv3-hide tv3-hotspot" + (showChat ? "" : " tv3-show")}
          aria-label={showChat ? B.hideChat : B.showChat}
          title={showChat ? B.hideChat : B.showChat}
          onClick={() => setShowChat((v) => !v)}
        >
          {!showChat && <span>{B.showChat}</span>}
        </button>
      )}
      {onBack && (
        <button type="button" className="tv3-back" onClick={onBack}>
          {ONLINE_TEXT.results}
        </button>
      )}
      {onChat && showChat && (
        <aside className="tv3-chat" aria-label={B.chat}>
          <div className="tv7-chat-heading" aria-hidden="true" />
          <div className="tv3-messages" role="log" ref={messages}>
            {chat.slice(-12).map((m) => (
              <div key={m.id}>
                <strong>{m.name}:</strong> {m.text}
              </div>
            ))}
            {!chat.length && <div className="tv3-empty">{B.emptyChat}</div>}
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const text = draft.trim();
              if (!text || sending) return;
              setSending(true);
              setChatError("");
              try {
                if (await onChat(text)) setDraft("");
                else setChatError(B.sendFailed);
              } finally {
                setSending(false);
              }
            }}
          >
            <input
              aria-label={B.message}
              placeholder={B.messagePlaceholder}
              maxLength={160}
              value={draft}
              onChange={(e) => setDraft(e.currentTarget.value)}
            />
            <button aria-label={B.send} disabled={sending || !draft.trim()} type="submit" />
          </form>
          {chatError && (
            <span className="tv3-error" role="status">
              {chatError}
            </span>
          )}
        </aside>
      )}
    </section>
  );
}
