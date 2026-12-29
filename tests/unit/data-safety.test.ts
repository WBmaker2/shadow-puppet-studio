import { describe, expect, it } from "vitest";
import { createPreset } from "../../src/data/presets";
import { createEmptyProject, uniqueTitle } from "../../src/domain/project";
import { migrateProjectPayload, LATEST_PROJECT_VERSION } from "../../src/domain/migrations";
import { MAX_PROJECTS, MAX_SAVED_PUPPETS, type Settings, type SubtitleStyle } from "../../src/domain/types";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  backupFilename,
  backupSettingsFrom,
  createBackupPayload,
  parseBackupJson,
  planBackupRestore,
  serializeBackup,
} from "../../src/export/backup";
import { DEFAULT_SETTINGS } from "../../src/storage/local";
import { parseProjectJson } from "../../src/export/project-json";
import { createTemplateProject } from "../../src/data/templates";

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  volume: 0.55,
  recordingQuality: "standard",
  playbackRate: 0.5,
  showOnionSkin: true,
  subtitleStyle: "large" as SubtitleStyle,
  lastProjectId: "should-not-be-backed-up",
  onboardingSeen: true,
};

function makeProject(title: string, id?: string) {
  const project = createEmptyProject({ title });
  if (id) project.id = id;
  return project;
}

describe("스키마 마이그레이션", () => {
  it("v0 초기 실험 포맷을 v1로 바꾸고 빠진 기본값을 채운다", () => {
    const originalPuppet: Record<string, unknown> = { name: "옛 인형", parts: [] };
    const v0 = {
      format: "shadow-puppet",
      id: "old-project",
      title: "초기 실험",
      puppets: [originalPuppet],
      effects: ["bell", { id: "fx-1", kind: "drum", timeSec: 2 }],
      subtitles: [],
      tracks: [],
      durationSec: 12,
    };
    const migrated = migrateProjectPayload(v0) as Record<string, any>;
    expect(migrated.version).toBe(LATEST_PROJECT_VERSION);
    expect(migrated.id).toBe("old-project");
    expect(migrated.soundEnabled).toBe(true);
    expect(migrated.props).toEqual([]);
    expect(migrated.puppets[0].root).toEqual({ x: 430, y: 310, scale: 1, flipX: false });
    expect(migrated.effects).toHaveLength(2);
    expect(migrated.effects[0].kind).toBe("bell");
    expect(typeof migrated.effects[0].id).toBe("string");
    expect(migrated.effects[0].timeSec).toBe(0);
    expect(migrated.effects[1]).toEqual({ id: "fx-1", kind: "drum", timeSec: 2 });
    expect(typeof migrated.createdAt).toBe("number");
    // 원본은 바뀌지 않는다.
    expect(originalPuppet.root).toBeUndefined();
  });

  it("version이 없는 프로젝트도 v0로 보고 변환하며, 잘못된 형식·미래 버전은 그대로 둔다", () => {
    const noVersion = migrateProjectPayload({ format: "shadow-puppet", title: "버전 없음" }) as Record<string, any>;
    expect(noVersion.version).toBe(2);
    expect(noVersion.title).toBe("버전 없음");
    // v0 → v1 → v2 연쇄 마이그레이션으로 연출 기본값도 채워진다.
    expect(noVersion.intro).toBe("none");
    expect(noVersion.camera).toEqual({ zoom: 1, x: 480, y: 270 });

    const foreign = { format: "other", version: 0 };
    expect(migrateProjectPayload(foreign)).toBe(foreign);

    const future = { format: "shadow-puppet", version: 99, title: "미래" };
    expect(migrateProjectPayload(future)).toBe(future);

    expect(migrateProjectPayload("not an object")).toBe("not an object");
  });

  it("프로젝트 JSON 가져오기에서 v0 페이로드가 마이그레이션을 거쳐 통과한다", () => {
    const v0 = {
      format: "shadow-puppet",
      version: 0,
      id: "legacy-1",
      title: "옛 공연",
      durationSec: 15,
      background: "moon",
      props: [],
      puppets: [],
      tracks: [],
      subtitles: [],
      effects: ["wind"],
      createdAt: 1,
      updatedAt: 2,
    };
    const parsed = parseProjectJson(JSON.stringify(v0));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.project.version).toBe(2);
      expect(parsed.project.soundEnabled).toBe(true);
      expect(parsed.project.intro).toBe("none");
      expect(parsed.project.effects[0].kind).toBe("wind");
    }
  });
});

