import { uid } from "../domain/ids";
import { normalizeTitle, uniqueTitle } from "../domain/project";
import { decodeSharedProject, parseShareHash } from "../domain/share";
import { MAX_PROJECTS } from "../domain/types";
import { listProjects, putProject } from "../storage/idb";
import { loadSavedPuppets, saveSavedPuppet } from "../storage/local";
import { mountEditor } from "../ui/editor";
import { mountHome } from "../ui/home";
import { announceGlobal, errorMessage, h, clear } from "../ui/dom";

type Cleanup = () => void | Promise<void>;

function setHomeFlash(kind: "success" | "error", message: string): void {
  try {
    sessionStorage.setItem("shadow-puppet-flash", JSON.stringify({ kind, message }));
  } catch {
    // 저장소를 못 쓰면 안내가 생략된다.
  }
}

/**
 * #/import?d=... 공유 링크를 처리한다.
 * 성공하면 편집기 해시를, 실패하면 홈 해시를 돌려주며 홈에 안내 메시지를 남긴다.
 */
async function resolveShareImport(encoded: string): Promise<string> {
  try {
    const decoded = await decodeSharedProject(encoded);
    if (!decoded.ok) {
      setHomeFlash("error", decoded.error);
      return "#/home";
    }
    let existing: Awaited<ReturnType<typeof listProjects>> = [];
    try {
      existing = await listProjects();
    } catch (error) {
      setHomeFlash("error", errorMessage(error));
      return "#/home";
    }
    if (existing.length >= MAX_PROJECTS) {
      setHomeFlash(
        "error",
        "공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 삭제한 뒤 공유 링크를 다시 열어 주세요.",
      );
      return "#/home";
    }
    const collision = existing.some((p) => p.id === decoded.project.id);
    const project = collision
      ? {
          ...decoded.project,
          id: uid("project"),
          title: normalizeTitle(uniqueTitle(decoded.project.title, " (공유받음)")),
          updatedAt: Date.now(),
        }
      : decoded.project;
    await putProject(project);
    // ‘내 인형 보관함도 함께’로 보낸 인형이 있으면 정원(20개)까지 합친다.
    if (decoded.puppets.length > 0) {
      try {
        let saved = loadSavedPuppets();
        for (const sharedPuppet of decoded.puppets) {
          if (saved.length >= 20) break;
          const nameTaken = saved.some((p) => p.name === sharedPuppet.name);
          const toSave = nameTaken ? { ...sharedPuppet, name: uniqueTitle(sharedPuppet.name, " (공유)").slice(0, 20) } : sharedPuppet;
          saved = saveSavedPuppet(toSave);
        }
      } catch {
        // 보관함에 저장하지 못해도 공연 가져오기는 성공으로 처리한다.
      }
    }
    return `#/edit/${encodeURIComponent(project.id)}`;
  } catch (error) {
    setHomeFlash("error", errorMessage(error, "공유 링크를 여는 중 문제가 생겼어요. 링크를 다시 확인해 주세요."));
    return "#/home";
  }
}

/**
 * 해시 라우터: #/home, #/edit/:id, #/import?d=...
 * 화면 전환 시 이전 화면 정리(자동 저장 flush, 녹화 정리)를 끝낸 뒤 다음 화면을 그린다.
 */
export function createRouter(root: HTMLElement): () => void {
  let cleanup: Cleanup | null = null;
  let running = false;
  let pending = false;
  let stopped = false;

  function navigate(hash: string): void {
    if (location.hash === hash) {
      void render();
    } else {
      location.hash = hash;
    }
  }

  function showFatal(message: string): void {
    clear(root);
    root.appendChild(
      h(
        "div",
        { class: "editor-missing", role: "alert" },
        h("h1", {}, "화면을 열지 못했어요"),
        h("p", {}, message),
        h("a", { class: "btn btn-primary btn-lg btn-pulse", href: "#/home" }, "홈으로 돌아가기"),
      ),
    );
    announceGlobal(message);
  }

  async function render(): Promise<void> {
    if (stopped) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      do {
        pending = false;
        const previous = cleanup;
        cleanup = null;
        if (previous) {
          try {
            await previous();
          } catch (error) {
            console.error(error);
          }
        }
        if (stopped) return;

        const hash = location.hash || "#/home";
        const shared = parseShareHash(hash);
        if (shared !== null) {
          const target = await resolveShareImport(shared);
          history.replaceState(null, "", target);
          pending = true;
          continue;
        }
        const editMatch = /^#\/edit\/([^/?#]+)$/.exec(hash);
        if (editMatch) {
          const id = decodeURIComponent(editMatch[1]);
          const unmount = await mountEditor(root, id, { navigate });
          cleanup = unmount;
          window.scrollTo(0, 0);
        } else {
          if (hash !== "#/home") {
            history.replaceState(null, "", "#/home");
          }
          const unmount = await mountHome(root, { navigate });
          cleanup = unmount;
          window.scrollTo(0, 0);
        }
      } while (pending && !stopped);
    } catch (error) {
      showFatal(errorMessage(error, "예상하지 못한 문제가 생겼어요. 페이지를 새로고침해 주세요."));
    } finally {
      running = false;
    }
  }

  function onHashChange(): void {
    void render();
  }

  window.addEventListener("hashchange", onHashChange);
  void render();

  return () => {
    stopped = true;
    window.removeEventListener("hashchange", onHashChange);
    if (cleanup) void cleanup();
  };
}
