import { clamp, deepClone, isFiniteNumber, truncateChars } from "../domain/math";
import { uid } from "../domain/ids";
import { uniquePuppetName, uniqueTitle } from "../domain/project";
import {
  MAX_PROJECTS,
  MAX_SAVED_PUPPETS,
  type Project,
  type Puppet,
  type RecordingQuality,
  type Settings,
  type SubtitleStyle,
} from "../domain/types";
import { dateStamp } from "./download";
import { validateProjectPayload, validatePuppetInput } from "./project-json";

export const MAX_BACKUP_BYTES = 5_000_000;
export const BACKUP_FORMAT = "shadow-puppet-backup";
export const BACKUP_VERSION = 1;

export type BackupSettings = Pick<
  Settings,
  | "volume"
  | "defaultSoundEnabled"
  | "subtitleStyle"
  | "subtitleBgOpacity"
  | "showOnionSkin"
  | "recordingQuality"
  | "playbackRate"
>;

export type BackupPayload = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: number;
  projects: Project[];
  puppets: Puppet[];
  settings: BackupSettings;
};

export type BackupParseResult =
  | { ok: true; backup: BackupPayload }
  | { ok: false; error: string };

export function backupSettingsFrom(settings: Settings): BackupSettings {
  return {
    volume: clamp(settings.volume, 0, 1),
    defaultSoundEnabled: settings.defaultSoundEnabled,
    subtitleStyle: settings.subtitleStyle,
    subtitleBgOpacity: clamp(settings.subtitleBgOpacity, 0.8, 1),
    showOnionSkin: settings.showOnionSkin,
    recordingQuality: settings.recordingQuality,
    playbackRate: settings.playbackRate === 0.5 ? 0.5 : 1,
  };
}

export function createBackupPayload(projects: Project[], puppets: Puppet[], settings: Settings): BackupPayload {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    projects: deepClone(projects),
    puppets: deepClone(puppets),
    settings: backupSettingsFrom(settings),
  };
}

export function serializeBackup(payload: BackupPayload): string {
  return JSON.stringify(payload, null, 2);
}

export function backupFilename(date = new Date()): string {
  return `shadow-puppet_backup_${dateStamp(date)}.json`;
}

function sanitizeBackupSettings(raw: unknown): BackupSettings {
  const obj = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const subtitleStyle: SubtitleStyle = obj.subtitleStyle === "large" ? "large" : "basic";
  const recordingQuality: RecordingQuality = obj.recordingQuality === "standard" ? "standard" : "high";
  return {
    volume: isFiniteNumber(obj.volume) ? clamp(obj.volume, 0, 1) : 0.8,
    defaultSoundEnabled: typeof obj.defaultSoundEnabled === "boolean" ? obj.defaultSoundEnabled : true,
    subtitleStyle,
    subtitleBgOpacity: isFiniteNumber(obj.subtitleBgOpacity) ? clamp(obj.subtitleBgOpacity, 0.8, 1) : 0.84,
    showOnionSkin: typeof obj.showOnionSkin === "boolean" ? obj.showOnionSkin : false,
    recordingQuality,
    playbackRate: obj.playbackRate === 0.5 ? 0.5 : 1,
  };
}

