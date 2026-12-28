import { charLength } from "./math";
import {
  MAX_SPEAKER_CHARS,
  MAX_SUBTITLE_CHARS,
  type SubtitleCue,
} from "./types";

export type SubtitleField = "startSec" | "endSec" | "text" | "speaker" | "position" | "form";
export type SubtitleCueDraft = {
  startSec: number;
  endSec: number;
  text: string;
  position: "bottom" | "top";
  speaker?: string;
};

export type SubtitleValidation =
  | { ok: true; cue: SubtitleCueDraft }
  | { ok: false; field: SubtitleField; message: string };

/**
 * 자막 입력 규칙:
 * - 0 ≤ 시작 < 끝 ≤ 공연 길이
 * - 텍스트 1~60자, 줄바꿈 금지
 * - 화자 0~12자(선택)
 */
export function validateSubtitleCue(input: SubtitleCueDraft, durationSec: number): SubtitleValidation {
  if (!Number.isFinite(input.startSec) || !Number.isFinite(input.endSec)) {
    return {
      ok: false,
      field: "startSec",
      message: "자막 시각은 숫자로 입력해 주세요. 예: 0.5",
    };
  }
  const startSec = Math.round(input.startSec * 100) / 100;
  const endSec = Math.round(input.endSec * 100) / 100;
  if (startSec < 0 || startSec > durationSec) {
    return {
      ok: false,
      field: "startSec",
      message: `자막 시작 시각은 0초에서 공연 길이(${durationSec}초) 사이여야 해요.`,
    };
  }
  if (endSec < 0 || endSec > durationSec) {
    return {
      ok: false,
      field: "endSec",
      message: `자막 끝 시각은 0초에서 공연 길이(${durationSec}초) 사이여야 해요.`,
    };
  }
  if (startSec >= endSec) {
    return {
      ok: false,
      field: "endSec",
      message: "자막이 끝나는 시각은 시작 시각보다 늦어야 해요. 끝 시각을 더 크게 입력해 주세요.",
    };
  }

  const rawText = input.text ?? "";
  if (rawText.includes("\n") || rawText.includes("\r")) {
    return {
      ok: false,
      field: "text",
      message: "자막에는 줄바꿈을 넣을 수 없어요. 한 줄로 입력해 주세요.",
    };
  }
  const text = rawText.trim();
  if (text.length === 0) {
    return { ok: false, field: "text", message: "자막 내용을 입력해 주세요." };
  }
  if (charLength(text) > MAX_SUBTITLE_CHARS) {
    return {
      ok: false,
      field: "text",
      message: `자막은 ${MAX_SUBTITLE_CHARS}자까지 입력할 수 있어요. 내용을 ${charLength(text) - MAX_SUBTITLE_CHARS}자 줄여 주세요.`,
    };
  }

  let speaker: string | undefined;
  if (input.speaker !== undefined) {
    const trimmedSpeaker = input.speaker.trim();
    if (trimmedSpeaker.length > 0) {
      if (charLength(trimmedSpeaker) > MAX_SPEAKER_CHARS) {
        return {
          ok: false,
          field: "speaker",
          message: `화자 이름은 ${MAX_SPEAKER_CHARS}자까지 입력할 수 있어요.`,
        };
      }
      speaker = trimmedSpeaker;
    }
  }

  if (input.position !== "top" && input.position !== "bottom") {
    return { ok: false, field: "position", message: "자막 위치는 위 또는 아래 중에서 골라 주세요." };
  }

  return {
    ok: true,
    cue: {
      startSec,
      endSec,
      text,
      position: input.position,
      ...(speaker ? { speaker } : {}),
    },
  };
}

/**
 * 시각 t에 보이는 자막을 시작 시각 오름차순으로 반환한다.
 * 동시에 3개 이상이면 뒤에 시작한 2개만 남긴다. (최대 2줄 표시 규칙)
 */
export function activeSubtitles(subtitles: SubtitleCue[], t: number): SubtitleCue[] {
  const active = subtitles
    .map((cue, index) => ({ cue, index }))
    .filter(({ cue }) => t >= cue.startSec && t < cue.endSec)
    .sort((a, b) => a.cue.startSec - b.cue.startSec || a.index - b.index)
    .map(({ cue }) => cue);
  return active.length > 2 ? active.slice(active.length - 2) : active;
}

/**
 * 캔버스 measureText를 주입받아 자동 줄바꿈한다.
 * 공백에서 먼저 끊고, 한 단어가 너무 길면 글자 단위로 끊는다.
 * maxLines를 넘을 수 있으므로 호출자가 글자 크기를 줄여 2줄 안에 맞춘다.
 */
export function wrapTextLines(
  measure: (text: string) => number,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const chars = Array.from(clean);
  const lines: string[] = [];
  let start = 0;
  let guard = 0;
  while (start < chars.length && guard < 200) {
    guard += 1;
    let end = start;
    let lastSpace = -1;
    while (end < chars.length) {
      const candidate = chars.slice(start, end + 1).join("");
      if (measure(candidate) > maxWidth && end > start) break;
      if (chars[end] === " ") lastSpace = end;
      end += 1;
    }
    let breakAt = end;
    let nextStart = end;
    if (end < chars.length && lastSpace > start) {
      breakAt = lastSpace;
      nextStart = lastSpace + 1;
    }
    const line = chars.slice(start, breakAt).join("").trimEnd();
    if (line.length > 0) lines.push(line);
    start = nextStart;
    if (lines.length > maxLines + 4) break;
  }
  return lines;
}
