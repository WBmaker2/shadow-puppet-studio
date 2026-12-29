import { deepClone } from "../domain/math";
import { uid } from "../domain/ids";
import { MAX_JSON_BYTES, MAX_PROJECTS, type NarrationClip, type Project } from "../domain/types";

const DB_NAME = "shadow-puppet-studio";
const DB_VERSION = 2;
const STORE = "projects";
const REVISIONS = "revisions";
const TRASH = "trash";
const NARRATION = "narration";

/** 프로젝트를 수정할 때마다 남기는 로컬 스냅샷 (프로젝트당 최근 5개, 기본 45초 간격) */
export const MAX_REVISIONS_PER_PROJECT = 5;
export const REVISION_MIN_INTERVAL_MS = 45_000;
/** 휴지통 보관 기간 (30일) */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type ProjectRevision = {
  id: string;
  projectId: string;
  savedAt: number;
  project: Project;
};

export type TrashEntry = {
  id: string;
  deletedAt: number;
  project: Project;
};

export class ProjectLimitError extends Error {
  constructor() {
    super("공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 삭제해 주세요.");
    this.name = "ProjectLimitError";
  }
}

export class StorageFullError extends Error {
  constructor() {
    super("이 기기 저장 공간이 부족해요. 사용하지 않는 프로젝트를 삭제해 주세요.");
    this.name = "StorageFullError";
  }
}

export class StorageUnavailableError extends Error {
  constructor() {
    super("이 브라우저에서는 기기 저장소를 사용할 수 없어요. 시크릿 모드를 끄거나 다른 브라우저에서 열어 주세요.");
    this.name = "StorageUnavailableError";
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new StorageUnavailableError());
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      reject(new StorageUnavailableError());
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt");
      }
      if (!db.objectStoreNames.contains(REVISIONS)) {
        const rev = db.createObjectStore(REVISIONS, { keyPath: "id" });
        rev.createIndex("projectId", "projectId");
      }
      if (!db.objectStoreNames.contains(TRASH)) {
        db.createObjectStore(TRASH, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(NARRATION)) {
        const nar = db.createObjectStore(NARRATION, { keyPath: "id" });
        nar.createIndex("projectId", "projectId");
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(mapStorageError(request.error));
    };
    request.onblocked = () => {
      reject(new StorageUnavailableError());
    };
  });
  return dbPromise;
}

function mapStorageError(error: unknown): Error {
  const name = (error as { name?: string } | null)?.name ?? "";
  if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") {
    return new StorageFullError();
  }
  if (
    error instanceof Error &&
    (error.name === "ProjectLimitError" ||
      error.name === "StorageFullError" ||
      error.name === "StorageUnavailableError")
  ) {
    return error;
  }
  return new StorageUnavailableError();
}

function requestToPromise<T>(request: IDBRequest<T>, fallbackError?: Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(fallbackError ?? mapStorageError(request.error));
  });
}

function transactionDone(tx: IDBTransaction, fallbackError?: Error): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(fallbackError ?? mapStorageError(tx.error));
    tx.onabort = () => reject(fallbackError ?? mapStorageError(tx.error));
  });
}

/* ───────────────────────── 프로젝트 ───────────────────────── */

/** 저장된 프로젝트를 최근 수정 순으로 돌려준다. */
export async function listProjects(): Promise<Project[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const store = tx.objectStore(STORE);
    const all = await requestToPromise<Project[]>(store.getAll());
    await transactionDone(tx);
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function getProject(id: string): Promise<Project | undefined> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const store = tx.objectStore(STORE);
    const project = await requestToPromise<Project | undefined>(store.get(id));
    await transactionDone(tx);
    return project;
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function countProjects(): Promise<number> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const store = tx.objectStore(STORE);
    const count = await requestToPromise<number>(store.count());
    await transactionDone(tx);
    return count;
  } catch (error) {
    throw mapStorageError(error);
  }
}

function revisionContentKey(project: Project): string {
  return JSON.stringify({ ...project, updatedAt: 0 });
}

/**
 * 프로젝트를 저장한다.
 * 새 id이고 이미 10개가 있으면 ProjectLimitError, 용량 초과면 StorageFullError.
 * 저장에 성공하면 이전 버전 스냅샷을 조건부로 남긴다(최근 5개, 기본 45초 간격).
 */