/** 전체 백업 텍스트를 검증하고 정규화된 백업 객체를 돌려준다. */
export function parseBackupJson(text: string): BackupParseResult {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_BACKUP_BYTES) {
    return {
      ok: false,
      error: "백업 파일이 5MB를 넘어 복원할 수 없어요. 공연 수를 줄여 다시 백업해 주세요.",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "백업 파일을 읽을 수 없어요. JSON 형식이 올바른지 확인해 주세요." };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: "그림자 인형극 스튜디오 전체 백업 파일이 아니에요." };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT) {
    return { ok: false, error: "그림자 인형극 스튜디오 전체 백업 파일이 아니에요. 파일 형식을 확인해 주세요." };
  }
  if (obj.version !== BACKUP_VERSION) {
    return { ok: false, error: "지원하지 않는 백업 버전이에요. 백업 버전 1 파일만 복원할 수 있어요." };
  }
  if (!Array.isArray(obj.projects) || !Array.isArray(obj.puppets)) {
    return { ok: false, error: "백업 파일에 공연 목록이나 인형 보관함이 빠져 있어요." };
  }
  if (obj.projects.length > MAX_PROJECTS) {
    return { ok: false, error: `백업에 공연이 ${MAX_PROJECTS}개를 넘어 복원할 수 없어요.` };
  }
  if (obj.puppets.length > MAX_SAVED_PUPPETS) {
    return { ok: false, error: `백업에 내 인형이 ${MAX_SAVED_PUPPETS}개를 넘어 복원할 수 없어요.` };
  }
  const projects: Project[] = [];
  const restoredPuppets: Puppet[] = [];
  try {
    for (const rawProject of obj.projects) {
      // 백업 안의 프로젝트는 저장 형식(Project)이므로 검증기가 기대하는 format을 붙여 변환한다.
      const candidate =
        typeof rawProject === "object" && rawProject !== null && !Array.isArray(rawProject)
          ? { format: "shadow-puppet", ...(rawProject as Record<string, unknown>) }
          : rawProject;
      projects.push(validateProjectPayload(candidate));
    }
    for (const rawPuppet of obj.puppets) restoredPuppets.push(validatePuppetInput(rawPuppet));
    if (new Set(projects.map((p) => p.id)).size !== projects.length) {
      return { ok: false, error: "백업 안에 같은 id의 공연이 두 번 들어 있어요." };
    }
    if (new Set(restoredPuppets.map((p) => p.id)).size !== restoredPuppets.length) {
      return { ok: false, error: "백업 안에 같은 id의 내 인형이 두 번 들어 있어요." };
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : "내용을 확인할 수 없어요.";
    return { ok: false, error: `백업 파일에 잘못된 공연이나 인형이 있어요. (${reason})` };
  }
  return {
    ok: true,
    backup: {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: isFiniteNumber(obj.exportedAt) ? obj.exportedAt : Date.now(),
      projects,
      puppets: restoredPuppets,
      settings: sanitizeBackupSettings(obj.settings),
    },
  };
}

export type RestorePlan = {
  projects: Project[];
  puppets: Puppet[];
  addedProjects: number;
  skippedProjects: number;
  addedPuppets: number;
  skippedPuppets: number;
};

/**
 * 백업을 현재 기기 데이터에 합치거나 덮어쓰는 계획을 만든다.
 * - replace: 기존 데이터를 모두 백업 내용으로 바꾼다.
 * - merge: 기존 데이터를 유지하고, id가 겹치면 새 id와 이름을 붙여 정원(공연 10·인형 20)까지 추가한다.
 */
export function planBackupRestore(
  backup: BackupPayload,
  existingProjects: Project[],
  existingPuppets: Puppet[],
  mode: "merge" | "replace",
): RestorePlan {
  if (mode === "replace") {
    return {
      projects: deepClone(backup.projects),
      puppets: deepClone(backup.puppets),
      addedProjects: backup.projects.length,
      skippedProjects: 0,
      addedPuppets: backup.puppets.length,
      skippedPuppets: 0,
    };
  }
  const projects = deepClone(existingProjects);
  const usedIds = new Set(projects.map((p) => p.id));
  const now = Date.now();
  let addedProjects = 0;
  let skippedProjects = 0;
  for (const incoming of backup.projects) {
    if (projects.length >= MAX_PROJECTS) {
      skippedProjects += 1;
      continue;
    }
    const copy = deepClone(incoming);
    if (usedIds.has(copy.id)) {
      copy.id = uid("project");
      copy.title = uniqueTitle(copy.title, " (가져옴)");
    }
    usedIds.add(copy.id);
    copy.updatedAt = now;
    projects.push(copy);
    addedProjects += 1;
  }

  const puppets = deepClone(existingPuppets);
  const usedPuppetIds = new Set(puppets.map((p) => p.id));
  let addedPuppets = 0;
  let skippedPuppets = 0;
  for (const incoming of backup.puppets) {
    if (puppets.length >= MAX_SAVED_PUPPETS) {
      skippedPuppets += 1;
      continue;
    }
    const copy = deepClone(incoming);
    if (usedPuppetIds.has(copy.id)) copy.id = uid("lib");
    copy.name = uniquePuppetName(puppets, truncateChars(copy.name, 20), 20);
    usedPuppetIds.add(copy.id);
    puppets.push(copy);
    addedPuppets += 1;
  }

  return { projects, puppets, addedProjects, skippedProjects, addedPuppets, skippedPuppets };
}
