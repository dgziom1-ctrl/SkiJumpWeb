// SPDX-License-Identifier: GPL-3.0-or-later
// Nick, country, create or join a room; the records and the ranking.
import { useState } from "react";

import { kitPreference } from "../../audio/broadcast-audio";
import { OWN_HILLS } from "../../game/hill-choice";
import { readProfile, saveProfile } from "../../game/player-profile";
import { COUNTRIES, ONLINE_TEXT } from "../../text/online-text";
import { api, invitedCode, loadLastRoom, storeSession } from "./api";
import type { Stats } from "./types";
import type { RoomConnection } from "./use-room";

const T = ONLINE_TEXT.entry;

function Records() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  const load = () =>
    void api<Stats>("stats", null)
      .then(setStats)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : ONLINE_TEXT.connectionError));
  const records = OWN_HILLS.flatMap((hill) => {
    const record = stats?.records[hill.id];
    return record === undefined ? [] : [{ hill, record }];
  });
  return (
    <details className="pl-fold" onToggle={(e) => e.currentTarget.open && load()}>
      <summary>{T.records}</summary>
      <div className="pl-fold-body">
        {error !== "" && <p className="note error">{error}</p>}
        <h2>{T.recordsHeading}</h2>
        {records.length === 0 ? (
          <p className="note">{T.empty}</p>
        ) : (
          <table className="pl-online-table">
            <tbody>
              {records.map(({ hill, record }) => (
                <tr key={hill.id}>
                  <td>{ONLINE_TEXT.hillName(hill.name, hill.kPointM)}</td>
                  <td>{record.name}</td>
                  <td>{ONLINE_TEXT.metres(record.distanceM)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <h2>{T.rankingHeading}</h2>
        {stats === null || stats.ranking.length === 0 ? (
          <p className="note">{T.empty}</p>
        ) : (
          <table className="pl-online-table">
            <thead>
              <tr>
                {T.rankingColumns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {stats.ranking.map((row) => (
                <tr key={row.name}>
                  <td>{row.name}</td>
                  <td>{row.wins}</td>
                  <td>{row.contests}</td>
                  <td>{row.cup}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="note">{T.rankingNote}</p>
      </div>
    </details>
  );
}

export function EntryScreen({ connection, onExit }: { connection: RoomConnection; onExit: () => void }) {
  const [name, setName] = useState(() => readProfile().name);
  const [country, setCountry] = useState(() => readProfile().country);
  const [code, setCode] = useState(invitedCode);
  const [last] = useState(loadLastRoom);
  const { session, busy, message } = connection;
  const request = { name, code, country, musicKit: kitPreference() };
  return (
    <main className="screen pl-online">
      <h1 className="screen-title">{T.title}</h1>
      {session !== null ? (
        <p>{T.connecting(session.code)}</p>
      ) : (
        <>
          <label>
            {T.nick}
            <input
              className="pl-input"
              maxLength={24}
              value={name}
              onChange={(e) => {
                setName(e.currentTarget.value);
                saveProfile({ name: e.currentTarget.value, country });
              }}
            />
          </label>
          <label>
            {T.country}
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
          <p className="note">{T.note}</p>
          <button
            type="button"
            className="pixel-button"
            disabled={busy}
            onClick={() => void connection.enter("create", request)}
          >
            {T.create}
          </button>
          <label>
            {T.code}
            <input
              className="pl-input"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.currentTarget.value.toUpperCase())}
            />
          </label>
          <button
            type="button"
            className="pixel-button"
            disabled={busy}
            onClick={() => void connection.enter("join", request)}
          >
            {T.join}
          </button>
          {last !== null && (
            <button type="button" className="pixel-button" onClick={() => connection.rejoin(last)}>
              {T.rejoin(last.code)}
            </button>
          )}
          <Records />
        </>
      )}
      {message !== "" && <p className="note error">{message}</p>}
      <button
        type="button"
        className="pixel-button"
        onClick={() => {
          storeSession(null);
          onExit();
        }}
      >
        {ONLINE_TEXT.back}
      </button>
    </main>
  );
}
