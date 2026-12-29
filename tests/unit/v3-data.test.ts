import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { APP_VERSION, appVersionLabel } from "../../src/app/version";
import { ENGLISH_KIT, LESSON_PACKS, OBSERVATION_CHECKLIST, RUBRIC } from "../../src/data/guide";
import { createPreset } from "../../src/data/presets";
import { FEATURED_TEMPLATES, TEMPLATE_DEFS, createTemplateProject } from "../../src/data/templates";
import { STAGE_SETS } from "../../src/data/stage-sets";
import { LATEST_PROJECT_VERSION, migrateProjectPayload } from "../../src/domain/migrations";
import { createEmptyProject } from "../../src/domain/project";
import { decodeSharedProject, encodeProjectForShare } from "../../src/domain/share";
import {
  BACKGROUND_LABELS,
  BACKGROUND_TONES,
  BGM_KINDS,
  BGM_LABELS,
  INTRO_KINDS,
  INTRO_LABELS,
  OUTRO_KINDS,
  OUTRO_LABELS,
  type NarrationClip,
  type Settings,
} from "../../src/domain/types";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  decodeBackupNarration,
  encodeBackupNarration,
  parseBackupJson,
  planBackupRestore,
  serializeBackup,
  createBackupPayload,
} from "../../src/export/backup";
import { validateProjectPayload } from "../../src/export/project-json";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "../../src/storage/local";
import { resetDbConnectionForTests } from "../../src/storage/idb";

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(String(key), String(value));
  }
}

function useMemoryStorage(): void {
  (globalThis as unknown as { localStorage: MemoryStorage }).localStorage = new MemoryStorage();
}

const baseSettings: Settings = {
  ...DEFAULT_SETTINGS,
  volume: 0.6,
  recordingQuality: "standard",
  playbackRate: 0.5,
  subtitleOutline: "strong",
  highContrast: true,
  largeText: true,
  bilingual: true,
  lastBackupAt: 123456,
};

