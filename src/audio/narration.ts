import { clamp } from "../domain/math";
import type { NarrationClip } from "../domain/types";

/** 내레이션 한 클립의 최대 길이(초). 녹음은 이 길이에 닿으면 자동으로 멈춘다. */
export const MAX_NARRATION_SECONDS = 20;
/** 프로젝트당 내레이션 총 길이 상한(초) — 백업·저장 공간 보호 */
export const MAX_PROJECT_NARRATION_SECONDS = 80;

export function narrationClipId(projectId: string, cueId: string): string {
  return `${projectId}:${cueId}`;
}

export type NarrationPlaybackItem = {
  startSec: number;
  buffer: AudioBuffer;
};

/**
 * 디코딩해 둔 내레이션 버퍼를 Web Audio 시계에 예약한다. (미리보기·녹화·정밀 렌더 공용)
 * startSec은 자막(장면) 시작 시각이며, [fromSec, untilSec) 안에서 시작하는 클립만 재생한다.
 */
export function scheduleNarration(
  ctx: BaseAudioContext,
  output: AudioNode,
  items: NarrationPlaybackItem[],
  when: number,
  fromSec: number,
  untilSec: number,
  opts: { volume: number; active?: Set<AudioScheduledSourceNode>; speed?: number },
): void {
  const amp = clamp(opts.volume, 0, 1);
  if (amp <= 0) return;
  const speed = clamp(opts.speed ?? 1, 0.25, 2);
  for (const item of items) {
    if (!item.buffer || item.startSec < fromSec - 0.001 || item.startSec >= untilSec) continue;
    const startAt = when + Math.max(0, item.startSec - fromSec) / speed;
    const maxDur = Math.min(item.buffer.duration, Math.max(0.05, untilSec - item.startSec));
    const source = ctx.createBufferSource();
    source.buffer = item.buffer;
    source.playbackRate.value = speed;
    const gain = ctx.createGain();
    gain.gain.value = amp;
    source.connect(gain).connect(output);
    source.start(startAt, 0, maxDur);
    if (opts.active) opts.active.add(source);
    source.onended = () => {
      if (opts.active) opts.active.delete(source);
      try {
        source.disconnect();
      } catch {
        // 이미 끊긴 노드는 무시
      }
    };
  }
}

/** 클립 배열에서 cueId → 클립 맵을 만든다. */
export function narrationByCue(clips: NarrationClip[]): Map<string, NarrationClip> {
  return new Map(clips.map((clip) => [clip.cueId, clip]));
}