export async function putProject(project: Project, opts: { snapshot?: boolean } = {}): Promise<void> {
  try {
    const dataSize = new TextEncoder().encode(JSON.stringify(project)).length;
    if (dataSize > MAX_JSON_BYTES) {
      throw new StorageFullError();
    }
    const db = await openDb();
    // 정원 확인과 쓰기를 한 트랜잭션에서 처리한다.
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const done = transactionDone(tx);
    // 정원 초과로 트랜잭션을 중단할 때 done의 거부가 처리되지 않은 약속으로 남지 않게 한다.
    done.catch(() => undefined);
    const existing = await requestToPromise<Project | undefined>(store.get(project.id), mapStorageError(new Error()));
    if (!existing) {
      const count = await requestToPromise<number>(store.count());
      if (count >= MAX_PROJECTS) {
        try {
          tx.abort();
        } catch {
          // 이미 끝난 트랜잭션
        }
        throw new ProjectLimitError();
      }
    }
    store.put(project);
    await done;
  } catch (error) {
    if (error instanceof Error && error.name === "ProjectLimitError") throw error;
    if (error instanceof Error && error.name === "StorageFullError") throw error;
    const mapped = mapStorageError(error);
    if (mapped instanceof StorageFullError && !(error instanceof StorageUnavailableError)) throw mapped;
    if (error instanceof StorageUnavailableError) throw error;
    throw mapped;
  }
  if (opts.snapshot !== false) {
    try {
      await saveRevisionSnapshot(project);
    } catch {
      // 스냅샷 실패는 저장 자체를 막지 않는다.
    }
  }
}

async function deleteRevisionsInTx(store: IDBObjectStore, projectId: string): Promise<void> {
  const index = store.index("projectId");
  await new Promise<void>((resolve, reject) => {
    const cursorReq = index.openKeyCursor(IDBKeyRange.only(projectId));
    cursorReq.onerror = () => reject(mapStorageError(cursorReq.error));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        resolve();
        return;
      }
      store.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

async function deleteRevisionsForProject(db: IDBDatabase, projectId: string): Promise<void> {
  if (!db.objectStoreNames.contains(REVISIONS)) return;
  const tx = db.transaction(REVISIONS, "readwrite");
  const done = transactionDone(tx);
  await deleteRevisionsInTx(tx.objectStore(REVISIONS), projectId);
  await done;
}

export async function deleteProject(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    await transactionDone(tx);
    await deleteRevisionsForProject(db, id);
  } catch (error) {
    throw mapStorageError(error);
  }
}

/** 전체 백업 복원(덮어쓰기)용: 모든 공연을 한 트랜잭션에서 교체하고 이전 버전 스냅샷을 비운다. */
export async function replaceAllProjects(projects: Project[]): Promise<void> {
  if (projects.length > MAX_PROJECTS) throw new ProjectLimitError();
  try {
    const db = await openDb();
    const tx = db.transaction([STORE, REVISIONS], "readwrite");
    const store = tx.objectStore(STORE);
    const done = transactionDone(tx);
    done.catch(() => undefined);
    store.clear();
    tx.objectStore(REVISIONS).clear();
    for (const project of projects) store.put(project);
    await done;
  } catch (error) {
    if (error instanceof ProjectLimitError) throw error;
    throw mapStorageError(error);
  }
}

export type StorageEstimate = {
  usageBytes: number | null;
  quotaBytes: number | null;
};

/** 브라우저가 알려 주는 이 사이트의 저장 공간 사용량 (지원하지 않으면 null) */
export async function getStorageEstimate(): Promise<StorageEstimate> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      return {
        usageBytes: typeof estimate.usage === "number" ? estimate.usage : null,
        quotaBytes: typeof estimate.quota === "number" ? estimate.quota : null,
      };
    }
  } catch {
    // 추정치를 못 구해도 저장 기능에는 영향이 없다.
  }
  return { usageBytes: null, quotaBytes: null };
}

/* ───────────────────────── 이전 버전 스냅샷 ───────────────────────── */

