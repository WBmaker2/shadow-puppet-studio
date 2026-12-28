import { charLength } from "../domain/math";
import { h, isTypingTarget } from "./dom";
import { icon } from "./icons";

export type DialogSize = "sm" | "md" | "lg" | "xl" | "full";

export type OpenDialogOptions = {
  title: string;
  subtitle?: string;
  size?: DialogSize;
  content: Node | string;
  footer?: Node[];
  /** 닫기 버튼·Esc·바깥 클릭으로 닫기를 허용할지 (기본 true) */
  dismissible?: boolean;
  className?: string;
  onRequestClose?: () => boolean | void;
  onClose?: () => void;
};

export type DialogHandle = {
  dialog: HTMLDialogElement;
  body: HTMLElement;
  footer: HTMLElement | null;
  close: () => void;
};

let dialogCounter = 0;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function trapTabKey(dialog: HTMLDialogElement, event: KeyboardEvent): void {
  if (event.key !== "Tab") return;
  const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
  if (focusables.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey) {
    if (document.activeElement === first || !dialog.contains(document.activeElement)) {
      event.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * 네이티브 <dialog>.showModal() 기반 모달.
 * 제목 연결, Esc/닫기 버튼, 바깥 클릭, 포커스 트랩, 닫힘 후 원래 요소로 포커스 복원을 담당한다.
 */
export function openDialog(opts: OpenDialogOptions): DialogHandle {
  dialogCounter += 1;
  const titleId = `modal-title-${dialogCounter}`;
  const dismissible = opts.dismissible !== false;

  const closeBtn = h(
    "button",
    {
      type: "button",
      class: "icon-btn modal-close",
      "aria-label": "닫기",
      onclick: () => requestClose(),
    },
    icon("close", 20),
  );

  const head = h(
    "header",
    { class: "modal-head" },
    h(
      "div",
      { class: "modal-heading" },
      h("h2", { id: titleId, class: "modal-title" }, opts.title),
      opts.subtitle ? h("p", { class: "modal-subtitle" }, opts.subtitle) : null,
    ),
    closeBtn,
  );

  // 스크롤되는 본문 영역은 키보드로도 스크롤할 수 있어야 한다. (axe scrollable-region-focusable)
  const body = h("div", { class: "modal-body", tabindex: "0" });
  if (typeof opts.content === "string") body.appendChild(h("p", {}, opts.content));
  else body.appendChild(opts.content);

  let footer: HTMLElement | null = null;
  if (opts.footer && opts.footer.length > 0) {
    footer = h("footer", { class: "modal-foot" }, ...opts.footer);
  }

  const sheet = h(
    "div",
    { class: `modal-sheet modal-${opts.size ?? "md"}${opts.className ? ` ${opts.className}` : ""}` },
    head,
    body,
    footer,
  );
  const dialog = h(
    "dialog",
    {
      class: "modal",
      "aria-labelledby": titleId,
      "aria-modal": "true",
    },
    sheet,
  );
  document.body.appendChild(dialog);

  let closed = false;
  let closeRequested = false;

  const finishClose = (): void => {
    if (closed) return;
    closed = true;
    window.removeEventListener("keydown", onDocumentKeydown, true);
    if (dialog.open) dialog.close();
    dialog.remove();
    opts.onClose?.();
  };

  function requestClose(): void {
    if (closed) return;
    if (opts.onRequestClose) {
      const result = opts.onRequestClose();
      if (result === false) return;
    }
    finishClose();
  }

  function onDocumentKeydown(event: KeyboardEvent): void {
    // 겹쳐 열린 모달 중 가장 위에 있는 모달만 키를 처리한다.
    const openDialogs = document.querySelectorAll("dialog[open]");
    if (openDialogs[openDialogs.length - 1] !== dialog) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    trapTabKey(dialog, event);
  }

  // 네이티브 cancel( Esc )은 항상 막고 onRequestClose를 거친다.
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    requestClose();
  });
  dialog.addEventListener("close", () => {
    finishClose();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) requestClose();
  });
  window.addEventListener("keydown", onDocumentKeydown, true);

  dialog.showModal();

  // 첫 포커스: data-autofocus → 본문 첫 입력 → 첫 포커스 가능 요소
  queueMicrotask(() => {
    if (closed) return;
    const preferred =
      dialog.querySelector<HTMLElement>("[data-autofocus]") ??
      dialog.querySelector<HTMLElement>(`.modal-body ${FOCUSABLE}`) ??
      dialog.querySelector<HTMLElement>(FOCUSABLE);
    preferred?.focus({ preventScroll: true });
  });

  return {
    dialog,
    body,
    footer,
    close: () => finishClose(),
  };
}

