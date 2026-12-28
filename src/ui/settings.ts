import {
  RECORDING_QUALITY_LABELS,
  type PlaybackRate,
  type RecordingQuality,
  type Settings,
} from "../domain/types";
import { h } from "./dom";
import { openDialog } from "./dialogs";

export type SettingsDialogOptions = {
  settings: Settings;
  /** 편집기에서 현재 공연의 효과음 켜기 상태 */
  soundEnabled?: boolean;
  onSoundEnabledChange?: (enabled: boolean) => void;
  onChange: (patch: Partial<Settings>) => void;
};

/** 설정 모달: 음량, 효과음 기본값/현재 공연 토글, 저장 위치 안내. 변경은 즉시 반영된다. */
export function openSettingsDialog(opts: SettingsDialogOptions): void {
  const volumeValue = Math.round(opts.settings.volume * 100);
  const volumeText = h("output", { class: "range-value", for: "settings-volume" }, `${volumeValue}%`);
  const volumeInput = h("input", {
    type: "range",
    id: "settings-volume",
    class: "range-input",
    min: "0",
    max: "100",
    step: "5",
    value: String(volumeValue),
    "aria-describedby": "settings-volume-hint",
    oninput: (event: Event) => {
      volumeText.textContent = `${(event.target as HTMLInputElement).value}%`;
    },
    onchange: (event: Event) => {
      const percent = Number((event.target as HTMLInputElement).value);
      opts.onChange({ volume: Math.min(1, Math.max(0, percent / 100)) });
    },
  });

  const isEditorSound = typeof opts.onSoundEnabledChange === "function";
  const soundChecked = isEditorSound ? Boolean(opts.soundEnabled) : opts.settings.defaultSoundEnabled;
  const soundToggle = h("input", {
    type: "checkbox",
    id: "settings-sound",
    checked: soundChecked,
    onchange: (event: Event) => {
      const checked = (event.target as HTMLInputElement).checked;
      if (isEditorSound) opts.onSoundEnabledChange?.(checked);
      else opts.onChange({ defaultSoundEnabled: checked });
    },
  });

  const qualitySelect = h(
    "select",
    {
      id: "settings-recording-quality",
      class: "select",
      onchange: (event: Event) => {
        const value = (event.target as HTMLSelectElement).value as RecordingQuality;
        opts.onChange({ recordingQuality: value === "standard" ? "standard" : "high" });
      },
    },
    ...(["high", "standard"] as RecordingQuality[]).map((quality) =>
      h(
        "option",
        { value: quality, selected: opts.settings.recordingQuality === quality },
        RECORDING_QUALITY_LABELS[quality],
      ),
    ),
  );

  const rateSelect = h(
    "select",
    {
      id: "settings-playback-rate",
      class: "select",
      onchange: (event: Event) => {
        const value = (event.target as HTMLSelectElement).value;
        opts.onChange({ playbackRate: (value === "0.5" ? 0.5 : 1) as PlaybackRate });
      },
    },
    h("option", { value: "1", selected: opts.settings.playbackRate === 1 }, "1× (기본)"),
    h("option", { value: "0.5", selected: opts.settings.playbackRate === 0.5 }, "0.5× (천천히 확인)"),
  );

  const onionToggle = h("input", {
    type: "checkbox",
    id: "settings-onion-skin",
    checked: opts.settings.showOnionSkin,
    onchange: (event: Event) => {
      opts.onChange({ showOnionSkin: (event.target as HTMLInputElement).checked });
    },
  });

  const content = h(
    "div",
    { class: "settings-form" },
    h(
      "div",
      { class: "field-group" },
      h("label", { class: "field-label", for: "settings-volume" }, "효과음 음량"),
      h("div", { class: "range-row" }, volumeInput, volumeText),
      h("p", { class: "field-hint", id: "settings-volume-hint" }, "공연 재생과 영상 녹화에 함께 적용됩니다. 기본 출력은 60%로 맞춰져 있어요."),
    ),
    h(
      "div",
      { class: "field-grid two" },
      h(
        "div",
        { class: "field-col" },
        h("label", { class: "field-label small", for: "settings-recording-quality" }, "기본 녹화 화질"),
        qualitySelect,
      ),
      h(
        "div",
        { class: "field-col" },
        h("label", { class: "field-label small", for: "settings-playback-rate" }, "기본 재생 속도"),
        rateSelect,
      ),
    ),
    h(
      "div",
      { class: "field-group field-check" },
      onionToggle,
      h(
        "div",
        {},
        h("label", { class: "field-label inline", for: "settings-onion-skin" }, "온전 스킨 켜기"),
        h("p", { class: "field-hint" }, "편집 중 선택한 인형의 이전·다음 키프레임 포즈를 반투명 실루엣으로 함께 보여 줘요. 전송 줄의 ‘온전 스킨’ 버튼으로도 켜고 끌 수 있어요."),
      ),
    ),
    h(
      "div",
      { class: "field-group field-check" },
      soundToggle,
      h(
        "div",
        {},
        h("label", { class: "field-label inline", for: "settings-sound" }, isEditorSound ? "이 공연에서 효과음 켜기" : "새 공연에서 효과음 켜기"),
        h(
          "p",
          { class: "field-hint" },
          isEditorSound
            ? "끄면 재생과 녹화에서 효과음이 들리지 않아요. 자막과 인형은 그대로 움직입니다."
            : "새 공연을 만들 때 효과음을 켠 상태로 시작합니다. 공연마다 편집기에서 바꿀 수 있어요.",
        ),
      ),
    ),
    h(
      "section",
      { class: "settings-info", "aria-label": "저장과 개인정보 안내" },
      h("h3", {}, "저장 위치와 개인정보"),
      h(
        "ul",
        { class: "plain-list" },
        h("li", {}, "공연 프로젝트는 이 브라우저 기기의 IndexedDB에만 저장됩니다."),
        h("li", {}, "계정·서버·업로드가 없으며, 외부로 전송되는 데이터도 없습니다."),
        h("li", {}, "마이크는 영상 녹화에서 ‘내레이션 마이크 사용’을 켰을 때만 권한을 요청하고 녹화가 끝나면 바로 끕니다."),
        h("li", {}, "공연 제목·자막·화자에는 이름, 학교, 연락처 같은 개인정보를 적지 않는 것이 좋아요."),
      ),
    ),
  );

  const closeBtn = h(
    "button",
    { type: "button", class: "btn btn-primary", onclick: () => handle.close() },
    "닫기",
  );

  const handle = openDialog({
    title: "설정",
    subtitle: "이 기기에서만 적용됩니다",
    size: "md",
    content,
    footer: [closeBtn],
  });
  void handle;
}