describe("전체 백업 생성·검증", () => {
  it("공연·내 인형·설정을 백업으로 만들고 다시 읽으면 왕복이 같다", () => {
    const projects = [createTemplateProject("sun-moon"), makeProject("두 번째")];
    const puppets = [createPreset("cat"), createPreset("dragon")];
    const backup = createBackupPayload(projects, puppets, settings);
    expect(backup.format).toBe(BACKUP_FORMAT);
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup.settings.recordingQuality).toBe("standard");
    expect(backup.settings.playbackRate).toBe(0.5);
    // 기기별 값(lastProjectId, onboardingSeen)은 백업에 담지 않는다.
    expect("lastProjectId" in backup.settings).toBe(false);
    expect("onboardingSeen" in backup.settings).toBe(false);
    expect(backupSettingsFrom(settings).volume).toBe(0.55);

    const text = serializeBackup(backup);
    const parsed = parseBackupJson(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.projects.map((p) => p.id)).toEqual(projects.map((p) => p.id));
    expect(parsed.backup.projects[0].puppets.length).toBe(projects[0].puppets.length);
    expect(parsed.backup.puppets.map((p) => p.name)).toEqual(["고양이", "용"]);
    expect(parsed.backup.settings).toEqual(backup.settings);
    expect(parsed.backup.exportedAt).toBe(backup.exportedAt);
  });

  it("잘못된 형식·버전·개수 초과·손상된 JSON을 문장으로 거부한다", () => {
    expect(parseBackupJson("{broken").ok).toBe(false);
    expect(parseBackupJson("[]").ok).toBe(false);
    expect(parseBackupJson(JSON.stringify({ format: "other", version: 1 })).ok).toBe(false);
    const base = createBackupPayload([], [], DEFAULT_SETTINGS);
    expect(parseBackupJson(JSON.stringify({ ...base, version: 2 })).ok).toBe(false);
    expect(parseBackupJson(JSON.stringify({ ...base, projects: "nope" })).ok).toBe(false);

    const tooManyProjects = {
      ...base,
      projects: Array.from({ length: MAX_PROJECTS + 1 }, (_, i) => makeProject(`공연 ${i}`, `p-${i}`)),
    };
    const resProjects = parseBackupJson(JSON.stringify(tooManyProjects));
    expect(resProjects.ok).toBe(false);
    if (!resProjects.ok) expect(resProjects.error).toContain("10개");

    const tooManyPuppets = {
      ...base,
      puppets: Array.from({ length: MAX_SAVED_PUPPETS + 1 }, () => createPreset("rabbit")),
    };
    expect(parseBackupJson(JSON.stringify(tooManyPuppets)).ok).toBe(false);

    const duplicate = { ...base, projects: [makeProject("같음", "same-id"), makeProject("같음2", "same-id")] };
    const resDup = parseBackupJson(JSON.stringify(duplicate));
    expect(resDup.ok).toBe(false);
    if (!resDup.ok) expect(resDup.error).toContain("같은 id");

    const oneBad = { ...base, projects: [{ ...makeProject("망가짐"), title: "" }] };
    const resBad = parseBackupJson(JSON.stringify(oneBad));
    expect(resBad.ok).toBe(false);
    if (!resBad.ok) expect(resBad.error).toContain("잘못된");
  });

  it("5MB를 넘는 백업 파일은 읽기 전에 거부한다", () => {
    const huge = "x".repeat(MAX_BACKUP_BYTES + 10);
    const result = parseBackupJson(`{"format":"shadow-puppet-backup","padding":"${huge}"}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("5MB");
  });

  it("잘못된 설정 값은 안전한 기본값으로 정리한다", () => {
    const base = createBackupPayload([], [], DEFAULT_SETTINGS);
    const parsed = parseBackupJson(
      JSON.stringify({ ...base, settings: { volume: 5, subtitleStyle: "huge", subtitleBgOpacity: 0, recordingQuality: "8k", playbackRate: 2 } }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.settings).toEqual({
      volume: 1,
      defaultSoundEnabled: true,
      subtitleStyle: "basic",
      subtitleBgOpacity: 0.8,
      showOnionSkin: false,
      recordingQuality: "high",
      playbackRate: 1,
      highContrast: false,
      largeText: false,
      subtitleOutline: "normal",
      bilingual: false,
    });
  });

  it("백업 파일 이름은 날짜가 들어간 JSON 파일이다", () => {
    const name = backupFilename(new Date(2026, 11, 28, 9, 0, 0));
    expect(name).toBe("shadow-puppet_backup_20261228.json");
  });
});

describe("백업 복원 계획(합치기·바꾸기)", () => {
  it("바꾸기는 기존 데이터를 버리고 백업 내용으로 완전히 교체한다", () => {
    const existing = [makeProject("지금 공연", "now-1")];
    const backup = createBackupPayload([makeProject("백업 공연", "bk-1")], [createPreset("bird")], settings);
    const plan = planBackupRestore(backup, existing, [createPreset("tree")], "replace");
    expect(plan.projects.map((p) => p.title)).toEqual(["백업 공연"]);
    expect(plan.puppets.map((p) => p.name)).toEqual(["새"]);
    expect(plan.addedProjects).toBe(1);
    expect(plan.skippedProjects).toBe(0);
    // 깊은 복사라 백업 원본과 분리되어 있다.
    plan.projects[0].title = "바꿈";
    expect(backup.projects[0].title).toBe("백업 공연");
  });

  it("합치기는 기존 데이터를 유지하고 id가 겹치면 새 id·이름을 붙여 정원까지 추가한다", () => {
    const existing = [makeProject("공연 A", "shared-id"), makeProject("공연 B", "b-id")];
    const existingPuppets = [createPreset("rabbit")];
    existingPuppets[0].id = "lib-shared";
    existingPuppets[0].name = "토끼";
    const incomingPuppet = createPreset("rabbit");
    incomingPuppet.id = "lib-shared";
    incomingPuppet.name = "토끼";
    const backup = createBackupPayload(
      [makeProject("공연 A", "shared-id"), makeProject("공연 C", "c-id")],
      [incomingPuppet],
      settings,
    );
    const plan = planBackupRestore(backup, existing, existingPuppets, "merge");
    expect(plan.projects).toHaveLength(4);
    expect(plan.addedProjects).toBe(2);
    const collided = plan.projects[2];
    expect(collided.id).not.toBe("shared-id");
    expect(collided.title).toBe(uniqueTitle("공연 A", " (가져옴)"));
    expect(plan.projects[3].id).toBe("c-id");
    expect(plan.projects.map((p) => p.id).filter((id) => id === "shared-id")).toHaveLength(1);
    expect(plan.puppets).toHaveLength(2);
    expect(plan.puppets[1].id).not.toBe("lib-shared");
    expect(plan.puppets[1].name).toBe("토끼 2");
    expect(plan.addedPuppets).toBe(1);
  });

  it("합치기에서 정원(공연 10·인형 20)을 넘는 항목은 세어 두고 건너뛴다", () => {
    const existing = Array.from({ length: MAX_PROJECTS - 1 }, (_, i) => makeProject(`기존 ${i}`, `ex-${i}`));
    const existingPuppets = Array.from({ length: MAX_SAVED_PUPPETS - 2 }, () => createPreset("bird"));
    const backup = createBackupPayload(
      [makeProject("새 1", "n-1"), makeProject("새 2", "n-2"), makeProject("새 3", "n-3")],
      [createPreset("cat"), createPreset("cat"), createPreset("cat")],
      settings,
    );
    const plan = planBackupRestore(backup, existing, existingPuppets, "merge");
    expect(plan.projects).toHaveLength(MAX_PROJECTS);
    expect(plan.addedProjects).toBe(1);
    expect(plan.skippedProjects).toBe(2);
    expect(plan.puppets).toHaveLength(MAX_SAVED_PUPPETS);
    expect(plan.addedPuppets).toBe(2);
    expect(plan.skippedPuppets).toBe(1);
  });
});
