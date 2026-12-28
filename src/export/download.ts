/** 날짜 기반 파일 이름과 Blob 다운로드 공용 유틸 */

export function dateStamp(date = new Date()): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
}

export function timeStamp(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, "0")}${String(date.getMinutes()).padStart(2, "0")}`;
}

export function buildRecordingFilename(date = new Date(), extension: "webm" | "mp4" = "webm"): string {
  return `shadow-puppet_${dateStamp(date)}.${extension}`;
}

export function buildPosterFilename(date = new Date()): string {
  return `shadow-puppet_poster_${dateStamp(date)}_${timeStamp(date)}.png`;
}

/**
 * Blob을 기기에 다운로드하고 Object URL을 해제한다.
 * 다운로드 직후 URL을 바로 해제하면 일부 브라우저에서 저장이 취소되므로 잠시 뒤 해제한다.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
