import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyProject } from "../../src/domain/project";
import type { NarrationClip, Project } from "../../src/domain/types";
import {
  ProjectLimitError,
  countTrash,
  deleteNarration,
  deleteProject,
  deleteProjectNarration,
  deleteTrashEntry,
  getAllNarration,
  getProject,
  listNarration,
  listProjects,
  listRevisions,
  listTrash,
  moveProjectToTrash,
  purgeExpiredTrash,
  putNarration,
  putProject,
  replaceAllNarration,
  replaceAllProjects,
  resetDbConnectionForTests,
  restoreRevision,
  restoreTrashProject,
  saveRevisionSnapshot,
  TRASH_RETENTION_MS,
} from "../../src/storage/idb";

async function wipe(): Promise<void> {
  const remaining = await listProjects();
  if (remaining.length > 0) await replaceAllProjects([]);
  const trash = await listTrash();
  for (const entry of trash) await deleteTrashEntry(entry.id);
  await replaceAllNarration([]);
}

function makeProject(title: string, id?: string): Project {
  const project = createEmptyProject({ title });
  if (id) project.id = id;
  return project;
}

function clip(projectId: string, cueId: string, bytes: number[] = [1, 2, 3]): NarrationClip {
  return {
    id: `${projectId}:${cueId}`,
    projectId,
    cueId,
    blob: new Blob([new Uint8Array(bytes)], { type: "audio/webm" }),
    mime: "audio/webm",
    durationSec: 1.5,
    createdAt: 1000,
  };
}

beforeEach(async () => {
  resetDbConnectionForTests();
  await wipe();
});

describe("프로젝트 이전 버전 스냅샷", () => {
  it("내용이 같거나 간격이 짧으면 남기지 않고, 간격이 지나면 새 스냅샷을 만든다", async () => {
    const project = makeProject("공연");
    await putProject(project, { snapshot: false });
    expect(await saveRevisionSnapshot(project, { now: 10_000, minIntervalMs: 0 })).toBe(true);
    // 같은 내용은 시간이 지나도 남기지 않는다.
    expect(await saveRevisionSnapshot(project, { now: 100_000, minIntervalMs: 0 })).toBe(false);
    // 내용이 바뀌어도 최소 간격 전이면 남기지 않는다.
    const edited = { ...project, title: "공연 고침" };
    expect(await saveRevisionSnapshot(edited, { now: 20_000, minIntervalMs: 45_000 })).toBe(false);
    expect(await saveRevisionSnapshot(edited, { now: 60_000, minIntervalMs: 45_000 })).toBe(true);

    const revisions = await listRevisions(project.id);
    expect(revisions).toHaveLength(2);
    expect(revisions[0].savedAt).toBe(60_000);
    expect(revisions[0].project.title).toBe("공연 고침");
    expect(revisions[1].savedAt).toBe(10_000);
    expect(revisions[1].project.title).toBe("공연");
  });

  it("프로젝트당 최대 개수(기본 5)만 최신 순으로 보관한다", async () => {
    const project = makeProject("많이 고친 공연");
    await putProject(project, { snapshot: false });
    for (let i = 1; i <= 7; i++) {
      await saveRevisionSnapshot(
        { ...project, title: `버전 ${i}` },
        { now: i * 10_000, minIntervalMs: 0, max: 3 },
      );
    }
    const revisions = await listRevisions(project.id);
    expect(revisions).toHaveLength(3);
    expect(revisions.map((r) => r.project.title)).toEqual(["버전 7", "버전 6", "버전 5"]);
  });

  it("putProject는 자동으로 스냅샷을 남기지만 45초 안의 연속 저장은 하나로 묶는다", async () => {
    const project = makeProject("자동 스냅샷");
    await putProject(project);
    expect(await listRevisions(project.id)).toHaveLength(1);
    await putProject({ ...project, title: "바로 고침" });
    // 방금 스냅샷을 남겼으므로 45초가 지나지 않아 추가되지 않는다.
    expect(await listRevisions(project.id)).toHaveLength(1);
    // snapshot:false로 저장하면 스냅샷을 만들지 않는다.
    const other = makeProject("스냅샷 없음");
    await putProject(other, { snapshot: false });
    expect(await listRevisions(other.id)).toHaveLength(0);
  });

  it("restoreRevision은 되돌리기 전 현재 상태도 스냅샷으로 남기고 이전 버전을 복원한다", async () => {
    const project = makeProject("현재 모습");
    await putProject(project, { snapshot: false });
    await saveRevisionSnapshot({ ...project, title: "옛날 모습" }, { now: 1000, force: true });
    const oldRevision = (await listRevisions(project.id))[0];
    expect(oldRevision.project.title).toBe("옛날 모습");

    const restored = await restoreRevision(oldRevision.id);
    expect(restored).not.toBeNull();
    expect(restored?.title).toBe("옛날 모습");
    expect(restored?.updatedAt).toBeGreaterThanOrEqual(project.updatedAt);
    expect((await getProject(project.id))?.title).toBe("옛날 모습");

    const after = await listRevisions(project.id);
    expect(after.length).toBeGreaterThanOrEqual(2);
    expect(after.some((rev) => rev.project.title === "현재 모습")).toBe(true);
    expect(await restoreRevision("missing-revision")).toBeNull();
  });

  it("프로젝트를 삭제하거나 전체를 교체하면 스냅샷도 정리된다", async () => {
    const a = makeProject("A");
    const b = makeProject("B");
    await putProject(a, { snapshot: false });
    await putProject(b, { snapshot: false });
    await saveRevisionSnapshot(a, { now: 1000, force: true });
    expect(await listRevisions(a.id)).toHaveLength(1);
    await deleteProject(a.id);
    expect(await listRevisions(a.id)).toHaveLength(0);

    await saveRevisionSnapshot(b, { now: 1000, force: true });
    expect(await listRevisions(b.id)).toHaveLength(1);
    const replaced = makeProject("복원 공연");
    await replaceAllProjects([replaced]);
    expect((await listProjects()).map((p) => p.id)).toEqual([replaced.id]);
    expect(await listRevisions(b.id)).toHaveLength(0);
  });
});