export type ConfirmDialogOptions = {
  title: string;
  message: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** true면 확인 버튼에 먼저 포커스(기본은 안전하게 취소 버튼) */
  focusConfirm?: boolean;
};

/** 2차 확인 모달. 확인 true, 취소·Esc·닫기 false. */
export function openConfirmDialog(opts: ConfirmDialogOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let handle: DialogHandle | null = null;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
      handle?.close();
    };

    const content = h(
      "div",
      { class: "confirm-content" },
      h("p", { class: "confirm-message" }, opts.message),
      opts.detail ? h("p", { class: "confirm-detail" }, opts.detail) : null,
    );

    const cancelBtn = h(
      "button",
      {
        type: "button",
        class: "btn btn-ghost",
        onclick: () => finish(false),
        ...(opts.focusConfirm ? {} : { "data-autofocus": "" }),
      },
      opts.cancelLabel ?? "취소",
    );
    const confirmBtn = h(
      "button",
      {
        type: "button",
        class: `btn ${opts.danger ? "btn-danger" : "btn-primary"}`,
        onclick: () => finish(true),
        ...(opts.focusConfirm ? { "data-autofocus": "" } : {}),
      },
      opts.confirmLabel ?? "확인",
    );

    handle = openDialog({
      title: opts.title,
      size: "sm",
      content,
      footer: [cancelBtn, confirmBtn],
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });
  });
}

export type PromptDialogOptions = {
  title: string;
  label: string;
  initial?: string;
  placeholder?: string;
  maxLength?: number;
  confirmLabel?: string;
  cancelLabel?: string;
  hint?: string;
};

/** 한 줄 입력을 받는 모달. 저장 시 trim된 문자열, 취소 시 null. */
export function openPromptDialog(opts: PromptDialogOptions): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    let settled = false;
    let handle: DialogHandle | null = null;
    const maxLength = opts.maxLength ?? 30;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
      handle?.close();
    };

    dialogCounter += 1;
    const formId = `prompt-form-${dialogCounter}`;
    const inputId = `prompt-input-${dialogCounter}`;
    const errorId = `prompt-error-${dialogCounter}`;
    const errorEl = h("p", { class: "field-error", id: errorId, role: "alert", hidden: true });
    const input = h("input", {
      type: "text",
      id: inputId,
      class: "text-input",
      value: opts.initial ?? "",
      placeholder: opts.placeholder ?? "",
      autocomplete: "off",
      "data-autofocus": "",
      "aria-describedby": errorId,
    });
    const submitPrompt = (): void => {
      const value = input.value.replace(/\s+/g, " ").trim();
      if (value.length === 0) {
        errorEl.textContent = "내용을 입력해 주세요.";
        errorEl.hidden = false;
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      if (charLength(value) > maxLength) {
        errorEl.textContent = `${maxLength}자까지 입력할 수 있어요. ${charLength(value) - maxLength}자를 줄여 주세요.`;
        errorEl.hidden = false;
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      finish(value);
    };

    input.addEventListener("keydown", (event: KeyboardEvent) => {
      // 바깥 footer의 제출 버튼에 의존하지 않고 Enter로도 확실히 제출한다.
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        submitPrompt();
      }
    });

    const form = h(
      "form",
      {
        id: formId,
        class: "prompt-form",
        novalidate: true,
        onsubmit: (event: Event) => {
          event.preventDefault();
          submitPrompt();
        },
      },
      h("label", { class: "field-label", for: inputId }, opts.label),
      input,
      opts.hint ? h("p", { class: "field-hint" }, opts.hint) : null,
      errorEl,
    );

    const cancelBtn = h(
      "button",
      { type: "button", class: "btn btn-ghost", onclick: () => finish(null) },
      opts.cancelLabel ?? "취소",
    );
    const submitBtn = h(
      "button",
      { type: "submit", class: "btn btn-primary", form: formId },
      opts.confirmLabel ?? "저장",
    );

    handle = openDialog({
      title: opts.title,
      size: "sm",
      content: form,
      footer: [cancelBtn, submitBtn],
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      },
    });
    void handle;
  });
}

export function isAnyDialogOpen(): boolean {
  return document.querySelector("dialog[open]") !== null;
}

/** 모달 밖으로 단축키가 새지 않도록 확인하는 도우미 */
export function shouldIgnoreGlobalShortcut(event: KeyboardEvent): boolean {
  if (isAnyDialogOpen()) return true;
  return isTypingTarget(event.target);
}
