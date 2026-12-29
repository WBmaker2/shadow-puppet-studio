import { clamp } from "../domain/math";
import { EFFECT_LABELS, type BgmKind, type EffectEvent, type EffectKind } from "../domain/types";
import { scheduleBgm } from "./bgm";
import { scheduleNarration, type NarrationPlaybackItem } from "./narration";

export const MASTER_GAIN = 0.6;

export type EffectDef = {
  kind: EffectKind;
  label: string;
  durationSec: number;
  description: string;
};

export const EFFECT_DEFS: Record<EffectKind, EffectDef> = {
  drum: {
    kind: "drum",
    label: EFFECT_LABELS.drum,
    durationSec: 0.35,
    description: "낮은 사인 80→45Hz 피치 드롭과 짧은 노이즈 클릭",
  },
  bell: {
    kind: "bell",
    label: EFFECT_LABELS.bell,
    durationSec: 1.5,
    description: "880Hz와 1320Hz 사인 배음이 길게 감쇠",
  },
  wind: {
    kind: "wind",
    label: EFFECT_LABELS.wind,
    durationSec: 2,
    description: "핑크 노이즈가 밴드패스 필터를 천천히 오르내림",
  },
  rain: {
    kind: "rain",
    label: EFFECT_LABELS.rain,
    durationSec: 2,
    description: "하이패스 노이즈와 무작위 빗방울 클릭",
  },
  bird: {
    kind: "bird",
    label: EFFECT_LABELS.bird,
    durationSec: 0.6,
    description: "2~3개의 짧은 사인 지저귐",
  },
};

export const EFFECT_DURATIONS: Record<EffectKind, number> = {
  drum: 0.35,
  bell: 1.5,
  wind: 2,
  rain: 2,
  bird: 0.6,
};

export type PlannedEffect = {
  id: string;
  kind: EffectKind;
  timeSec: number;
  delaySec: number;
};

/**
 * 효과음 예약 계획을 만든다.
 * - 무음(muted) 또는 음량 0이면 빈 배열
 * - fromTimeSec 이전 이벤트는 제외, untilTimeSec 이후 제외
 * - 시각 오름차순(같은 시각은 원래 순서) 정렬
 */
export function planEffectSchedule(
  effects: EffectEvent[],
  opts: {
    enabled: boolean;
    volume: number;
    fromTimeSec?: number;
    untilTimeSec?: number;
  },
): PlannedEffect[] {
  if (!opts.enabled || !(opts.volume > 0)) return [];
  const from = opts.fromTimeSec ?? 0;
  const until = opts.untilTimeSec ?? Infinity;
  if (until < from) return [];
  return effects
    .map((event, index) => ({ event, index }))
    .filter(
      ({ event }) =>
        Number.isFinite(event.timeSec) &&
        event.timeSec + 1e-6 >= from &&
        event.timeSec <= until + 1e-6,
    )
    .sort((a, b) => a.event.timeSec - b.event.timeSec || a.index - b.index)
    .map(({ event }) => ({
      id: event.id,
      kind: event.kind,
      timeSec: event.timeSec,
      delaySec: Math.max(0, event.timeSec - from),
    }));
}

type AnyAudioContext = AudioContext;

function getAudioContextCtor(): (new () => AnyAudioContext) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: new () => AnyAudioContext;
    webkitAudioContext?: new () => AnyAudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export function isWebAudioSupported(): boolean {
  return getAudioContextCtor() !== null;
}

const noiseCache = new WeakMap<BaseAudioContext, Map<"white" | "pink", AudioBuffer>>();

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getNoiseBuffer(ctx: BaseAudioContext, kind: "white" | "pink"): AudioBuffer {
  let map = noiseCache.get(ctx);
  if (!map) {
    map = new Map();
    noiseCache.set(ctx, map);
  }
  const cached = map.get(kind);
  if (cached) return cached;

  const durationSec = 2.6;
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  const rand = seededRandom(kind === "white" ? 0x51f15e : 0x9e3779b9);
  if (kind === "white") {
    for (let i = 0; i < length; i++) data[i] = rand() * 2 - 1;
  } else {
    // Paul Kellet의 핑크 노이즈 근사 필터
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = rand() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
  }
  map.set(kind, buffer);
  return buffer;
}

