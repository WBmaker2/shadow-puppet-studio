import "./styles/main.css";
import "./styles/features.css";
import { createRouter } from "./app/router";
import { applyDisplaySettings, loadSettings } from "./storage/local";

// 저장해 둔 표시 설정(고대비·글자 크게·한영 병기)을 첫 화면부터 적용한다.
applyDisplaySettings(loadSettings());

const root = document.getElementById("app");
if (root) {
  createRouter(root);
}

// 해시 라우터를 쓰므로 건너뛰기 링크는 해시를 바꾸지 않고 본문으로 포커스만 옮긴다.
document.getElementById("skip-link")?.addEventListener("click", (event) => {
  event.preventDefault();
  const main = document.querySelector<HTMLElement>("#main-content");
  if (main) {
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: "start" });
  }
});

/** 새 버전이 준비됐을 때 화면 아래에 뜨는 새로고침 안내 */
function showUpdateToast(onReload: () => void): void {
  if (document.getElementById("app-update-toast")) return;
  const toast = document.createElement("div");
  toast.id = "app-update-toast";
  toast.className = "app-update-toast";
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");

  const text = document.createElement("span");
  text.className = "app-update-text";
  text.textContent = "새 버전이 준비됐어요. 새로고침하면 최신 버전으로 열려요.";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-primary btn-sm";
  button.id = "app-update-reload";
  button.textContent = "지금 업데이트";
  button.addEventListener("click", () => {
    button.disabled = true;
    onReload();
  });

  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "app-update-dismiss";
  dismiss.setAttribute("aria-label", "업데이트 안내 닫기");
  dismiss.textContent = "나중에";
  dismiss.addEventListener("click", () => toast.remove());

  toast.append(text, button, dismiss);
  document.body.appendChild(toast);
}

// 프로덕션 빌드에서만 서비스 워커를 등록한다. (개발 중 HMR 캐시 방지)
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .then((registration) => {
        const hadController = Boolean(navigator.serviceWorker.controller);
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              showUpdateToast(() => {
                installing.postMessage({ type: "SKIP_WAITING" });
                window.location.reload();
              });
            }
          });
        });
        // 첫 설치가 아니라 이미 제어 중이던 페이지에서 새 워커가 활성화된 경우를 위해 (업데이트 발견 시점 이후)
        if (hadController) {
          registration.update().catch(() => undefined);
        }
      })
      .catch(() => {
        // 서비스 워커를 지원하지 않거나 등록이 막혀도 앱은 온라인 상태로 동작한다.
      });
  });
}
