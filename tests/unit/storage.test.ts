import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyProject } from "../../src/domain/project";
import { MAX_PROJECTS, MAX_SAVED_PUPPETS } from "../../src/domain/types";
import { createPreset } from "../../src/data/presets";
import {
  countProjects,
  deleteProject,
  getProject,
  getStorageEstimate,
  listProjects,
  ProjectLimitError,
  putProject,
  replaceAllProjects,
  resetDbConnectionForTests,
} from "../../src/storage/idb";
import {
  DEFAULT_SETTINGS,
  deleteSavedPuppet,
  loadSavedPuppets,
  loadSettings,
  replaceSavedPuppets,
  SavedPuppetLimitError,
  saveSavedPuppet,
  saveSettings,
} from "../../src/storage/local";

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(String(key), String(value));
  }
}

async function wipeDb(): Promise<void> {
  const remaining = await listProjects();
  if (remaining.length > 0) await replaceAllProjects([]);
}

beforeEach(async () => {
  resetDbConnectionForTests();
  await wipeDb();
  const storage = new MemoryStorage();
  (globalThis as unknown as { localStorage: MemoryStorage }).localStorage = storage;
  storage.clear();
});

describe("IndexedDB 프로젝트 저장소", () => {
  it("저장·조회·수정·삭제하고 최근 수정 순으로 정렬한다", async () => {
    const a = createEmptyProject({ title: "첫 공연" });
    a.updatedAt = 1000;
    const b = createEmptyProject({ title: "둘째 공연" });
    b.updatedAt = 2000;
    await putProject(a);
    await putProject(b);
    expect(await countProjects()).toBe(2);
    expect((await listProjects()).map((p) => p.title)).toEqual(["둘째 공연", "첫 공연"]);
    expect((await getProject(a.id))?.title).toBe("첫 공연");

    // 같은 id로 다시 저장하면 새 항목이 아니라 수정으로 처리된다.
    const edited = { ...a, title: "고친 공연", updatedAt: 3000 };
    await putProject(edited);
    expect(await countProjects()).toBe(2);
    expect((await listProjects()).map((p) => p.title)).toEqual(["고친 공연", "둘째 공연"]);

    await deleteProject(a.id);
    expect(await countProjects()).toBe(1);
    expect(await getProject(a.id)).toBeUndefined();
  });

  it("새 공연은 10개까지만 저장하고 초과하면 ProjectLimitError를 낸다", async () => {
    for (let i = 0; i < MAX_PROJECTS; i++) {
      const project = createEmptyProject({ title: `공연 ${i + 1}` });
      project.id = `limit-${i}`;
      await putProject(project);
    }
    const extra = createEmptyProject({ title: "열한 번째" });
    await expect(putProject(extra)).rejects.toBeInstanceOf(ProjectLimitError);
    // 기존 공연 수정은 정원이 차 있어도 계속 된다.
    const existing = await getProject("limit-0");
    await expect(putProject({ ...existing!, title: "수정 성공" })).resolves.toBeUndefined();
    expect(await countProjects()).toBe(MAX_PROJECTS);
  });

  it("replaceAllProjects는 한 번에 전체를 교체하고 10개 초과를 거부한다", async () => {
    await putProject(createEmptyProject({ title: "지워질 공연" }));
    const replacement = [createEmptyProject({ title: "복원 A" }), createEmptyProject({ title: "복원 B" })];
    await replaceAllProjects(replacement);
    expect((await listProjects()).map((p) => p.title).sort()).toEqual(["복원 A", "복원 B"]);

    const tooMany = Array.from({ length: MAX_PROJECTS + 1 }, (_, i) => {
      const p = createEmptyProject({ title: `많음 ${i}` });
      p.id = `too-many-${i}`;
      return p;
    });
    await expect(replaceAllProjects(tooMany)).rejects.toBeInstanceOf(ProjectLimitError);
    expect(await countProjects()).toBe(2);
  });

  it("용량 추정은 브라우저가 지원하지 않아도 null로 안전하게 돌려준다", async () => {
    const info = await getStorageEstimate();
    expect(info).toHaveProperty("usageBytes");
    expect(info).toHaveProperty("quotaBytes");
    expect(info.usageBytes === null || typeof info.usageBytes === "number").toBe(true);
  });
});

describe("설정·내 인형 보관함(localStorage)", () => {
  it("기본 설정은 새 항목(온전 스킨·녹화 화질·재생 속도·온보딩)을 포함한다", () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.recordingQuality).toBe("high");
    expect(DEFAULT_SETTINGS.playbackRate).toBe(1);
    expect(DEFAULT_SETTINGS.showOnionSkin).toBe(false);
    expect(DEFAULT_SETTINGS.onboardingSeen).toBe(false);
  });

  it("설정을 저장하고 다시 읽으며 잘못된 값은 기본값으로 다듬는다", () => {
    saveSettings({ volume: 0.3, recordingQuality: "standard", playbackRate: 0.5, showOnionSkin: true, onboardingSeen: true });
    const loaded = loadSettings();
    expect(loaded.volume).toBe(0.3);
    expect(loaded.recordingQuality).toBe("standard");
    expect(loaded.playbackRate).toBe(0.5);
    expect(loaded.showOnionSkin).toBe(true);
    expect(loaded.onboardingSeen).toBe(true);

    localStorage.setItem(
      "shadow-puppet-studio:v1:settings",
      JSON.stringify({ volume: 9, recordingQuality: "ultra", playbackRate: 3, showOnionSkin: "yes" }),
    );
    const sanitized = loadSettings();
    expect(sanitized.volume).toBe(1);
    expect(sanitized.recordingQuality).toBe("high");
    expect(sanitized.playbackRate).toBe(1);
    expect(sanitized.showOnionSkin).toBe(false);

    localStorage.setItem("shadow-puppet-studio:v1:settings", "{broken");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("내 인형은 20개까지 저장하고 id가 겹치면 새 id를 발급한다", () => {
    const first = createPreset("cat");
    saveSavedPuppet(first);
    const copy = saveSavedPuppet(first);
    expect(copy).toHaveLength(2);
    expect(copy[0].id).not.toBe(copy[1].id);

    for (let i = copy.length; i < MAX_SAVED_PUPPETS; i++) saveSavedPuppet(createPreset("dragon"));
    expect(loadSavedPuppets()).toHaveLength(MAX_SAVED_PUPPETS);
    expect(() => saveSavedPuppet(createPreset("bird"))).toThrow(SavedPuppetLimitError);

    const afterDelete = deleteSavedPuppet(loadSavedPuppets()[0].id);
    expect(afterDelete).toHaveLength(MAX_SAVED_PUPPETS - 1);
  });

  it("replaceSavedPuppets는 보관함을 통째로 바꾸고 손상된 항목은 거부한다", () => {
    saveSavedPuppet(createPreset("rabbit"));
    const puppets = [createPreset("princess"), createPreset("soldier")];
    const replaced = replaceSavedPuppets(puppets);
    expect(replaced.map((p) => p.name)).toEqual(["공주", "병사"]);
    expect(loadSavedPuppets().map((p) => p.name)).toEqual(["공주", "병사"]);
    expect(() => replaceSavedPuppets([{ ...puppets[0], name: "" }])).toThrow();
    expect(() =>
      replaceSavedPuppets(Array.from({ length: MAX_SAVED_PUPPETS + 1 }, () => createPreset("cat"))),
    ).toThrow(SavedPuppetLimitError);
    // 실패한 교체는 기존 보관함을 망가뜨리지 않는다.
    expect(loadSavedPuppets()).toHaveLength(2);
  });
});
