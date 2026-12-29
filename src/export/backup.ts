import { clamp, deepClone, isFiniteNumber, truncateChars } from "../domain/math";
import { uid } from "../domain/ids";
import { uniquePuppetName, uniqueTitle } from "../domain/project";
import {
  MAX_PROJECTS,
  MAX_SAVED_PUPPETS,
  type NarrationClip,
  type Project,
  type Puppet,
  type RecordingQuality,
  type Settings,
  type SubtitleOutline,
  type SubtitleStyle,
} from "../domain/types";
import { dateStamp } from "./download";
import { validateProjectPayload, validatePuppetInput } from "./project-json";

export const MAX_BACKUP_BYTES = 5_000_000;
export const MAX_BACKUP_NARRATION_CLIPS = 60;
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
  | "highContrast"
  | "largeText"
  | "subtitleOutline"
  | "bilingual"
>;

/** 백업 파일에 담기는 내레이션 클립 (오디오를 base64로) */
export type BackupNarrationClip = {
  projectId: string;
  cueId: string;
  mime: string;
  durationSec: number;
  createdAt: number;
  dataBase64: string;
};

export type BackupPayload = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: number;
  projects: Project[];
  puppets: Puppet[];
  settings: BackupSettings;
  /** 사전 녹음 내레이션 (없는 백업 파일도 허용) */
  narration: BackupNarrationClip[];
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
    highContrast: Boolean(settings.highContrast),
    largeText: Boolean(settings.largeText),
    subtitleOutline: settings.subtitleOutline === "strong" ? "strong" : "normal",
    bilingual: Boolean(settings.bilingual),
  };
}

export function createBackupPayload(
  projects: Project[],
  puppets: Puppet[],
  settings: Settings,
  narration: BackupNarrationClip[] = [],
): BackupPayload {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    projects: deepClone(projects),
    puppets: deepClone(puppets),
    settings: backupSettingsFrom(settings),
    narration: deepClone(narration),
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
  const subtitleOutline: SubtitleOutline = obj.subtitleOutline === "strong" ? "strong" : "normal";
  return {
    volume: isFiniteNumber(obj.volume) ? clamp(obj.volume, 0, 1) : 0.8,
    defaultSoundEnabled: typeof obj.defaultSoundEnabled === "boolean" ? obj.defaultSoundEnabled : true,
    subtitleStyle,
    subtitleBgOpacity: isFiniteNumber(obj.subtitleBgOpacity) ? clamp(obj.subtitleBgOpacity, 0.8, 1) : 0.84,
    showOnionSkin: typeof obj.showOnionSkin === "boolean" ? obj.showOnionSkin : false,
    recordingQuality,
    playbackRate: obj.playbackRate === 0.5 ? 0.5 : 1,
    highContrast: typeof obj.highContrast === "boolean" ? obj.highContrast : false,
    largeText: typeof obj.largeText === "boolean" ? obj.largeText : false,
    subtitleOutline,
    bilingual: typeof obj.bilingual === "boolean" ? obj.bilingual : false,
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
  const narration: BackupNarrationClip[] = [];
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
    if (obj.narration !== undefined) {
      if (!Array.isArray(obj.narration)) {
        return { ok: false, error: "백업 파일의 내레이션 목록이 올바르지 않아요." };
      }
      if (obj.narration.length > MAX_BACKUP_NARRATION_CLIPS) {
        return { ok: false, error: `백업에 내레이션이 ${MAX_BACKUP_NARRATION_CLIPS}개를 넘어 복원할 수 없어요.` };
      }
      for (const rawClip of obj.narration) {
        if (typeof rawClip !== "object" || rawClip === null || Array.isArray(rawClip)) {
          return { ok: false, error: "백업 파일에 잘못된 내레이션 항목이 있어요." };
        }
        const item = rawClip as Record<string, unknown>;
        const projectId = typeof item.projectId === "string" ? item.projectId : "";
        const cueId = typeof item.cueId === "string" ? item.cueId : "";
        const mime = typeof item.mime === "string" ? item.mime : "";
        const dataBase64 = typeof item.dataBase64 === "string" ? item.dataBase64 : "";
        if (
          !projectId ||
          projectId.length > 80 ||
          !cueId ||
          cueId.length > 80 ||
          // MediaRecorder는 'audio/webm;codecs=opus'처럼 코덱 매개변수를 붙이기도 한다.
          !/^audio\/[a-z0-9.+-]+(?:;\s*[a-z0-9.+-]+=[a-z0-9.+-]+)*$/i.test(mime) ||
          mime.length > 60 ||
          !isFiniteNumber(item.durationSec) ||
          item.durationSec < 0.05 ||
          item.durationSec > 30 ||
          !isFiniteNumber(item.createdAt) ||
          dataBase64.length === 0 ||
          dataBase64.length > 2_800_000 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)
        ) {
          return { ok: false, error: "백업 파일에 잘못된 내레이션 항목이 있어요." };
        }
        narration.push({
          projectId,
          cueId,
          mime,
          durationSec: item.durationSec,
          createdAt: item.createdAt,
          dataBase64,
        });
      }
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
      narration,
    },
  };
}

