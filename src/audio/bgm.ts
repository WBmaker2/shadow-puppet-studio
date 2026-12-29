import { clamp } from "../domain/math";
import type { BgmKind } from "../domain/types";

/** 합성 BGM은 외부 음원 없이 오실레이터로만 만든다. (저작권·용량 부담 0) */
export const BGM_MASTER_GAIN = 0.26;

export type BgmNotePlan = {
  timeSec: number;
  frequency: number;
  durationSec: number;
  gain: number;
  wave: OscillatorType;
};

type ScoreNote = {
  /** 루프 시작 기준 박(beat) */
  beat: number;
  /** MIDI 음높이 */
  midi: number;
  /** 길이(박) */
  beats: number;
  /** 상대 음량 */
  gain: number;
  wave: OscillatorType;
  /** 패드(길게 이어지는 화음)는 완만한 어택/릴리즈를 쓴다. */
  pad?: boolean;
};

type BgmStyle = {
  bpm: number;
  loopBeats: number;
  notes: ScoreNote[];
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function buildCalm(): BgmStyle {
  const notes: ScoreNote[] = [
    // 낮게 깔리는 패드 화음 (C - Am - F - G)
    { beat: 0, midi: 48, beats: 4, gain: 0.5, wave: "sine", pad: true },
    { beat: 0, midi: 55, beats: 4, gain: 0.32, wave: "sine", pad: true },
    { beat: 4, midi: 45, beats: 4, gain: 0.5, wave: "sine", pad: true },
    { beat: 4, midi: 52, beats: 4, gain: 0.32, wave: "sine", pad: true },
    { beat: 8, midi: 41, beats: 4, gain: 0.5, wave: "sine", pad: true },
    { beat: 8, midi: 48, beats: 4, gain: 0.32, wave: "sine", pad: true },
    { beat: 12, midi: 43, beats: 4, gain: 0.5, wave: "sine", pad: true },
    { beat: 12, midi: 50, beats: 4, gain: 0.32, wave: "sine", pad: true },
    // 잔잔한 아르페지오
    ...[72, 76, 79, 76, 74, 77, 81, 76, 76, 79, 83, 79, 74, 79, 83, 86].map((midi, i) => ({
      beat: i,
      midi,
      beats: 1.4,
      gain: 0.36,
      wave: "triangle" as OscillatorType,
    })),
  ];
  return { bpm: 72, loopBeats: 16, notes };
}

function buildPlayful(): BgmStyle {
  const melody = [
    72, 76, 79, 76, 72, 76, 79, 84,
    81, 79, 76, 72, 74, 76, 79, 76,
    72, 76, 79, 84, 81, 79, 76, 72,
    77, 76, 74, 72, 74, 76, 79, 72,
  ];
  const notes: ScoreNote[] = melody.map((midi, i) => ({
    beat: i * 0.5,
    midi,
    beats: 0.42,
    gain: 0.42,
    wave: "triangle" as OscillatorType,
  }));
  // 간단한 베이스 (두 박마다)
  const bass = [48, 55, 45, 52, 41, 48, 43, 50, 48, 55, 45, 52, 41, 48, 43, 50];
  bass.forEach((midi, i) => {
    notes.push({ beat: i, midi, beats: 0.8, gain: 0.38, wave: "sine" });
  });
  // 약한 북소리 느낌의 저음 클릭
  for (let beat = 0; beat < 16; beat += 1) {
    notes.push({ beat, midi: 36, beats: 0.18, gain: 0.26, wave: "square" });
  }
  return { bpm: 118, loopBeats: 16, notes };
}

function buildMystery(): BgmStyle {
  const notes: ScoreNote[] = [
    // 낮은 드론 (Dm - Bb - Gm - A)
    { beat: 0, midi: 38, beats: 4, gain: 0.5, wave: "sine", pad: true },
    { beat: 0, midi: 45, beats: 4, gain: 0.3, wave: "sine", pad: true },
    { beat: 4, midi: 34, beats: 4, gain: 0.5, wave: "sine", pad: true },
    { beat: 4, midi: 41, beats: 4, gain: 0.3, wave: "sine", pad: true },
    { beat: 8, midi: 31, beats: 4, gain: 0.5, wave: "sine", pad: true },
    { beat: 8, midi: 38, beats: 4, gain: 0.3, wave: "sine", pad: true },
    { beat: 12, midi: 33, beats: 4, gain: 0.5, wave: "sine", pad: true },
    { beat: 12, midi: 40, beats: 4, gain: 0.3, wave: "sine", pad: true },
  ];
  const bells: [number, number][] = [
    [0.5, 74], [2.5, 77], [4.5, 72], [6.5, 70],
    [8.5, 74], [10.5, 79], [12.5, 73], [14.5, 76],
  ];
  for (const [beat, midi] of bells) {
    notes.push({ beat, midi, beats: 2.4, gain: 0.3, wave: "sine" });
    notes.push({ beat: beat + 0.08, midi: midi + 12, beats: 1.6, gain: 0.12, wave: "triangle" });
  }
  return { bpm: 78, loopBeats: 16, notes };
}

const STYLES: Record<Exclude<BgmKind, "none">, BgmStyle> = {
  calm: buildCalm(),
  playful: buildPlayful(),
  mystery: buildMystery(),
};

/**
 * [fromSec, untilSec) 구간에 들리는 BGM 노음을 계산한다. (테스트 가능한 순수 함수)
 * 노래는 loopBeats 박 길이로 반복되며, 구간이 길어도 필요한 노음만 만든다.
 */
export function planBgmNotes(kind: BgmKind, fromSec: number, untilSec: number): BgmNotePlan[] {
  if (kind === "none") return [];
  const style = STYLES[kind];
  if (!style) return [];
  const from = Math.max(0, fromSec);
  const until = Math.max(from, untilSec);
  if (until - from <= 0.001) return [];
  const beatSec = 60 / style.bpm;
  const loopSec = style.loopBeats * beatSec;
  const plans: BgmNotePlan[] = [];
  const startLoop = Math.max(0, Math.floor(from / loopSec));
  const endLoop = Math.floor(until / loopSec) + 1;
  for (let loop = startLoop; loop <= endLoop && plans.length < 900; loop++) {
    const loopStart = loop * loopSec;
    for (const note of style.notes) {
      if (plans.length >= 900) break;
      const start = loopStart + note.beat * beatSec;
      const duration = note.beats * beatSec;
      // 구간 [from, until) 안에서 시작하는 노음만 예약한다. (구간 중간으로 건너뛰어도 안전)
      if (start < from - 0.001 || start >= until) continue;
      plans.push({
        timeSec: Math.round(start * 1000) / 1000,
        frequency: Math.round(midiToFreq(note.midi) * 100) / 100,
        durationSec: Math.round(duration * 1000) / 1000,
        gain: note.gain,
        wave: note.wave,
      });
    }
  }
  return plans.sort((a, b) => a.timeSec - b.timeSec);
}

/**
 * BGM을 Web Audio 시계에 예약한다. 실시간 재생과 OfflineAudioContext(정밀 렌더)에서 공용으로 쓴다.
 * speed는 미리보기 배속(0.5× 등)이며 렌더에서는 항상 1이다.
 */
export function scheduleBgm(
  ctx: BaseAudioContext,
  output: AudioNode,
  kind: BgmKind,
  when: number,
  fromSec: number,
  untilSec: number,
  opts: { volume: number; speed?: number; active?: Set<AudioScheduledSourceNode> },
): void {
  if (kind === "none") return;
  const amp = BGM_MASTER_GAIN * clamp(opts.volume, 0, 1);
  if (amp <= 0) return;
  const speed = clamp(opts.speed ?? 1, 0.25, 2);
  const from = Math.max(0, fromSec);
  const plan = planBgmNotes(kind, from, untilSec);
  for (const note of plan) {
    const offset = note.timeSec - from;
    const ctxStart = when + offset / speed;
    const playDur = Math.min(note.durationSec, Math.max(0.05, untilSec - note.timeSec)) / speed;
    if (ctxStart + playDur <= ctx.currentTime) continue;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = note.wave;
    osc.frequency.setValueAtTime(note.frequency, Math.max(ctxStart, ctx.currentTime));
    const peak = note.gain * amp;
    const attack = note.wave === "sine" && note.durationSec > 1 ? 0.25 : 0.02;
    const startAt = Math.max(ctxStart, ctx.currentTime);
    const endAt = Math.max(startAt + 0.03, ctxStart + playDur);
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.linearRampToValueAtTime(peak, Math.min(startAt + attack, endAt - 0.02));
    gain.gain.exponentialRampToValueAtTime(0.0005, endAt);
    osc.connect(gain).connect(output);
    osc.start(startAt);
    osc.stop(endAt + 0.02);
    if (opts.active) opts.active.add(osc);
    osc.onended = () => {
      if (opts.active) opts.active.delete(osc);
      try {
        osc.disconnect();
      } catch {
        // 이미 끊긴 노드는 무시
      }
    };
  }
}
