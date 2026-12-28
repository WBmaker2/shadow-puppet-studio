import { EditorEvent, EditorStore } from "../app/store";
import { clamp, formatClock, roundTime } from "../domain/math";
import { keyframeNear } from "../domain/pose";
import { buildRulerTicks } from "../domain/timeline";
import { trackFor } from "../domain/puppet";
import {
  EFFECT_LABELS,
  MAX_DURATION,
  MAX_KEYFRAMES,
  MIN_DURATION,
  type PuppetTrack,
} from "../domain/types";
import { clear, errorMessage, h, setCssVar, withFocusPreserved } from "./dom";
import { icon } from "./icons";

export type TimelineActions = {
  /** 재생 중이면 멈추고 해당 시각으로 이동 */
  seek: (timeSec: number) => void;
  announce: (message: string) => void;
  onError: (message: string) => void;
  /** 길이 변경 확인 모달을 거쳐 실제로 적용 */
  requestDurationChange: (newDuration: number) => Promise<boolean>;
};

const EFFECT_SHORT_LABELS: Record<string, string> = {
  drum: "북",
  bell: "종",
  wind: "바",
  rain: "빗",
  bird: "새",
};

function pct(value: number): string {
  return `${clamp(value, 0, 1) * 100}%`;
}

/**
 * 타임라인: 눈금·스크러버·자막/효과/키프레임 레인·길이 입력.
 * 재생 중 시각 변화는 DOM 전체를 다시 그리지 않고 플레이헤드와 활성 표시만 갱신한다.
 */
export class TimelineView {
  private container: HTMLElement;
  private store: EditorStore;
  private actions: TimelineActions;
  private unsubscribe: () => void;

  private timeEl: HTMLElement | null = null;
  private scrubber: HTMLInputElement | null = null;
  private playhead: HTMLElement | null = null;
  private durationInput: HTMLInputElement | null = null;
  private currentTime = 0;

  constructor(container: HTMLElement, store: EditorStore, actions: TimelineActions) {
    this.container = container;
    this.store = store;
    this.actions = actions;
    this.unsubscribe = store.subscribe(this.onStoreEvent);
    this.renderAll();
  }

  destroy(): void {
    this.unsubscribe();
    clear(this.container);
  }

  private onStoreEvent = (event: EditorEvent): void => {
    if (event.type === "time") {
      this.updateTime(event.timeSec);
    } else if (event.type === "project") {
      if (
        event.reason === "keyframes" ||
        event.reason === "structure" ||
        event.reason === "subtitles" ||
        event.reason === "effects" ||
        event.reason === "settings" ||
        event.reason === "history"
      ) {
        this.renderAll();
      }
    } else if (event.type === "selection") {
      this.renderAll();
    }
  };

