/** 고유 ID 생성 (crypto.randomUUID 우선, 미지원 환경 폴백) */
export function uid(prefix = ""): string {
  let core: string;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    core = crypto.randomUUID();
  } else {
    const rnd = () => Math.random().toString(36).slice(2, 10);
    core = `${Date.now().toString(36)}-${rnd()}-${rnd()}`;
  }
  return prefix ? `${prefix}-${core}` : core;
}
