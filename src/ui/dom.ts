/** 바닐라 DOM 생성·포커스 보존·배너 공용 유틸 */

export type Child = Node | string | number | null | undefined | false;

type Props = Record<string, unknown>;

const BOOLEAN_PROPS = new Set([
  "hidden",
  "checked",
  "selected",
  "readOnly",
  "required",
  "open",
  "autofocus",
  "multiple",
  "disabled",
]);

function appendChildren(node: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(node, child as unknown as Child[]);
    } else if (child instanceof Node) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  let deferredValue: unknown;
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class" || key === "className") {
      node.className = String(value);
    } else if (key === "dataset" && typeof value === "object") {
      Object.assign(node.dataset, value as Record<string, string>);
    } else if (key === "style" && typeof value === "object" && value !== null) {
      for (const [prop, val] of Object.entries(value as Record<string, string | number>)) {
        if (prop.startsWith("--")) node.style.setProperty(prop, String(val));
        else (node.style as unknown as Record<string, string>)[prop] = String(val);
      }
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === "value") {
      deferredValue = value;
      if (tag === "option" || tag === "textarea") {
        (node as unknown as { value: string }).value = String(value);
      }
    } else if (key === "html") {
      node.innerHTML = String(value);
    } else if (BOOLEAN_PROPS.has(key)) {
      (node as unknown as Record<string, unknown>)[key] = Boolean(value);
    } else if (key === "text") {
      node.textContent = String(value);
    } else {
      node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  appendChildren(node, children.flat() as Child[]);
  if (deferredValue !== undefined) {
    (node as unknown as { value: string }).value = String(deferredValue);
  }
  return node;
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

export function formatUpdatedKo(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (sameDay) return `오늘 ${hh}:${mm}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return `어제 ${hh}:${mm}`;
  }
  return `${date.getFullYear()}. ${date.getMonth() + 1}. ${date.getDate()}.`;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (target as HTMLInputElement).type;
    return !["button", "checkbox", "radio", "range", "submit", "reset", "file"].includes(type);
  }
  return false;
}

/**
 * 컨테이너 안의 포커스·입력 커서 위치를 기억했다가 전체 재렌더 뒤 복원한다.
 * (키보드로 각도 입력·타임라인 키프레임 이동을 반복할 때 포커스가 튀지 않게 한다)
 */
export function withFocusPreserved(container: HTMLElement, render: () => void): void {
  const active = document.activeElement as HTMLElement | null;
  const inside = active && container.contains(active);
  let focusKey: string | null = null;
  let byId = false;
  let selectionStart: number | null = null;
  let selectionEnd: number | null = null;
  if (inside && active) {
    if (active.id) {
      focusKey = active.id;
      byId = true;
    } else if (active.dataset.focusKey) {
      focusKey = active.dataset.focusKey;
    }
    if (
      active instanceof HTMLInputElement &&
      (active.type === "text" || active.type === "number" || active.type === "search")
    ) {
      try {
        selectionStart = active.selectionStart;
        selectionEnd = active.selectionEnd;
      } catch {
        // number 입력은 selectionStart 접근이 예외를 던질 수 있다.
      }
    }
  }
  render();
  if (!focusKey) return;
  let target: HTMLElement | null = null;
  if (byId) {
    target = container.querySelector<HTMLElement>(`#${CSS.escape(focusKey)}`);
  } else {
    const candidates = container.querySelectorAll<HTMLElement>("[data-focus-key]");
    for (const candidate of candidates) {
      if (candidate.dataset.focusKey === focusKey) {
        target = candidate;
        break;
      }
    }
  }
  if (!target) return;
  target.focus({ preventScroll: true });
  if (
    target instanceof HTMLInputElement &&
    selectionStart !== null &&
    selectionEnd !== null &&
    (target.type === "text" || target.type === "search")
  ) {
    try {
      target.setSelectionRange(selectionStart, selectionEnd);
    } catch {
      // 선택 범위 복원 불가 시 무시
    }
  }
}

