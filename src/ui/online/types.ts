// SPDX-License-Identifier: GPL-3.0-or-later
// What the server sends (server/rooms.mjs).
import type { AudioEvent, Kit } from "../../audio/broadcast-audio";
import type { Outfit } from "../../game/outfit";
import type { Celebration, Reward } from "../../game/player-profile";
import type { FrameInput } from "../../sim/jump-logic";

export type Session = { code: string; token: string };
export type Team = "A" | "B";
export type Player = {
  id: string;
  name: string;
  country?: string;
  sponsor?: string;
  celebration?: Celebration;
  musicKit?: string;
  ready: boolean;
  outfit: Outfit;
  cup: number;
  team: Team;
  left: boolean;
  connected?: boolean;
};
export type Score = { distanceM: number; points: number; fell: boolean; dq?: boolean };
export type Last = { serial: number; seed: number; hill: string; player: Player; score: Score; round: number };
export type ReplayPhase = {
  music?: string;
  serial: number;
  elapsed: number;
  duration: number;
  votes: number;
  required: number;
  voted: boolean;
  inputs?: FrameInput[];
};
export type ChatMessage = { id: number; name: string; text: string };
export type Pick = number | "fall";
export type Prediction = {
  open: boolean;
  serial: number;
  options: Pick[];
  mine: Pick | null;
  pool: number;
  rankings: { id: string; name: string; points: number }[];
  carry: number;
  last: { serial: number; pool: number; winners: string[]; share: number; outcome: string } | null;
};
export type IntroPhase = { elapsed: number; duration: number };
export type TeamRow = { team: Team; total: number; cup: number };
export type Room = {
  rev: number;
  code: string;
  host: string;
  me: string;
  mode: "solo" | "teams";
  teams: TeamRow[] | null;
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
  betweenRemaining: number;
  boardElapsed: number;
  rows: { id: string; name: string; jumps: (Score | null)[]; total: number }[];
  introAvailable: boolean;
  intro: IntroPhase | null;
  prediction: Prediction | null;
  kits: Kit[];
  audioEvents: AudioEvent[];
  rewards: Reward[];
  chat: ChatMessage[];
  replay: ReplayPhase | null;
  last: Last | null;
  live: { serial: number; offset: number; inputs: FrameInput[] } | null;
  ack: number;
};
export type Join = { session: Session; state: Room };
export type Attempt = { serial: number; seed: number; hill: string; player: Player };
export type InputBuffer = { serial: number; inputs: FrameInput[] };
export type HillRecord = { name: string; distanceM: number; points: number; at: string };
export type Stats = {
  records: Partial<Record<string, HillRecord>>;
  ranking: { name: string; contests: number; wins: number; cup: number }[];
};
