// SPDX-License-Identifier: GPL-3.0-or-later
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../media/", import.meta.url));
export function readAudioCatalog(base = root) {
  const load = (folder) => {
    try {
      const dir = path.join(base, folder),
        m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
      return (Array.isArray(m.clips) ? m.clips : [])
        .filter(
          (c) =>
            c &&
            typeof c.id === "string" &&
            typeof c.file === "string" &&
            /^[a-zA-Z0-9_-]+\.mp3$/.test(c.file) &&
            fs.existsSync(path.join(dir, c.file)) &&
            fs.statSync(path.join(dir, c.file)).size === c.bytes,
        )
        .map((c) => ({ ...c, folder }));
    } catch {
      return [];
    }
  };
  let introMs = 0;
  try {
    const m = JSON.parse(fs.readFileSync(path.join(base, "intro", "manifest.json"), "utf8"));
    if (m.duration === 26100 && fs.statSync(path.join(base, "intro", "intro.mp4")).size === m.bytes)
      introMs = m.duration;
  } catch {}
  return { introMs, commentary: [...load("commentary-v2"), ...load("commentary-v3")], kits: load("music-kits") };
}
export function hash(s) {
  let n = 2166136261;
  for (let i = 0; i < s.length; i++) n = Math.imul(n ^ s.charCodeAt(i), 16777619);
  n ^= n >>> 16;
  n = Math.imul(n, 0x85ebca6b);
  n ^= n >>> 13;
  n = Math.imul(n, 0xc2b2ae35);
  return (n ^ (n >>> 16)) >>> 0;
}
export function chance(key, p) {
  return hash(key) / 4294967296 < p;
}
const clipKey = (c) => (c.folder ?? "commentary-v2") + "/" + c.file;
const lastTen = 10;
/** Selection stays contextual; a weighted tone is internal, never a user-selectable mode. */
export function selectClip(clips, events, key, recent = [], humorChance = 0.3, accept = () => true) {
  const pool = clips.filter((c) => events.includes(c.event) && accept(c) && clipKey(c) !== recent.at(-1));
  if (!pool.length) return null;
  const fresh = pool.filter((c) => !recent.includes(clipKey(c)));
  // Prefer an unheard variant across both packs. If exhausted, use the least recently heard.
  let choices = fresh.length
    ? fresh
    : pool.filter((c) => recent.indexOf(clipKey(c)) === Math.min(...pool.map((x) => recent.indexOf(clipKey(x)))));
  const humorous = choices.filter((c) => c.group === "humor"),
    neutral = choices.filter((c) => c.group !== "humor");
  const preferred = chance(key + "|tone", humorChance) ? humorous : neutral;
  if (preferred.length) choices = preferred;
  const sorted = choices.slice().sort((a, b) => clipKey(a).localeCompare(clipKey(b)));
  return sorted[hash(key + "|variant") % sorted.length];
}
export function liveEvent(r, events, p, kind) {
  const t = r.turn,
    key = r.code + "|" + r.serial + "|" + kind;
  if (!t || t.spokenLive || t.resultAnnounced || !chance(key, p)) return;
  const humor =
    kind === "gate"
      ? 0.12
      : kind === "long_flight"
        ? 0.65
        : kind === "unstable_flight" || kind === "late_takeoff" || kind === "bad_takeoff"
          ? 0.62
          : kind === "good_takeoff"
            ? 0.32
            : 0.25;
  const clip = selectClip(r.assets.commentary, events, key, r.recent, humor, (c) => c.id !== "v3_29" || r.round === 2);
  if (!clip) return;
  t.spokenLive = true;
  publish(r, clip, "live");
}
function publish(r, clip, phase) {
  r.audioEvents.push({
    id: r.serial + ":" + phase,
    serial: r.serial,
    phase,
    file: clip.file,
    folder: clip.folder ?? "commentary-v2",
    at: Date.now(),
  });
  if (r.audioEvents.length > 12) r.audioEvents.shift();
  r.recent.push(clipKey(clip));
  if (r.recent.length > lastTen) r.recent.shift();
}
export function outcome(r, result, before, after, k) {
  if (!r.turn || r.turn.resultAnnounced || result.dq || (!result.fell && result.distanceM <= 0)) return;
  const id = r.order[r.pos],
    last = r.round === 2 && r.pos === r.order.length - 1,
    eligible = after.filter((row) => row.jumps.length === 2 && row.jumps.every((j) => j && !j.dq && j.distanceM > 0));
  const winner = last && eligible.length >= 2 && eligible[0].total > eligible[1].total;
  const rival = before.filter((x) => x.id !== id && x.jumps.some((j) => j && !j.dq && j.distanceM > 0));
  const newLeader =
    rival.length > 0 &&
    after[0].id === id &&
    after[0].total > (after[1]?.total ?? 0) &&
    before.find((x) => x.id === id).total <= Math.max(...rival.map((x) => x.total));
  const comparable = after.filter(
    (x) => x.jumps[r.round - 1] && !x.jumps[r.round - 1].dq && x.jumps[r.round - 1].distanceM > 0,
  );
  const margin = comparable.length >= 2 ? comparable[0].total - comparable[1].total : 0;
  const dominant = comparable[0]?.id === id && margin >= Math.max(25, Math.abs(comparable[1]?.total ?? 0) * 0.15);
  const dominantWinner =
    winner && eligible[0].total - eligible[1].total >= Math.max(25, Math.abs(eligible[1].total) * 0.15);
  const ratio = result.distanceM / Math.max(1, k),
    seed = r.code + "|" + r.serial + "|result";
  let clip = null;
  const pick = (events, tone, accept) => selectClip(r.assets.commentary, events, seed, r.recent, tone, accept);
  if (winner) clip = pick(["winner"], 0.45, (c) => c.id !== "v3_27" || dominantWinner);
  if (!clip && result.fell) clip = pick(["fall"], ratio < 0.65 ? 0.78 : 0.58);
  if (!clip && newLeader && !result.fell)
    clip = pick(dominant ? ["new_leader", "dominant_lead"] : ["new_leader"], dominant ? 0.65 : 0.35);
  if (!clip && !result.fell && ratio < 0.55 && chance(seed + "|verybad", 0.85))
    clip = pick(["very_short_result", "very_bad_result", "bad_result", "short_result"], 0.85);
  if (!clip && !result.fell && ratio >= 0.55 && ratio < 0.78 && chance(seed + "|bad", 0.62))
    clip = pick(["short_result", "bad_result"], 0.62);
  if (!clip && !result.fell && ratio >= 1.12 && chance(seed + "|great", 0.74))
    clip = pick(["great_result", "good_result"], ratio >= 1.25 ? 0.8 : 0.48);
  if (!clip && !result.fell && result.savedLanding && chance(seed + "|saved", 0.45))
    clip = pick(["saved_landing"], 0.55);
  if (!clip && !result.fell && ratio >= 0.78 && chance(seed + "|normal", 0.22)) {
    const events = [];
    if (result.landing === "telemark") events.push("telemark");
    else if (result.landing === "parallel") events.push("parallel_landing");
    if (ratio >= 1) events.push("good_result");
    if (!newLeader && rival.length && after[0].id !== id && ratio >= 0.88) events.push("not_leader");
    clip = pick(events, 0.22);
  }
  if (clip) {
    r.turn.resultAnnounced = true;
    publish(r, clip, "result");
  }
}
