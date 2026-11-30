import type { FeedbackEvent } from "../game/haptics";
import type { Layer, Mix, SoundEvent } from "./sound-mix";

/**
 * Game sounds made in the browser (Web Audio): filtered noise for skis, air and wind, short synthesised cues
 * for the jump's moments. No recordings, so nothing to license. The engine only plays what it is told.
 */
type SoundCue = FeedbackEvent | SoundEvent | "noteCounted" | "noteDropped" | "record";

/** The parts of the Web Audio API the engine uses (a real AudioContext fits; tests pass a stand-in). */
export interface ParamLike {
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
  exponentialRampToValueAtTime(value: number, time: number): unknown;
  setTargetAtTime(value: number, time: number, timeConstant: number): unknown;
}
export interface NodeLike {
  /** To another node, or to a parameter that the signal then moves (the flutter of the ground layers). */
  connect(destination: NodeLike | ParamLike): unknown;
}
export interface GainLike extends NodeLike {
  gain: ParamLike;
}
export interface FilterLike extends NodeLike {
  type: BiquadFilterType;
  frequency: ParamLike;
  Q: ParamLike;
}
export interface BufferLike {
  getChannelData(channel: number): Float32Array;
}
export interface SourceLike extends NodeLike {
  buffer: BufferLike | null;
  loop: boolean;
  start(when?: number, offset?: number, duration?: number): void;
}
export interface OscillatorLike extends NodeLike {
  type: OscillatorType;
  frequency: ParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}
export interface ContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly state: string;
  readonly destination: NodeLike;
  createGain(): GainLike;
  createBiquadFilter(): FilterLike;
  createBufferSource(): SourceLike;
  createOscillator(): OscillatorLike;
  createBuffer(channels: number, length: number, sampleRate: number): BufferLike;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  close(): Promise<void>;
}

export interface SoundEngine {
  /**
   * Creates the audio context and the continuous layers, silent until `unlock`. Call it when the screen opens,
   * outside the jump: creating a context blocks the page for up to a quarter of a second on some machines,
   * which inside the first gesture stalls the first frames of the jump.
   */
  prepare(): void;
  /** Call from a user gesture: browsers only start audio after one. */
  unlock(): void;
  setEnabled(on: boolean): void;
  setVolume?(volume: number): void;
  /**
   * Stops the context while the page is hidden (another app, a locked screen), so nothing plays in the background
   * and the phone does not count the game as playing; back in view it goes on if a gesture had started it.
   */
  setHidden(hidden: boolean): void;
  update(mix: Mix): void;
  play(cue: SoundCue): void;
  dispose(): void;
}

const NOISE_SECONDS = 2;
/** How quickly continuous layers follow the game (seconds to about two thirds of the way). */
const FOLLOW_S = 0.06;
const SILENT = 0.0001;

function defaultContext(): ContextLike | null {
  if (typeof AudioContext === "undefined") return null;
  playThroughSilentSwitch();
  try {
    return new AudioContext();
  } catch {
    return null;
  }
}

/**
 * iOS mutes web audio with the ring/silent switch unless the page asks for media playback (Audio Session API,
 * Safari 17+). The game has its own sound switch, so the phone's ringer setting does not silence it.
 */
function playThroughSilentSwitch(): void {
  const session: unknown = typeof navigator === "undefined" ? undefined : Reflect.get(navigator, "audioSession");
  if (typeof session !== "object" || session === null) return;
  try {
    Reflect.set(session, "type", "playback");
  } catch {
    // Not settable here: the ringer switch keeps its usual effect.
  }
}

/** White noise from a fixed linear congruential generator (the same hiss every time). */
function fillNoise(buffer: BufferLike, length: number): void {
  const data = buffer.getChannelData(0);
  let s = 0x2545f491;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i] = s / 0x80000000 - 1;
  }
}

