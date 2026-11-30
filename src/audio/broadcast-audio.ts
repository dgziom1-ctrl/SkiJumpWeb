// SPDX-License-Identifier: GPL-3.0-or-later
export type Kit = { id: string; name: string; file: string; bytes: number; duration: number };
export type AudioEvent = {
  id: string;
  serial: number;
  phase: "live" | "result";
  file: string;
  folder?: "commentary-v2" | "commentary-v3";
  age: number;
};
type RoomAudio = {
  prediction?: { last: { serial: number; winners: string[]; outcome: string } | null } | null;
  boardElapsed?: number;
  players?: { musicKit?: string }[];
  kits?: Kit[];
  code: string;
  serial: number;
  status: string;
  audioEvents?: AudioEvent[];
  replay: { serial: number; elapsed: number; duration: number; music?: string } | null;
};
type Channel = "commentary" | "music" | "sfx";
export type Options = { commentary: number; music: number; sfx: number };
const pref = "telemark-broadcast-audio-v1",
  kitPref = "telemark-music-kit-v1";
export function readAudioOptions(): Options {
  try {
    const x = JSON.parse(localStorage.getItem(pref) ?? "{}");
    const volume = (v: unknown, d: number) =>
      typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d;
    return {
      commentary: volume(x.commentary, 0.8),
      music: volume(x.music, 0.65),
      sfx: volume(x.sfx, x.sfx === false ? 0 : 1),
    };
  } catch {
    return { commentary: 0.8, music: 0.65, sfx: 1 };
  }
}
export function kitPreference(): string {
  try {
    return localStorage.getItem(kitPref) ?? "";
  } catch {
    return "";
  }
}
export function saveKit(id: string) {
  try {
    localStorage.setItem(kitPref, id);
  } catch {
    /* ignore */
  }
}
const filename = (f: string) => /^[a-zA-Z0-9_-]+\.mp3$/.test(f);
export function commentaryUrl(e: Pick<AudioEvent, "folder" | "file">) {
  const folder = e.folder ?? "commentary-v2";
  return (folder === "commentary-v2" || folder === "commentary-v3") && filename(e.file)
    ? "/" + folder + "/" + e.file
    : null;
}
class BroadcastAudio {
  options = readAudioOptions();
  context: AudioContext | null = null;
  gains: Partial<Record<Channel, GainNode>> = {};
  source: AudioBufferSourceNode | null = null;
  sourceChannel: Channel | null = null;
  seen = new Set<string>();
  timer: ReturnType<typeof setTimeout> | null = null;
  scope = "";
  room = "";
  generation = 0;
  loaded = false;
  cache = new Map<string, Promise<AudioBuffer | null>>();
  raw = new Map<string, Promise<ArrayBuffer | null>>();
  kits: Kit[] = [];
  files = new Set<string>();
  prepared: Promise<void> | null = null;
  prepare() {
    if (this.prepared) return this.prepared;
    this.prepared = (async () => {
      const read = async (folder: string) => {
        try {
          const r = await fetch("/" + folder + "/manifest.json", { cache: "no-store" });
          if (!r.ok) return [];
          const m = await r.json();
          return Array.isArray(m.clips) ? m.clips : [];
        } catch {
          return [];
        }
      };
      const [v2, v3, kits] = await Promise.all([read("commentary-v2"), read("commentary-v3"), read("music-kits")]);
      for (const [folder, clips] of [
        ["commentary-v2", v2],
        ["commentary-v3", v3],
      ] as const)
        for (const c of clips)
          if (c && typeof c.file === "string" && filename(c.file)) this.files.add("/" + folder + "/" + c.file);
      this.kits = kits.filter(
        (k: Kit) =>
          k && typeof k.id === "string" && typeof k.name === "string" && typeof k.file === "string" && filename(k.file),
      );
      for (const url of this.files) void this.fetchRaw(url);
    })();
    return this.prepared;
  }
  fetchRaw(url: string) {
    let p = this.raw.get(url);
    if (!p) {
      p = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null);
      this.raw.set(url, p);
    }
    return p;
  }
  unlock() {
    try {
      if (!this.context) {
        this.context = new AudioContext();
        for (const k of ["commentary", "music", "sfx"] as const) {
          const g = this.context.createGain();
          g.gain.value = this.options[k];
          g.connect(this.context.destination);
          this.gains[k] = g;
        }
      }
      void this.context
        .resume()
        .then(() => {
          for (const url of this.files) void this.decoded(url);
        })
        .catch(() => undefined);
    } catch {
      /* browser does not support audio */
    }
  }
  listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.options;
  configure(change: Partial<Options>) {
    this.options = { ...this.options, ...change };
    try {
      localStorage.setItem(pref, JSON.stringify(this.options));
    } catch {
      /* ignore */
    }
    for (const k of ["commentary", "music", "sfx"] as const) {
      const g = this.gains[k];
      if (g) g.gain.value = this.options[k];
    }
    for (const listener of this.listeners) listener();
  }
  fanfare: OscillatorNode[] = [];
  stop() {
    for (const o of this.fanfare) {
      try {
        o.stop();
        o.disconnect();
      } catch {}
    }
    this.fanfare = [];
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.generation++;
    const s = this.source;
    this.source = null;
    this.sourceChannel = null;
    if (s)
      try {
        s.stop();
        s.disconnect();
      } catch {
        /* already ended */
      }
  }
  reset() {
    this.stop();
    this.room = "";
    this.scope = "";
    this.seen.clear();
    this.loaded = false;
  }
  decoded(url: string) {
    const ctx = this.context;
    if (!ctx) return Promise.resolve(null);
    let p = this.cache.get(url);
    if (!p) {
      p = this.fetchRaw(url)
        .then((raw) => (raw ? ctx.decodeAudioData(raw.slice(0)) : null))
        .catch(() => null);
      this.cache.set(url, p);
    }
    return p;
  }
  async play(
    channel: "commentary" | "music",
    url: string,
    offset: number,
    limit: number,
    strict: boolean,
  ): Promise<number> {
    const ctx = this.context,
      g = this.gains[channel];
    if (!ctx || ctx.state !== "running" || !g || !this.options[channel] || document.hidden || limit <= 0) return 0;
    const epoch = this.generation,
      started = performance.now();
    const buffer = await this.decoded(url);
    if (
      !buffer ||
      this.generation !== epoch ||
      ctx.state !== "running" ||
      document.hidden ||
      this.source ||
      this.fanfare.length ||
      !this.options[channel]
    )
      return 0;
    const delay = (performance.now() - started) / 1000,
      remain = limit - delay,
      at = offset + (channel === "music" ? delay : 0);
    if (remain <= 0 || at >= buffer.duration || (strict && buffer.duration - at > remain)) return 0;
    try {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(g);
      this.source = node;
      this.sourceChannel = channel;
      node.onended = () => {
        if (this.source === node) {
          this.source = null;
          this.sourceChannel = null;
        }
        try {
          node.disconnect();
        } catch {
          /* ignore */
        }
      };
      const duration = Math.min(remain, buffer.duration - at);
      node.start(0, at, duration);
      return duration;
    } catch {
      return 0;
    }
  }
  async replaySound(replay: NonNullable<RoomAudio["replay"]>, event?: AudioEvent, paid = false) {
    const epoch = this.generation,
      start = performance.now();
    const kit = this.kits.find((k) => k.id === replay.music);
    const remaining = () => Math.max(0, (replay.duration - replay.elapsed - (performance.now() - start)) / 1000);
    // A result reaction is never replay commentary. Music has absolute priority when enabled.
    if (kit && this.options.music) {
      void this.play("music", "/music-kits/" + kit.file, replay.elapsed / 1000, remaining(), false);
      return;
    }
    const url = event && commentaryUrl(event);
    if (url && this.files.has(url) && epoch === this.generation) {
      const played = await this.play("commentary", url, 0, remaining(), true);
      if (played || epoch !== this.generation) return;
    }
    if (paid && remaining() > 0.5) this.predictionChime();
  }
  predictionChime() {
    const ctx = this.context,
      g = this.gains.sfx;
    if (
      !ctx ||
      ctx.state !== "running" ||
      !g ||
      !this.options.sfx ||
      this.source ||
      this.fanfare.length ||
      document.hidden
    )
      return;
    for (const [i, hz] of [880, 1174.66, 1567.98].entries()) {
      const o = ctx.createOscillator(),
        v = ctx.createGain(),
        t = ctx.currentTime + i * 0.09;
      o.type = "sine";
      o.frequency.value = hz;
      v.gain.setValueAtTime(0.035, t);
      v.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      o.connect(v);
      v.connect(g);
      this.fanfare.push(o);
      o.onended = () => {
        try {
          o.disconnect();
          v.disconnect();
        } catch {}
        this.fanfare = this.fanfare.filter((x) => x !== o);
      };
      o.start(t);
      o.stop(t + 0.16);
    }
  }
  playFanfare() {
    const ctx = this.context,
      g = this.gains.sfx;
    if (!ctx || ctx.state !== "running" || !g || !this.options.sfx || document.hidden) return;
    const start = ctx.currentTime + 0.015;
    const notes = [
      [523.25, 0, 0.18],
      [659.25, 0.16, 0.18],
      [783.99, 0.32, 0.2],
      [1046.5, 0.51, 0.52],
      [783.99, 0.51, 0.52],
      [523.25, 0.51, 0.52],
    ];
    for (const [hz, at, length] of notes) {
      if (hz === undefined || at === undefined || length === undefined) continue;
      const o = ctx.createOscillator(),
        v = ctx.createGain(),
        t = start + at;
      o.type = "triangle";
      o.frequency.value = hz;
      v.gain.setValueAtTime(0, t);
      v.gain.linearRampToValueAtTime(0.055, t + 0.025);
      v.gain.exponentialRampToValueAtTime(0.001, t + length);
      o.connect(v);
      v.connect(g);
      this.fanfare.push(o);
      o.onended = () => {
        try {
          o.disconnect();
          v.disconnect();
        } catch {}
        this.fanfare = this.fanfare.filter((x) => x !== o);
      };
      o.start(t);
      o.stop(t + length + 0.02);
    }
  }
  async testVoice() {
    this.stop();
    this.unlock();
    await this.prepare();
    const file = this.files.has("/commentary-v2/gate_01.mp3") ? "/commentary-v2/gate_01.mp3" : [...this.files][0];
    if (!file) return false;
    const ctx = this.context;
    if (ctx) await ctx.resume().catch(() => undefined);
    return (await this.play("commentary", file, 0, 5, true)) > 0;
  }
  update(s: RoomAudio) {
    if (s.kits?.length) this.kits = s.kits;
    if (s.status === "lobby")
      for (const p of s.players ?? []) {
        const kit = this.kits.find((k) => k.id === p.musicKit);
        if (kit) void this.fetchRaw("/music-kits/" + kit.file);
      }
    const scope = s.code + ":" + s.status + ":" + s.serial;
    const initial = this.room !== s.code;
    if (initial) {
      this.reset();
      this.room = s.code;
      this.loaded = true;
    }
    const changed = this.scope !== scope;
    if (changed) {
      this.stop();
      this.scope = scope;
    }
    const events = s.audioEvents ?? [];
    if (s.status === "intro") {
      for (const e of events) this.seen.add(e.id);
      return;
    }
    if (initial) {
      for (const e of events) this.seen.add(e.id);
      return;
    }
    if (changed && (s.status === "between" || s.status === "finished") && (s.boardElapsed ?? 0) < 1500)
      this.playFanfare();
    const replay = s.status === "replay" ? s.replay : null;
    let reaction: AudioEvent | undefined;
    for (const e of events) {
      if (this.seen.has(e.id)) continue;
      this.seen.add(e.id);
      const url = commentaryUrl(e);
      if (e.age > 2500 || e.serial !== s.serial || !url || !this.files.has(url)) continue;
      if (replay) {
        if (e.phase === "result") reaction = e;
        continue;
      }
      if (s.status === "running") {
        if (e.phase === "result") {
          this.stop();
          void this.play("commentary", url, 0, 4, true);
        } else if (e.phase === "live" && !this.source) void this.play("commentary", url, 0, 4, true);
      }
    }
    if (replay && changed)
      void this.replaySound(
        replay,
        reaction,
        s.prediction?.last?.serial === s.serial && s.prediction.last.outcome === "paid",
      );
    if (this.seen.size > 200) {
      const keep = [...this.seen].slice(-50);
      this.seen = new Set(keep);
    }
  }
}
export const broadcastAudio = new BroadcastAudio();
if (typeof window !== "undefined") {
  void broadcastAudio.prepare();
  const unlock = () => broadcastAudio.unlock();
  for (const event of ["pointerdown", "pointerup", "keydown", "touchend"] as const)
    window.addEventListener(event, unlock, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) broadcastAudio.stop();
  });
}
