import type { SubtitleCue } from "../domain/types";
import { dateStamp } from "./download";

function pad(value: number, length = 2): string {
  return String(Math.max(0, Math.floor(value))).padStart(length, "0");
}

/** 초 → SRT 시각 표기 (HH:MM:SS,mmm) */
export function srtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

/** 자막 배열을 표준 SRT 텍스트로 바꾼다. (시작 시각 오름차순, 화자는 "화자: 대사") */
export function toSrt(subtitles: SubtitleCue[]): string {
  const sorted = [...subtitles].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  const blocks = sorted.map((cue, index) => {
    const text = cue.speaker ? `${cue.speaker}: ${cue.text}` : cue.text;
    return `${index + 1}\n${srtTime(cue.startSec)} --> ${srtTime(cue.endSec)}\n${text}`;
  });
  return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : "";
}

export function srtFilename(title: string, date = new Date()): string {
  const safe = title
    .trim()
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, "_")
    .slice(0, 40) || "shadow-puppet";
  return `${safe}_${dateStamp(date)}.srt`;
}
