// SPDX-License-Identifier: GPL-3.0-or-later
export const PROFILE_KEY = "telemark-pl-player-v1";
export const COUNTRIES = [
  ["", "Bez kraju"],
  ["POL", "Polska"],
  ["AUT", "Austria"],
  ["GER", "Niemcy"],
  ["NOR", "Norwegia"],
  ["SLO", "Słowenia"],
  ["FIN", "Finlandia"],
  ["JPN", "Japonia"],
  ["CZE", "Czechy"],
  ["SUI", "Szwajcaria"],
  ["USA", "USA"],
  ["SVK", "Słowacja"],
  ["CAN", "Kanada"],
  ["FRA", "Francja"],
  ["ITA", "Włochy"],
  ["UKR", "Ukraina"],
  ["GBR", "Wielka Brytania"],
] as const;
export const CELEBRATIONS = [
  ["none", "Bez celebracji"],
  ["confetti", "Konfetti"],
  ["fire", "Ogień"],
  ["ice", "Lodowy błysk"],
  ["champion", "Mistrzowski błysk"],
] as const;
export type Celebration = (typeof CELEBRATIONS)[number][0];
export type PlayerProfile = { name: string; country: string; sponsor: string; celebration: Celebration };
export const RANKS = [
  { name: "Debiutant", xp: 0 },
  { name: "Junior", xp: 300 },
  { name: "Skoczek", xp: 800 },
  { name: "Pucharowicz", xp: 1600 },
  { name: "Orzeł", xp: 3000 },
  { name: "Mistrz", xp: 5000 },
  { name: "Legenda", xp: 8500 },
  { name: "Małyszomania", xp: 13000 },
] as const;
export type Reward = { id: string; xp: number; win: boolean };
export type Progress = { xp: number; wins: number; contests: number; seen: string[] };
const PROGRESS_KEY = "telemark-pl-progress-v1";
export function emptyProgress(): Progress {
  return { xp: 0, wins: 0, contests: 0, seen: [] };
}
export function normalizeProgress(value: unknown): Progress {
  if (typeof value !== "object" || value === null) return emptyProgress();
  const number = (k: string) => {
    const v: unknown = Reflect.get(value, k);
    return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;
  };
  const seen: unknown = Reflect.get(value, "seen");
  return {
    xp: number("xp"),
    wins: number("wins"),
    contests: number("contests"),
    seen: Array.isArray(seen) ? seen.filter((v): v is string => typeof v === "string") : [],
  };
}
export function readProgress(): Progress {
  try {
    return normalizeProgress(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "null"));
  } catch {
    return emptyProgress();
  }
}
export function applyRewards(progress: Progress, rewards: readonly Reward[]): Progress {
  const seen = new Set(progress.seen);
  let xp = progress.xp,
    wins = progress.wins,
    contests = progress.contests;
  for (const reward of rewards) {
    if (
      typeof reward.id !== "string" ||
      seen.has(reward.id) ||
      typeof reward.win !== "boolean" ||
      reward.xp !== (reward.win ? 150 : 100)
    )
      continue;
    seen.add(reward.id);
    xp += reward.xp;
    wins += Number(reward.win);
    contests++;
  }
  return { xp, wins, contests, seen: [...seen] };
}
export function recordRewards(rewards: readonly Reward[]): void {
  try {
    const current = readProgress(),
      next = applyRewards(current, rewards);
    if (next.seen.length !== current.seen.length) localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}
export function rankFor(xp: number) {
  let index = 0;
  for (let i = 0; i < RANKS.length; i++) if (xp >= RANKS[i]!.xp) index = i;
  return { rank: RANKS[index]!, next: RANKS[index + 1] };
}
export function normalizeProfile(value: unknown): PlayerProfile {
  const raw = typeof value === "object" && value !== null ? value : {};
  const name = Reflect.get(raw, "name"),
    country = Reflect.get(raw, "country"),
    sponsor = Reflect.get(raw, "sponsor"),
    celebration = Reflect.get(raw, "celebration");
  return {
    name: typeof name === "string" ? name.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 24) : "",
    country: typeof country === "string" && COUNTRIES.some(([id]) => id === country) ? country : "",
    sponsor: typeof sponsor === "string" ? sponsor.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 20) : "",
    celebration: CELEBRATIONS.find(([id]) => id === celebration)?.[0] ?? "none",
  };
}
export function readProfile(): PlayerProfile {
  try {
    return normalizeProfile(JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null"));
  } catch {
    return normalizeProfile(null);
  }
}
export function saveProfile(value: Partial<PlayerProfile>): boolean {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(normalizeProfile({ ...readProfile(), ...value })));
    return true;
  } catch {
    return false;
  }
}