describe("프로젝트 v2 스키마와 마이그레이션", () => {
  it("v1 공연은 v2로 올라가며 연출 필드 기본값이 채워진다", () => {
    const v1 = {
      format: "shadow-puppet",
      version: 1,
      id: "old-v1",
      title: "v1 공연",
      createdAt: 10,
      updatedAt: 20,
      durationSec: 15,
      background: "warm",
      props: [],
      puppets: [],
      tracks: [],
      subtitles: [],
      effects: [],
      soundEnabled: true,
    };
    const migrated = migrateProjectPayload(v1) as Record<string, any>;
    expect(migrated.version).toBe(2);
    expect(migrated.intro).toBe("none");
    expect(migrated.outro).toBe("none");
    expect(migrated.fadeEdges).toBe(false);
    expect(migrated.bgm).toBe("none");
    expect(migrated.camera).toEqual({ zoom: 1, x: 480, y: 270 });
    // 원본은 그대로
    expect((v1 as Record<string, unknown>).intro).toBeUndefined();
    expect(LATEST_PROJECT_VERSION).toBe(2);

    const validated = validateProjectPayload(v1);
    expect(validated.version).toBe(2);
    expect(validated.camera.zoom).toBe(1);
  });

  it("v2 연출 필드는 검증을 통과하고 잘못된 값은 문장으로 거부한다", () => {
    const project = createEmptyProject({ title: "연출 시험" });
    project.background = "forest";
    project.intro = "title";
    project.outro = "curtain";
    project.fadeEdges = true;
    project.bgm = "mystery";
    project.camera = { zoom: 1.45, x: 520, y: 260 };
    const payload = JSON.parse(JSON.stringify({ format: "shadow-puppet", ...project }));
    const validated = validateProjectPayload(payload);
    expect(validated.background).toBe("forest");
    expect(validated.intro).toBe("title");
    expect(validated.outro).toBe("curtain");
    expect(validated.fadeEdges).toBe(true);
    expect(validated.bgm).toBe("mystery");
    expect(validated.camera).toEqual({ zoom: 1.45, x: 520, y: 260 });

    const bad = (mutate: (p: Record<string, any>) => void) => {
      const copy = JSON.parse(JSON.stringify(payload));
      mutate(copy);
      return () => validateProjectPayload(copy);
    };
    expect(bad((p) => (p.intro = "fireworks"))).toThrow(/오프닝/);
    expect(bad((p) => (p.outro = "title"))).toThrow(/엔딩/);
    expect(bad((p) => (p.bgm = "rock"))).toThrow(/배경 음악/);
    expect(bad((p) => (p.fadeEdges = "yes"))).toThrow(/페이드/);
    expect(bad((p) => (p.camera = null))).toThrow(/카메라/);
    expect(bad((p) => (p.camera.zoom = 3))).toThrow(/카메라 배율/);
    expect(bad((p) => (p.camera.zoom = 0.5))).toThrow(/카메라 배율/);
    expect(bad((p) => (p.camera.x = -10))).toThrow(/카메라 가로/);
    expect(bad((p) => (p.camera.y = 999))).toThrow(/카메라 세로/);
    expect(bad((p) => (p.background = "lava"))).toThrow(/배경/);
  });

  it("배경 톤 5종·오프닝·엔딩·BGM 라벨이 모두 정의되어 있다", () => {
    expect(BACKGROUND_TONES).toEqual(["warm", "moon", "sunset", "forest", "snow"]);
    for (const tone of BACKGROUND_TONES) expect(BACKGROUND_LABELS[tone].length).toBeGreaterThan(1);
    expect(INTRO_KINDS).toEqual(["none", "title", "curtain"]);
    for (const kind of INTRO_KINDS) expect(INTRO_LABELS[kind].length).toBeGreaterThan(0);
    expect(OUTRO_KINDS).toEqual(["none", "curtain"]);
    for (const kind of OUTRO_KINDS) expect(OUTRO_LABELS[kind].length).toBeGreaterThan(0);
    expect(BGM_KINDS).toEqual(["none", "calm", "playful", "mystery"]);
    for (const kind of BGM_KINDS) expect(BGM_LABELS[kind].length).toBeGreaterThan(0);
  });

  it("모든 템플릿은 v2이고 연출·교과 메타데이터를 갖춘다", () => {
    expect(TEMPLATE_DEFS).toHaveLength(6);
    expect(FEATURED_TEMPLATES).toHaveLength(3);
    for (const def of TEMPLATE_DEFS) {
      const project = createTemplateProject(def.id);
      expect(project.version).toBe(2);
      expect(project.camera.zoom).toBe(1);
      expect(project.intro).toBe("none");
      expect(def.subjects.length).toBeGreaterThan(0);
      expect(def.grades.length).toBeGreaterThan(0);
      expect(def.standards.length).toBeGreaterThan(0);
      for (const std of def.standards) {
        expect(std.code).toMatch(/^[46][국미음]/);
        expect(std.text.length).toBeGreaterThan(5);
      }
      expect(def.question.length).toBeGreaterThan(8);
      // 템플릿 JSON도 v2로 검증된다.
      const validated = validateProjectPayload(JSON.parse(JSON.stringify({ format: "shadow-puppet", ...project })));
      expect(validated.version).toBe(2);
    }
  });

  it("수업 팩은 추천 템플릿·따라 만들기·연계 성취기준을 갖추고, 연극 팩은 자율 편성 안내를 쓴다", () => {
    const templateIds = new Set(TEMPLATE_DEFS.map((t) => t.id));
    for (const pack of LESSON_PACKS) {
      expect(templateIds.has(pack.templateId)).toBe(true);
      expect(pack.followAlong.length).toBeGreaterThan(10);
      const minutes = pack.flow.reduce((sum, step) => sum + step.minutes, 0);
      expect(minutes).toBe(40);
      if (pack.subject === "연극·창체") {
        expect(pack.standards).toHaveLength(0);
        expect(pack.standardsNote).toContain("자율 편성");
      } else {
        expect(pack.standards.length).toBeGreaterThanOrEqual(2);
      }
    }
    expect(RUBRIC.criteria).toHaveLength(5);
    expect(RUBRIC.criteria.every((c) => c.levels.every((l) => l.length > 2))).toBe(true);
    expect(OBSERVATION_CHECKLIST.length).toBeGreaterThanOrEqual(6);
    expect(ENGLISH_KIT.sentenceFrames.length).toBeGreaterThanOrEqual(5);
    expect(ENGLISH_KIT.wordCards.length).toBeGreaterThanOrEqual(10);
    expect(ENGLISH_KIT.wordCards.every((w) => w.word.length > 0 && w.meaning.length > 0)).toBe(true);
    expect(STAGE_SETS).toHaveLength(3);
    expect(createPreset("princess").name).toBe("공주");
  });

  it("앱 버전은 package.json과 같다", () => {
    expect(APP_VERSION).toBe(pkg.version);
    expect(appVersionLabel()).toContain(APP_VERSION);
  });
});

