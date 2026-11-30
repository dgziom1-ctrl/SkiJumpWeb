// SPDX-License-Identifier: GPL-3.0-or-later
// The room before the contest (the lobby) and the standings during it.
import { OWN_HILLS } from "../../game/hill-choice";
import { OUTFIT_SWATCHES } from "../../render/palette";
import { ONLINE_TEXT } from "../../text/online-text";
import { QuickAudio } from "../broadcast-audio-settings";
import { invitationLink } from "./api";
import { target } from "./target";
import type { Player, Room, Team } from "./types";
import type { RoomConnection } from "./use-room";

const L = ONLINE_TEXT.lobby;
const R = ONLINE_TEXT.room;
const TEAMS: readonly Team[] = ["A", "B"];

function statusOf(player: Player, lobby: boolean): string {
  if (player.left) return L.left;
  if (player.connected === false) return L.offline;
  if (!lobby) return "";
  return player.ready ? L.ready : L.waiting;
}

function PlayerList({ room, connection }: { room: Room; connection: RoomConnection }) {
  const hosting = room.host === room.me;
  return (
    <div className="pl-player-list">
      {room.players.map((p) => (
        <div key={p.id}>
          <span className="pl-player-id">
            {p.country !== undefined && p.country !== "" && <small>{p.country}</small>}
            {p.name}
            {p.id === room.host && <span title={L.host}>{ONLINE_TEXT.star}</span>}
            {room.mode === "teams" && <small>{ONLINE_TEXT.teamName(p.team)}</small>}
            {p.sponsor !== undefined && p.sponsor !== "" && <small className="pl-sponsor">{p.sponsor}</small>}
            {p.musicKit !== undefined && p.musicKit !== "" && (
              <small title={room.kits.find((k) => k.id === p.musicKit)?.name}>{ONLINE_TEXT.note}</small>
            )}
            <span className="pl-player-colors" title={L.outfitColors}>
              {[p.outfit.pants, p.outfit.sleeves, p.outfit.helmet].map((color, part) => (
                // oxlint-disable-next-line react/no-array-index-key -- three fixed parts of the outfit
                <i key={part} style={{ background: `rgb(${(OUTFIT_SWATCHES[color] ?? [120, 120, 120]).join(",")})` }} />
              ))}
            </span>
          </span>
          <span>{statusOf(p, room.status === "lobby")}</span>
          {hosting && p.id !== room.me && !p.left && (
            <button
              type="button"
              className="pixel-button small-button"
              aria-label={L.kickLabel(p.name)}
              disabled={connection.busy}
              onClick={() => void connection.send("kick", { id: p.id })}
            >
              {L.kick}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Lobby({ room, connection }: { room: Room; connection: RoomConnection }) {
  const { busy, setMessage } = connection;
  const hosting = room.host === room.me;
  const me = room.players.find((p) => p.id === room.me);
  const copy = (text: string, done: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => setMessage(done))
      .catch(() => setMessage(text));
  return (
    <>
      {room.introAvailable && (
        <video className="tv16-preload" src="/intro/intro.mp4" muted preload="auto" aria-hidden="true" tabIndex={-1} />
      )}
      <button type="button" className="pixel-button small-button" onClick={() => copy(room.code, L.codeCopied)}>
        {L.copyCode}
      </button>
      <button
        type="button"
        className="pixel-button small-button"
        onClick={() => copy(invitationLink(room.code), L.linkCopied)}
      >
        {L.copyLink}
      </button>
      <PlayerList room={room} connection={connection} />
      <label>
        {L.musicKit}
        <select
          className="pixel-select"
          disabled={busy}
          value={me?.musicKit ?? ""}
          onChange={(e) => void connection.chooseKit(e.currentTarget.value)}
        >
          <option value="">{L.noMusicKit}</option>
          {room.kits.map((kit) => {
            const owner = room.players.find((p) => p.id !== room.me && p.musicKit === kit.id);
            return (
              <option key={kit.id} value={kit.id} disabled={owner !== undefined}>
                {owner === undefined ? kit.name : `${kit.name} · ${L.takenBy(owner.name)}`}
              </option>
            );
          })}
        </select>
      </label>
      {room.kits.length === 0 && <p className="note">{L.noKits}</p>}
      {hosting && (
        <label>
          {L.mode}
          <select
            className="pixel-select"
            disabled={busy}
            value={room.mode}
            onChange={(e) => void connection.send("config", { mode: e.currentTarget.value })}
          >
            <option value="solo">{L.modeSolo}</option>
            <option value="teams">{L.modeTeams}</option>
          </select>
        </label>
      )}
      {room.mode === "teams" && (
        <>
          <label>
            {L.myTeam}
            <select
              className="pixel-select"
              disabled={busy}
              value={me?.team ?? "A"}
              onChange={(e) => void connection.send("team", { team: e.currentTarget.value })}
            >
              {TEAMS.map((team) => (
                <option key={team} value={team}>
                  {ONLINE_TEXT.teamName(team)}
                </option>
              ))}
            </select>
          </label>
          <p className="note">{L.modeNote}</p>
        </>
      )}
      {hosting ? (
        <details className="pl-fold">
          <summary>{L.hills(room.hills.length)}</summary>
          <div className="pl-fold-body">
            {OWN_HILLS.map((h) => (
              <label key={h.id} className="settings-check">
                <input
                  type="checkbox"
                  checked={room.hills.includes(h.id)}
                  disabled={busy}
                  onChange={(e) => {
                    const hills = e.currentTarget.checked
                      ? [...room.hills, h.id]
                      : room.hills.filter((id) => id !== h.id);
                    if (hills.length > 0) void connection.send("config", { hills });
                  }}
                />
                {ONLINE_TEXT.hillName(h.name, h.kPointM)}
              </label>
            ))}
          </div>
        </details>
      ) : (
        <p>
          {room.hills
            .map((id) => {
              const h = OWN_HILLS.find((hill) => hill.id === id);
              return h === undefined ? id : ONLINE_TEXT.hillName(h.name, h.kPointM);
            })
            .join(", ")}
        </p>
      )}
      <button
        type="button"
        className="pixel-button"
        disabled={busy}
        onClick={() => void connection.send("ready", { ready: me?.ready !== true })}
      >
        {me?.ready === true ? L.notReady : L.imReady}
      </button>
      {hosting && (
        <button
          type="button"
          className="pixel-button"
          disabled={busy || room.players.some((p) => !p.ready)}
          onClick={() => void connection.send("start")}
        >
          {room.players.length === 1 ? L.startSolo : L.start}
        </button>
      )}
      {hosting && room.players.length === 1 && <p className="note">{L.soloNote}</p>}
    </>
  );
}

type Handlers = { onBroadcast: () => void; onReplay: () => void };

function Standings({ room, connection, onBroadcast, onReplay }: { room: Room; connection: RoomConnection } & Handlers) {
  const hill = OWN_HILLS.find((h) => h.id === room.hills[room.event]);
  const current = room.players.find((p) => p.id === room.current);
  const mine = room.current === room.me;
  const needed = hill === undefined ? null : target(room, room.me, hill.kPointM).neededDistanceM;
  const last = room.last;
  const score = (jump: Room["rows"][number]["jumps"][number] | undefined) => {
    if (jump === undefined || jump === null) return ONLINE_TEXT.none;
    return jump.dq === true ? ONLINE_TEXT.dsq : ONLINE_TEXT.decimal(jump.distanceM);
  };
  return (
    <>
      <p>
        {hill?.name} {R.progress(room.event + 1, room.hills.length, room.round)}
      </p>
      {room.status === "running" && (
        <>
          <button type="button" className="pixel-button small-button" onClick={onBroadcast}>
            {R.backToBroadcast}
          </button>
          <p>
            {mine ? R.yourTurn : R.jumping(current?.name ?? "")} · {ONLINE_TEXT.broadcast.seconds(room.remaining)}
          </p>
          {mine && !room.started && needed !== null && <p className="note">{R.needed(needed)}</p>}
          {mine && !room.started && <p className="note">{R.toTheGate}</p>}
          {mine && room.started && (
            <button
              type="button"
              className="pixel-button small-button"
              onClick={() => void connection.send("forfeit", { serial: room.serial })}
            >
              {R.giveUp}
            </button>
          )}
        </>
      )}
      {last !== null && (
        <p className="note">
          {R.lastJump(
            last.player.name,
            last.score.dq === true
              ? ONLINE_TEXT.dsq
              : `${ONLINE_TEXT.metres(last.score.distanceM)} / ${R.points(last.score.points)}`,
          )}
          {last.score.dq !== true && (
            <button type="button" className="pixel-button small-button" onClick={onReplay}>
              {R.replay}
            </button>
          )}
        </p>
      )}
      <h2>{R.hillResults}</h2>
      <table className="pl-online-table">
        <thead>
          <tr>
            {R.resultColumns.map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {room.rows.map((row) => (
            <tr key={row.id}>
              <td>{row.name}</td>
              <td>{score(row.jumps[0])}</td>
              <td>{score(row.jumps[1])}</td>
              <td>{ONLINE_TEXT.decimal(row.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {room.teams !== null && (
        <>
          <h2>{R.teams}</h2>
          <table className="pl-online-table">
            <thead>
              <tr>
                {R.teamColumns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {room.teams.map((team) => (
                <tr key={team.team}>
                  <td>{ONLINE_TEXT.teamName(team.team)}</td>
                  <td>{ONLINE_TEXT.decimal(team.total)}</td>
                  <td>{ONLINE_TEXT.decimal(team.cup)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h2>{R.cup}</h2>
      <table className="pl-online-table">
        <tbody>
          {room.players
            .toSorted((a, b) => b.cup - a.cup)
            .map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.cup}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <details className="pl-fold">
        <summary>{R.players}</summary>
        <div className="pl-fold-body">
          <PlayerList room={room} connection={connection} />
        </div>
      </details>
    </>
  );
}

export function RoomScreen({
  room,
  connection,
  onExit,
  ...handlers
}: { room: Room; connection: RoomConnection; onExit: () => void } & Handlers) {
  return (
    <main className="screen pl-online">
      <QuickAudio placement="lobby" />
      <h1 className="screen-title">{L.title(room.code)}</h1>
      <p className="note">{L.count(room.players.length, connection.connected)}</p>
      {room.status === "lobby" ? (
        <Lobby room={room} connection={connection} />
      ) : (
        <Standings room={room} connection={connection} {...handlers} />
      )}
      {connection.message !== "" && (
        <p className="note error" role="status">
          {connection.message}
        </p>
      )}
      <button type="button" className="pixel-button small-button" onClick={() => void connection.leave(onExit)}>
        {ONLINE_TEXT.leaveRoom}
      </button>
    </main>
  );
}
