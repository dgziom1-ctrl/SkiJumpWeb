// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import { QuickAudio } from "./broadcast-audio-settings";
import { broadcastAudio, kitPreference, saveKit, type Kit, type AudioEvent } from "../audio/broadcast-audio";
import { OWN_HILLS } from "../game/hill-choice";
import { neededDistanceM, type ContestJumpHud } from "../game/competition-board";
import { startTrainingJump, stepTrainingJump, presentationFrame, isJumpOver } from "../game/training-session";
import { type Outfit } from "../game/outfit";
import {
  readProfile,
  saveProfile,
  COUNTRIES,
  recordRewards,
  type Reward,
  type Celebration,
} from "../game/player-profile";
import { OUTFIT_SWATCHES } from "../render/palette";
import type { Settings } from "../storage/save-data";
import type { FrameInput } from "../sim/jump-logic";
import { drawJumpView, VIEW_HEIGHT_PX, viewWidthFor } from "../render/jump-view";
import { makePicture } from "./jump-picture";
import { JumpScreen } from "./jump-screen";
import type { JumpRecording } from "./jump-replay";

type Session = { code: string; token: string };
type Player = {
  id: string;
  name: string;
  country?: string;
  sponsor?: string;
  celebration?: Celebration;
  musicKit?: string;
  ready: boolean;
  outfit: Outfit;
  cup: number;
};
type Score = { distanceM: number; points: number; fell: boolean; dq?: boolean };
type Last = { serial: number; seed: number; hill: string; player: Player; score: Score; round: number };
type ReplayPhase = {
  music?: string;
  serial: number;
  elapsed: number;
  duration: number;
  votes: number;
  required: number;
  voted: boolean;
  inputs?: FrameInput[];
};
type ChatMessage = { id: number; name: string; text: string };
type Pick = number | "fall";
type Prediction = {
  open: boolean;
  serial: number;
  options: Pick[];
  mine: Pick | null;
  pool: number;
  rankings: { id: string; name: string; points: number }[];
  carry: number;
  last: { serial: number; pool: number; winners: string[]; share: number; outcome: string } | null;
};
type IntroPhase = { elapsed: number; duration: number };
type Room = {
  introAvailable?: boolean;
  intro?: IntroPhase | null;
  prediction?: Prediction | null;
  boardElapsed?: number;
  audioEvents?: AudioEvent[];
  kits?: Kit[];
  rewards?: Reward[];
  betweenRemaining: number;
  replay: ReplayPhase | null;
  chat: ChatMessage[];
  code: string;
  host: string;
  me: string;
  players: Player[];
  hills: string[];
  status: "lobby" | "intro" | "running" | "replay" | "between" | "finished";
  event: number;
  round: number;
  serial: number;
  current: string | null;
  seed: number;
  started: boolean;
  remaining: number;
  rows: { id: string; name: string; jumps: Score[]; total: number }[];
  last: Last | null;
  live: { serial: number; offset: number; inputs: FrameInput[] } | null;
  ack: number;
};
type Join = { session: Session; state: Room };
type Attempt = { serial: number; seed: number; hill: string; player: Player };
function target(room: Room | null, id: string, k: number): ContestJumpHud {
  const mine = room?.rows.find((x) => x.id === id);
  const total = mine?.total ?? 0;
  const others = (room?.rows ?? []).filter((x) => x.id !== id && x.jumps.some((j) => j && !j.dq)).map((x) => x.total);
  const leader = Math.max(0, ...others);
  const need = leader > 0 && leader >= total ? Math.round((leader - total + 0.1) * 10) / 10 : null;
  return {
    neededPoints: need,
    neededDistanceM: need === null ? null : neededDistanceM(need, k),
    totalBeforePoints: total,
    firstDistanceM: room?.round === 2 ? (mine?.jumps[0]?.distanceM ?? null) : null,
    otherTotalsPoints: others,
  };
}
const storageKey = "telemark-pl-room-v1";
function loadSession(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as Session | null;
  } catch {
    return null;
  }
}
function storeSession(s: Session | null) {
  try {
    if (s) sessionStorage.setItem(storageKey, JSON.stringify(s));
    else sessionStorage.removeItem(storageKey);
  } catch {
    /* no storage */
  }
}
async function api<T>(action: string, session: Session | null, body: object = {}): Promise<T> {
  const r = await fetch("/api/telemark/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...session, ...body }),
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error ?? "Błąd połączenia.");
  return d as T;
}
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Buffer = { serial: number; inputs: FrameInput[] };
function predictionNumber(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "").replace(".", ",");
}
function PredictionPanel({
  data,
  me,
  onPick,
}: {
  data: Prediction;
  me: string;
  onPick?: (pick: Pick) => Promise<boolean>;
}) {
  const [pending, setPending] = useState<Pick | null>(null),
    [error, setError] = useState(false);
  const available = data.open && !!onPick;
  const result = data.last?.serial === data.serial ? data.last : null;
  const winnerIds = result?.winners ?? [];
  const won = winnerIds.includes(me);
  const selected = pending ?? data.mine;
  const header =
    result?.outcome === "paid"
      ? won
        ? "WYGRANA +" + predictionNumber(result.share)
        : "PULA ROZDANA"
      : result?.outcome === "carry"
        ? "PULA PRZECHODZI"
        : result?.outcome === "void"
          ? "ANULOWANO"
          : available
            ? error
              ? "SPRÓBUJ PONOWNIE"
              : "PULA " + data.pool
            : "LIVE";
  const format = (p: Pick) => (p === "fall" ? "GLEBA" : p + " m");
  return (
    <aside
      className={"tv15-typer" + (available ? " tv15-open" : " tv15-live") + (won ? " tv15-won" : "")}
      aria-label="Typer skoków, darmowe punkty pucharowe"
    >
      <div className="tv15-cap">
        <svg viewBox="0 0 24 20" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.5">
            <ellipse cx="9" cy="5" rx="7" ry="3" />
            <path d="M2 5v4c0 4 14 4 14 0V5M2 9v4c0 4 14 4 14 0V9M18 5c5 1 5 5 0 6M18 11c5 0 5 4 0 5" />
          </g>
        </svg>
        <strong>{available ? "TYPUJ SKOK" : "TYPER SKOKÓW"}</strong>
        <b
          className={result?.outcome === "paid" ? "tv15-gold" : ""}
          title={available ? "Darmowy żeton na ten skok. Pula " + data.pool : header}
        >
          {header}
        </b>
      </div>
      {available ? (
        <div className="tv15-picks">
          {data.options.map((p) => (
            <button
              type="button"
              key={p}
              className={(p === "fall" ? "tv15-fall " : "") + (selected === p ? "tv15-selected" : "")}
              aria-pressed={selected === p}
              disabled={pending !== null}
              title={format(p) + " · 1 darmowy żeton"}
              onClick={async () => {
                if (pending !== null || !onPick) return;
                setError(false);
                setPending(p);
                try {
                  if (!(await onPick(p))) setError(true);
                } catch {
                  setError(true);
                } finally {
                  setPending(null);
                }
              }}
            >
              {format(p)}
            </button>
          ))}
        </div>
      ) : (
        <div className="tv15-ranks">
          {data.rankings.map((p, i) => (
            <div
              key={p.id}
              className={
                "tv15-rank" +
                (i === 0 && p.points > 0 ? " tv15-first" : "") +
                (winnerIds.includes(p.id) ? " tv15-paid" : "") +
                (p.id === me ? " tv15-mine" : "")
              }
              style={{ gridColumn: i < 5 ? 1 : 2, gridRow: (i % 5) + 1 }}
              title={p.name + " · " + predictionNumber(p.points) + " żetonów"}
            >
              <b>{i + 1}</b>
              <span>{p.name}</span>
              <strong>{predictionNumber(p.points)}</strong>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
function Spectator({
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
  buffer: React.RefObject<Buffer>;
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
  const panel = useRef<HTMLElement>(null);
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
      ref={panel}
      className={"tv3-shell" + (highlight && score ? " tv11-highlight" : "") + (prediction ? " tv15-has-typer" : "")}
      aria-label="Transmisja"
    >
      <div className="tv3-stage" ref={stage}>
        <canvas ref={ref} aria-label="Podgląd skoku" />
      </div>
      <div className="tv3-top" aria-hidden="true" />
      {!highlight && (
        <div
          className="tv3-target"
          aria-label={
            hud?.neededDistanceM != null
              ? "Do prowadzenia około " + hud.neededDistanceM + " metrów"
              : "Brak odległości do prowadzenia"
          }
        >
          <strong>
            {hud?.neededDistanceM != null ? hud.neededDistanceM.toFixed(1).replace(".", ",") + " m" : "–"}
          </strong>
        </div>
      )}
      <img
        className="tv3-logo"
        src="/tv-assets/logo.png"
        alt="TVP SKOKI · NA ŻYWO · transmisja fanowska"
        draggable={false}
      />
      {finished && <span className="tv3-replay-tag">POWTÓRKA</span>}
      {waiting && <span className="tv3-replay-tag tv4-wait-tag">ZA CHWILĘ</span>}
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
            <b>
              {attempt.player.celebration === "fire"
                ? "OGIEŃ!"
                : attempt.player.celebration === "ice"
                  ? "LODOWY SPOKÓJ"
                  : attempt.player.celebration === "champion"
                    ? "KLASA!"
                    : "PIĘKNY SKOK!"}
            </b>
          </div>
        )}
      {highlight && score && (
        <div className="tv11-result" aria-label="Wynik skoku">
          <div className="tv11-result-label">
            WYNIK SKOKU <small>{score.fell ? "· UPADEK" : "· SERIA " + round + "/2"}</small>
          </div>
          <div className="tv11-result-values">
            <b>
              {score.distanceM.toFixed(1).replace(".", ",")} <small>m</small>
            </b>
            <span>
              {score.points.toFixed(1).replace(".", ",")} <small>pkt</small>
            </span>
          </div>
        </div>
      )}
      {highlight && (
        <div className="tv4-replay-controls">
          <button disabled={highlight.voted} onClick={onSkip}>
            {highlight.voted ? "ZAGŁOSOWANO" : "SKIP"} · {highlight.votes}/{highlight.required}
          </button>
          <span>{Math.max(0, Math.ceil((highlight.duration - highlight.elapsed) / 1000))} s</span>
          <div className="tv4-progress">
            <i style={{ width: Math.min(100, (highlight.elapsed / highlight.duration) * 100) + "%" }} />
          </div>
        </div>
      )}
      {waiting && (
        <div className="tv4-replay-controls">
          <span>ZAWODNIK NA BELCE</span>
          {onBoard && <button onClick={onBoard}>Wyniki</button>}
        </div>
      )}
      <div className="tv3-bottom" aria-hidden="true" />
      <QuickAudio />
      <div className="tv3-lower">
        <span className="tv11-series">
          <b>SERIA {round}/2</b>
          <i aria-hidden="true" /> {hillLabel?.name ?? "Puchar skoczni"}
          {hillLabel ? " K" + hillLabel.kPointM : ""}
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
        aria-label={full ? "Wyjdź z pełnego ekranu" : "Pełny ekran"}
        title={full ? "Wyjdź z pełnego ekranu" : "Pełny ekran"}
        onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
          else void document.documentElement.requestFullscreen?.().catch(() => undefined);
        }}
      />
      {onChat && (
        <button
          type="button"
          className={"tv3-hide tv3-hotspot" + (showChat ? "" : " tv3-show")}
          aria-label={showChat ? "Ukryj czat" : "Pokaż czat"}
          title={showChat ? "Ukryj czat" : "Pokaż czat"}
          onClick={() => setShowChat((v) => !v)}
        >
          {!showChat && <span>Pokaż czat</span>}
        </button>
      )}
      {onBack && (
        <button className="tv3-back" onClick={onBack}>
          Wyniki
        </button>
      )}
      {onChat && showChat && (
        <aside className="tv3-chat" aria-label="Czat widzów">
          <div className="tv7-chat-heading" aria-hidden="true" />
          <div className="tv3-messages" role="log" ref={messages}>
            {chat.slice(-12).map((m) => (
              <div key={m.id}>
                <strong>{m.name}:</strong> {m.text}
              </div>
            ))}
            {!chat.length && <div className="tv3-empty">Czat jest pusty. Napisz pierwszy!</div>}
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
                else setChatError("Nie udało się wysłać wiadomości.");
              } finally {
                setSending(false);
              }
            }}
          >
            <input
              aria-label="Wiadomość"
              placeholder="Napisz wiadomość..."
              maxLength={160}
              value={draft}
              onChange={(e) => setDraft(e.currentTarget.value)}
            />
            <button aria-label="Wyślij" disabled={sending || !draft.trim()} type="submit" />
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
function ResultsBroadcast({
  room,
  onRematch,
  onLeave,
  busy,
}: {
  room: Room;
  onRematch?: () => void;
  onLeave: () => void;
  busy: boolean;
}) {
  const hill = OWN_HILLS.find((h) => h.id === room.hills[room.event]),
    final = room.status === "finished";
  const [tab, setTab] = useState<"hill" | "cup" | "typer">("hill");
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  const cup = room.players.slice().sort((a, b) => b.cup - a.cup);
  const number = (n: number) => n.toFixed(1).replace(".", ",");
  const dist = (s: Score | undefined) => (!s ? "–" : s.dq || s.distanceM === 0 ? "DSQ" : number(s.distanceM) + " m");
  const elapsed = room.boardElapsed ?? 0;
  const showCup = final ? tab === "cup" : elapsed >= 3300;
  const showTyper = final && tab === "typer";
  const next = OWN_HILLS.find((h) => h.id === room.hills[room.event + 1]);
  return (
    <section className="tv10-board tv11-board" aria-label="Wyniki transmisji">
      <div className="tv10-rail" aria-hidden="true" />
      <div className="tv11-board-floor" aria-hidden="true" />
      <img className="tv10-logo" src="/tv-assets/logo.png" alt="TVP SKOKI" draggable={false} />
      <div className="tv11-board-logo-tag">WYNIKI</div>
      <div className="tv10-kicker">
        <span className="tv11-kicker-name">PUCHAR SKOCZNI ONLINE</span>
        <strong>
          {String(room.event + 1).padStart(2, "0")} / {String(room.hills.length).padStart(2, "0")}
        </strong>
      </div>
      <div className="tv10-content">
        <header className="tv10-heading">
          <div className="tv11-title-inner">
            <div className="tv10-overline">
              {hill?.name ?? "Skocznia"} · K{hill?.kPointM ?? "–"} · 2/2 SERIE
            </div>
            <h1>{showTyper ? "KLASYFIKACJA TYPERÓW" : showCup ? "KLASYFIKACJA PUCHARU" : "WYNIKI KONKURSU"}</h1>
          </div>
          <div className="tv10-heading-tag">{final ? "FINAŁ" : "PO KONKURSIE"}</div>
        </header>
        <div className="tv10-tables" key={showTyper ? "typer" : showCup ? "cup" : "hill"}>
          {showTyper ? (
            <table className="tv10-table tv10-cup">
              <thead>
                <tr>
                  <th>POS.</th>
                  <th>TYPER</th>
                  <th>ŻETONY</th>
                </tr>
              </thead>
              <tbody>
                {room.prediction?.rankings.map((p, i) => (
                  <tr key={p.id} className={p.id === room.me ? "tv10-self" : ""}>
                    <td>
                      <b className={"tv10-place tv10-p" + (i + 1)}>{i + 1}</b>
                    </td>
                    <td>
                      <strong>{p.name}</strong>
                    </td>
                    <td className="tv10-points">{predictionNumber(p.points)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : showCup ? (
            <table className="tv10-table tv10-cup">
              <thead>
                <tr>
                  <th>POS.</th>
                  <th>ZAWODNIK</th>
                  <th>PKT PUCHARU</th>
                  <th>STRATA</th>
                </tr>
              </thead>
              <tbody>
                {cup.map((p, i) => (
                  <tr
                    key={p.id}
                    className={p.id === room.me ? "tv10-self" : ""}
                    style={{ animationDelay: Math.min(i * 45, 360) + "ms" }}
                  >
                    <td>
                      <b className={"tv10-place tv10-p" + (cup.findIndex((x) => x.cup === p.cup) + 1)}>
                        {cup.findIndex((x) => x.cup === p.cup) + 1}
                      </b>
                    </td>
                    <td>
                      <span className="tv10-country">{p.country || ""}</span>
                      <strong>{p.name}</strong>
                    </td>
                    <td className="tv10-points">{p.cup}</td>
                    <td>{p.cup === cup[0]?.cup ? "–" : "−" + ((cup[0]?.cup ?? 0) - p.cup)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="tv10-table">
              <thead>
                <tr>
                  <th>POS.</th>
                  <th>ZAWODNIK</th>
                  <th>I SERIA</th>
                  <th>II SERIA</th>
                  <th>RAZEM</th>
                </tr>
              </thead>
              <tbody>
                {room.rows.map((r, i) => {
                  const p = room.players.find((x) => x.id === r.id);
                  const rank = room.rows.findIndex((x) => x.total === r.total) + 1;
                  return (
                    <tr
                      key={r.id}
                      className={r.id === room.me ? "tv10-self" : ""}
                      style={{ animationDelay: Math.min(i * 45, 360) + "ms" }}
                    >
                      <td>
                        <b className={"tv10-place tv10-p" + rank}>{rank}</b>
                      </td>
                      <td>
                        <span className="tv10-country">{p?.country || ""}</span>
                        <strong>{r.name}</strong>
                      </td>
                      <td>{dist(r.jumps[0])}</td>
                      <td>{dist(r.jumps[1])}</td>
                      <td className="tv10-points">{number(r.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="tv10-summary">
          <span>{final ? "KONIEC PUCHARU" : showCup ? "KLASYFIKACJA PO KONKURSIE" : "KLASYFIKACJA SKOCZNI"}</span>
          <strong>
            {final ? "Dziękujemy za udział" : next ? "NASTĘPNIE: " + next.name + " K" + next.kPointM : ""}
          </strong>
          {!final && <b>{room.betweenRemaining} s</b>}
        </div>
      </div>
      <QuickAudio placement="board" />
      <footer className="tv10-footer">
        {!final ? (
          <div className="tv10-clock">
            <span>NASTĘPNA SKOCZNIA</span>
            <div>
              <i style={{ width: Math.max(0, 100 - elapsed / 60) + "%" }} />
            </div>
          </div>
        ) : (
          <div className="tv10-buttons">
            <button onClick={() => setTab("hill")} aria-pressed={!showCup && !showTyper}>
              Konkurs
            </button>
            <button onClick={() => setTab("cup")} aria-pressed={showCup}>
              Puchar
            </button>
            {room.prediction && (
              <button onClick={() => setTab("typer")} aria-pressed={showTyper}>
                Typerzy
              </button>
            )}
            {onRematch && (
              <button disabled={busy} onClick={onRematch}>
                Rewanż
              </button>
            )}
            <button disabled={busy} onClick={onLeave}>
              Opuść pokój
            </button>
          </div>
        )}
        <button
          className="tv10-full"
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
            else void document.documentElement.requestFullscreen?.().catch(() => undefined);
          }}
        >
          {full ? "Wyjdź z pełnego ekranu" : "Pełny ekran"}
        </button>
      </footer>
    </section>
  );
}
// The room clock, not the video ended event, controls when the competition starts.
function TournamentIntro({
  intro,
  videoRef,
  onLeave,
}: {
  intro: IntroPhase;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onLeave: () => void;
}) {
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
      } catch {}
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
    <section className="tv16-intro" aria-label="Intro turnieju">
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
      {lead && <div className="tv16-intro-status">ZA CHWILĘ ROZPOCZĘCIE TRANSMISJI</div>}
      {failed && <div className="tv16-intro-status">INTRO NIEDOSTĘPNE · ZA CHWILĘ PIERWSZY SKOK</div>}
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
          Włącz dźwięk intro
        </button>
      )}
      <button type="button" className="tv16-exit" onClick={onLeave}>
        Opuść pokój
      </button>
    </section>
  );
}
export function OnlineScreen({
  settings,
  onSettings,
  onExit,
  diagnostics,
}: {
  settings: Settings;
  onSettings: (change: Partial<Settings>) => void;
  onExit: () => void;
  diagnostics: boolean;
}) {
  const [session, setSession] = useState<Session | null>(loadSession),
    [room, setRoom] = useState<Room | null>(null),
    [name, setName] = useState(() => readProfile().name),
    [country, setCountry] = useState(() => readProfile().country),
    [code, setCode] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [active, setActive] = useState<Attempt | null>(null),
    [replay, setReplay] = useState<Attempt | null>(null);
  const [preferredKit, setPreferredKit] = useState(kitPreference);
  const [failed, setFailed] = useState(false),
    [connected, setConnected] = useState(true);
  const [boardSerial, setBoardSerial] = useState(-1);
  const introVideo = useRef<HTMLVideoElement>(null);
  const roomRef = useRef(room),
    activeRef = useRef(active),
    buffer = useRef<Buffer>({ serial: -1, inputs: [] }),
    replayBuffer = useRef<Buffer>({ serial: -1, inputs: [] }),
    autoReplayBuffer = useRef<Buffer>({ serial: -1, inputs: [] }),
    frames = useRef<FrameInput[]>([]),
    sent = useRef(0),
    pending = useRef<{ serial: number; inputs: readonly FrameInput[] } | null>(null),
    polling = useRef(false),
    actionBusy = useRef(false),
    epoch = useRef(0),
    autoRequested = useRef(-1);
  roomRef.current = room;
  activeRef.current = active;
  const apply = (s: Room) => {
    if (s.status !== "intro" && introVideo.current) {
      introVideo.current.pause();
      introVideo.current.muted = true;
    }
    broadcastAudio.update(s);
    if (s.rewards?.length) recordRewards(s.rewards);
    if (s.replay?.inputs) autoReplayBuffer.current = { serial: s.replay.serial, inputs: s.replay.inputs };
    if (s.live) {
      const l = s.live;
      if (buffer.current.serial !== l.serial || l.offset === 0)
        buffer.current = { serial: l.serial, inputs: l.inputs.slice() };
      else if (l.offset === buffer.current.inputs.length) buffer.current.inputs.push(...l.inputs);
      else buffer.current = { serial: -1, inputs: [] };
    }
    if (activeRef.current && (s.serial !== activeRef.current.serial || s.status === "replay")) {
      activeRef.current = null;
      setActive(null);
      pending.current = null;
      setFailed(false);
    }
    roomRef.current = s;
    setRoom(s);
    setConnected(true);
  };
  useEffect(() => {
    void broadcastAudio.prepare();
    return () => broadcastAudio.reset();
  }, []);
  useEffect(() => {
    if (!session) return;
    let disposed = false;
    const poll = async () => {
      if (polling.current || actionBusy.current) return;
      polling.current = true;
      try {
        const version = epoch.current;
        const a = activeRef.current;
        const body = {
          seenReplay: autoReplayBuffer.current.serial,
          seenSerial: buffer.current.serial,
          seen: buffer.current.inputs.length,
          ...(a
            ? { serial: a.serial, offset: sent.current, frames: frames.current.slice(sent.current, sent.current + 350) }
            : {}),
        };
        const s = await api<Room>("sync", session, body);
        if (disposed || actionBusy.current || version !== epoch.current || s.serial < (roomRef.current?.serial ?? 0))
          return;
        if (a && a.serial === s.serial) sent.current = s.ack;
        apply(s);
      } catch (e) {
        if (!disposed) {
          setConnected(false);
          setMessage(err(e));
          if (err(e) === "Sesja wygasła." || err(e) === "Nie znaleziono pokoju.") {
            storeSession(null);
            setSession(null);
            setRoom(null);
            setActive(null);
          }
        }
      } finally {
        polling.current = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 350);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [session]);
  const action = async (kind: string, body: object = {}) => {
    if (actionBusy.current) return;
    actionBusy.current = true;
    epoch.current++;
    setBusy(true);
    setMessage("");
    try {
      if (kind === "create" || kind === "join") {
        const d = await api<Join>(kind, null, {
          name,
          code,
          country,
          musicKit: preferredKit,
          sponsor: readProfile().sponsor,
          celebration: readProfile().celebration,
          outfit: settings.outfit,
        });
        saveProfile({ name: name.trim(), country });
        storeSession(d.session);
        setSession(d.session);
        apply(d.state);
      } else if (kind === "music-kit") {
        const s = await api<Room>(kind, session, body);
        const chosen = s.players.find((x) => x.id === s.me)?.musicKit ?? "";
        setPreferredKit(chosen);
        saveKit(chosen);
        apply(s);
      } else if (kind === "leave") {
        if (introVideo.current) {
          introVideo.current.pause();
          introVideo.current.muted = true;
        }
        broadcastAudio.reset();
        if (session) await api("leave", session).catch(() => undefined);
        storeSession(null);
        setSession(null);
        setRoom(null);
        onExit();
      } else if (kind === "begin") {
        const turn = roomRef.current;
        if (!turn || turn.status !== "running" || turn.current !== turn.me) return;
        autoRequested.current = turn.serial;
        const s = await api<Room>(kind, session, { serial: turn.serial });
        const p = s.players.find((x) => x.id === s.me),
          hill = s.hills[s.event];
        if (!p || !hill) throw Error("Brak zawodnika lub skoczni.");
        frames.current = [];
        sent.current = 0;
        pending.current = null;
        const a = { serial: s.serial, seed: s.seed, hill, player: p };
        activeRef.current = a;
        setActive(a);
        apply(s);
      } else if (kind === "replay") {
        if (!room?.last) return;
        const l = room.last;
        const d = await api<{ inputs: FrameInput[]; seed: number; hill: string }>(kind, session, { serial: l.serial });
        replayBuffer.current = { serial: l.serial, inputs: d.inputs };
        setReplay({ serial: l.serial, seed: d.seed, hill: d.hill, player: l.player });
      } else {
        apply(await api<Room>(kind, session, body));
      }
    } catch (e) {
      setMessage(err(e));
    } finally {
      actionBusy.current = false;
      setBusy(false);
    }
  };
  const submit = async () => {
    const p = pending.current;
    if (!p || !session) return;
    epoch.current++;
    setFailed(false);
    try {
      const s = await api<Room>("finish", session, p);
      pending.current = null;
      activeRef.current = null;
      setActive(null);
      apply(s);
    } catch (e) {
      setMessage(err(e));
      setFailed(true);
    }
  };
  const finish = (_result: unknown, recording: JumpRecording) => {
    if (!activeRef.current || pending.current) return;
    pending.current = { serial: activeRef.current.serial, inputs: recording.inputs.slice() };
    void submit();
  };
  useEffect(() => {
    if (
      !session ||
      !room ||
      busy ||
      actionBusy.current ||
      activeRef.current ||
      room.status !== "running" ||
      room.current !== room.me
    )
      return;
    if (!room.started || (autoRequested.current === room.serial && room.ack === 0)) {
      setReplay(null);
      void action("begin");
    }
  }, [session, room, busy]);
  if (room?.status === "intro" && room.intro)
    return (
      <TournamentIntro
        key={room.code + "-" + room.serial}
        intro={room.intro}
        videoRef={introVideo}
        onLeave={() => void action("leave")}
      />
    );
  if (active) {
    const hill = OWN_HILLS.find((h) => h.id === active.hill);
    if (!hill) return <button onClick={() => setActive(null)}>Wróć</button>;
    const abandon = () => {
      void action("forfeit", { serial: active.serial });
      setActive(null);
      activeRef.current = null;
    };
    return (
      <>
        <JumpScreen
          key={active.serial}
          hill={hill}
          record={undefined}
          recordSave="visit"
          settings={{ ...settings, hillHints: false }}
          onSettings={onSettings}
          onFinished={finish}
          onKeepJump={() => "notReady"}
          hills={[hill]}
          records={{}}
          onPickHill={() => undefined}
          onExit={abandon}
          onOpenReplays={() => undefined}
          focusOnEntry
          diagnostics={diagnostics}
          openingReplay={null}
          recordGhost={null}
          offline={null}
          onlineSeed={active.seed}
          onOnlineFrames={(batch) => {
            frames.current.push(...batch);
          }}
          contest={{
            hudName: active.player.name,
            outfit: active.player.outfit,
            leader: false,
            cpu: null,
            onNext: () => false,
            onLeave: abandon,
            onEnd: abandon,
            hud: target(room, active.player.id, hill.kPointM),
            holder: active.player.name,
          }}
        />
        <QuickAudio player />
        {failed && (
          <div className="pl-online-error">
            <p>{message}</p>
            <button className="pixel-button small-button" onClick={() => void submit()}>
              Ponów wysłanie
            </button>
            <button className="pixel-button small-button" onClick={abandon}>
              Poddaj skok
            </button>
          </div>
        )}
      </>
    );
  }
  if (replay && !room?.replay && room?.status !== "between" && room?.status !== "finished")
    return (
      <main className="screen pl-online">
        <Spectator attempt={replay} buffer={replayBuffer} finished onBack={() => setReplay(null)} />
      </main>
    );
  if (!room)
    return (
      <main className="screen pl-online">
        <h1 className="screen-title">Multiplayer</h1>
        {session ? (
          <p>Łączenie z pokojem {session.code}...</p>
        ) : (
          <>
            <label>
              Nick
              <input
                className="pixel-select"
                maxLength={24}
                value={name}
                onChange={(e) => {
                  setName(e.currentTarget.value);
                  saveProfile({ name: e.currentTarget.value, country });
                }}
              />
            </label>
            <label>
              Kraj (opcjonalnie)
              <select
                className="pixel-select"
                value={country}
                onChange={(e) => {
                  setCountry(e.currentTarget.value);
                  saveProfile({ name, country: e.currentTarget.value });
                }}
              >
                {COUNTRIES.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <p className="note">Nick i kraj zapisują się w tej przeglądarce. Strój zmienisz w profilu zawodnika.</p>
            <button className="pixel-button" disabled={busy} onClick={() => void action("create")}>
              Utwórz pokój
            </button>
            <label>
              Kod pokoju
              <input
                className="pixel-select"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.currentTarget.value.toUpperCase())}
              />
            </label>
            <button className="pixel-button" disabled={busy} onClick={() => void action("join")}>
              Dołącz do pokoju
            </button>
          </>
        )}
        {message && <p className="note error">{message}</p>}
        <button
          className="pixel-button"
          onClick={() => {
            storeSession(null);
            onExit();
          }}
        >
          Wróć
        </button>
      </main>
    );
  const host = room.host === room.me,
    me = room.players.find((x) => x.id === room.me),
    current = room.players.find((x) => x.id === room.current),
    hillId = room.hills[room.event],
    hill = OWN_HILLS.find((h) => h.id === hillId),
    mine = room.current === room.me;
  if (room.status === "between" || room.status === "finished")
    return (
      <ResultsBroadcast
        key={room.code + "-" + room.event + "-" + room.serial}
        room={room}
        busy={busy}
        {...(host ? { onRematch: () => void action("rematch") } : {})}
        onLeave={() => void action("leave")}
      />
    );
  const pickSend = async (pick: Pick) => {
    if (actionBusy.current || !session) return false;
    const serial = room.serial;
    actionBusy.current = true;
    epoch.current++;
    try {
      const next = await api<Room>("predict", session, { serial, pick });
      if (next.serial < (roomRef.current?.serial ?? 0)) return false;
      apply(next);
      return next.prediction?.mine === pick;
    } catch {
      return false;
    } finally {
      actionBusy.current = false;
    }
  };
  const chatSend = async (text: string) => {
    try {
      await api("chat", session, { text });
      return true;
    } catch (e) {
      setMessage(err(e));
      return false;
    }
  };
  if (room.status === "replay" && room.replay && room.last) {
    const l = room.last;
    return (
      <Spectator
        key={"highlight-" + l.serial}
        attempt={{ serial: l.serial, seed: l.seed, hill: l.hill, player: l.player }}
        buffer={autoReplayBuffer}
        finished
        highlight={room.replay}
        round={l.round}
        score={l.score}
        prediction={room.prediction ?? null}
        me={room.me}
        onSkip={() => void action("skip-replay", { serial: l.serial })}
        chat={room.chat ?? []}
        onChat={chatSend}
      />
    );
  }
  if (room.status === "running" && current && hillId && hill && (!room.started || !mine) && boardSerial !== room.serial)
    return (
      <Spectator
        key={room.serial}
        attempt={{ serial: room.serial, seed: room.seed, hill: hillId, player: current }}
        buffer={buffer}
        waiting={!room.started}
        hud={target(room, current.id, hill.kPointM)}
        round={room.round}
        chat={room.chat ?? []}
        prediction={room.prediction ?? null}
        me={room.me}
        {...(!mine ? { onPick: pickSend } : {})}
        {...(!mine ? { onChat: chatSend, onBoard: () => setBoardSerial(room.serial) } : {})}
      />
    );
  return (
    <main className="screen pl-online">
      <QuickAudio placement="lobby" />
      <h1 className="screen-title">Pokój {room.code}</h1>
      <p className="note">
        {room.players.length}/10 graczy · {connected ? "Połączono" : "Ponowne łączenie"}
      </p>
      {room.status === "lobby" ? (
        <>
          {room.introAvailable && (
            <video
              className="tv16-preload"
              src="/intro/intro.mp4"
              muted
              preload="auto"
              aria-hidden="true"
              tabIndex={-1}
            />
          )}
          <button
            className="pixel-button small-button"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(room.code)
                .then(() => setMessage("Kod skopiowany."))
                .catch(() => setMessage(room.code));
            }}
          >
            Kopiuj kod
          </button>
          <div className="pl-player-list">
            {room.players.map((p) => (
              <div key={p.id}>
                <span className="pl-player-id">
                  {p.country && <small>{p.country}</small>}
                  {p.name}
                  {p.id === room.host ? " ★" : ""}
                  {p.sponsor && <small className="pl-sponsor">{p.sponsor}</small>}
                  {p.musicKit && <small title={(room.kits ?? []).find((k) => k.id === p.musicKit)?.name}>♫</small>}
                  <span className="pl-player-colors" aria-label="Kolory stroju">
                    {[p.outfit.pants, p.outfit.sleeves, p.outfit.helmet].map((c, i) => (
                      <i
                        key={i}
                        style={{ background: "rgb(" + (OUTFIT_SWATCHES[c] ?? [120, 120, 120]).join(",") + ")" }}
                      />
                    ))}
                  </span>
                </span>
                <span>{p.ready ? "Gotowy" : "Czeka"}</span>
              </div>
            ))}
          </div>
          <label>
            Music Kit
            <select
              className="pixel-select"
              disabled={busy}
              value={me?.musicKit ?? ""}
              onChange={(e) => void action("music-kit", { id: e.currentTarget.value })}
            >
              <option value="">Bez Music Kitu</option>
              {(room.kits ?? []).map((k) => {
                const owner = room.players.find((p) => p.id !== room.me && p.musicKit === k.id);
                return (
                  <option key={k.id} value={k.id} disabled={!!owner}>
                    {k.name}
                    {owner ? " · zajęty przez " + owner.name : ""}
                  </option>
                );
              })}
            </select>
          </label>
          {!room.kits?.length && <p className="note">Music Kity niedostępne.</p>}
          {host && (
            <details className="pl-fold">
              <summary>Skocznie ({room.hills.length})</summary>
              <div className="pl-fold-body">
                {OWN_HILLS.map((h) => (
                  <label key={h.id} className="settings-check">
                    <input
                      type="checkbox"
                      checked={room.hills.includes(h.id)}
                      disabled={busy}
                      onChange={(e) => {
                        const ids = e.currentTarget.checked
                          ? [...room.hills, h.id]
                          : room.hills.filter((id) => id !== h.id);
                        if (ids.length) void action("config", { hills: ids });
                      }}
                    />
                    {h.name} K{h.kPointM}
                  </label>
                ))}
              </div>
            </details>
          )}
          {!host && (
            <p>
              {room.hills
                .map((id) => {
                  const h = OWN_HILLS.find((h) => h.id === id);
                  return h ? h.name + " K" + h.kPointM : id;
                })
                .join(", ")}
            </p>
          )}
          <button className="pixel-button" disabled={busy} onClick={() => void action("ready", { ready: !me?.ready })}>
            {me?.ready ? "Nie jestem gotowy" : "Gotowy"}
          </button>
          {host && (
            <button
              className="pixel-button"
              disabled={busy || room.players.some((p) => !p.ready)}
              onClick={() => void action("start")}
            >
              {room.players.length === 1 ? "Rozpocznij solo" : "Rozpocznij puchar"}
            </button>
          )}
          {host && room.players.length === 1 && (
            <p className="note">Test solo: pełny konkurs online bez naliczania XP i wygranych.</p>
          )}
        </>
      ) : (
        <>
          <p>
            {hill?.name} K{hill?.kPointM} · {room.event + 1}/{room.hills.length} · Seria {room.round}/2
          </p>
          {room.status === "running" && (
            <>
              <button className="pixel-button small-button" onClick={() => setBoardSerial(-1)}>
                Wróć do transmisji
              </button>
              <p>
                {mine ? "Twoja kolej!" : "Skacze: " + (current?.name ?? "")} · {room.remaining}s
              </p>
              {mine && !room.started && hill && target(room, room.me, hill.kPointM).neededDistanceM !== null && (
                <p className="note">Do prowadzenia: ok. {target(room, room.me, hill.kPointM).neededDistanceM} m</p>
              )}
              {mine && !room.started && <p className="note">Przejście na belkę...</p>}
              {mine && room.started && (
                <button
                  className="pixel-button small-button"
                  onClick={() => void action("forfeit", { serial: room.serial })}
                >
                  Poddaj utraconą próbę
                </button>
              )}
            </>
          )}
          {room.last && (
            <p className="note">
              Ostatni skok: {room.last.player.name} ·{" "}
              {room.last.score.dq
                ? "DSQ"
                : room.last.score.distanceM.toFixed(2) + " m / " + room.last.score.points.toFixed(1) + " pkt"}{" "}
              {!room.last.score.dq && (
                <button className="pixel-button small-button" onClick={() => void action("replay")}>
                  Powtórka
                </button>
              )}
            </p>
          )}
          <h2>Wyniki konkursu</h2>
          <table className="pl-online-table">
            <thead>
              <tr>
                <th>Gracz</th>
                <th>I</th>
                <th>II</th>
                <th>Razem</th>
              </tr>
            </thead>
            <tbody>
              {room.rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  {[0, 1].map((i) => (
                    <td key={i}>{r.jumps[i]?.dq ? "DSQ" : (r.jumps[i]?.distanceM.toFixed(1) ?? "-")}</td>
                  ))}
                  <td>{r.total.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Puchar</h2>
          <table className="pl-online-table">
            <tbody>
              {room.players
                .slice()
                .sort((a, b) => b.cup - a.cup)
                .map((p) => (
                  <tr key={p.id}>
                    <td>{p.name}</td>
                    <td>{p.cup} pkt</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      )}
      {message && (
        <p className="note error" role="status">
          {message}
        </p>
      )}
      <button className="pixel-button small-button" onClick={() => void action("leave")}>
        Opuść pokój
      </button>
    </main>
  );
}