/**
 * 프로젝트 스냅샷을 남긴다.
 * - 마지막 스냅샷과 내용이 같으면 남기지 않는다.
 * - 마지막 스냅샷 뒤 minIntervalMs(기본 45초)가 지나지 않았으면 남기지 않는다.
 * - 프로젝트당 max개(기본 5개)만 최신 순으로 보관한다.
 */
export async function saveRevisionSnapshot(
  project: Project,
  opts: { now?: number; minIntervalMs?: number; max?: number; force?: boolean } = {},
): Promise<boolean> {
  const now = opts.now ?? Date.now();
  const minIntervalMs = opts.minIntervalMs ?? REVISION_MIN_INTERVAL_MS;
  const max = opts.max ?? MAX_REVISIONS_PER_PROJECT;
  try {
    const db = await openDb();
    const existing = await listRevisions(project.id);
    const latest = existing[0];
    if (latest && revisionContentKey(latest.project) === revisionContentKey(project)) return false;
    if (!opts.force && latest && now - latest.savedAt < minIntervalMs) return false;
    const revision: ProjectRevision = {
      id: uid("rev"),
      projectId: project.id,
      savedAt: now,
      project: deepClone(project),
    };
    const tx = db.transaction(REVISIONS, "readwrite");
    tx.objectStore(REVISIONS).put(revision);
    for (const old of existing.slice(max - 1)) tx.objectStore(REVISIONS).delete(old.id);
    await transactionDone(tx);
    return true;
  } catch (error) {
    throw mapStorageError(error);
  }
}

/** 한 프로젝트의 스냅샷을 최신 순으로 돌려준다. */
export async function listRevisions(projectId: string): Promise<ProjectRevision[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(REVISIONS, "readonly");
    const index = tx.objectStore(REVISIONS).index("projectId");
    const rows = await requestToPromise<ProjectRevision[]>(index.getAll(IDBKeyRange.only(projectId)));
    await transactionDone(tx);
    return rows.sort((a, b) => b.savedAt - a.savedAt || b.id.localeCompare(a.id));
  } catch (error) {
    throw mapStorageError(error);
  }
}

/**
 * 이전 버전으로 되돌린다. 되돌리기 전 현재 프로젝트가 있으면 먼저 스냅샷을 남긴다.
 * 성공하면 되돌린 프로젝트(저장됨)를 돌려준다.
 */
export async function restoreRevision(revisionId: string): Promise<Project | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(REVISIONS, "readonly");
    const revision = await requestToPromise<ProjectRevision | undefined>(tx.objectStore(REVISIONS).get(revisionId));
    await transactionDone(tx);
    if (!revision) return null;
    const current = await getProject(revision.projectId);
    if (current) {
      try {
        await saveRevisionSnapshot(current, { force: true });
      } catch {
        // 현재 버전 스냅샷 실패는 복원을 막지 않는다.
      }
    }
    const restored = deepClone(revision.project);
    restored.updatedAt = Date.now();
    await putProject(restored, { snapshot: false });
    return restored;
  } catch (error) {
    throw mapStorageError(error);
  }
}

/* ───────────────────────── 휴지통 ───────────────────────── */

/** 공연을 휴지통으로 옮긴다. (30일 뒤 자동 정리) */
export async function moveProjectToTrash(id: string): Promise<boolean> {
  try {
    const db = await openDb();
    const project = await getProject(id);
    if (!project) return false;
    const tx = db.transaction([STORE, TRASH, REVISIONS], "readwrite");
    const done = transactionDone(tx);
    done.catch(() => undefined);
    const entry: TrashEntry = { id: project.id, deletedAt: Date.now(), project: deepClone(project) };
    tx.objectStore(TRASH).put(entry);
    tx.objectStore(STORE).delete(id);
    await deleteRevisionsInTx(tx.objectStore(REVISIONS), id);
    await done;
    return true;
  } catch (error) {
    throw mapStorageError(error);
  }
}