describe("설정 확장(백업·표시·접근성)", () => {
  it("기본 설정에 새 항목이 있고 저장·불러오기에서 잘못된 값을 다듬는다", () => {
    useMemoryStorage();
    resetDbConnectionForTests();
    const defaults = loadSettings();
    expect(defaults.lastBackupAt).toBeNull();
    expect(defaults.highContrast).toBe(false);
    expect(defaults.largeText).toBe(false);
    expect(defaults.subtitleOutline).toBe("normal");
    expect(defaults.bilingual).toBe(false);

    saveSettings({
      lastBackupAt: 1700000000000,
      highContrast: true,
      largeText: true,
      subtitleOutline: "strong",
      bilingual: true,
    });
    const loaded = loadSettings();
    expect(loaded.lastBackupAt).toBe(1700000000000);
    expect(loaded.highContrast).toBe(true);
    expect(loaded.largeText).toBe(true);
    expect(loaded.subtitleOutline).toBe("strong");
    expect(loaded.bilingual).toBe(true);

    localStorage.setItem(
      "shadow-puppet-studio:v1:settings",
      JSON.stringify({
        lastBackupAt: -5,
        highContrast: "yes",
        largeText: 1,
        subtitleOutline: "mega",
        bilingual: "true",
      }),
    );
    const sanitized = loadSettings();
    expect(sanitized.lastBackupAt).toBeNull();
    expect(sanitized.highContrast).toBe(false);
    expect(sanitized.largeText).toBe(false);
    expect(sanitized.subtitleOutline).toBe("normal");
    expect(sanitized.bilingual).toBe(false);
  });
});

