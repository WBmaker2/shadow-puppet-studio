/** 모둠 관찰표 작성 내용 (이 기기의 localStorage에만 저장) */
export type ObservationRating = "good" | "ok" | "practice";

export type ObservationEntry = {
  groupName: string;
  date: string;
  observer: string;
  /** 항목 index → 평가 (없으면 null) */
  ratings: Record<number, ObservationRating>;
  /** 항목 index → 한 줄 메모 */
  memo: Record<number, string>;
  updatedAt: number;
};

export const OBSERVATION_STORAGE_KEY = "shadow-puppet-studio:v1:observation";
export const OBSERVATION_RATING_LABELS: Record<ObservationRating, string> = {
  good: "잘함",
  ok: "보통",
  practice: "더 연습",
};
export const OBSERVATION_RATINGS: ObservationRating[] = ["good", "ok", "practice"];

export function emptyObservation(): ObservationEntry {
  return { groupName: "", date: "", observer: "", ratings: {}, memo: {}, updatedAt: 0 };
}

export function loadObservation(): ObservationEntry {
  const base = emptyObservation();
  try {
    const raw = localStorage.getItem(OBSERVATION_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<ObservationEntry>;
    if (typeof parsed !== "object" || parsed === null) return base;
    const entry: ObservationEntry = {
      groupName: typeof parsed.groupName === "string" ? parsed.groupName.slice(0, 30) : "",
      date: typeof parsed.date === "string" ? parsed.date.slice(0, 20) : "",
      observer: typeof parsed.observer === "string" ? parsed.observer.slice(0, 20) : "",
      ratings: {},
      memo: {},
      updatedAt: typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    };
    if (typeof parsed.ratings === "object" && parsed.ratings !== null) {
      for (const [key, value] of Object.entries(parsed.ratings)) {
        const index = Number(key);
        if (!Number.isInteger(index) || index < 0) continue;
        if (value === "good" || value === "ok" || value === "practice") entry.ratings[index] = value;
      }
    }
    if (typeof parsed.memo === "object" && parsed.memo !== null) {
      for (const [key, value] of Object.entries(parsed.memo)) {
        const index = Number(key);
        if (!Number.isInteger(index) || index < 0 || typeof value !== "string") continue;
        const clean = value.slice(0, 80);
        if (clean.trim().length > 0) entry.memo[index] = clean;
      }
    }
    return entry;
  } catch {
    return base;
  }
}

export function saveObservation(entry: ObservationEntry): ObservationEntry {
  const ratings: Record<number, ObservationRating> = {};
  for (const [key, value] of Object.entries(entry.ratings)) {
    const index = Number(key);
    if (Number.isInteger(index) && index >= 0 && (value === "good" || value === "ok" || value === "practice")) {
      ratings[index] = value;
    }
  }
  const memo: Record<number, string> = {};
  for (const [key, value] of Object.entries(entry.memo)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || typeof value !== "string") continue;
    const clean = value.slice(0, 80);
    if (clean.trim().length > 0) memo[index] = clean;
  }
  const next: ObservationEntry = {
    groupName: entry.groupName.slice(0, 30),
    date: entry.date.slice(0, 20),
    observer: entry.observer.slice(0, 20),
    ratings,
    memo,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(OBSERVATION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 저장 실패해도 화면 입력은 유지한다.
  }
  return next;
}

/** 관찰표에 저장된 항목이 하나라도 있는지 */
export function hasObservationContent(entry: ObservationEntry): boolean {
  return (
    entry.groupName.trim().length > 0 ||
    entry.observer.trim().length > 0 ||
    entry.date.trim().length > 0 ||
    Object.keys(entry.ratings).length > 0 ||
    Object.values(entry.memo).some((text) => text.trim().length > 0)
  );
}
