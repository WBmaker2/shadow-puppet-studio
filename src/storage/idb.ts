import { MAX_JSON_BYTES, MAX_PROJECTS, type Project } from "../domain/types";

const DB_NAME = "shadow-puppet-studio";
const DB_VERSION = 1;
const STORE = "projects";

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
  if (error instanceof Error && (error.name === "ProjectLimitError" || error.name === "StorageFullError" || error.name === "StorageUnavailableError")) {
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
    const count = await requestToPromise<number>(tx.objectStore(STORE).count());
    await transactionDone(tx);
    return count;
  } catch (error) {
    throw mapStorageError(error);
  }
}

/**
 * 프로젝트를 저장한다.
 * 새 id이고 이미 10개가 있으면 ProjectLimitError, 용량 초과면 StorageFullError.
 */
export async function putProject(project: Project): Promise<void> {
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
}

export async function deleteProject(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    await transactionDone(tx);
  } catch (error) {
    throw mapStorageError(error);
  }
}

/** 전체 백업 복원(덮어쓰기)용: 모든 공연을 한 트랜잭션에서 교체한다. */
export async function replaceAllProjects(projects: Project[]): Promise<void> {
  if (projects.length > MAX_PROJECTS) throw new ProjectLimitError();
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const done = transactionDone(tx);
    done.catch(() => undefined);
    store.clear();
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

/** 테스트·복구용 연결 초기화 */
export function resetDbConnectionForTests(): void {
  dbPromise = null;
}
