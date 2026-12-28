/** 영상 녹화 지원 감지·MIME 선택·파일 이름 */

export const MIME_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
] as const;

export type RecordingSupport = {
  supported: boolean;
  mimeType: string | null;
  extension: "webm" | "mp4" | null;
};

export function pickSupportedMimeType(
  isSupported: (mime: string) => boolean,
  candidates: readonly string[] = MIME_CANDIDATES,
): string | null {
  for (const mime of candidates) {
    try {
      if (isSupported(mime)) return mime;
    } catch {
      // 일부 브라우저는 알 수 없는 MIME에서 예외를 던진다.
    }
  }
  return null;
}

export function extensionForMime(mime: string): "webm" | "mp4" {
  return mime.toLowerCase().startsWith("video/mp4") ? "mp4" : "webm";
}

/** 브라우저가 Canvas captureStream + MediaRecorder + 지원 MIME을 모두 갖췄는지 확인 */
export function getRecordingSupport(): RecordingSupport {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { supported: false, mimeType: null, extension: null };
  }
  const hasCapture =
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function";
  const hasRecorder = typeof MediaRecorder !== "undefined";
  if (!hasCapture || !hasRecorder) {
    return { supported: false, mimeType: null, extension: null };
  }
  const mimeType = pickSupportedMimeType((mime) => MediaRecorder.isTypeSupported(mime));
  if (!mimeType) {
    return { supported: false, mimeType: null, extension: null };
  }
  return { supported: true, mimeType, extension: extensionForMime(mimeType) };
}
