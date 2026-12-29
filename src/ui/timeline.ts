import { EditorEvent, EditorStore } from "../app/store";
import { clamp, formatClock, roundTime } from "../domain/math";
import { buildRulerTicks } from "../domain/timeline";
import { trackFor } from "../domain/puppet";
import {
  EFFECT_LABELS,
  MAX_DURATION,
  MAX_KEYFRAMES,
  MIN_DURATION,
  type Puppet,
  type PuppetTrack,
} from "../domain/types";
import { clear, errorMessage, h, setCssVar, withFocusPreserved } from "./dom";
import { icon } from "./icons";

export type LoopInfo = { startSec: number; endSec: number; enabled: boolean };

export type TimelineActions = {
  /** 재생 중이면 멈추고 해당 시각으로 이동 */
  seek: (timeSec: number) => void;
  announce: (message: string) => void;
  onError: (message: string) => void;
  /** 길이 변경 확인 모달을 거쳐 실제로 적용 */
  requestDurationChange: (newDuration: number) => Promise<boolean>;
  /** A–B 반복 구간 읽기 (없으면 null) */
  getLoop?: () => LoopInfo | null;
  /** A–B 반복 구간 변경 (null이면 해제) */
  onLoopChange?: (loop: LoopInfo | null) => void;
};

const EFFECT_SHORT_LABELS: Record<string, string> = {
  drum: "북",
  bell: "종",
  wind: "바",
  rain: "빗",
  bird: "새",
};

type ZoomLevel = 1 | 2 | 4;

function pct(value: number): string {
  return `${clamp(value, 0, 1) * 100}%`;
}

