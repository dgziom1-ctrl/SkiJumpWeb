// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "react";

import { OWN_HILLS } from "../../game/hill-choice";
import { ONLINE_TEXT } from "../../text/online-text";
import { QuickAudio } from "../broadcast-audio-settings";
import { predictionNumber } from "./prediction-panel";
import type { Room, Score } from "./types";

const T = ONLINE_TEXT.board;

export function ResultsBroadcast({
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
  const [tab, setTab] = useState<"hill" | "cup" | "typer" | "teams">("hill");
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  const cup = room.players.toSorted((a, b) => b.cup - a.cup);
  const number = ONLINE_TEXT.decimal;
  const dist = (s: Score | null | undefined) =>
    !s ? ONLINE_TEXT.none : s.dq || s.distanceM === 0 ? ONLINE_TEXT.dsq : ONLINE_TEXT.metres(s.distanceM);
  const elapsed = room.boardElapsed ?? 0;
  const showCup = final ? tab === "cup" : elapsed >= 3300;
  const showTyper = final && tab === "typer";
  const showTeams = final && tab === "teams" && room.teams !== null;
  const next = OWN_HILLS.find((h) => h.id === room.hills[room.event + 1]);
  return (
    <section className="tv10-board tv11-board" aria-label={T.label}>
      <div className="tv10-rail" aria-hidden="true" />
      <div className="tv11-board-floor" aria-hidden="true" />
      <img className="tv10-logo" src="/tv-assets/logo.png" alt={ONLINE_TEXT.logoShort} draggable={false} />
      <div className="tv11-board-logo-tag">{T.tag}</div>
      <div className="tv10-kicker">
        <span className="tv11-kicker-name">{T.name}</span>
        <strong>{ONLINE_TEXT.hillCount(room.event + 1, room.hills.length)}</strong>
      </div>
      <div className="tv10-content">
        <header className="tv10-heading">
          <div className="tv11-title-inner">
            <div className="tv10-overline">{T.overline(hill?.name ?? T.hill, hill?.kPointM ?? ONLINE_TEXT.none)}</div>
            <h1>{showTeams ? T.teamTitle : showTyper ? T.typerTitle : showCup ? T.cupTitle : T.hillTitle}</h1>
          </div>
          <div className="tv10-heading-tag">{final ? T.final : T.afterHill}</div>
        </header>
        <div className="tv10-tables" key={showTeams ? "teams" : showTyper ? "typer" : showCup ? "cup" : "hill"}>
          {showTeams ? (
            <table className="tv10-table tv10-cup">
              <thead>
                <tr>
                  <th>{T.place}</th>
                  <th>{T.team}</th>
                  <th>{T.cupPoints}</th>
                  <th>{T.thisHill}</th>
                </tr>
              </thead>
              <tbody>
                {[...(room.teams ?? [])]
                  .toSorted((a, b) => b.cup - a.cup)
                  .map((team, i) => (
                    <tr key={team.team}>
                      <td>
                        <b className={"tv10-place tv10-p" + (i + 1)}>{i + 1}</b>
                      </td>
                      <td>
                        <strong>{ONLINE_TEXT.teamName(team.team)}</strong>
                      </td>
                      <td className="tv10-points">{number(team.cup)}</td>
                      <td>{number(team.total)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : showTyper ? (
            <table className="tv10-table tv10-cup">
              <thead>
                <tr>
                  <th>{T.place}</th>
                  <th>{T.typer}</th>
                  <th>{T.tokens}</th>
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
                  <th>{T.place}</th>
                  <th>{T.jumper}</th>
                  <th>{T.cupPoints}</th>
                  <th>{T.gap}</th>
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
                      <span className="tv10-country">{p.country ?? ""}</span>
                      <strong>{p.name}</strong>
                    </td>
                    <td className="tv10-points">{p.cup}</td>
                    <td>{p.cup === cup[0]?.cup ? ONLINE_TEXT.none : "−" + ((cup[0]?.cup ?? 0) - p.cup)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="tv10-table">
              <thead>
                <tr>
                  <th>{T.place}</th>
                  <th>{T.jumper}</th>
                  <th>{T.first}</th>
                  <th>{T.second}</th>
                  <th>{T.total}</th>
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
                        <span className="tv10-country">{p?.country ?? ""}</span>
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
          <span>{final ? T.cupOver : showCup ? T.afterCup : T.afterHillSummary}</span>
          <strong>
            {room.teams ? T.teamLine(room.teams) : final ? T.thanks : next ? T.next(next.name, next.kPointM) : ""}
          </strong>
          {!final && <b>{ONLINE_TEXT.broadcast.seconds(room.betweenRemaining)}</b>}
        </div>
      </div>
      <QuickAudio placement="board" />
      <footer className="tv10-footer">
        {!final ? (
          <div className="tv10-clock">
            <span>{T.nextHill}</span>
            <div>
              <i style={{ width: Math.max(0, 100 - elapsed / 60) + "%" }} />
            </div>
          </div>
        ) : (
          <div className="tv10-buttons">
            <button type="button" onClick={() => setTab("hill")} aria-pressed={!showCup && !showTyper && !showTeams}>
              {T.hillTab}
            </button>
            <button type="button" onClick={() => setTab("cup")} aria-pressed={showCup}>
              {T.cupTab}
            </button>
            {room.teams && (
              <button type="button" onClick={() => setTab("teams")} aria-pressed={showTeams}>
                {T.teamTab}
              </button>
            )}
            {room.prediction && (
              <button type="button" onClick={() => setTab("typer")} aria-pressed={showTyper}>
                {T.typerTab}
              </button>
            )}
            {onRematch && (
              <button type="button" disabled={busy} onClick={onRematch}>
                {T.rematch}
              </button>
            )}
            <button type="button" disabled={busy} onClick={onLeave}>
              {ONLINE_TEXT.leaveRoom}
            </button>
          </div>
        )}
        <button
          type="button"
          className="tv10-full"
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
            else void document.documentElement.requestFullscreen?.().catch(() => undefined);
          }}
        >
          {full ? ONLINE_TEXT.exitFullscreen : ONLINE_TEXT.fullscreen}
        </button>
      </footer>
    </section>
  );
}
