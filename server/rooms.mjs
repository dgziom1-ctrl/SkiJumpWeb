// SPDX-License-Identifier: GPL-3.0-or-later
// Private multiplayer rooms. Pure of HTTP and of the file system: server/index.mjs connects both.
import { randomBytes, randomInt } from "node:crypto";

import { liveEvent, outcome } from "./commentary.mjs";

export const REPLAY_MS = 8000;
export const BETWEEN_MS = 6000;
export const INTRO_LEAD_MS = 1200;
/** Inputs are recorded at 70 Hz; a started attempt may last TURN_STARTED_MS. */
export const TURN_OPEN_MS = 60_000;
export const TURN_STARTED_MS = 120_000;
export const MAX_FRAMES = (TURN_STARTED_MS / 1000) * 70 + 600;
const MAX_FRAMES_PER_SYNC = 400;
/** A player silent this long counts as disconnected. */
export const OFFLINE_MS = 10_000;
/** A disconnected player is removed from the lobby after this long. */
export const LOBBY_GRACE_MS = 90_000;
/** A disconnected host hands the room over after this long. */
export const HOST_GRACE_MS = 30_000;
/** A disconnected jumper who has not started loses the turn after this long. */
export const ABSENT_TURN_MS = 20_000;
const ROOM_IDLE_MS = 7_200_000;
const MAX_ROOMS = 100;
const MAX_ROOMS_PER_OWNER = 5;
const MAX_PLAYERS = 10;
const MAX_HILLS = 23;

const AWARDS = [100, 80, 60, 50, 45, 40, 36, 32, 29, 26];
const CELEBRATIONS = new Set(["none", "confetti", "fire", "ice", "champion"]);
const COUNTRIES = new Set("POL AUT GER NOR SLO FIN JPN CZE SUI USA SVK CAN FRA ITA UKR GBR".split(" "));
const TEAMS = ["A", "B"];
const OUTFIT_PARTS = ["pants", "sleeves", "gloves", "helmet", "skis"];
/** Divisible by every possible number of prediction winners (1–10). */
const PREDICTION_UNITS = 2520;