/** How far each sample of the deep noise moves towards a new random value. */
const DEEP_NOISE_STEP = 0.1;
const DEEP_NOISE_PEAK = 0.9;

/**
 * Deep noise for the rumble: white noise run through a leaky sum, so most of its energy sits low and it sounds
 * like a rumble where white noise sounds like radio static. The ends are joined so the loop does not click.
 */
function fillDeepNoise(buffer: BufferLike, length: number): void {
  const data = buffer.getChannelData(0);
  let s = 0x7f4a7c15;
  let level = 0;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    level = (level + DEEP_NOISE_STEP * (s / 0x80000000 - 1)) / (1 + DEEP_NOISE_STEP);
    data[i] = level;
  }
  const drift = length > 1 ? ((data[length - 1] ?? 0) - (data[0] ?? 0)) / (length - 1) : 0;
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const v = (data[i] ?? 0) - drift * i;
    data[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  if (peak === 0) return;
  for (let i = 0; i < length; i++) data[i] = ((data[i] ?? 0) / peak) * DEEP_NOISE_PEAK;
}

/** A short envelope: up to `peak` in `attack`, then down to silence over `decay`. */
function envelope(param: ParamLike, t: number, peak: number, attack: number, decay: number): void {
  param.setValueAtTime(SILENT, t);
  param.linearRampToValueAtTime(peak, t + attack);
  param.exponentialRampToValueAtTime(SILENT, t + attack + decay);
}

interface ContinuousLayer {
  filter: FilterLike;
  gain: GainLike;
}

/** The shared gain of the ground layers and the slow wave that pulses it. */
interface FlutterNodes {
  bus: GainLike;
  wave: OscillatorLike;
  depth: GainLike;
}

const LAYER_KEYS = ["rumble", "skis", "air", "wind"] as const;

/** The nodes the engine builds once per context: the master gain, the noise, the continuous layers. */
interface SoundGraph {
  master: GainLike;
  noise: BufferLike;
  layers: Record<(typeof LAYER_KEYS)[number], ContinuousLayer>;
  flutter: FlutterNodes;
}

/** Builds the nodes of the continuous sound on a context; the layers start silent and loop from then on. */
function buildGraph(c: ContextLike, enabled: boolean): SoundGraph {
  const master = c.createGain();
  master.gain.setValueAtTime(enabled ? 1 : 0, c.currentTime);
  master.connect(c.destination);
  const length = Math.round(c.sampleRate * NOISE_SECONDS);
  const noise = c.createBuffer(1, length, c.sampleRate);
  fillNoise(noise, length);
  const deepNoise = c.createBuffer(1, length, c.sampleRate);
  fillDeepNoise(deepNoise, length);
  // The ground layers share one gain; a slow wave added to it makes the track chatter.
  const bus = c.createGain();
  bus.gain.setValueAtTime(1, c.currentTime);
  bus.connect(master);
  const wave = c.createOscillator();
  wave.type = "sine";
  wave.frequency.setValueAtTime(1, c.currentTime);
  const depth = c.createGain();
  depth.gain.setValueAtTime(0, c.currentTime);
  wave.connect(depth);
  depth.connect(bus.gain);
  wave.start();
  const layer = (buffer: BufferLike, type: BiquadFilterType, out: NodeLike): ContinuousLayer => {
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = type;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0, c.currentTime);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    source.start();
    return { filter, gain };
  };
  return {
    master,
    noise,
    layers: {
      rumble: layer(deepNoise, "lowpass", bus),
      skis: layer(noise, "bandpass", bus),
      air: layer(noise, "bandpass", master),
      wind: layer(noise, "lowpass", master),
    },
    flutter: { bus, wave, depth },
  };
}

/** The two voices the cues are made of, at time `t` on the graph's master gain. */
interface Voices {
  /** A short piece of noise through a filter that may sweep from one frequency to another. */
  burst: (t: number, type: BiquadFilterType, fromHz: number, toHz: number, peak: number, seconds: number) => void;
  /** A short tone that may glide from one frequency to another. */
  tone: (t: number, type: OscillatorType, fromHz: number, toHz: number, peak: number, seconds: number) => void;
}