  /** 전체 재구성 (프로젝트·선택 변경 시) */
  renderAll(): void {
    withFocusPreserved(this.container, () => {
      clear(this.container);
      const store = this.store;
      const project = store.project;
      const duration = project.durationSec;
      const current = store.currentTime;
      this.currentTime = current;

      /* ── 머리말: 시간 표시 + 길이 입력 ── */
      this.timeEl = h("strong", { class: "tl-time", id: "tl-time", "aria-live": "off" }, `${formatClock(current, 1)} / ${formatClock(duration, 1)}`);

      this.durationInput = h("input", {
        type: "number",
        id: "timeline-duration",
        class: "num-input small",
        min: String(MIN_DURATION),
        max: String(MAX_DURATION),
        step: "1",
        inputmode: "numeric",
        value: String(duration),
        "aria-describedby": "timeline-duration-hint",
        onchange: (event: Event) => {
          const input = event.target as HTMLInputElement;
          void this.handleDurationChange(input);
        },
      });

      const header = h(
        "header",
        { class: "tl-head" },
        h(
          "div",
          { class: "tl-head-title" },
          h("span", { class: "tl-kicker" }, "타임라인"),
          this.timeEl,
        ),
        h(
          "div",
          { class: "tl-duration" },
          h("label", { class: "tl-duration-label", for: "timeline-duration" }, "공연 길이"),
          h("span", { class: "tl-duration-field" }, this.durationInput, h("span", { "aria-hidden": "true" }, "초")),
          h("span", { class: "sr-only", id: "timeline-duration-hint" }, "5초에서 30초 사이. 줄이면 끝을 넘는 항목은 확인 후 정리됩니다."),
        ),
      );

      /* ── 눈금 ── */
      const ticks = buildRulerTicks(duration).map((tick) =>
        h(
          "span",
          {
            class: `tl-tick${tick.isFirst ? " is-first" : ""}${tick.isLast ? " is-last" : ""}${tick.label ? " has-label" : ""}`,
            style: { left: pct(tick.sec / duration) },
            "aria-hidden": "true",
          },
          tick.label ? h("span", { class: "tl-tick-label" }, tick.label) : null,
        ),
      );
      const ruler = h("div", { class: "tl-ruler", "aria-hidden": "true" }, ...ticks);

      /* ── 스크러버 ── */
      this.scrubber = h("input", {
        type: "range",
        id: "tl-scrubber",
        class: "tl-scrubber",
        min: "0",
        max: String(duration),
        step: "0.01",
        value: current.toFixed(2),
        "aria-label": "재생 위치",
        "aria-valuetext": `${current.toFixed(1)}초, 전체 ${duration}초`,
        oninput: (event: Event) => {
          const value = Number((event.target as HTMLInputElement).value);
          this.actions.seek(value);
        },
        onkeydown: (event: KeyboardEvent) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          const step = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 1 : 0.1);
          this.actions.seek(roundTime(clamp(this.store.currentTime + step, 0, duration)));
        },
      });
      const scrubRow = h(
        "div",
        { class: "tl-scrub-row" },
        h("label", { class: "sr-only", for: "tl-scrubber" }, "재생 위치"),
        this.scrubber,
      );

      /* ── 자막 레인 ── */
      const subtitleLane = h(
        "div",
        { class: "tl-lane-track" },
        ...project.subtitles.map((cue) => {
          const left = pct(cue.startSec / duration);
          const width = pct(Math.max(0.01, (cue.endSec - cue.startSec) / duration));
          const label = `${cue.text}${cue.speaker ? ` (${cue.speaker})` : ""}`;
          const block = h(
            "button",
            {
              type: "button",
              class: `cue-block pos-${cue.position}`,
              title: `${cue.startSec.toFixed(1)}~${cue.endSec.toFixed(1)}초 · ${label}`,
              "data-cue-id": cue.id,
              "aria-label": `자막 ${cue.startSec.toFixed(1)}초부터 ${cue.endSec.toFixed(1)}초까지, ${label}. 누르면 이 구간 시작으로 이동`,
              onclick: () => this.actions.seek(cue.startSec),
            },
            h("span", { class: "cue-block-text" }, (cue.speaker ? `${cue.speaker}: ` : "") + cue.text),
          );
          setCssVar(block, "left", left);
          setCssVar(block, "width", width);
          return block;
        }),
      );

      /* ── 효과음 레인 ── */
      const sortedEffects = project.effects
        .map((e, i) => ({ e, i }))
        .sort((a, b) => a.e.timeSec - b.e.timeSec || a.i - b.i);
      const fxLane = h(
        "div",
        { class: "tl-lane-track" },
        ...sortedEffects.map(({ e }) => {
          const marker = h(
            "button",
            {
              type: "button",
              class: `fx-marker fx-${e.kind}`,
              title: `${EFFECT_LABELS[e.kind]} · ${e.timeSec.toFixed(1)}초`,
              "data-effect-id": e.id,
              "aria-label": `효과음 ${EFFECT_LABELS[e.kind]}, ${e.timeSec.toFixed(1)}초. 누르면 이 시각으로 이동`,
              onclick: () => this.actions.seek(e.timeSec),
            },
            h("span", { class: "fx-marker-dot", "aria-hidden": "true" }),
            h("span", { class: "fx-marker-label" }, EFFECT_LABELS[e.kind]),
            h("span", { class: "fx-marker-short", "aria-hidden": "true" }, EFFECT_SHORT_LABELS[e.kind] ?? "♪"),
          );
          setCssVar(marker, "left", pct(e.timeSec / duration));
          return marker;
        }),
      );

      /* ── 선택한 인형의 키프레임 레인 ── */
      const selectedPuppet = project.puppets.find((p) => p.id === store.selectedPuppetId) ?? null;
      const selectedTrack: PuppetTrack | undefined = selectedPuppet ? trackFor(project, selectedPuppet.id) : undefined;
      const kfButtons: HTMLButtonElement[] = [];
      const handleKeyframeKeydown = (event: KeyboardEvent, keyframeId: string, timeSec: number) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        const delta = (event.key === "ArrowRight" ? 0.1 : -0.1) * (event.shiftKey ? 10 : 1);
        const next = roundTime(clamp(timeSec + delta, 0, duration));
        if (next === timeSec) return;
        try {
          const moved = this.store.moveKeyframe(keyframeId, next);
          this.actions.announce(`키프레임을 ${moved.toFixed(2)}초로 옮겼어요.`);
        } catch (error) {
          this.actions.onError(errorMessage(error));
        }
      };
      for (const kf of selectedTrack?.keyframes ?? []) {
        const button = h(
          "button",
          {
            type: "button",
            class: `kf-marker${keyframeNear(selectedTrack, kf.timeSec, 0.02) && Math.abs(current - kf.timeSec) <= 0.02 ? " is-current" : ""}`,
            "data-kf-id": kf.id,
            "data-focus-key": `kf-${kf.id}`,
            title: `${kf.timeSec.toFixed(2)}초 키프레임 · ${kf.easing === "linear" ? "일정하게" : "부드럽게"}`,
            "aria-label": `키프레임 ${kf.timeSec.toFixed(2)}초. 드래그하거나 좌우 방향키로 옮길 수 있어요`,
            onkeydown: (event: KeyboardEvent) => handleKeyframeKeydown(event, kf.id, kf.timeSec),
          },
          icon("diamond", 14),
        );
        setCssVar(button, "left", pct(kf.timeSec / duration));
        this.attachKeyframeDrag(button, kf.id, kf.timeSec, duration);
        kfButtons.push(button);
      }
      const kfLaneChildren: (HTMLElement | null)[] = [...kfButtons];
      if (!selectedPuppet) {
        kfLaneChildren.push(h("span", { class: "lane-empty" }, "인형을 선택하면 키프레임이 여기에 보여요"));
      } else if (!selectedTrack || selectedTrack.keyframes.length === 0) {
        kfLaneChildren.push(h("span", { class: "lane-empty" }, `‘${selectedPuppet.name}’의 키프레임이 아직 없어요. 포즈를 만든 뒤 K를 누르세요`));
      }
      const kfLane = h("div", { class: "tl-lane-track" }, ...kfLaneChildren);

