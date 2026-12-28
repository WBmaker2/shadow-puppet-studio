import { clamp, roundTime } from "./math";

/** 재생 시각을 0~길이 범위로 자른다. (반올림 선택) */
export function clampTime(t: number, durationSec: number, round = false): number {
  const safe = Number.isFinite(t) ? t : 0;
  const clamped = clamp(safe, 0, durationSec);
  return round ? clamp(roundTime(clamped), 0, durationSec) : clamped;
}

/** ±0.1초·Shift ±1초 이동: 0.01초 단위로 맞춘다. */
export function stepTime(current: number, deltaSec: number, durationSec: number): number {
  return clampTime(roundTime(current + deltaSec), durationSec, true);
}

/** 재생 진행률 0~1 */
export function progressRatio(t: number, durationSec: number): number {
  if (durationSec <= 0) return 0;
  return clamp(t / durationSec, 0, 1);
}

/** 스크러버 눈금: 1초마다 눈금을 긋고, 좁은 화면에서 겹치지 않게 라벨 간격을 조절한다. */
export function buildRulerTicks(durationSec: number): { sec: number; label: string | null; isFirst: boolean; isLast: boolean }[] {
  const labelEvery = durationSec <= 8 ? 1 : durationSec <= 16 ? 3 : 4;
  const ticks: { sec: number; label: string | null; isFirst: boolean; isLast: boolean }[] = [];
  for (let sec = 0; sec <= durationSec + 1e-6; sec += 1) {
    const whole = Math.round(sec);
    const isFirst = whole === 0;
    const isLast = Math.abs(whole - durationSec) < 1e-6;
    const showLabel = whole % labelEvery === 0 || isLast;
    ticks.push({ sec: whole, label: showLabel ? `${whole}초` : null, isFirst, isLast });
  }
  return ticks;
}