function voicesOf(c: ContextLike, graph: SoundGraph): Voices {
  return {
    burst(t, type, fromHz, toHz, peak, seconds) {
      const source = c.createBufferSource();
      source.buffer = graph.noise;
      const filter = c.createBiquadFilter();
      filter.type = type;
      filter.frequency.setValueAtTime(fromHz, t);
      if (toHz !== fromHz) filter.frequency.exponentialRampToValueAtTime(toHz, t + seconds);
      const gain = c.createGain();
      envelope(gain.gain, t, peak, 0.005, seconds);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(graph.master);
      source.start(t, (t * 0.37) % (NOISE_SECONDS - 1), seconds + 0.05);
    },
    tone(t, type, fromHz, toHz, peak, seconds) {
      const osc = c.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(fromHz, t);
      if (toHz !== fromHz) osc.frequency.exponentialRampToValueAtTime(toHz, t + seconds);
      const gain = c.createGain();
      envelope(gain.gain, t, peak, 0.005, seconds);
      osc.connect(gain);
      gain.connect(graph.master);
      osc.start(t);
      osc.stop(t + seconds + 0.05);
    },
  };
}

/** The sound of each cue of the game, made of noise bursts and tones from time `t`. */
function playCue({ burst, tone }: Voices, t: number, cue: SoundCue): void {
  switch (cue) {
    case "start":
      // The bar lets go: a click and a short wooden knock.
      burst(t, "highpass", 2500, 2500, 0.12, 0.03);
      tone(t, "sine", 190, 95, 0.16, 0.09);
      break;
    case "push":
      // The legs straighten: a rising swish over a short thump.
      burst(t, "bandpass", 450, 1900, 0.24, 0.14);
      tone(t, "sine", 170, 85, 0.3, 0.1);
      break;
    case "takeoff":
      // The skis leave the track: the air closes in.
      burst(t, "bandpass", 1400, 500, 0.2, 0.32);
      tone(t, "sine", 120, 60, 0.14, 0.1);
      break;
    case "landing":
      tone(t, "sine", 100, 45, 0.45, 0.22);
      burst(t, "lowpass", 600, 600, 0.28, 0.18);
      // Snow thrown up by the skis.
      burst(t, "bandpass", 3200, 1400, 0.14, 0.45);
      break;
    case "crash":
      tone(t, "sine", 100, 40, 0.55, 0.25);
      tone(t + 0.15, "sine", 80, 35, 0.45, 0.3);
      burst(t, "lowpass", 500, 500, 0.35, 0.4);
      // The slide on the snow.
      burst(t + 0.1, "bandpass", 900, 300, 0.2, 0.7);
      break;
    case "countdown":
      tone(t, "square", 440, 440, 0.035, 0.05);
      break;
    case "disqualified":
      tone(t, "square", 196, 196, 0.06, 0.18);
      tone(t + 0.2, "square", 147, 147, 0.06, 0.3);
      break;
    case "noteCounted":
      tone(t, "square", 880, 880, 0.07, 0.07);
      break;
    case "noteDropped":
      tone(t, "square", 587, 587, 0.06, 0.07);
      break;
    case "record":
      [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => tone(t + i * 0.11, "square", hz, hz, 0.07, 0.1));
      break;
  }
}