/**
 * 타임라인: 눈금·스크러버·자막/효과/키프레임 레인·길이 입력·확대·전체 트랙 보기.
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
  private tracksViewport: HTMLElement | null = null;
  private currentTime = 0;
  private zoom: ZoomLevel = 1;
  private showAllTracks = false;
  private loopDraft: LoopInfo | null = null;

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
    } else if (event.type === "selection" || event.type === "keyframes-selection") {
      this.renderAll();
    }
  };

  /** A–B 반복 구간을 바꾸고 화면을 다시 그린다. */
  private setLoop(loop: LoopInfo | null): void {
    const clamped = loop
      ? {
          startSec: roundTime(clamp(Math.min(loop.startSec, loop.endSec), 0, this.store.project.durationSec)),
          endSec: roundTime(clamp(Math.max(loop.startSec, loop.endSec), 0, this.store.project.durationSec)),
          enabled: loop.enabled,
        }
      : null;
    this.loopDraft = clamped;
    this.actions.onLoopChange?.(clamped);
    this.renderAll();
  }

  /** 현재 반복 구간 (편집기 상태 → 없으면 null) */
  private getLoop(): LoopInfo | null {
    return this.actions.getLoop?.() ?? this.loopDraft;
  }

  private cycleZoom(): void {
    this.zoom = this.zoom === 1 ? 2 : this.zoom === 2 ? 4 : 1;
    this.renderAll();
    this.actions.announce(`타임라인을 ${this.zoom}배로 ${this.zoom === 1 ? "되돌렸어요" : "확대했어요"}.`);
  }

  private toggleAllTracks(): void {
    this.showAllTracks = !this.showAllTracks;
    this.renderAll();
    this.actions.announce(
      this.showAllTracks ? "모든 인형의 키프레임 트랙을 펼쳤어요." : "선택한 인형의 키프레임만 보여요.",
    );
  }

  private scrollPlayheadIntoView(center: boolean): void {
    const vp = this.tracksViewport;
    if (!vp || this.zoom <= 1) return;
    const duration = this.store.project.durationSec;
    const innerWidth = vp.scrollWidth;
    const x = duration > 0 ? clamp(this.store.currentTime / duration, 0, 1) * innerWidth : 0;
    const left = vp.scrollLeft;
    const right = left + vp.clientWidth;
    if (center || x < left + 24 || x > right - 24) {
      vp.scrollLeft = clamp(x - vp.clientWidth * (center ? 0.35 : 0.2), 0, Math.max(0, vp.scrollWidth - vp.clientWidth));
    }
  }

  /** 전체 재구성 (프로젝트·선택·확대·트랙 보기 변경 시) */
  renderAll(): void {
    withFocusPreserved(this.container, () => {
      clear(this.container);
      const store = this.store;
      const project = store.project;
      const duration = project.durationSec;
      const current = store.currentTime;
      this.currentTime = current;

      /* ── 머리말: 시간 표시 + 길이 입력 + 도구 ── */
      this.timeEl = h(
        "strong",
        { class: "tl-time", id: "tl-time", "aria-live": "off" },
        `${formatClock(current, 1)} / ${formatClock(duration, 1)}`,
      );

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

      const zoomBtn = h(
        "button",
        {
          type: "button",
          id: "tl-zoom-btn",
          class: "btn btn-ghost btn-xs tl-tool-btn",
          "aria-label": `확대 ${this.zoom}× (누르면 2× → 4× → 1× 순서로 바뀜)`,
          title: "타임라인 확대 (1× → 2× → 4×)",
          onclick: () => this.cycleZoom(),
        },
        icon("zoom", 14),
        `확대 ${this.zoom}×`,
      );
      const tracksBtn = h(
        "button",
        {
          type: "button",
          id: "tl-tracks-btn",
          class: `btn btn-ghost btn-xs tl-tool-btn toggle-btn${this.showAllTracks ? " is-pressed" : ""}`,
          "aria-pressed": this.showAllTracks ? "true" : "false",
          title: "모든 인형의 키프레임 트랙 펼치기",
          onclick: () => this.toggleAllTracks(),
        },
        icon("layers", 14),
        this.showAllTracks ? "선택 인형만" : "전체 트랙",
      );

      const loopNow = this.getLoop();
      const loopBtn = h(
        "button",
        {
          type: "button",
          id: "tl-loop-btn",
          class: `btn btn-ghost btn-xs tl-tool-btn toggle-btn${loopNow?.enabled ? " is-pressed" : ""}`,
          "aria-pressed": loopNow?.enabled ? "true" : "false",
          "aria-label": loopNow ? `구간 반복 ${loopNow.enabled ? "끄기" : "켜기"} (${loopNow.startSec.toFixed(1)}~${loopNow.endSec.toFixed(1)}초)` : "현재 시각부터 2초 구간 반복 만들기",
          title: loopNow ? "구간 반복 켜기/끄기 (눈금을 드래그하면 구간을 다시 정해요)" : "현재 시각부터 2초 반복 구간 만들기 (눈금을 드래그해 조절)",
          onclick: () => {
            const current = this.getLoop();
            if (current) {
              this.setLoop({ ...current, enabled: !current.enabled });
              this.actions.announce(
                !current.enabled
                  ? `구간 반복을 켰어요. ${current.startSec.toFixed(1)}~${current.endSec.toFixed(1)}초를 반복해요.`
                  : "구간 반복을 잠시 껐어요.",
              );
              return;
            }
            const duration = this.store.project.durationSec;
            const startSec = Math.min(this.store.currentTime, Math.max(0, duration - 2));
            const endSec = Math.min(duration, startSec + 2);
            this.setLoop({ startSec, endSec, enabled: true });
            this.actions.announce(
              `구간 반복을 만들었어요. ${startSec.toFixed(1)}~${endSec.toFixed(1)}초. 눈금을 드래그하면 구간을 바꿀 수 있어요.`,
            );
          },
        },
        icon("repeat", 14),
        loopNow?.enabled ? `반복 ${loopNow.startSec.toFixed(1)}~${loopNow.endSec.toFixed(1)}초` : "구간 반복",
      );
      const loopClearBtn = loopNow
        ? h(
            "button",
            {
              type: "button",
              id: "tl-loop-clear",
              class: "btn btn-ghost btn-xs tl-tool-btn",
              "aria-label": "반복 구간 해제",
              title: "반복 구간 해제",
              onclick: () => {
                this.setLoop(null);
                this.actions.announce("반복 구간을 해제했어요.");
              },
            },
            "구간 해제",
          )
        : null;

      const header = h(
        "header",
        { class: "tl-head" },
        h("div", { class: "tl-head-title" }, h("span", { class: "tl-kicker" }, "타임라인"), this.timeEl),
        h(
          "div",
          { class: "tl-head-tools" },
          h(
            "div",
            { class: "tl-duration" },
            h("label", { class: "tl-duration-label", for: "timeline-duration" }, "공연 길이"),
            h("span", { class: "tl-duration-field" }, this.durationInput, h("span", { "aria-hidden": "true" }, "초")),
            h(
              "span",
              { class: "sr-only", id: "timeline-duration-hint" },
              "5초에서 30초 사이. 줄이면 끝을 넘는 항목은 확인 후 정리됩니다.",
            ),
          ),
          h(
            "div",
            { class: "tl-tools", role: "group", "aria-label": "타임라인 보기 도구" },
            zoomBtn,
            tracksBtn,
            loopBtn,
            loopClearBtn,
          ),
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
      const ruler = h("div", { class: "tl-ruler", "data-loop-ruler": "true", title: "드래그해서 A–B 반복 구간 정하기" }, ...ticks);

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

      /* ── 키프레임 레인 (선택 인형만 또는 전체 인형) ── */
      const selectedKfIds = new Set(store.selectedKeyframes);
      const selectedPuppet = project.puppets.find((p) => p.id === store.selectedPuppetId) ?? null;
      const selectedTrack: PuppetTrack | undefined = selectedPuppet ? trackFor(project, selectedPuppet.id) : undefined;
      const labels: HTMLElement[] = [
        h("div", { class: "tl-label-spacer ruler" }),
        h("div", { class: "tl-label-spacer scrub" }),
        h("div", { class: "tl-label lane-subs" }, "자막"),
        h("div", { class: "tl-label lane-fx" }, "효과음"),
      ];
      const laneRows: HTMLElement[] = [
        h("div", { class: "tl-lane tl-lane-subs", role: "group", "aria-label": "자막 구간" }, subtitleLane),
        h("div", { class: "tl-lane tl-lane-fx", role: "group", "aria-label": "효과음 시각" }, fxLane),
      ];

      if (!this.showAllTracks) {
        const kfButtons: HTMLButtonElement[] = [];
        for (const kf of selectedTrack?.keyframes ?? []) {
          const button = h(
            "button",
            {
              type: "button",
              class: `kf-marker${selectedKfIds.has(kf.id) ? " is-selected-kf" : ""}`,
              "data-kf-id": kf.id,
              "data-kf-time": String(kf.timeSec),
              "data-focus-key": `kf-${kf.id}`,
              title: `${kf.timeSec.toFixed(2)}초 키프레임 · ${kf.easing === "linear" ? "일정하게" : "부드럽게"}`,
              "aria-label": `키프레임 ${kf.timeSec.toFixed(2)}초. 드래그하거나 좌우 방향키로 옮길 수 있어요`,
              onkeydown: (event: KeyboardEvent) => this.handleKeyframeKeydown(event, kf.id, kf.timeSec),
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
          kfLaneChildren.push(
            h("span", { class: "lane-empty" }, `‘${selectedPuppet.name}’의 키프레임이 아직 없어요. 포즈를 만든 뒤 K를 누르세요`),
          );
        }
        labels.push(
          h(
            "div",
            { class: "tl-label lane-kf" },
            h("span", {}, "키프레임"),
            selectedPuppet ? h("small", {}, `${selectedTrack?.keyframes.length ?? 0}/${MAX_KEYFRAMES}`) : null,
          ),
        );
        laneRows.push(
          h(
            "div",
            { class: "tl-lane tl-lane-kf", role: "group", "aria-label": "선택한 인형의 키프레임" },
            h("div", { class: "tl-lane-track" }, ...kfLaneChildren),
          ),
        );
      } else if (project.puppets.length === 0) {
        labels.push(h("div", { class: "tl-label lane-kf" }, h("span", {}, "키프레임")));
        laneRows.push(
          h(
            "div",
            { class: "tl-lane tl-lane-kf", role: "group", "aria-label": "전체 인형 키프레임" },
            h("div", { class: "tl-lane-track" }, h("span", { class: "lane-empty" }, "무대에 인형이 없어요")),
          ),
        );
      } else {
        for (const puppet of project.puppets) {
          const puppetTrack = trackFor(project, puppet.id);
          const isPrimary = puppet.id === store.selectedPuppetId;
          const isGroup = store.groupPuppetIds.includes(puppet.id);
          labels.push(
            h(
              "div",
              { class: `tl-label lane-kf${isPrimary ? " is-primary-lane" : ""}`, title: puppet.name },
              h("span", { class: "puppet-lane-name" }, puppet.name),
              h("small", {}, `${puppetTrack?.keyframes.length ?? 0}/${MAX_KEYFRAMES}`),
            ),
          );
          const markers = (puppetTrack?.keyframes ?? []).map((kf) => {
            const marker = h(
              "button",
              {
                type: "button",
                class: `kf-marker kf-summary-marker${isPrimary ? " is-primary-lane" : ""}${isGroup ? " is-group-lane" : ""}${selectedKfIds.has(kf.id) ? " is-selected-kf" : ""}`,
                "data-kf-id": kf.id,
                "data-kf-time": String(kf.timeSec),
                "data-kf-puppet": puppet.id,
                title: `${puppet.name} · ${kf.timeSec.toFixed(2)}초 키프레임`,
                "aria-label": `${puppet.name} 키프레임 ${kf.timeSec.toFixed(2)}초. 누르면 이 인형을 선택하고 이동합니다`,
                onclick: () => this.selectPuppetFromSummary(puppet, kf.timeSec),
              },
              icon("diamond", 13),
            );
            setCssVar(marker, "left", pct(kf.timeSec / duration));
            return marker;
          });
          const children: (HTMLElement | null)[] = [...markers];
          if (markers.length === 0) children.push(h("span", { class: "lane-empty compact" }, "키프레임 없음"));
          laneRows.push(
            h(
              "div",
              { class: `tl-lane tl-lane-kf${isPrimary ? " is-primary-lane" : ""}`, role: "group", "aria-label": `${puppet.name} 키프레임` },
              h("div", { class: "tl-lane-track" }, ...children),
            ),
          );
        }
      }

      /* ── 트랙 영역 + 반복 구간 + 플레이헤드 ── */
      this.playhead = h("div", { class: "tl-playhead", "aria-hidden": "true" }, h("span", { class: "tl-playhead-head" }));
      setCssVar(this.playhead, "left", pct(current / duration));
      const loopBand = loopNow && loopNow.endSec - loopNow.startSec >= 0.05
        ? (() => {
            const band = h("div", {
              class: `tl-loop-band${loopNow.enabled ? " is-enabled" : ""}`,
              "data-loop-band": "true",
              "aria-hidden": "true",
            });
            setCssVar(band, "left", pct(loopNow.startSec / duration));
            setCssVar(band, "width", pct((loopNow.endSec - loopNow.startSec) / duration));
            return band;
          })()
        : null;

      const tracks = h("div", { class: "tl-tracks" }, ruler, scrubRow, loopBand, ...laneRows, this.playhead);
      tracks.style.minWidth = `${this.zoom * 100}%`;
      this.tracksViewport = h(
        "div",
        { class: `tl-tracks-viewport${this.zoom > 1 ? " is-zoomed" : ""}` },
        tracks,
      );
      const labelsCol = h("div", { class: "tl-labels", "aria-hidden": "true" }, ...labels);
      const body = h("div", { class: `tl-body${this.zoom > 1 ? " is-zoomed" : ""}` }, labelsCol, this.tracksViewport);

      // 눈금 드래그: A–B 반복 구간 정하기 (짧게 누르면 그 시각으로 이동)
      ruler.addEventListener("pointerdown", (event: PointerEvent) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        if (this.store.playing) return;
        const rect = ruler.getBoundingClientRect();
        if (rect.width <= 0) return;
        event.preventDefault();
        try {
          ruler.setPointerCapture(event.pointerId);
        } catch {
          // 캡처 실패 시에도 포인터 이벤트는 계속 받는다.
        }
        const timeAt = (clientX: number) => clamp(((clientX - rect.left) / rect.width) * duration, 0, duration);
        const start = timeAt(event.clientX);
        let dragging = false;
        const preview = h("div", { class: "tl-loop-band is-dragging", "aria-hidden": "true" });
        const showPreview = (a: number, b: number) => {
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          setCssVar(preview, "left", pct(lo / duration));
          setCssVar(preview, "width", pct((hi - lo) / duration));
          if (!preview.isConnected) tracks.appendChild(preview);
        };
        const onMove = (moveEvent: PointerEvent) => {
          if (moveEvent.pointerId !== event.pointerId) return;
          if (!dragging && Math.abs(moveEvent.clientX - event.clientX) < 5) return;
          dragging = true;
          showPreview(start, timeAt(moveEvent.clientX));
        };
        const onUp = (upEvent: PointerEvent) => {
          if (upEvent.pointerId !== event.pointerId) return;
          ruler.removeEventListener("pointermove", onMove);
          ruler.removeEventListener("pointerup", onUp);
          ruler.removeEventListener("pointercancel", onCancel);
          try {
            if (ruler.hasPointerCapture(event.pointerId)) ruler.releasePointerCapture(event.pointerId);
          } catch {
            // 이미 해제됨
          }
          preview.remove();
          if (!dragging) {
            this.actions.seek(roundTime(start));
            return;
          }
          const end = timeAt(upEvent.clientX);
          const lo = roundTime(Math.min(start, end));
          const hi = roundTime(Math.max(start, end));
          if (hi - lo < 0.2) {
            this.actions.announce("반복 구간이 너무 짧아요. 눈금을 조금 더 길게 드래그해 주세요.");
            return;
          }
          this.setLoop({ startSec: lo, endSec: hi, enabled: true });
          this.actions.announce(`A–B 반복 구간을 ${lo.toFixed(1)}~${hi.toFixed(1)}초로 정했어요.`);
        };
        const onCancel = (cancelEvent: PointerEvent) => {
          if (cancelEvent.pointerId !== event.pointerId) return;
          ruler.removeEventListener("pointermove", onMove);
          ruler.removeEventListener("pointerup", onUp);
          ruler.removeEventListener("pointercancel", onCancel);
          preview.remove();
        };
        ruler.addEventListener("pointermove", onMove);
        ruler.addEventListener("pointerup", onUp);
        ruler.addEventListener("pointercancel", onCancel);
      });

      const help = h(
        "p",
        { class: "tl-help" },
        "키프레임을 좌우로 끌어 시각을 옮길 수 있어요(기본 0.1초 스냅, Alt를 누르면 0.01초). 키프레임을 Ctrl/⌘+클릭하면 여러 개를 골라 복사·삭제할 수 있어요. 눈금을 드래그하면 A–B 반복 구간이 만들어지고 ‘구간 반복’으로 켜고 끌 수 있어요. ‘전체 트랙’을 켜면 다른 인형의 키프레임을 눌러 선택할 수 있어요.",
      );

      const panel = h("section", { class: "timeline-panel", "aria-label": "타임라인" }, header, body, help);
      this.container.appendChild(panel);
    });

    this.updateTime(this.store.currentTime);
    if (this.zoom > 1) this.scrollPlayheadIntoView(true);
  }

  private selectPuppetFromSummary(puppet: Puppet, timeSec: number): void {
    this.store.selectPuppet(puppet.id);
    this.actions.seek(timeSec);
    this.actions.announce(`${puppet.name} 인형을 선택하고 ${timeSec.toFixed(2)}초로 이동했어요.`);
  }

  private handleKeyframeKeydown(event: KeyboardEvent, keyframeId: string, timeSec: number): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const duration = this.store.project.durationSec;
    const delta = (event.key === "ArrowRight" ? 0.1 : -0.1) * (event.shiftKey ? 10 : 1);
    const next = roundTime(clamp(timeSec + delta, 0, duration));
    if (next === timeSec) return;
    try {
      const moved = this.store.moveKeyframe(keyframeId, next);
      this.actions.announce(`키프레임을 ${moved.toFixed(2)}초로 옮겼어요.`);
    } catch (error) {
      this.actions.onError(errorMessage(error));
    }
  }

  private attachKeyframeDrag(
    button: HTMLButtonElement,
    keyframeId: string,
    originalTime: number,
    duration: number,
  ): void {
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
        const raw = ratio * duration;
        // 기본은 0.1초 자석 스냅, Alt를 누르면 0.01초 정밀 이동
        previewTime = moveEvent.altKey
          ? roundTime(raw)
          : roundTime(clamp(Math.round(raw * 10) / 10, 0, duration));
        setCssVar(button, "left", pct(previewTime / duration));
        button.classList.add("is-dragging");
        button.title = `${previewTime.toFixed(2)}초로 이동`;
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
        if (!dragging && (upEvent.ctrlKey || upEvent.metaKey || upEvent.shiftKey)) {
          // Ctrl/⌘/Shift+클릭: 시각 이동 대신 다중 선택 토글
          button.removeEventListener("pointermove", onMove);
          button.removeEventListener("pointerup", onUp);
          button.removeEventListener("pointercancel", onCancel);
          try {
            if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
          } catch {
            // 이미 해제됨
          }
          const selected = this.store.toggleKeyframeSelection(keyframeId);
          this.actions.announce(
            selected
              ? `${originalTime.toFixed(2)}초 키프레임을 선택했어요.`
              : `${originalTime.toFixed(2)}초 키프레임 선택을 풀었어요.`,
          );
          return;
        }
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
    input.value = String(this.store.project.durationSec);
    if (applied) input.focus({ preventScroll: true });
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
      block.classList.toggle("is-active", Boolean(cue && time >= cue.startSec && time < cue.endSec));
    }
    for (const marker of this.container.querySelectorAll<HTMLElement>(".kf-marker[data-kf-time]")) {
      const kfTime = Number(marker.dataset.kfTime);
      marker.classList.toggle("is-current", Number.isFinite(kfTime) && Math.abs(kfTime - time) <= 0.02);
    }
    if (this.zoom > 1) this.scrollPlayheadIntoView(false);
  }
}
