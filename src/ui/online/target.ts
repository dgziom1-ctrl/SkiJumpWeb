// SPDX-License-Identifier: GPL-3.0-or-later
import { neededDistanceM, type ContestJumpHud } from "../../game/competition-board";
import type { Room } from "./types";

/** What the jumper `id` needs to take the lead on a hill with the K point `k`. */
export function target(room: Room, id: string, k: number): ContestJumpHud {
  const mine = room.rows.find((row) => row.id === id);
  const total = mine?.total ?? 0;
  const others = room.rows
    .filter((row) => row.id !== id && row.jumps.some((jump) => jump !== null && jump.dq !== true))
    .map((row) => row.total);
  const leader = Math.max(0, ...others);
  const need = leader > 0 && leader >= total ? Math.round((leader - total + 0.1) * 10) / 10 : null;
  return {
    neededPoints: need,
    neededDistanceM: need === null ? null : neededDistanceM(need, k),
    totalBeforePoints: total,
    firstDistanceM: room.round === 2 ? (mine?.jumps[0]?.distanceM ?? null) : null,
    otherTotalsPoints: others,
  };
}
