import { uid } from "../domain/ids";
import { charLength } from "../domain/math";
import { createEmptyProject, normalizeTitle } from "../domain/project";
import { validateSubtitleCue } from "../domain/subtitles";
import { MAX_SUBTITLE_CHARS, type Project, type SubtitleCue } from "../domain/types";
import { h } from "./dom";
import { openDialog, type DialogHandle } from "./dialogs";

export type StoryboardDialogOptions = {
  /** 프로젝트를 저장하고 편집기로 이동. 성공하면 true */
  onStart: (project: Project) => Promise<boolean>;
};

const SCENE_SLOTS: { label: string; placeholder: string; start: number; end: number }[] = [
  { label: "1. 시작", placeholder: "누가 어디에서 무엇을 하나요?", start: 0.4, end: 3.6 },
  { label: "2. 문제", placeholder: "어떤 일이 생겼나요?", start: 4.0, end: 7.2 },
  { label: "3. 절정", placeholder: "가장 긴장되는 순간은 무엇인가요?", start: 7.6, end: 11.2 },
  { label: "4. 마무리", placeholder: "이야기가 어떻게 끝나나요?", start: 11.6, end: 15.6 },
];

/** 4칸 스토리보드를 입력해 16초 공연과 자막 4개 초안이 든 프로젝트를 만든다. */
export function openStoryboardDialog(opts: StoryboardDialogOptions): void {
  const errorEl = h("p", { id: "storyboard-error", class: "field-error", role: "alert", hidden: true });
  let handle: DialogHandle | null = null;
  let busy = false;

  const titleInput = h("input", {
    type: "text",
    id: "storyboard-title",
    class: "text-input",
    value: "나의 그림자 인형극",
    autocomplete: "off",
    "aria-describedby": "storyboard-hint storyboard-error",
  }) as HTMLInputElement;

  const sceneInputs = SCENE_SLOTS.map(
    (scene, index) =>
      h("input", {
        type: "text",
        id: `storyboard-scene-${index}`,
        class: "text-input",
        placeholder: scene.placeholder,
        autocomplete: "off",
        "aria-describedby": "storyboard-hint storyboard-error",
      }) as HTMLInputElement,
  );

  function showError(message: string, focus?: HTMLElement | null): void {
    errorEl.textContent = message;
    errorEl.hidden = false;
    for (const el of [titleInput, ...sceneInputs]) el.removeAttribute("aria-invalid");
    if (focus) {
      focus.setAttribute("aria-invalid", "true");
      focus.focus();
    }
  }

  function buildProject(): Project | null {
    errorEl.hidden = true;
    const title = normalizeTitle(titleInput.value);
    if (!title) {
      showError("공연 제목을 입력해 주세요. (1~30자)", titleInput);
      return null;
    }
    const cues: SubtitleCue[] = [];
    for (let i = 0; i < SCENE_SLOTS.length; i++) {
      const raw = sceneInputs[i].value;
      if (raw.trim().length === 0) continue;
      if (charLength(raw.trim()) > MAX_SUBTITLE_CHARS) {
        showError(
          `${i + 1}번 장면은 ${MAX_SUBTITLE_CHARS}자까지 자막으로 만들 수 있어요. ${charLength(raw.trim()) - MAX_SUBTITLE_CHARS}자를 줄여 주세요.`,
          sceneInputs[i],
        );
        return null;
      }
      const slot = SCENE_SLOTS[i];
      const checked = validateSubtitleCue(
        { startSec: slot.start, endSec: slot.end, text: raw, position: "bottom" },
        16,
      );
      if (!checked.ok) {
        showError(`${i + 1}번 장면: ${checked.message}`, sceneInputs[i]);
        return null;
      }
      cues.push({ id: uid("cue"), ...checked.cue });
    }
    if (cues.length === 0) {
      showError("네 칸 중 한 칸 이상에 장면 내용을 적어 주세요.", sceneInputs[0]);
      return null;
    }
    const project = createEmptyProject({ title });
    project.durationSec = 16;
    project.subtitles = cues;
    project.updatedAt = Date.now();
    return project;
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const project = buildProject();
    if (!project) return;
    busy = true;
    try {
      const ok = await opts.onStart(project);
      if (ok) {
        handle?.close();
      } else {
        showError("공연을 저장하지 못했어요. 홈 화면의 안내를 확인한 뒤 다시 시도해 주세요.");
      }
    } finally {
      busy = false;
    }
  }

  const onEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      void submit();
    }
  };
  titleInput.addEventListener("keydown", onEnter);
  for (const input of sceneInputs) input.addEventListener("keydown", onEnter);

  const form = h(
    "form",
    {
      class: "storyboard-form",
      id: "storyboard-form",
      novalidate: true,
      onsubmit: (event: Event) => {
        event.preventDefault();
        void submit();
      },
    },
    h(
      "div",
      { class: "field-col" },
      h("label", { class: "field-label small", for: "storyboard-title" }, "공연 제목 (30자 이내)"),
      titleInput,
    ),
    h(
      "div",
      { class: "storyboard-grid" },
      ...SCENE_SLOTS.map((scene, index) =>
        h(
          "div",
          { class: `storyboard-card storyboard-card-${index + 1}` },
          h(
            "div",
            { class: "storyboard-card-head" },
            h("label", { class: "field-label", for: `storyboard-scene-${index}` }, scene.label),
            h("small", {}, `${scene.start.toFixed(1)}~${scene.end.toFixed(1)}초 자막`),
          ),
          sceneInputs[index],
        ),
      ),
    ),
    h(
      "p",
      { class: "field-hint", id: "storyboard-hint" },
      "빈 칸은 자막을 만들지 않아요. 입력한 장면은 16초 공연의 자막 초안으로 들어가고, 인형과 포즈는 편집기에서 이어서 만들어요. 제목·대사에는 이름이나 학교 같은 개인정보를 적지 마세요.",
    ),
    errorEl,
  );

  const footer = [
    h("button", { type: "button", class: "btn btn-ghost", onclick: () => handle?.close() }, "취소"),
    h(
      "button",
      { type: "button", id: "storyboard-submit", class: "btn btn-primary", onclick: () => void submit() },
      "이야기로 공연 만들기",
    ),
  ];

  handle = openDialog({
    title: "스토리보드로 이야기 시작하기",
    subtitle: "네 칸에 장면을 적으면 16초 공연과 자막 초안이 만들어져요",
    size: "lg",
    content: form,
    footer,
    className: "storyboard-dialog",
  });
  void handle;
}
