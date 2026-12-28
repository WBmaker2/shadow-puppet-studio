/** 각도·수치 공용 유틸 */

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

/** 각도를 -180 이상 180 미만으로 정규화한다. */
export function normalizeAngle(deg: number): number {
  let a = (((deg + 180) % 360) + 360) % 360 - 180;
  if (Object.is(a, -0)) a = 0;
  return a;
}

export function roundAngle(deg: number): number {
  return normalizeAngle(Math.round(deg));
}

export function degToRad(deg: number): number {
  return deg * DEG_TO_RAD;
}

export function radToDeg(rad: number): number {
  return rad * RAD_TO_DEG;
}

/** 최단 회전 경로로 두 각도를 보간한다. (350° → 10°는 20°만큼 돈다) */
export function lerpAngle(from: number, to: number, u: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  return normalizeAngle(from + delta * u);
}

/** 0.01초 단위로 반올림 */
export function roundTime(sec: number): number {
  return Math.round(sec * 100) / 100;
}

export function roundTo(value: number, digits = 1): number {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

export function easeInOut(u: number): number {
  return u * u * (3 - 2 * u);
}

/** 배열을 코드 포인트 기준 글자 수로 센다. (이모지·한글 조합 대응) */
export function charLength(text: string): number {
  return Array.from(text).length;
}

export function truncateChars(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return chars.slice(0, max).join("");
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** M:SS 또는 M:SS.s 형식 */
export function formatClock(sec: number, decimals = 0): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const factor = 10 ** decimals;
  const totalTenths = Math.round(safe * factor);
  const whole = Math.floor(totalTenths / factor);
  const minutes = Math.floor(whole / 60);
  const seconds = whole % 60;
  if (decimals === 0) {
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }
  const frac = totalTenths % factor;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${frac}`;
}

export function formatSecondsKo(sec: number, decimals = 1): string {
  return `${sec.toFixed(decimals)}초`;
}

export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