export function setCssVar(node: HTMLElement, name: string, value: string | number): void {
  node.style.setProperty(name, String(value));
}

/** 접어 둔 인스펙터 섹션 키 (패널을 다시 그려도 접기 상태 유지) */
const collapsedSections = new Set<string>();

/**
 * 인스펙터의 section.panel-section을 접기/펼치기 가능한 <details>로 바꾼다.
 * 헤더(h3 + 배지)는 <summary>가 되고 나머지 내용은 본문으로 들어간다. 기본은 모두 펼쳐진 상태다.
 */
export function makeSectionsCollapsible(container: HTMLElement): void {
  const sections = Array.from(container.querySelectorAll<HTMLElement>(".panel-stack > section.panel-section"));
  for (const section of sections) {
    const head = section.querySelector<HTMLElement>(":scope > .panel-section-head");
    if (!head) continue;
    const titleEl = head.querySelector<HTMLElement>("h3");
    const key = titleEl?.id || titleEl?.textContent?.trim() || "section";
    const details = document.createElement("details");
    details.className = `${section.className} collapsible`;
    details.open = !collapsedSections.has(key);
    const labelledBy = section.getAttribute("aria-labelledby");
    if (labelledBy) details.setAttribute("aria-labelledby", labelledBy);

    const summary = document.createElement("summary");
    summary.className = "panel-section-head";
    while (head.firstChild) summary.appendChild(head.firstChild);
    const caret = document.createElement("span");
    caret.className = "collapse-caret";
    caret.setAttribute("aria-hidden", "true");
    summary.appendChild(caret);

    const body = document.createElement("div");
    body.className = "panel-section-body";
    for (const child of Array.from(section.childNodes)) {
      if (child === head) continue;
      body.appendChild(child);
    }

    details.appendChild(summary);
    details.appendChild(body);
    section.replaceWith(details);
    details.addEventListener("toggle", () => {
      if (details.open) collapsedSections.delete(key);
      else collapsedSections.add(key);
    });
  }
}

/* ───────────────────────── 공용 라이브·배너 ───────────────────────── */

let globalAnnounceTimer = 0;

export function announceGlobal(message: string): void {
  const region = document.getElementById("live-region-global");
  if (!region) return;
  region.textContent = "";
  window.clearTimeout(globalAnnounceTimer);
  globalAnnounceTimer = window.setTimeout(() => {
    region.textContent = message;
  }, 30);
}

export type BannerKind = "error" | "info" | "success";

export function showBanner(
  container: HTMLElement,
  message: string,
  opts: { kind?: BannerKind; timeoutMs?: number } = {},
): HTMLElement {
  const kind = opts.kind ?? "error";
  const existing = Array.from(container.querySelectorAll<HTMLElement>(".banner"));
  // 같은 문장이 이미 떠 있으면 중복으로 쌓지 않는다.
  for (const item of existing) {
    if (item.dataset.message === message) return item;
  }
  const closeBtn = h(
    "button",
    {
      type: "button",
      class: "banner-close",
      "aria-label": "안내 닫기",
      onclick: () => banner.remove(),
    },
    "×",
  );
  const banner = h(
    "div",
    {
      class: `banner banner-${kind}`,
      role: kind === "error" ? "alert" : "status",
      dataset: { message },
    },
    h("span", { class: "banner-icon", "aria-hidden": "true" }, kind === "error" ? "!" : kind === "success" ? "✓" : "i"),
    h("p", { class: "banner-text" }, message),
    closeBtn,
  );
  container.appendChild(banner);
  while (container.querySelectorAll(".banner").length > 4) {
    container.querySelector(".banner")?.remove();
  }
  if (opts.timeoutMs && opts.timeoutMs > 0) {
    window.setTimeout(() => banner.remove(), opts.timeoutMs);
  }
  return banner;
}

export function errorMessage(error: unknown, fallback = "작업을 마치지 못했어요. 다시 시도해 주세요."): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