      /* ── 트랙 영역 + 플레이헤드 ── */
      this.playhead = h("div", { class: "tl-playhead", "aria-hidden": "true" }, h("span", { class: "tl-playhead-head" }));
      setCssVar(this.playhead, "left", pct(current / duration));

      const tracks = h(
        "div",
        { class: "tl-tracks" },
        ruler,
        scrubRow,
        h("div", { class: "tl-lane tl-lane-subs", "aria-label": "자막 구간" }, subtitleLane),
        h("div", { class: "tl-lane tl-lane-fx", "aria-label": "효과음 시각" }, fxLane),
        h("div", { class: "tl-lane tl-lane-kf", "aria-label": "선택한 인형의 키프레임" }, kfLane),
        this.playhead,
      );

      const labels = h(
        "div",
        { class: "tl-labels", "aria-hidden": "true" },
        h("div", { class: "tl-label-spacer ruler" }),
        h("div", { class: "tl-label-spacer scrub" }),
        h("div", { class: "tl-label lane-subs" }, "자막"),
        h("div", { class: "tl-label lane-fx" }, "효과음"),
        h(
          "div",
          { class: "tl-label lane-kf" },
          h("span", {}, "키프레임"),
          selectedPuppet ? h("small", {}, `${selectedTrack?.keyframes.length ?? 0}/${MAX_KEYFRAMES}`) : null,
        ),
      );

      const body = h("div", { class: "tl-body" }, labels, tracks);

      const help = h(
        "p",
        { class: "tl-help" },
        "키프레임을 좌우로 끌어 시각을 옮길 수 있어요. 선택한 키프레임은 ←/→(0.1초), Shift+←/→(1초)로도 옮깁니다. 키프레임 12개까지 저장됩니다.",
      );