export function createSoundEngine(makeContext: () => ContextLike | null = defaultContext): SoundEngine {
  let ctx: ContextLike | null = null;
  let graph: SoundGraph | null = null;
  let enabled = true;
  let volume = 1;
  /** Whether a gesture has resumed the context yet; until then every gesture resumes it, whatever its state says. */
  let resumed = false;

  /** The context, created and built on first use. */
  const open = (): ContextLike | null => {
    if (!ctx) {
      ctx = makeContext();
      if (ctx) {
        graph = buildGraph(ctx, enabled);
        graph.master.gain.setValueAtTime(enabled ? volume : 0, ctx.currentTime);
      }
    }
    return ctx;
  };

  return {
    prepare() {
      const c = open();
      // Where the page has been touched before, the browser may start the new context at once, or a moment later
      // (WebKit reports "suspended" first); it stays quiet until a gesture on this screen, as everywhere else.
      // The context carries out a suspend and a later resume in the order they were asked for.
      if (c && !resumed) c.suspend().catch(() => undefined);
    },
    unlock() {
      const c = open();
      if (!c) return;
      // iOS leaves a context "suspended" or "interrupted"; anything but running is resumed inside the gesture.
      // The first gesture resumes it in any case: a suspend asked for by `prepare` may not have taken effect yet.
      if (resumed && c.state === "running") return;
      resumed = true;
      c.resume().catch(() => undefined);
      // Starting a sound inside the gesture is what finally unlocks audio on older iOS.
      if (graph) {
        const tick = c.createBufferSource();
        tick.buffer = graph.noise;
        const hush = c.createGain();
        hush.gain.setValueAtTime(0, c.currentTime);
        tick.connect(hush);
        hush.connect(graph.master);
        tick.start(c.currentTime, 0, 0.01);
      }
    },
    setHidden(hidden) {
      const c = ctx;
      if (!c) return;
      if (hidden) c.suspend().catch(() => undefined);
      // Before the first gesture it stays as `prepare` left it; a browser that refuses to resume without a gesture
      // is resumed by the next one (`unlock` resumes anything that is not running).
      else if (resumed) c.resume().catch(() => undefined);
    },
    setEnabled(on) {
      enabled = on;
      if (!ctx || !graph) return;
      // A context that is not running has a clock that stands still, so a fade asked for then would only start
      // with the first sound and let it through; until it runs, the switch takes effect at once.
      if (ctx.state === "running") graph.master.gain.setTargetAtTime(on ? volume : 0, ctx.currentTime, FOLLOW_S);
      else graph.master.gain.setValueAtTime(on ? volume : 0, ctx.currentTime);
    },
    setVolume(value) {
      volume = Math.max(0, Math.min(1, value));
      if (!ctx || !graph) return;
      if (ctx.state === "running") graph.master.gain.setTargetAtTime(enabled ? volume : 0, ctx.currentTime, FOLLOW_S);
      else graph.master.gain.setValueAtTime(enabled ? volume : 0, ctx.currentTime);
    },
    update(mix) {
      if (!ctx || !graph) return;
      const t = ctx.currentTime;
      for (const key of LAYER_KEYS) {
        const target: Layer = mix[key];
        const layer = graph.layers[key];
        layer.gain.gain.setTargetAtTime(target.gain, t, FOLLOW_S);
        layer.filter.frequency.setTargetAtTime(target.freqHz, t, FOLLOW_S);
        layer.filter.Q.setTargetAtTime(target.q, t, FOLLOW_S);
      }
      // The wave swings the shared gain between 1 - depth and 1.
      const { flutter } = graph;
      flutter.wave.frequency.setTargetAtTime(mix.flutter.rateHz, t, FOLLOW_S);
      flutter.depth.gain.setTargetAtTime(mix.flutter.depth / 2, t, FOLLOW_S);
      flutter.bus.gain.setTargetAtTime(1 - mix.flutter.depth / 2, t, FOLLOW_S);
    },
    play(cue) {
      const c = ctx;
      if (!c || !graph || !enabled) return;
      playCue(voicesOf(c, graph), c.currentTime + 0.01, cue);
    },
    dispose() {
      const c = ctx;
      ctx = null;
      graph = null;
      if (c) c.close().catch(() => undefined);
    },
  };
}