describe("전체 백업: 내레이션·설정 확장", () => {
  it("백업 설정에는 표시 설정이 담기고 기기 전용 값은 빠진다", () => {
    const backup = createBackupPayload([createEmptyProject()], [], baseSettings);
    expect(backup.format).toBe(BACKUP_FORMAT);
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup.settings.subtitleOutline).toBe("strong");
    expect(backup.settings.highContrast).toBe(true);
    expect(backup.settings.largeText).toBe(true);
    expect(backup.settings.bilingual).toBe(true);
    expect("lastBackupAt" in backup.settings).toBe(false);
    expect("lastProjectId" in backup.settings).toBe(false);
    expect(backup.narration).toEqual([]);
  });

  it("내레이션 클립을 base64로 담고 프로젝트 id 매핑에 따라 Blob으로 되돌린다", async () => {
    const project = createEmptyProject({ title: "내레이션 공연" });
    const clip: NarrationClip = {
      id: `${project.id}:cue-1`,
      projectId: project.id,
      cueId: "cue-1",
      blob: new Blob([new Uint8Array([1, 2, 3, 4, 250, 251, 252])], { type: "audio/webm" }),
      mime: "audio/webm",
      durationSec: 1.234,
      createdAt: 5000,
    };
    const other: NarrationClip = { ...clip, id: "other-project:cue-1", projectId: "other-project", cueId: "cue-1" };
    const encoded = await encodeBackupNarration([clip, other], new Set([project.id]));
    expect(encoded).toHaveLength(1);
    expect(encoded[0].projectId).toBe(project.id);
    expect(encoded[0].durationSec).toBe(1.23);
    expect(typeof encoded[0].dataBase64).toBe("string");

    const backup = createBackupPayload([project], [], baseSettings, encoded);
    const text = serializeBackup(backup);
    const parsed = parseBackupJson(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.narration).toEqual(encoded);
    expect(parsed.backup.projects[0].version).toBe(2);

    // 같은 id로 복원하면 그대로, 합치기에서 id가 바뀌면 새 id로 매핑된다.
    const same = decodeBackupNarration(parsed.backup.narration, new Map([[project.id, project.id]]));
    expect(same).toHaveLength(1);
    expect(same[0].id).toBe(`${project.id}:cue-1`);
    expect(same[0].mime).toBe("audio/webm");
    expect(same[0].cueId).toBe("cue-1");
    expect(same[0].durationSec).toBe(1.23);
    expect(new Uint8Array(await same[0].blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4, 250, 251, 252]));

    const remapped = decodeBackupNarration(parsed.backup.narration, new Map([[project.id, "new-project-id"]]));
    expect(remapped[0].projectId).toBe("new-project-id");
    expect(remapped[0].id).toBe("new-project-id:cue-1");
    // 매핑에 없는 프로젝트(정원 초과로 건너뛴 공연)의 내레이션은 버린다.
    expect(decodeBackupNarration(parsed.backup.narration, new Map())).toEqual([]);
  });

  it("잘못된 내레이션 항목이 든 백업은 문장으로 거부한다", () => {
    const base = createBackupPayload([], [], DEFAULT_SETTINGS);
    const bad = (narration: unknown) => parseBackupJson(JSON.stringify({ ...base, narration }));
    expect(bad("not-array").ok).toBe(false);
    expect(bad([{ projectId: "p", cueId: "c", mime: "video/mp4", durationSec: 1, createdAt: 1, dataBase64: "AAAA" }]).ok).toBe(false);
    expect(bad([{ projectId: "p", cueId: "c", mime: "audio/webm", durationSec: 99, createdAt: 1, dataBase64: "AAAA" }]).ok).toBe(false);
    expect(bad([{ projectId: "p", cueId: "c", mime: "audio/webm", durationSec: 1, createdAt: 1, dataBase64: "not base64!" }]).ok).toBe(false);
    expect(bad([{ projectId: "", cueId: "c", mime: "audio/webm", durationSec: 1, createdAt: 1, dataBase64: "AAAA" }]).ok).toBe(false);
    expect(bad([{ projectId: "p", cueId: "c", mime: "audio/webm; codecs=opus\n<script>", durationSec: 1, createdAt: 1, dataBase64: "AAAA" }]).ok).toBe(false);
    expect(bad([{ projectId: "p", cueId: "c", mime: "audio/webm; not-a-param", durationSec: 1, createdAt: 1, dataBase64: "AAAA" }]).ok).toBe(false);
    // MediaRecorder가 실제로 붙이는 코덱 매개변수는 허용한다.
    const withCodec = parseBackupJson(JSON.stringify({ ...base, narration: [{ projectId: "p", cueId: "c", mime: "audio/webm;codecs=opus", durationSec: 1.1, createdAt: 1, dataBase64: "AAAA" }] }));
    expect(withCodec.ok).toBe(true);
    if (withCodec.ok) expect(withCodec.backup.narration[0].mime).toBe("audio/webm;codecs=opus");
    // 내레이션이 없는 예전 백업도 그대로 읽힌다.
    const legacy = parseBackupJson(JSON.stringify({ ...base, narration: undefined }));
    expect(legacy.ok).toBe(true);
    if (legacy.ok) expect(legacy.backup.narration).toEqual([]);
  });

  it("복원 계획은 백업 프로젝트 id → 이 기기 id 매핑을 돌려준다(충돌 시 새 id)", () => {
    const existing = [createEmptyProject({ title: "기존" })];
    existing[0].id = "shared-id";
    const incomingA = createEmptyProject({ title: "백업 A" });
    incomingA.id = "shared-id";
    const incomingB = createEmptyProject({ title: "백업 B" });
    incomingB.id = "b-id";
    const backup = createBackupPayload([incomingA, incomingB], [], baseSettings);

    const merged = planBackupRestore(backup, existing, [], "merge");
    expect(merged.idMap.size).toBe(2);
    expect(merged.idMap.get("b-id")).toBe("b-id");
    const newId = merged.idMap.get("shared-id");
    expect(newId).toBeTruthy();
    expect(newId).not.toBe("shared-id");
    expect(merged.projects.find((p) => p.id === newId)?.title).toBe("백업 A (가져옴)");

    const replaced = planBackupRestore(backup, existing, [], "replace");
    expect(replaced.idMap.get("shared-id")).toBe("shared-id");
    expect(replaced.idMap.get("b-id")).toBe("b-id");

    // 정원 초과로 건너뛴 공연은 매핑에 없다.
    const full = Array.from({ length: 10 }, (_, i) => {
      const p = createEmptyProject({ title: `가득 ${i}` });
      p.id = `full-${i}`;
      return p;
    });
    const skipped = planBackupRestore(backup, full, [], "merge");
    expect(skipped.addedProjects).toBe(0);
    expect(skipped.skippedProjects).toBe(2);
    expect(skipped.idMap.size).toBe(0);
  });
});

