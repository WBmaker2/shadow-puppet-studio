import { clamp, deepClone } from "../domain/math";
import { uid } from "../domain/ids";
import { validatePuppetInput } from "../export/project-json";
import {
  MAX_SAVED_PUPPETS,
  type Puppet,
  type Settings,
  type SubtitleStyle,
} from "../domain/types";

export const SETTINGS_KEY = "shadow-puppet-studio:v1:settings";
export const SAVED_PUPPETS_KEY = "shadow-puppet-studio:v1:puppets";

export const DEFAULT_SETTINGS: Settings = {
  volume: 0.8,
  defaultSoundEnabled: true,
  lastProjectId: null,
  subtitleStyle: "basic",
  subtitleBgOpacity: 0.84,
  showOnionSkin: false,
  recordingQuality: "high",
  onboardingSeen: false,
  playbackRate: 1,
  lastBackupAt: null,
  highContrast: false,
  largeText: false,
  subtitleOutline: "normal",
  bilingual: false,
};

export class SavedPuppetLimitError extends Error {
  constructor() {
    super("내 인형은 최대 20개까지 저장할 수 있어요. 보관함에서 쓰지 않는 인형을 삭제해 주세요.");
    this.name = "SavedPuppetLimitError";
  }
}

export class LocalStorageError extends Error {
  constructor() {
    super("이 브라우저의 보관함에 저장하지 못했어요. 저장 공간이 부족하거나 시크릿 모드일 수 있어요.");
    this.name = "LocalStorageError";
  }
}

function sanitizeSettings(raw: unknown): Settings {
  const obj = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<Settings>;
  const volume = typeof obj.volume === "number" && Number.isFinite(obj.volume)
    ? clamp(obj.volume, 0, 1)
    : DEFAULT_SETTINGS.volume;
  const defaultSoundEnabled = typeof obj.defaultSoundEnabled === "boolean"
    ? obj.defaultSoundEnabled
    : DEFAULT_SETTINGS.defaultSoundEnabled;
  const lastProjectId = typeof obj.lastProjectId === "string" && obj.lastProjectId.length > 0
    ? obj.lastProjectId
    : null;
  const subtitleStyle: SubtitleStyle = obj.subtitleStyle === "large" ? "large" : "basic";
  const subtitleBgOpacity = typeof obj.subtitleBgOpacity === "number" && Number.isFinite(obj.subtitleBgOpacity)
    ? clamp(obj.subtitleBgOpacity, 0.8, 1)
    : DEFAULT_SETTINGS.subtitleBgOpacity;
  const showOnionSkin = typeof obj.showOnionSkin === "boolean"
    ? obj.showOnionSkin
    : DEFAULT_SETTINGS.showOnionSkin;
  const recordingQuality = obj.recordingQuality === "standard" ? "standard" : "high";
  const onboardingSeen = typeof obj.onboardingSeen === "boolean"
    ? obj.onboardingSeen
    : DEFAULT_SETTINGS.onboardingSeen;
  const playbackRate = obj.playbackRate === 0.5 ? 0.5 : 1;
  const lastBackupAt = typeof obj.lastBackupAt === "number" && Number.isFinite(obj.lastBackupAt) && obj.lastBackupAt > 0
    ? obj.lastBackupAt
    : null;
  const highContrast = typeof obj.highContrast === "boolean" ? obj.highContrast : DEFAULT_SETTINGS.highContrast;
  const largeText = typeof obj.largeText === "boolean" ? obj.largeText : DEFAULT_SETTINGS.largeText;
  const subtitleOutline = obj.subtitleOutline === "strong" ? "strong" : "normal";
  const bilingual = typeof obj.bilingual === "boolean" ? obj.bilingual : DEFAULT_SETTINGS.bilingual;
  return {
    volume,
    defaultSoundEnabled,
    lastProjectId,
    subtitleStyle,
    subtitleBgOpacity,
    showOnionSkin,
    recordingQuality,
    onboardingSeen,
    playbackRate,
    lastBackupAt,
    highContrast,
    largeText,
    subtitleOutline,
    bilingual,
  };
}

/** 접근성·표시 설정을 html 클래스에 반영한다. (고대비·글자 크게·한영 병기) */
export function applyDisplaySettings(settings: Pick<Settings, "highContrast" | "largeText" | "bilingual">): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("high-contrast", settings.highContrast);
  root.classList.toggle("text-large", settings.largeText);
  root.classList.toggle("bilingual", settings.bilingual);
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const merged = sanitizeSettings({ ...loadSettings(), ...patch });
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
  } catch {
    // 저장 실패해도 현재 세션의 설정 값은 유지한다.
  }
  applyDisplaySettings(merged);
  return merged;
}

export function loadSavedPuppets(): Puppet[] {
  try {
    const raw = localStorage.getItem(SAVED_PUPPETS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: Puppet[] = [];
    for (const item of parsed.slice(0, MAX_SAVED_PUPPETS)) {
      try {
        result.push(validatePuppetInput(item));
      } catch {
        // 손상된 항목 하나는 건너뛴다.
      }
    }
    return result;
  } catch {
    return [];
  }
}

function persistSavedPuppets(list: Puppet[]): void {
  try {
    localStorage.setItem(SAVED_PUPPETS_KEY, JSON.stringify(list));
  } catch {
    throw new LocalStorageError();
  }
}

/** 보관함에 인형을 추가한다. (최대 20개) */
export function saveSavedPuppet(puppet: Puppet): Puppet[] {
  const list = loadSavedPuppets();
  if (list.length >= MAX_SAVED_PUPPETS) {
    throw new SavedPuppetLimitError();
  }
  const copy = deepClone(puppet);
  if (list.some((p) => p.id === copy.id)) copy.id = uid("lib");
  list.push(copy);
  persistSavedPuppets(list);
  return list;
}

export function deleteSavedPuppet(id: string): Puppet[] {
  const list = loadSavedPuppets().filter((p) => p.id !== id);
  persistSavedPuppets(list);
  return list;
}

/** 전체 백업 복원용: 보관함 목록을 통째로 교체한다. */
export function replaceSavedPuppets(puppets: Puppet[]): Puppet[] {
  if (puppets.length > MAX_SAVED_PUPPETS) throw new SavedPuppetLimitError();
  const list = puppets.map((puppet) => validatePuppetInput(puppet));
  persistSavedPuppets(list);
  return list;
}
