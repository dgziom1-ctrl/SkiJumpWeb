// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from "react";

import { ONLINE_TEXT } from "../../text/online-text";
import type { Pick, Prediction } from "./types";

const T = ONLINE_TEXT.prediction;

export function predictionNumber(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "").replace(".", ",");
}
export function PredictionPanel({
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
        ? T.won(predictionNumber(result.share))
        : T.paid
      : result?.outcome === "carry"
        ? T.carried
        : result?.outcome === "void"
          ? T.cancelled
          : available
            ? error
              ? T.retry
              : T.pool(data.pool)
            : T.live;
  const format = (p: Pick) => (p === "fall" ? T.fall : T.metres(p));
  return (
    <aside
      className={"tv15-typer" + (available ? " tv15-open" : " tv15-live") + (won ? " tv15-won" : "")}
      aria-label={T.label}
    >
      <div className="tv15-cap">
        <svg viewBox="0 0 24 20" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.5">
            <ellipse cx="9" cy="5" rx="7" ry="3" />
            <path d="M2 5v4c0 4 14 4 14 0V5M2 9v4c0 4 14 4 14 0V9M18 5c5 1 5 5 0 6M18 11c5 0 5 4 0 5" />
          </g>
        </svg>
        <strong>{available ? T.open : T.closed}</strong>
        <b className={result?.outcome === "paid" ? "tv15-gold" : ""} title={available ? T.token(data.pool) : header}>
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
              title={T.pick(format(p))}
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
              title={T.standing(p.name, predictionNumber(p.points))}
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