      const panel = h(
        "section",
        { class: "timeline-panel", "aria-label": "타임라인" },
        header,
        body,
        help,
      );
      this.container.appendChild(panel);
    });

    this.updateTime(this.store.currentTime);
  }

  private attachKeyframeDrag(button: HTMLButtonElement, keyframeId: string, originalTime: number, duration: number): void {
    button.addEventListener("pointerdown", (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const lane = button.parentElement;
      if (!lane) return;
      if (this.store.playing) return;
      event.preventDefault();
      button.focus({ preventScroll: true });
      const rect = lane.getBoundingClientRect();
      const startX = event.clientX;
      let dragging = false;
      let previewTime = originalTime;
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // 캡처 실패 시에도 포인터 이벤트는 계속 받는다.
      }

      const onMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== event.pointerId) return;
        if (!dragging && Math.abs(moveEvent.clientX - startX) < 4) return;
        dragging = true;
        const ratio = rect.width > 0 ? clamp((moveEvent.clientX - rect.left) / rect.width, 0, 1) : 0;
        previewTime = roundTime(clamp(ratio * duration, 0, duration));
        setCssVar(button, "left", pct(previewTime / duration));
        button.classList.add("is-dragging");
      };
      const finish = (commit: boolean) => {
        button.removeEventListener("pointermove", onMove);
        button.removeEventListener("pointerup", onUp);
        button.removeEventListener("pointercancel", onCancel);
        try {
          if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
        } catch {
          // 이미 해제됨
        }
        if (!commit) {
          this.renderAll();
          return;
        }
        if (dragging) {
          if (previewTime !== originalTime) {
            try {
              const moved = this.store.moveKeyframe(keyframeId, previewTime);
              this.actions.announce(`키프레임을 ${moved.toFixed(2)}초로 옮겼어요.`);
            } catch (error) {
              this.actions.onError(errorMessage(error));
              this.renderAll();
            }
          } else {
            this.renderAll();
          }
        } else {
          // 드래그하지 않고 누르면 그 키프레임 시각으로 이동
          this.actions.seek(originalTime);
        }
      };
      const onUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== event.pointerId) return;
        finish(true);
      };
      const onCancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== event.pointerId) return;
        finish(false);
      };
      button.addEventListener("pointermove", onMove);
      button.addEventListener("pointerup", onUp);
      button.addEventListener("pointercancel", onCancel);
    });
  }

  private async handleDurationChange(input: HTMLInputElement): Promise<void> {
    const raw = Number(input.value);
    const currentDuration = this.store.project.durationSec;
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < MIN_DURATION || raw > MAX_DURATION) {
      this.actions.onError(
        `공연 길이는 ${MIN_DURATION}초에서 ${MAX_DURATION}초 사이의 정수로 입력해 주세요. 예: 15`,
      );
      input.value = String(currentDuration);
      input.focus();
      return;
    }
    if (raw === currentDuration) return;
    const applied = await this.actions.requestDurationChange(raw);
    const latest = this.store.project.durationSec;
    if (!applied) {
      input.value = String(latest);
    } else {
      input.value = String(latest);
      input.focus({ preventScroll: true });
    }
  }

  /** 재생·스크러버 이동 시 전체 재렌더 없이 갱신 */
  updateTime(timeSec: number): void {
    this.currentTime = timeSec;
    const store = this.store;
    const project = store.project;
    const duration = project.durationSec;
    const time = clamp(timeSec, 0, duration);
    const p = duration > 0 ? time / duration : 0;

    if (this.timeEl) this.timeEl.textContent = `${formatClock(time, 1)} / ${formatClock(duration, 1)}`;
    if (this.playhead) setCssVar(this.playhead, "left", pct(p));
    if (this.scrubber) {
      const asString = time.toFixed(2);
      if (this.scrubber.value !== asString) this.scrubber.value = asString;
      this.scrubber.setAttribute("aria-valuetext", `${time.toFixed(1)}초, 전체 ${duration}초`);
    }

    for (const block of this.container.querySelectorAll<HTMLElement>(".cue-block")) {
      const id = block.dataset.cueId;
      const cue = project.subtitles.find((c) => c.id === id);
      const active = Boolean(cue && time >= cue.startSec && time < cue.endSec);
      block.classList.toggle("is-active", active);
    }
    for (const marker of this.container.querySelectorAll<HTMLElement>(".kf-marker")) {
      const id = marker.dataset.kfId;
      const track = project.tracks.find((t) => t.puppetId === store.selectedPuppetId);
      const kf = track?.keyframes.find((k) => k.id === id);
      marker.classList.toggle("is-current", Boolean(kf && Math.abs(kf.timeSec - time) <= 0.02));
    }
  }
}