describe("휴지통", () => {
  it("공연을 휴지통으로 옮기면 목록·스냅샷에서 사라지고 복원할 수 있다", async () => {
    const p1 = makeProject("버릴 공연");
    const p2 = makeProject("남길 공연");
    await putProject(p1, { snapshot: false });
    await putProject(p2, { snapshot: false });
    await saveRevisionSnapshot(p1, { now: 1000, force: true });

    expect(await moveProjectToTrash(p1.id)).toBe(true);
    expect(await getProject(p1.id)).toBeUndefined();
    expect(await listRevisions(p1.id)).toHaveLength(0);
    expect(await countTrash()).toBe(1);
    const trash = await listTrash();
    expect(trash[0].id).toBe(p1.id);
    expect(trash[0].project.title).toBe("버릴 공연");
    expect(trash[0].deletedAt).toBeGreaterThan(0);
    expect(await moveProjectToTrash(p1.id)).toBe(false);
    expect(await moveProjectToTrash("missing")).toBe(false);

    expect((await listProjects()).map((p) => p.id)).toEqual([p2.id]);
    const restored = await restoreTrashProject(p1.id);
    expect(restored.title).toBe("버릴 공연");
    expect(await getProject(p1.id)).toBeTruthy();
    expect(await countTrash()).toBe(0);
    expect((await listProjects()).map((p) => p.id).sort()).toEqual([p1.id, p2.id].sort());
    await expect(restoreTrashProject("missing")).rejects.toThrow(/찾지 못했어요/);
  });

  it("공연이 이미 10개면 휴지통에서 복원하지 못하고 항목을 지킨다", async () => {
    const projects = Array.from({ length: 10 }, (_, i) => makeProject(`공연 ${i}`, `p-${i}`));
    await replaceAllProjects(projects);
    await moveProjectToTrash("p-0");
    expect((await listProjects()).length).toBe(9);
    const extra = makeProject("열 번째 새 공연", "p-new");
    await putProject(extra, { snapshot: false });
    expect((await listProjects()).length).toBe(10);

    await expect(restoreTrashProject("p-0")).rejects.toBeInstanceOf(ProjectLimitError);
    expect(await countTrash()).toBe(1);
    await deleteProject("p-new");
    const restored = await restoreTrashProject("p-0");
    expect(restored.id).toBe("p-0");
    expect(await countTrash()).toBe(0);
  });

  it("보관 기간(30일)이 지난 항목만 정리하고, 완전 삭제는 항목을 없앤다", async () => {
    const p1 = makeProject("오래된 휴지통", "old");
    const p2 = makeProject("최근 휴지통", "recent");
    await putProject(p1, { snapshot: false });
    await putProject(p2, { snapshot: false });
    await moveProjectToTrash("old");
    await moveProjectToTrash("recent");

    expect(await purgeExpiredTrash(Date.now(), TRASH_RETENTION_MS)).toBe(0);
    expect(await purgeExpiredTrash(Date.now() + TRASH_RETENTION_MS + 5000, TRASH_RETENTION_MS)).toBe(2);
    expect(await countTrash()).toBe(0);

    const p3 = makeProject("직접 삭제", "direct");
    await putProject(p3, { snapshot: false });
    await moveProjectToTrash("direct");
    await deleteTrashEntry("direct");
    expect(await countTrash()).toBe(0);
  });
});