function trackSource(source: AudioScheduledSourceNode, active?: Set<AudioScheduledSourceNode>): void {
  if (active) active.add(source);
  source.onended = () => {
    if (active) active.delete(source);
    try {
      source.disconnect();
    } catch {
      // 이미 끊긴 노드는 무시
    }
  };
}

function noiseSource(
  ctx: BaseAudioContext,
  kind: "white" | "pink",
  active?: Set<AudioScheduledSourceNode>,
): AudioBufferSourceNode {
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx, kind);
  trackSource(source, active);
  return source;
}

function scheduleDrum(ctx: BaseAudioContext, output: AudioNode, when: number, amp: number, active?: Set<AudioScheduledSourceNode>): void {
  const t = Math.max(when, ctx.currentTime);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(80, t);
  osc.frequency.exponentialRampToValueAtTime(45, t + 0.28);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(0.95 * amp, t + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  osc.connect(gain).connect(output);
  osc.start(t);
  osc.stop(t + 0.36);
  trackSource(osc, active);

  const click = noiseSource(ctx, "white", active);
  const clickFilter = ctx.createBiquadFilter();
  clickFilter.type = "bandpass";
  clickFilter.frequency.setValueAtTime(1400, t);
  clickFilter.Q.setValueAtTime(0.9, t);
  const clickGain = ctx.createGain();
  clickGain.gain.setValueAtTime(0.32 * amp, t);
  clickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
  click.connect(clickFilter).connect(clickGain).connect(output);
  click.start(t, 0.05, 0.04);
}

function scheduleBell(ctx: BaseAudioContext, output: AudioNode, when: number, amp: number, active?: Set<AudioScheduledSourceNode>): void {
  const t = Math.max(when, ctx.currentTime);
  const partials: [number, number][] = [
    [880, 0.22],
    [1320, 0.12],
  ];
  for (const [freq, level] of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(level * amp, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0005, t + 1.5);
    osc.connect(gain).connect(output);
    osc.start(t);
    osc.stop(t + 1.52);
    trackSource(osc, active);
  }
}

function scheduleWind(ctx: BaseAudioContext, output: AudioNode, when: number, amp: number, active?: Set<AudioScheduledSourceNode>): void {
  const t = Math.max(when, ctx.currentTime);
  const noise = noiseSource(ctx, "pink", active);
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(520, t);
  filter.Q.setValueAtTime(0.9, t);

  const lfo = ctx.createOscillator();
  lfo.type = "sine";
  lfo.frequency.setValueAtTime(0.35, t);
  const lfoGain = ctx.createGain();
  lfoGain.gain.setValueAtTime(220, t);
  lfo.connect(lfoGain).connect(filter.frequency);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(0.44 * amp, t + 0.35);
  gain.gain.linearRampToValueAtTime(0.36 * amp, t + 1.5);
  gain.gain.linearRampToValueAtTime(0.0001, t + 2.0);

  noise.connect(filter).connect(gain).connect(output);
  noise.start(t);
  noise.stop(t + 2.05);
  lfo.start(t);
  lfo.stop(t + 2.05);
  trackSource(lfo, active);
}

function scheduleRain(ctx: BaseAudioContext, output: AudioNode, when: number, amp: number, active?: Set<AudioScheduledSourceNode>): void {
  const t = Math.max(when, ctx.currentTime);
  const noise = noiseSource(ctx, "white", active);
  const highpass = ctx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.setValueAtTime(1700, t);
  highpass.Q.setValueAtTime(0.6, t);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(0.2 * amp, t + 0.15);
  gain.gain.linearRampToValueAtTime(0.18 * amp, t + 1.7);
  gain.gain.linearRampToValueAtTime(0.0001, t + 2.0);
  noise.connect(highpass).connect(gain).connect(output);
  noise.start(t);
  noise.stop(t + 2.05);

  // 짧은 빗방울 클릭 16개를 고정된 리듬으로 흩뿌린다.
  for (let i = 0; i < 16; i++) {
    const at = t + 0.06 + ((i * 0.6180339887) % 1) * 1.8;
    const drop = noiseSource(ctx, "white", active);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(2500 + ((i * 977) % 1800), at);
    bp.Q.setValueAtTime(5.5, at);
    const dg = ctx.createGain();
    dg.gain.setValueAtTime(0.12 * amp, at);
    dg.gain.exponentialRampToValueAtTime(0.0005, at + 0.03);
    drop.connect(bp).connect(dg).connect(output);
    drop.start(at, (i * 0.13) % 2.2, 0.04);
  }
}

function scheduleBird(ctx: BaseAudioContext, output: AudioNode, when: number, amp: number, active?: Set<AudioScheduledSourceNode>): void {
  const t = Math.max(when, ctx.currentTime);
  const chirps: { at: number; dur: number; f1: number; f2: number; f3: number; level: number }[] = [
    { at: 0.0, dur: 0.16, f1: 1700, f2: 2500, f3: 2200, level: 0.24 },
    { at: 0.19, dur: 0.18, f1: 2300, f2: 3100, f3: 2700, level: 0.22 },
    { at: 0.38, dur: 0.2, f1: 2500, f2: 2000, f3: 2900, level: 0.2 },
  ];
  for (const chirp of chirps) {
    const start = t + chirp.at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(chirp.f1, start);
    osc.frequency.exponentialRampToValueAtTime(chirp.f2, start + chirp.dur * 0.55);
    osc.frequency.exponentialRampToValueAtTime(chirp.f3, start + chirp.dur);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(chirp.level * amp, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0005, start + chirp.dur);
    osc.connect(gain).connect(output);
    osc.start(start);
    osc.stop(start + chirp.dur + 0.01);
    trackSource(osc, active);
  }
}

/**
 * 효과 하나를 Web Audio 시계(when)에 예약한다.
 * volume은 0~1 설정 음량이며 실제 진폭에는 MASTER_GAIN(0.6)이 곱해진다.
 */
export function scheduleEffect(
  kind: EffectKind,
  ctx: BaseAudioContext,
  output: AudioNode,
  when: number,
  volume: number,
  active?: Set<AudioScheduledSourceNode>,
): void {
  const amp = MASTER_GAIN * clamp(volume, 0, 1);
  if (amp <= 0) return;
  switch (kind) {
    case "drum":
      scheduleDrum(ctx, output, when, amp, active);
      break;
    case "bell":
      scheduleBell(ctx, output, when, amp, active);
      break;
    case "wind":
      scheduleWind(ctx, output, when, amp, active);
      break;
    case "rain":
      scheduleRain(ctx, output, when, amp, active);
      break;
    case "bird":
      scheduleBird(ctx, output, when, amp, active);
      break;
  }
}

export function createEffectCompressor(ctx: BaseAudioContext, output: AudioNode): DynamicsCompressorNode {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.setValueAtTime(-18, ctx.currentTime);
  comp.knee.setValueAtTime(20, ctx.currentTime);
  comp.ratio.setValueAtTime(6, ctx.currentTime);
  comp.attack.setValueAtTime(0.003, ctx.currentTime);
  comp.release.setValueAtTime(0.25, ctx.currentTime);
  comp.connect(output);
  return comp;
}

/** 미리보기·공연 재생에 공용으로 쓰는 효과음 플레이어 */
export class EffectPlayer {
  private ctx: AudioContext | null = null;
  private comp: DynamicsCompressorNode | null = null;
  private active = new Set<AudioScheduledSourceNode>();

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      this.comp = createEffectCompressor(this.ctx, this.ctx.destination);
      return this.ctx;
    } catch {
      this.ctx = null;
      this.comp = null;
      return null;
    }
  }

  /**
   * 공연 재생 시작 시: fromTimeSec 이후 효과음·합성 BGM·사전 녹음 내레이션을 현재 Web Audio 시계에 맞춰 예약한다.
   * speed(0.5× 등)로 미리보기 속도를 늦추면 효과음·BGM 간격도 같은 비율로 늘어난다.
   */
  start(
    effects: EffectEvent[],
    opts: {
      enabled: boolean;
      volume: number;
      fromTimeSec?: number;
      untilTimeSec?: number;
      leadSec?: number;
      speed?: number;
      bgm?: BgmKind;
      narration?: NarrationPlaybackItem[];
    },
  ): void {
    this.stop();
    const from = opts.fromTimeSec ?? 0;
    const until = opts.untilTimeSec ?? from + 30;
    const speed = clamp(opts.speed ?? 1, 0.25, 2);
    const plan = planEffectSchedule(effects, {
      enabled: opts.enabled,
      volume: opts.volume,
      fromTimeSec: from,
      untilTimeSec: until,
    });
    const hasBgm = opts.enabled && Boolean(opts.bgm && opts.bgm !== "none");
    const narration = opts.narration ?? [];
    const hasNarration = narration.length > 0 && opts.volume > 0;
    if (plan.length === 0 && !hasBgm && !hasNarration) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.comp) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    const base = ctx.currentTime + (opts.leadSec ?? 0.05);
    for (const planned of plan) {
      scheduleEffect(
        planned.kind,
        ctx,
        this.comp,
        base + planned.delaySec / speed,
        clamp(opts.volume, 0, 1),
        this.active,
      );
    }
    if (hasBgm && opts.bgm) {
      scheduleBgm(ctx, this.comp, opts.bgm, base, from, until, { volume: opts.volume, speed, active: this.active });
    }
    if (hasNarration) {
      scheduleNarration(ctx, this.comp, narration, base, from, until, {
        volume: opts.volume,
        active: this.active,
        speed,
      });
    }
  }

  /** 효과 하나를 즉시 미리듣기 한다. */
  preview(kind: EffectKind, volume: number): boolean {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx || !this.comp) return false;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    scheduleEffect(kind, ctx, this.comp, ctx.currentTime + 0.03, clamp(volume, 0, 1), this.active);
    return true;
  }

  /** 합성 BGM을 몇 초간 미리듣기 한다. */
  previewBgm(kind: BgmKind, volume: number, seconds = 6): boolean {
    this.stop();
    if (kind === "none") return false;
    const ctx = this.ensureContext();
    if (!ctx || !this.comp) return false;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    scheduleBgm(ctx, this.comp, kind, ctx.currentTime + 0.03, 0, seconds, { volume: clamp(volume, 0, 1), active: this.active });
    return true;
  }

  /** 디코딩해 둔 내레이션 버퍼 하나를 미리듣기 한다. */
  previewBuffer(buffer: AudioBuffer, volume: number): boolean {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx || !this.comp) return false;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    scheduleNarration(ctx, this.comp, [{ startSec: 0, buffer }], ctx.currentTime + 0.03, 0, buffer.duration + 1, {
      volume: clamp(volume, 0, 1),
      active: this.active,
    });
    return true;
  }

  /** 상영 모드의 ‘박수’ 버튼: 짧은 노이즈 손뼉 소리를 여러 번 합성한다. (재생 중이어도 끊지 않음) */
  applause(volume: number): boolean {
    const ctx = this.ensureContext();
    if (!ctx || !this.comp) return false;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    const amp = MASTER_GAIN * clamp(volume, 0, 1);
    if (amp <= 0) return true;
    const base = ctx.currentTime + 0.03;
    const rand = seededRandom(0x0c1a95);
    const comp = this.comp;
    for (let i = 0; i < 28; i++) {
      const at = base + i * 0.052 + rand() * 0.03;
      const src = ctx.createBufferSource();
      src.buffer = getNoiseBuffer(ctx, "white");
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(850 + rand() * 1500, at);
      filter.Q.setValueAtTime(1.3, at);
      const gain = ctx.createGain();
      const peak = amp * (0.2 + rand() * 0.24);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(peak, at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, at + 0.085);
      src.connect(filter).connect(gain).connect(comp);
      src.start(at, rand() * 1.4, 0.11);
      this.active.add(src);
      src.onended = () => {
        this.active.delete(src);
        try {
          src.disconnect();
        } catch {
          // 이미 끊긴 노드
        }
      };
    }
    return true;
  }

  /** 녹음한 내레이션 Blob을 Web Audio 버퍼로 디코딩한다. (재생·녹화·정밀 렌더 공용) */
  async decodeAudioBlob(blob: Blob): Promise<AudioBuffer | null> {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      const data = await blob.arrayBuffer();
      return await ctx.decodeAudioData(data);
    } catch {
      return null;
    }
  }

  /** 공유 AudioContext (내레이션 디코딩 등) */
  getContext(): AudioContext | null {
    return this.ensureContext();
  }

  stop(): void {
    for (const source of this.active) {
      try {
        source.stop();
      } catch {
        // 이미 끝난 소스는 무시
      }
    }
    this.active.clear();
  }

  get isSupported(): boolean {
    return getAudioContextCtor() !== null;
  }
}

export const effectPlayer = new EffectPlayer();
