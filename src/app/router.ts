import { mountEditor } from "../ui/editor";
import { mountHome } from "../ui/home";
import { announceGlobal, errorMessage, h, clear } from "../ui/dom";

type Cleanup = () => void | Promise<void>;

/**
 * 해시 라우터: #/home, #/edit/:id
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
        h(
          "a",
          { class: "btn btn-primary btn-lg btn-pulse", href: "#/home" },
          "홈으로 돌아가기",
        ),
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