describe("사전 녹음 내레이션 저장소", () => {
  it("프로젝트별로 클립을 저장·조회하고 원본 오디오 바이트를 유지한다", async () => {
    const p1 = makeProject("공연 1", "proj-1");
    const p2 = makeProject("공연 2", "proj-2");
    const c1 = clip("proj-1", "cue-1", [1, 2, 3, 4]);
    const c2 = clip("proj-1", "cue-2", [5, 6]);
    const c3 = clip("proj-2", "cue-1", [7]);
    await putNarration(c1);
    await putNarration(c2);
    await putNarration(c3);
    void p1;
    void p2;

    const list1 = await listNarration("proj-1");
    expect(list1.map((c) => c.cueId).sort()).toEqual(["cue-1", "cue-2"]);
    const stored = list1.find((c) => c.cueId === "cue-1")!;
    expect(stored.mime).toBe("audio/webm");
    expect(stored.durationSec).toBe(1.5);
    expect(new Uint8Array(await stored.blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect((await listNarration("proj-2")).map((c) => c.id)).toEqual(["proj-2:cue-1"]);
    expect(await listNarration("missing")).toEqual([]);
    expect((await getAllNarration()).length).toBe(3);

    // 같은 id로 다시 저장하면 덮어쓴다.
    await putNarration({ ...c1, durationSec: 2.5, blob: new Blob([new Uint8Array([9])], { type: "audio/webm" }) });
    const updated = (await listNarration("proj-1")).find((c) => c.cueId === "cue-1")!;
    expect(updated.durationSec).toBe(2.5);
    expect(new Uint8Array(await updated.blob.arrayBuffer())).toEqual(new Uint8Array([9]));
    expect((await getAllNarration()).length).toBe(3);
  });

  it("클립 하나·프로젝트 전체 삭제와 전체 교체가 동작한다", async () => {
    await putNarration(clip("proj-1", "cue-1"));
    await putNarration(clip("proj-1", "cue-2"));
    await putNarration(clip("proj-2", "cue-1"));

    await deleteNarration("proj-1:cue-1");
    expect((await listNarration("proj-1")).map((c) => c.cueId)).toEqual(["cue-2"]);
    await deleteProjectNarration("proj-1");
    expect(await listNarration("proj-1")).toEqual([]);
    expect((await listNarration("proj-2")).length).toBe(1);

    await replaceAllNarration([clip("proj-3", "cue-9")]);
    const all = await getAllNarration();
    expect(all.map((c) => c.id)).toEqual(["proj-3:cue-9"]);
  });
});
