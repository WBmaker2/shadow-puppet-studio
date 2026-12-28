import "./styles/main.css";
import { createRouter } from "./app/router";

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

// 프로덕션 빌드에서만 서비스 워커를 등록한다. (개발 중 HMR 캐시 방지)
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // 서비스 워커를 지원하지 않거나 등록이 막혀도 앱은 온라인 상태로 동작한다.
    });
  });
}