const fail = (message) => {
  throw Error(message);
};
const newKey = () => randomBytes(24).toString("hex");
const newSeed = () => randomInt(0, 0x1_0000_0000);
const clean = (value, length) =>
  String(value ?? "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim()
    .slice(0, length);
const round1 = (value) => Math.round(value * 10) / 10;
const disqualified = () => ({ distanceM: 0, points: 0, fell: false, dq: true });
const jumped = (jump) => Boolean(jump && !jump.dq && jump.distanceM > 0);

function outfit(source) {
  return Object.fromEntries(
    OUTFIT_PARTS.map((part) => {
      const value = source?.[part];
      return [part, Number.isInteger(value) && value >= 0 && value < 12 ? value : 0];
    }),
  );
}

const validFrames = (frames) =>
  Array.isArray(frames) &&
  frames.length <= MAX_FRAMES &&
  frames.every(
    (f) =>
      f &&
      typeof f.left === "boolean" &&
      typeof f.right === "boolean" &&
      Number.isInteger(f.dy) &&
      f.dy >= -128 &&
      f.dy <= 127,
  );
const cleanFrames = (frames) => frames.map(({ left, right, dy }) => ({ left, right, dy }));
const sameFrame = (a, b) => a.left === b.left && a.right === b.right && a.dy === b.dy;

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function predictionOptions(k) {
  const step = k >= 200 ? 20 : k >= 100 ? 10 : k >= 50 ? 5 : 2;
  const center = Math.max(3 * step, Math.round(k / step) * step);
  return [center - 2 * step, center - step, center, center + step, center + 2 * step, "fall"];
}

/**
 * @param physics { hills, scoreInput, createAudioObserver? }
 * @param assets { commentary, kits, introMs? }
 * @param options { now?, onJump?, onContest? }
 */
export function roomApiFactory(physics, assets = { commentary: [], kits: [] }, options = {}) {
  const now = options.now ?? (() => Date.now());
  const rooms = new Map();
  const listeners = new Map();

  function changed(r) {
    r.rev += 1;
    for (const listener of listeners.get(r.code) ?? []) listener();
  }

  const byId = (r, id) => r.players.find((p) => p.id === id);
  const present = (r) => r.players.filter((p) => !p.left);
  const connected = (p) => !p.left && now() - p.seenAt < OFFLINE_MS;
  const hillOf = (r) => physics.hills.find((h) => h.id === r.hills[r.event]);
  const total = (r, id) => round1((r.scores[id] ?? []).reduce((sum, s) => sum + (s?.points ?? 0), 0));
  const standings = (r) =>
    r.players
      .map((p) => ({ id: p.id, name: p.name, jumps: r.scores[p.id] ?? [], total: total(r, p.id) }))
      .sort((a, b) => b.total - a.total);

  /** A team scores its best N members, N being the size of the smaller team: uneven teams stay comparable. */
  function teamRows(r) {
    if (r.mode !== "teams" || !r.teamSize) return null;
    return TEAMS.map((team) => {
      const best = r.players
        .filter((p) => p.team === team)
        .map((p) => total(r, p.id))
        .sort((a, b) => b - a)
        .slice(0, r.teamSize);
      return { team, total: round1(best.reduce((sum, v) => sum + v, 0)), cup: r.teamCup[team] ?? 0 };
    }).sort((a, b) => b.total - a.total);
  }

  function predictionView(r, p) {
    if (r.players.length < 2 || r.status === "lobby" || r.status === "intro") return null;
    const t = r.turn;
    const entries = t?.predEntries ?? {};
    const rankings = r.players
      .map((q) => ({ id: q.id, name: q.name, points: (r.predPoints[q.id] ?? 0) / PREDICTION_UNITS }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, "pl"));
    return {
      open: r.status === "running" && Boolean(t) && !t.predLocked && r.order[r.pos] !== p.id,
      serial: r.serial,
      options: t?.predOptions ?? [],
      mine: entries[p.id] ?? null,
      pool: r.predCarry + Object.keys(entries).length,
      rankings,
      last: r.predLast,
      carry: r.predCarry,
    };
  }

  function settlePrediction(r, result) {
    const t = r.turn;
    if (!t || t.predSettled || r.players.length < 2) return;
    t.predLocked = true;
    t.predSettled = true;
    const entries = Object.entries(t.predEntries);
    const pool = r.predCarry + entries.length;
    // A cancelled or disqualified attempt is void: its free entries are not added to the carry.
    if (result.dq || (!result.fell && result.distanceM <= 0)) {
      r.predLast = { serial: r.serial, pool: 0, winners: [], share: 0, outcome: "void" };
      return;
    }
    const candidates = entries.filter(([, pick]) => (result.fell ? pick === "fall" : typeof pick === "number"));
    const error = ([, pick]) => Math.abs(pick - result.distanceM);
    let winners = [];
    if (result.fell) winners = candidates;
    else if (candidates.length) {
      const best = Math.min(...candidates.map(error));
      const step = t.predOptions[1] - t.predOptions[0];
      if (entries.length > 1 || best <= step / 2) winners = candidates.filter((c) => Math.abs(error(c) - best) < 1e-8);
    }
    if (winners.length) {
      const share = (pool * PREDICTION_UNITS) / winners.length;
      for (const [id] of winners) r.predPoints[id] = (r.predPoints[id] ?? 0) + share;
      r.predCarry = 0;
      r.predLast = {
        serial: r.serial,
        pool,
        winners: winners.map(([id]) => id),
        share: share / PREDICTION_UNITS,
        outcome: "paid",
      };
    } else {
      r.predCarry = pool;
      r.predLast = { serial: r.serial, pool, winners: [], share: 0, outcome: pool ? "carry" : "empty" };
    }
  }

  function createObserver(r, t) {
    try {
      t.observe = physics.createAudioObserver?.(r.hills[r.event], t.seed);
    } catch {
      t.observe = undefined;
    }
  }

  function openTurn(r) {
    r.serial += 1;
    // Every attempt has its own seed, so one player's recorded inputs are worth nothing to another.
    r.turn = {
      serial: r.serial,
      seed: newSeed(),
      started: 0,
      opened: now(),
      inputs: [],
      spokenLive: false,
      predEntries: {},
      predLocked: false,
      predSettled: false,
      predOptions: predictionOptions(hillOf(r)?.k ?? 100),
    };
    createObserver(r, r.turn);
    liveEvent(r, ["gate"], 0.12, "gate");
  }

  function finishHill(r) {
    const rows = standings(r);
    awardProgress(r, rows);
    for (const row of rows) {
      if (!row.jumps.some((j) => !j?.dq)) continue;
      const rank = rows.findIndex((x) => x.total === row.total);
      byId(r, row.id).cup += AWARDS[rank] ?? 0;
    }
    for (const team of teamRows(r) ?? []) r.teamCup[team.team] = round1((r.teamCup[team.team] ?? 0) + team.total);
    r.turn = null;
    r.status = r.event + 1 === r.hills.length ? "finished" : "between";
    r.boardStarted = now();
    r.betweenUntil = r.boardStarted + BETWEEN_MS;
    if (r.status === "finished" && r.players.length > 1) {
      const best = Math.max(...r.players.map((p) => p.cup));
      options.onContest?.(r.players.map((p) => ({ name: p.name, cup: p.cup, win: best > 0 && p.cup === best })));
    }
  }

  /** Opens the turn of the next player who is still here; those who left are disqualified on the way. */
  function seekTurn(r) {
    r.replay = null;
    r.status = "running";
    for (;;) {
      if (r.pos >= r.order.length) {
        if (r.round !== 1) return finishHill(r);
        r.round = 2;
        r.pos = 0;
        r.order = standings(r)
          .reverse()
          .map((x) => x.id);
        continue;
      }
      const id = r.order[r.pos];
      if (!byId(r, id)?.left) return openTurn(r);
      (r.scores[id] ??= [])[r.round - 1] = disqualified();
      r.pos += 1;
    }
  }

  function nextTurn(r) {
    r.pos += 1;
    seekTurn(r);
  }

  function awardProgress(r, rows) {
    if (r.players.length < 2) return;
    const eligible = rows.filter((row) => row.jumps.length === 2 && row.jumps.every(jumped));
    for (const row of eligible) {
      const win = eligible.length >= 2 && row.total === eligible[0].total;
      byId(r, row.id).rewards.push({ id: newKey(), xp: win ? 150 : 100, win });
    }
  }

  function nextHill(r) {
    r.round = 1;
    r.pos = 0;
    r.scores = {};
    const ids =
      r.event === 0
        ? shuffle(r.players.map((p) => p.id))
        : r.players
            .slice()
            .sort((a, b) => a.cup - b.cup)
            .map((p) => p.id);
    r.order = ids;
    seekTurn(r);
  }

  function advance(r, result) {
    const id = r.order[r.pos];
    const player = byId(r, id);
    const before = standings(r);
    (r.scores[id] ??= [])[r.round - 1] = result;
    settlePrediction(r, result);
    try {
      outcome(r, result, before, standings(r), hillOf(r)?.k ?? 100);
    } catch {
      // Commentary must never block scoring.
    }
    r.last = {
      serial: r.serial,
      seed: r.turn.seed,
      hill: r.hills[r.event],
      player: publicPlayer(player),
      score: result,
      inputs: r.turn.inputs,
      round: r.round,
    };
    if (!result.dq && result.distanceM > 0) {
      if (!result.fell) options.onJump?.({ hill: r.hills[r.event], name: player.name, ...result });
      if (r.turn.inputs.length) {
        r.status = "replay";
        r.replay = { started: now(), votes: new Set() };
        return;
      }
    }
    nextTurn(r);
  }

  function publicPlayer(p) {
    const { secret: _secret, rewards: _rewards, seenAt: _seenAt, lastChat: _lastChat, ...safe } = p;
    return safe;
  }

  const replayVoters = (r) => r.players.filter(connected);
  const everyoneVoted = (r) => {
    const voters = replayVoters(r);
    return voters.length > 0 && voters.every((p) => r.replay.votes.has(p.id));
  };

  function dropRoom(r) {
    rooms.delete(r.code);
    for (const listener of listeners.get(r.code) ?? []) listener();
    listeners.delete(r.code);
  }

  function handOverHost(r) {
    const heir = present(r).find((p) => p.id !== r.host && connected(p)) ?? present(r).find((p) => p.id !== r.host);
    if (heir) r.host = heir.id;
  }

  /** A player leaves for good: removed before the contest, kept in the results (and skipped) during it. */
  function depart(r, p) {
    if (r.status === "lobby" || r.status === "intro") {
      r.players = r.players.filter((x) => x !== p);
    } else {
      p.left = true;
      p.secret = null;
    }
    if (!present(r).length) return dropRoom(r);
    if (r.host === p.id) handOverHost(r);
    if (r.status === "running" && r.order[r.pos] === p.id) advance(r, disqualified());
    else if (r.status === "replay" && everyoneVoted(r)) nextTurn(r);
    changed(r);
  }

  /** Moves the room on by whatever time and absence ask for. */
  function expire(r) {
    if (!rooms.has(r.code)) return;
    const time = now();
    if (r.status === "lobby") {
      for (const p of r.players.filter((x) => time - x.seenAt > LOBBY_GRACE_MS)) {
        depart(r, p);
        if (!rooms.has(r.code)) return;
      }
    }
    const host = byId(r, r.host);
    if (host && time - host.seenAt > HOST_GRACE_MS && present(r).some(connected)) {
      handOverHost(r);
      changed(r);
    }
    // Nobody watches: the contest waits rather than disqualifying everyone.
    if (!present(r).some(connected)) return;
    if (r.status === "intro" && time >= r.introAt + assets.introMs) {
      r.introAt = null;
      nextHill(r);
      changed(r);
    } else if (r.status === "between" && time >= r.betweenUntil) {
      r.event += 1;
      nextHill(r);
      changed(r);
    } else if (r.status === "replay" && time - r.replay.started >= REPLAY_MS) {
      nextTurn(r);
      changed(r);
    } else if (r.status === "running" && r.turn) {
      const t = r.turn;
      const jumper = byId(r, r.order[r.pos]);
      const timedOut = time - (t.started || t.opened) > (t.started ? TURN_STARTED_MS : TURN_OPEN_MS);
      const absent = !t.started && time - jumper.seenAt > ABSENT_TURN_MS;
      if (timedOut || absent) {
        advance(r, disqualified());
        changed(r);
      }
    }
  }

  /** @param cursor what this client already has: { seenSerial, seen, seenReplay } */
  function view(r, p, cursor = {}) {
    const t = r.turn;
    const time = now();
    const offset =
      t && cursor.seenSerial === t.serial ? Math.min(t.inputs.length, Math.max(0, Number(cursor.seen) || 0)) : 0;
    const running = r.status === "running" && t;
    const limit = t?.started ? TURN_STARTED_MS : TURN_OPEN_MS;
    return {
      rev: r.rev,
      code: r.code,
      host: r.host,
      me: p.id,
      mode: r.mode,
      teams: teamRows(r),
      teamSize: r.teamSize,
      players: r.players.map((q) => ({ ...publicPlayer(q), connected: connected(q) })),
      hills: r.hills,
      status: r.status,
      event: r.event,
      round: r.round,
      serial: r.serial,
      current: r.status === "running" ? r.order[r.pos] : null,
      seed: t?.seed ?? 0,
      started: Boolean(t?.started),
      remaining: running ? Math.max(0, Math.ceil((limit - (time - (t.started || t.opened))) / 1000)) : 0,
      betweenRemaining: r.status === "between" ? Math.max(0, Math.ceil((r.betweenUntil - time) / 1000)) : 0,
      boardElapsed:
        r.status === "between" || r.status === "finished" ? Math.max(0, time - (r.boardStarted ?? time)) : 0,
      rows: standings(r),
      introAvailable: Boolean(assets.introMs),
      intro: r.status === "intro" ? { elapsed: time - r.introAt, duration: assets.introMs } : null,
      prediction: predictionView(r, p),
      kits: assets.kits,
      audioEvents: r.audioEvents.map(({ at, ...event }) => ({ ...event, age: Math.max(0, time - at) })),
      rewards: p.rewards,
      chat: r.chat,
      replay:
        r.status === "replay"
          ? {
              serial: r.last.serial,
              elapsed: Math.min(REPLAY_MS, time - r.replay.started),
              duration: REPLAY_MS,
              music: r.last.player.musicKit || "",
              votes: replayVoters(r).filter((q) => r.replay.votes.has(q.id)).length,
              required: replayVoters(r).length,
              voted: r.replay.votes.has(p.id),
              ...(cursor.seenReplay === r.last.serial ? {} : { inputs: r.last.inputs }),
            }
          : null,
      last: r.last
        ? {
            serial: r.last.serial,
            seed: r.last.seed,
            hill: r.last.hill,
            player: r.last.player,
            score: r.last.score,
            round: r.last.round,
          }
        : null,
      live:
        t && t.started && r.order[r.pos] !== p.id ? { serial: t.serial, offset, inputs: t.inputs.slice(offset) } : null,
      ack: t && r.order[r.pos] === p.id ? t.inputs.length : 0,
    };
  }

  function addPlayer(r, b) {
    if ((r.status !== "lobby" && r.status !== "intro") || r.players.length >= MAX_PLAYERS)
      fail("Pokój pełny lub zawody trwają.");
    const name = clean(b.name, 24);
    if (!name) fail("Podaj nick.");
    if (r.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) fail("Nick jest zajęty.");
    const count = (team) => r.players.filter((p) => p.team === team).length;
    const player = {
      id: newKey().slice(0, 16),
      secret: newKey(),
      name,
      country: COUNTRIES.has(b.country) ? b.country : "",
      sponsor: typeof b.sponsor === "string" ? clean(b.sponsor, 20) : "",
      celebration: CELEBRATIONS.has(b.celebration) ? b.celebration : "none",
      musicKit:
        assets.kits.some((k) => k.id === b.musicKit) && !r.players.some((p) => p.musicKit === b.musicKit)
          ? b.musicKit
          : "",
      rewards: [],
      ready: r.status === "intro" || r.players.length === 0,
      outfit: outfit(b.outfit),
      team: count("A") <= count("B") ? "A" : "B",
      cup: 0,
      left: false,
      seenAt: now(),
    };
    r.players.push(player);
    return player;
  }

  function resetPredictions(r) {
    r.predPoints = {};
    r.predCarry = 0;
    r.predLast = null;
  }

  function createRoom(b, owner) {
    if (rooms.size >= MAX_ROOMS) fail("Za dużo pokojów. Spróbuj później.");
    if (owner && [...rooms.values()].filter((r) => r.owner === owner).length >= MAX_ROOMS_PER_OWNER)
      fail("Masz już za dużo otwartych pokojów.");
    let code;
    do {
      code = randomBytes(3).toString("hex").toUpperCase();
    } while (rooms.has(code));
    const r = {
      code,
      owner,
      rev: 0,
      mode: "solo",
      teamSize: 0,
      teamCup: {},
      audioEvents: [],
      recent: [],
      assets,
      host: "",
      players: [],
      kicked: [],
      status: "lobby",
      hills: [physics.hills[0].id],
      event: 0,
      round: 1,
      serial: 0,
      scores: {},
      order: [],
      pos: 0,
      turn: null,
      last: null,
      replay: null,
      chat: [],
      chatSeq: 0,
      touched: now(),
    };
    resetPredictions(r);
    const player = addPlayer(r, b);
    r.host = player.id;
    rooms.set(code, r);
    return { session: { code, token: player.secret }, state: view(r, player) };
  }

  function enter(code, token) {
    const r = rooms.get(
      String(code ?? "")
        .trim()
        .toUpperCase(),
    );
    if (!r) fail("Nie znaleziono pokoju.");
    if (token && r.kicked.includes(token)) fail("Gospodarz usunął Cię z pokoju.");
    const p = token ? r.players.find((x) => x.secret === token) : undefined;
    if (!p) fail("Sesja wygasła.");
    r.touched = p.seenAt = now();
    expire(r);
    return { r, p };
  }

  function sweep() {
    for (const r of [...rooms.values()]) {
      if (now() - r.touched > ROOM_IDLE_MS) dropRoom(r);
      else expire(r);
    }
  }

  function takeFrames(r, p, b) {
    const t = r.turn;
    if (b.frames === undefined || r.status !== "running" || r.order[r.pos] !== p.id) return;
    if (t?.serial !== b.serial || !t.started) return;
    if (
      !validFrames(b.frames) ||
      b.frames.length > MAX_FRAMES_PER_SYNC ||
      !Number.isInteger(b.offset) ||
      b.offset < 0 ||
      b.offset > t.inputs.length ||
      b.offset + b.frames.length > MAX_FRAMES
    )
      fail("Błędna sekwencja inputów.");
    const overlap = Math.min(t.inputs.length - b.offset, b.frames.length);
    for (let i = 0; i < overlap; i++) if (!sameFrame(t.inputs[b.offset + i], b.frames[i])) fail("Niespójne inputy.");
    const fresh = cleanFrames(b.frames.slice(overlap));
    if (!fresh.length) return;
    t.inputs.push(...fresh);
    observe(r, fresh);
    changed(r);
  }

  /** Follows the jump as it arrives: locks predictions at takeoff and cues the commentator. */
  function observe(r, fresh) {
    const t = r.turn;
    try {
      const observed = t.observe?.(fresh);
      if (!observed) {
        t.predLocked = true;
        return;
      }
      if (observed.tookOff || observed.result) t.predLocked = true;
      for (const event of observed.events) {
        const chanceOf = event === "long_flight" ? 0.75 : event === "strong_flight" ? 0.35 : 0.53;
        liveEvent(r, [event], chanceOf, event);
      }
      if (observed.result) {
        const id = r.order[r.pos];
        const before = standings(r);
        const after = before
          .map((row) => {
            if (row.id !== id) return row;
            const jumps = row.jumps.slice();
            jumps[r.round - 1] = observed.result;
            return { ...row, jumps, total: round1(jumps.reduce((sum, j) => sum + (j?.points ?? 0), 0)) };
          })
          .sort((a, b) => b.total - a.total);
        outcome(r, observed.result, before, after, hillOf(r)?.k ?? 100);
      }
    } catch {
      // The observer is isolated; predictions fail closed.
      t.predLocked = true;
    }
  }

  const hostOnly = (r, p) => {
    if (r.host !== p.id) fail("Tylko gospodarz.");
  };
  const lobbyOnly = (r) => {
    if (r.status !== "lobby") fail("To można zmienić tylko w lobby.");
  };

  const actions = {
    predict(r, p, b) {
      const t = r.turn;
      if (r.players.length < 2 || r.status !== "running" || !t || t.serial !== b.serial) fail("Typowanie zamknięte.");
      if (t.predLocked || r.order[r.pos] === p.id) fail("Typowanie zamknięte.");
      if (!t.predOptions.includes(b.pick)) fail("Nieprawidłowy typ.");
      t.predEntries[p.id] = b.pick;
      changed(r);
    },
    "skip-replay"(r, p, b) {
      if (r.status !== "replay" || b.serial !== r.last.serial) return;
      r.replay.votes.add(p.id);
      if (everyoneVoted(r)) nextTurn(r);
      changed(r);
    },
    chat(r, p, b) {
      if (r.status !== "replay" && (r.status !== "running" || r.order[r.pos] === p.id))
        fail("Czat jest dostępny dla widzów.");
      const text = String(b.text ?? "")
        .replace(/[\x00-\x1f\x7f]/g, " ")
        .trim()
        .slice(0, 160);
      if (!text) fail("Pusta wiadomość.");
      if (now() - (p.lastChat ?? -Infinity) < 700) fail("Wysyłasz za szybko.");
      p.lastChat = now();
      r.chat.push({ id: ++r.chatSeq, name: p.name, text });
      if (r.chat.length > 40) r.chat.splice(0, r.chat.length - 40);
      changed(r);
    },
    "music-kit"(r, p, b) {
      lobbyOnly(r);
      const id = String(b.id ?? "");
      if (id && !assets.kits.some((k) => k.id === id)) fail("Nieznany Music Kit.");
      if (id && r.players.some((x) => x !== p && x.musicKit === id)) fail("Ten Music Kit jest już zajęty.");
      p.musicKit = id;
      changed(r);
    },
    ready(r, p, b) {
      lobbyOnly(r);
      p.ready = Boolean(b.ready);
      changed(r);
    },
    team(r, p, b) {
      lobbyOnly(r);
      if (!TEAMS.includes(b.team)) fail("Nieznana drużyna.");
      p.team = b.team;
      changed(r);
    },
    config(r, p, b) {
      hostOnly(r, p);
      lobbyOnly(r);
      if (b.mode !== undefined) {
        if (b.mode !== "solo" && b.mode !== "teams") fail("Nieznany tryb.");
        r.mode = b.mode;
      }
      if (b.hills !== undefined) {
        const ids = b.hills;
        if (!Array.isArray(ids) || !ids.length || ids.length > MAX_HILLS || new Set(ids).size !== ids.length)
          fail("Wybierz skocznie.");
        if (ids.some((id) => !physics.hills.some((h) => h.id === id))) fail("Wybierz skocznie.");
        r.hills = [...ids];
      }
      changed(r);
    },
    kick(r, p, b) {
      hostOnly(r, p);
      const target = byId(r, b.id);
      if (!target || target.left || target === p) fail("Nie można usunąć tego gracza.");
      r.kicked.push(target.secret);
      depart(r, target);
    },
    start(r, p) {
      hostOnly(r, p);
      lobbyOnly(r);
      if (r.players.some((x) => !x.ready)) fail("Wszyscy zawodnicy muszą być gotowi.");
      r.teamSize = 0;
      r.teamCup = {};
      if (r.mode === "teams") {
        r.teamSize = Math.min(...TEAMS.map((team) => r.players.filter((x) => x.team === team).length));
        if (!r.teamSize) fail("Obie drużyny muszą mieć zawodników.");
      }
      r.event = 0;
      resetPredictions(r);
      for (const x of r.players) x.cup = 0;
      if (assets.introMs > 0) {
        r.status = "intro";
        r.introAt = now() + INTRO_LEAD_MS;
        r.turn = null;
        r.last = null;
        r.replay = null;
        r.audioEvents = [];
      } else nextHill(r);
      changed(r);
    },
    next(r, p) {
      hostOnly(r, p);
      if (r.status !== "between") fail("Nie można jeszcze kontynuować.");
      r.event += 1;
      nextHill(r);
      changed(r);
    },
    rematch(r, p) {
      hostOnly(r, p);
      if (r.status !== "finished") fail("Puchar jeszcze trwa.");
      r.players = present(r);
      r.status = "lobby";
      for (const x of r.players) {
        x.ready = x.id === r.host;
        x.cup = 0;
      }
      r.scores = {};
      r.teamSize = 0;
      r.teamCup = {};
      r.last = null;
      r.replay = null;
      r.event = 0;
      r.round = 1;
      resetPredictions(r);
      changed(r);
    },
  };

  /** Actions only the jumper whose turn it is may take. */
  const turnActions = {
    begin(r) {
      const t = r.turn;
      if (t.started) {
        if (t.inputs.length === 0) return;
        fail("Próba już trwa. W razie rozłączenia poczekaj na upływ limitu.");
      }
      t.started = now();
      changed(r);
    },
    forfeit(r) {
      advance(r, disqualified());
      changed(r);
    },
    finish(r, _p, b) {
      const t = r.turn;
      if (!t.started || !validFrames(b.inputs) || !b.inputs.length || b.inputs.length < t.inputs.length)
        fail("Brak poprawnego zapisu skoku.");
      if ((b.inputs.length / 70) * 1000 > now() - t.started + 3000) fail("Zapis skoku jest zbyt szybki.");
      if (t.inputs.some((frame, i) => !sameFrame(frame, b.inputs[i]))) fail("Niespójny zapis skoku.");
      const inputs = cleanFrames(b.inputs);
      const result = physics.scoreInput(r.hills[r.event], t.seed, inputs);
      t.inputs = inputs;
      advance(r, result);
      changed(r);
    },
  };

  function api(action, b = {}, meta = {}) {
    sweep();
    if (action === "catalog") return { hills: physics.hills };
    if (action === "create") return createRoom(b, meta.owner);
    if (action === "join") {
      const r = rooms.get(
        String(b.code ?? "")
          .trim()
          .toUpperCase(),
      );
      if (!r) fail("Nie znaleziono pokoju.");
      r.touched = now();
      expire(r);
      const player = addPlayer(r, b);
      changed(r);
      return { session: { code: r.code, token: player.secret }, state: view(r, player) };
    }
    const { r, p } = enter(b.code, b.token);
    if (action === "leave") {
      depart(r, p);
      return { ok: true };
    }
    if (action === "replay") {
      if (!r.last || r.last.serial !== b.serial) fail("Powtórka nie jest już dostępna.");
      return { inputs: r.last.inputs, seed: r.last.seed, hill: r.last.hill };
    }
    if (action === "sync") {
      takeFrames(r, p, b);
      return view(r, p, b);
    }
    if (Object.hasOwn(actions, action)) {
      actions[action](r, p, b);
      // A kicked-out or last player may have closed the room.
      return action === "chat" ? { ok: true } : view(r, p, b);
    }
    if (action === "finish" && r.last?.serial === b.serial && r.last.player.id === p.id) return view(r, p, b);
    if (Object.hasOwn(turnActions, action)) {
      if (r.status !== "running" || r.order[r.pos] !== p.id || r.turn?.serial !== b.serial) fail("To nie twoja kolej.");
      turnActions[action](r, p, b);
      return view(r, p, b);
    }
    return fail("Nieznana operacja.");
  }

  api.sweep = sweep;

  /** Calls `listener` after every change of the room; returns the way to stop. */
  api.subscribe = (code, listener) => {
    const set = listeners.get(code) ?? new Set();
    set.add(listener);
    listeners.set(code, set);
    return () => set.delete(listener);
  };

  api.size = () => rooms.size;

  /** Plain data of all rooms, for keeping them across a restart. */
  api.snapshot = () => ({
    savedAt: now(),
    rooms: [...rooms.values()].map(({ assets: _assets, turn, replay, ...r }) => ({
      ...r,
      turn: turn ? { ...turn, observe: undefined } : null,
      replay: replay ? { ...replay, votes: [...replay.votes] } : null,
    })),
  });

  /** Brings kept rooms back; the time the server was down does not count against anyone. */
  api.restore = (saved) => {
    const pause = Math.max(0, now() - (saved?.savedAt ?? now()));
    const shift = (value) => (value ? value + pause : value);
    for (const data of saved?.rooms ?? []) {
      if (!data.hills?.every((id) => physics.hills.some((h) => h.id === id))) continue;
      const r = { ...data, assets };
      r.touched = shift(r.touched);
      r.introAt = shift(r.introAt);
      r.boardStarted = shift(r.boardStarted);
      r.betweenUntil = shift(r.betweenUntil);
      for (const p of r.players) p.seenAt = shift(p.seenAt);
      for (const event of r.audioEvents) event.at = shift(event.at);
      if (r.replay) r.replay = { started: shift(r.replay.started), votes: new Set(r.replay.votes) };
      if (r.turn) {
        r.turn.opened = shift(r.turn.opened);
        r.turn.started = shift(r.turn.started);
        createObserver(r, r.turn);
        if (r.turn.inputs.length) r.turn.observe?.(r.turn.inputs);
      }
      rooms.set(r.code, r);
    }
  };

  return api;
}
