// SPDX-License-Identifier: GPL-3.0-or-later
// Hill records and the room ranking. There are no accounts: players are told apart by nick only.

const MAX_RANKED = 500;

export function createStats(saved) {
  const records = { ...saved?.records };
  const ranking = new Map(Object.entries(saved?.ranking ?? {}));
  let dirty = false;

  return {
    /** A standing jump scored by the server. */
    jump({ hill, name, distanceM, points }) {
      const best = records[hill];
      if (best && (best.distanceM > distanceM || (best.distanceM === distanceM && best.points >= points))) return;
      records[hill] = { name, distanceM, points, at: new Date().toISOString().slice(0, 10) };
      dirty = true;
    },
    /** A finished cup of two or more players. */
    contest(results) {
      for (const { name, cup, win } of results) {
        const key = name.toLowerCase();
        const row = ranking.get(key) ?? { name, contests: 0, wins: 0, cup: 0 };
        ranking.set(key, { name, contests: row.contests + 1, wins: row.wins + Number(win), cup: row.cup + cup });
      }
      // Bounded: the least active names go first.
      for (const [key] of [...ranking].sort((a, b) => a[1].contests - b[1].contests)) {
        if (ranking.size <= MAX_RANKED) break;
        ranking.delete(key);
      }
      dirty = true;
    },
    view() {
      return {
        records,
        ranking: [...ranking.values()].sort((a, b) => b.wins - a.wins || b.cup - a.cup).slice(0, 20),
      };
    },
    snapshot: () => ({ records, ranking: Object.fromEntries(ranking) }),
    takeDirty() {
      const was = dirty;
      dirty = false;
      return was;
    },
  };
}