/* ───────────────────────── 내레이션 base64 변환 ───────────────────────── */

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** IndexedDB의 내레이션 클립을 백업용 base64 항목으로 바꾼다. */
export async function encodeBackupNarration(
  clips: NarrationClip[],
  allowedProjectIds?: Set<string>,
): Promise<BackupNarrationClip[]> {
  const out: BackupNarrationClip[] = [];
  for (const clip of clips) {
    if (allowedProjectIds && !allowedProjectIds.has(clip.projectId)) continue;
    const buffer = new Uint8Array(await clip.blob.arrayBuffer());
    out.push({
      projectId: clip.projectId,
      cueId: clip.cueId,
      mime: clip.mime,
      durationSec: Math.round(clip.durationSec * 100) / 100,
      createdAt: clip.createdAt,
      dataBase64: bytesToBase64(buffer),
    });
  }
  return out;
}

/**
 * 백업의 base64 내레이션을 Blob 클립으로 되돌린다.
 * idMap은 백업의 프로젝트 id → 이 기기에 저장될 프로젝트 id (합치기에서 id가 바뀐 경우 대비).
 */
export function decodeBackupNarration(
  entries: BackupNarrationClip[],
  idMap: Map<string, string>,
): NarrationClip[] {
  const clips: NarrationClip[] = [];
  for (const entry of entries) {
    const projectId = idMap.get(entry.projectId);
    if (!projectId) continue;
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(entry.dataBase64);
    } catch {
      continue;
    }
    clips.push({
      id: `${projectId}:${entry.cueId}`,
      projectId,
      cueId: entry.cueId,
      blob: new Blob([new Uint8Array(bytes)], { type: entry.mime }),
      mime: entry.mime,
      durationSec: entry.durationSec,
      createdAt: entry.createdAt,
    });
  }
  return clips;
}

export type RestorePlan = {
  projects: Project[];
  puppets: Puppet[];
  addedProjects: number;
  skippedProjects: number;
  addedPuppets: number;
  skippedPuppets: number;
  /** 백업 프로젝트 id → 이 기기의 프로젝트 id (건너뛴 공연은 없음) */
  idMap: Map<string, string>;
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
  const idMap = new Map<string, string>();
  if (mode === "replace") {
    for (const project of backup.projects) idMap.set(project.id, project.id);
    return {
      projects: deepClone(backup.projects),
      puppets: deepClone(backup.puppets),
      addedProjects: backup.projects.length,
      skippedProjects: 0,
      addedPuppets: backup.puppets.length,
      skippedPuppets: 0,
      idMap,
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
    const originalId = incoming.id;
    const copy = deepClone(incoming);
    if (usedIds.has(copy.id)) {
      copy.id = uid("project");
      copy.title = uniqueTitle(copy.title, " (가져옴)");
    }
    idMap.set(originalId, copy.id);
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

  return { projects, puppets, addedProjects, skippedProjects, addedPuppets, skippedPuppets, idMap };
}