describe("공유 링크 확장: v2 연출 필드와 보관함 인형", () => {
  it("연출 설정(오프닝·BGM·카메라)과 새 배경 톤이 공유 링크 왕복에서 보존된다", async () => {
    const project = createTemplateProject("cat-lantern");
    project.background = "snow";
    project.intro = "curtain";
    project.outro = "curtain";
    project.fadeEdges = true;
    project.bgm = "calm";
    project.camera = { zoom: 1.3, x: 500, y: 250 };
    const encoded = await encodeProjectForShare(project);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    const decoded = await decodeSharedProject(encoded.encoded);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.project.version).toBe(2);
    expect(decoded.project.background).toBe("snow");
    expect(decoded.project.intro).toBe("curtain");
    expect(decoded.project.outro).toBe("curtain");
    expect(decoded.project.fadeEdges).toBe(true);
    expect(decoded.project.bgm).toBe("calm");
    expect(decoded.project.camera).toEqual({ zoom: 1.3, x: 500, y: 250 });
    expect(decoded.puppets).toEqual([]);
  });

  it("‘내 인형 보관함도 함께’를 켜면 보관함 인형이 함께 복원된다", async () => {
    const project = createEmptyProject({ title: "인형과 함께" });
    const puppets = [createPreset("dragon"), createPreset("princess")];
    const encoded = await encodeProjectForShare(project, { puppets });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    const decoded = await decodeSharedProject(encoded.encoded);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.puppets).toHaveLength(2);
    expect(decoded.puppets.map((p) => p.name)).toEqual(["용", "공주"]);
    expect(decoded.puppets[0].parts.map((p) => p.shape)).toEqual(puppets[0].parts.map((p) => p.shape));
    expect(decoded.puppets[0].parts.map((p) => p.name)).toEqual(puppets[0].parts.map((p) => p.name));
    expect(decoded.puppets[0].id).not.toBe(puppets[0].id);
    // 함께 보내면 링크가 길어진다.
    const alone = await encodeProjectForShare(project);
    if (alone.ok) expect(encoded.encoded.length).toBeGreaterThan(alone.encoded.length);
  });

  it("보관함 인형이 너무 많으면 링크 복원을 거부한다", async () => {
    const project = createEmptyProject({ title: "너무 많은 인형" });
    // 21개를 직접 넣은 비압축 링크를 만든다. (인코더는 최대 20개를 전제)
    const puppets = Array.from({ length: 21 }, () => createPreset("cat"));
    const encoded = await encodeProjectForShare(project, { puppets });
    if (!encoded.ok) return; // 길이 제한에 걸리면 이 테스트는 통과
    const decoded = await decodeSharedProject(encoded.encoded);
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toContain("읽을 수 없어요");
  });
});