/** 휴지통 항목을 최근 삭제 순으로 돌려준다. */
export async function listTrash(): Promise<TrashEntry[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(TRASH, "readonly");
    const rows = await requestToPromise<TrashEntry[]>(tx.objectStore(TRASH).getAll());
    await transactionDone(tx);
    return rows.sort((a, b) => b.deletedAt - a.deletedAt);
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function countTrash(): Promise<number> {
  try {
    const db = await openDb();
    const tx = db.transaction(TRASH, "readonly");
    const count = await requestToPromise<number>(tx.objectStore(TRASH).count());
    await transactionDone(tx);
    return count;
  } catch (error) {
    throw mapStorageError(error);
  }
}

/** 휴지통에서 복원한다. 공연이 이미 10개면 ProjectLimitError. */
export async function restoreTrashProject(id: string): Promise<Project> {
  try {
    const db = await openDb();
    const tx = db.transaction(TRASH, "readonly");
    const entry = await requestToPromise<TrashEntry | undefined>(tx.objectStore(TRASH).get(id));
    await transactionDone(tx);
    if (!entry) {
      const err = new Error("휴지통에서 공연을 찾지 못했어요.");
      err.name = "TrashNotFoundError";
      throw err;
    }
    const restored = deepClone(entry.project);
    restored.updatedAt = Date.now();
    // 정원 확인은 putProject가 한다. (정원 초과 시 ProjectLimitError)
    await putProject(restored);
    const tx2 = db.transaction(TRASH, "readwrite");
    tx2.objectStore(TRASH).delete(id);
    await transactionDone(tx2);
    return restored;
  } catch (error) {
    if (error instanceof ProjectLimitError) throw error;
    if (error instanceof Error && (error.name === "ProjectLimitError" || error.name === "TrashNotFoundError")) throw error;
    throw mapStorageError(error);
  }
}

export async function deleteTrashEntry(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(TRASH, "readwrite");
    tx.objectStore(TRASH).delete(id);
    await transactionDone(tx);
  } catch (error) {
    throw mapStorageError(error);
  }
}

/** 보관 기간(기본 30일)이 지난 휴지통 항목을 완전히 삭제한다. */
export async function purgeExpiredTrash(now = Date.now(), maxAgeMs = TRASH_RETENTION_MS): Promise<number> {
  try {
    const entries = await listTrash();
    const expired = entries.filter((entry) => now - entry.deletedAt > maxAgeMs);
    if (expired.length === 0) return 0;
    const db = await openDb();
    const tx = db.transaction(TRASH, "readwrite");
    for (const entry of expired) tx.objectStore(TRASH).delete(entry.id);
    await transactionDone(tx);
    return expired.length;
  } catch (error) {
    throw mapStorageError(error);
  }
}

/* ───────────────────────── 사전 녹음 내레이션 ───────────────────────── */

export async function putNarration(clip: NarrationClip): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(NARRATION, "readwrite");
    tx.objectStore(NARRATION).put(clip);
    await transactionDone(tx);
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function listNarration(projectId: string): Promise<NarrationClip[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(NARRATION, "readonly");
    const index = tx.objectStore(NARRATION).index("projectId");
    const rows = await requestToPromise<NarrationClip[]>(index.getAll(IDBKeyRange.only(projectId)));
    await transactionDone(tx);
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function getAllNarration(): Promise<NarrationClip[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(NARRATION, "readonly");
    const rows = await requestToPromise<NarrationClip[]>(tx.objectStore(NARRATION).getAll());
    await transactionDone(tx);
    return rows;
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function deleteNarration(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(NARRATION, "readwrite");
    tx.objectStore(NARRATION).delete(id);
    await transactionDone(tx);
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function deleteProjectNarration(projectId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(NARRATION, "readwrite");
    const done = transactionDone(tx);
    await new Promise<void>((resolve, reject) => {
      const req = tx.objectStore(NARRATION).index("projectId").openKeyCursor(IDBKeyRange.only(projectId));
      req.onerror = () => reject(mapStorageError(req.error));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        tx.objectStore(NARRATION).delete(cursor.primaryKey);
        cursor.continue();
      };
    });
    await done;
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function replaceAllNarration(clips: NarrationClip[]): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(NARRATION, "readwrite");
    const store = tx.objectStore(NARRATION);
    store.clear();
    for (const clip of clips) store.put(clip);
    await transactionDone(tx);
  } catch (error) {
    throw mapStorageError(error);
  }
}

/** 테스트·복구용 연결 초기화 */
export function resetDbConnectionForTests(): void {
  dbPromise = null;
}
