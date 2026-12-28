import { EditorStore } from "../app/store";
import { basePose, getPart, getRootPart, partTreeOrder } from "../domain/puppet";
import { clonePose } from "../domain/pose";
import { h } from "./dom";
import { icon } from "./icons";

export type TutorialCoachOptions = {
  store: EditorStore;
  recordingSupported: boolean;
  /** 현재 포즈 저장(K) 동작 (덮어쓰기 확인 포함) */
  onSaveKeyframe: () => void;
  /** 0초부터 공연 재생 */
  onPlay: () => void;
  /** 상단 영상 녹화 버튼과 같은 동작 */
  onOpenRecord: () => void;
  /** 튜토리얼을 마치거나 건너뛸 때 */
  onFinish: () => void;
};

type StepDef = {
  title: string;
  text: string;
  hint: string;
  actionLabel?: string;
  action?: () => void;
};

/**
 * 편집기 위에 떠 있는 5단계 코치 패널.
 * 실제 편집 상태(포즈 변화·키프레임 저장·재생)를 감지해 “다음” 버튼을 활성화한다.
 */
export function startTutorialCoach(opts: TutorialCoachOptions): () => void {
  const { store } = opts;
  let disposed = false;
  let stepIndex = 0;
  let playDetected = false;
  let recordTried = false;
  let timer = 0;

  const initialKfCount = store.project.tracks.reduce((n, t) => n + t.keyframes.length, 0);
  const initialPuppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId) ?? store.project.puppets[0];
  const initialPoseJson = initialPuppet ? JSON.stringify(store.livePoses[initialPuppet.id] ?? basePose(initialPuppet)) : "";

  function poseChanged(): boolean {
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId) ?? store.project.puppets[0];
    if (!puppet) return false;
    const live = store.livePoses[puppet.id] ?? basePose(puppet);
    return JSON.stringify(live) !== initialPoseJson;
  }

  function kfCount(): number {
    return store.project.tracks.reduce((n, t) => n + t.keyframes.length, 0);
  }

  function hasNewKeyframe(): boolean {
    return kfCount() > initialKfCount;
  }

  function nudgeJoint(): void {
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId) ?? store.project.puppets[0];
    if (!puppet) return;
    let target = store.selectedPartId ? getPart(puppet, store.selectedPartId) : undefined;
    const root = getRootPart(puppet);
    if (!target || target.id === root?.id) {
      const preferred =
        puppet.parts.find((p) => /위팔|팔|날개|머리/.test(p.name) && p.id !== root?.id) ??
        partTreeOrder(puppet.parts).find((row) => row.part.id !== root?.id)?.part;
      target = preferred;
    }
    if (!target) return;
    const live = store.livePoses[puppet.id] ?? basePose(puppet);
    const next = clonePose(live);
    const current = next.angles[target.id] ?? target.angleDeg;
    next.angles[target.id] = current + (current > 120 ? -12 : 12);
    store.selectPart(target.id);
    store.commitLivePose(puppet.id, next, { label: `${target.name} 관절 회전`, reason: "pose" });
    announce(`‘${target.name}’ 관절을 움직였어요. 이제 ‘다음’을 눌러요.`);
  }

  const steps: StepDef[] = [
    {
      title: "1. 인형 선택",
      text: "무대의 인형을 클릭하거나 오른쪽 ‘무대 인형’ 목록에서 골라요. 튜토리얼 공연에는 기본 사람 인형이 이미 선택되어 있어요.",
      hint: "인형을 선택하면 무대에 주황 점선 외곽선과 흰 관절 핸들이 보여요.",
      actionLabel: "인형 선택 확인",
      action: () => {
        if (!store.selectedPuppetId && store.project.puppets[0]) store.selectPuppet(store.project.puppets[0].id);
      },
    },
    {
      title: "2. 관절 움직이기",
      text: "무대에서 흰 관절 핀을 끌어 회전시키거나, 오른쪽 파츠 목록에서 파츠를 고른 뒤 각도를 바꿔 보세요.",
      hint: "관절 핀을 끌면 5°마다 화면 읽기 안내가 나와요. Shift를 누르면 15° 단위로 맞춰져요.",
      actionLabel: "선택 파츠 살짝 움직여 보기",
      action: nudgeJoint,
    },
    {
      title: "3. K로 포즈 저장",
      text: "마음에 드는 포즈가 나오면 키보드 K 또는 ‘현재 포즈 저장’ 버튼을 눌러 키프레임으로 저장해요.",
      hint: "키프레임이 2개 이상이면 그 사이를 부드럽게 이어 주는 ‘보간’이 자동으로 만들어져요.",
      actionLabel: "지금 포즈 저장(K)",
      action: () => opts.onSaveKeyframe(),
    },
    {
      title: "4. 공연 재생",
      text: "Space를 누르거나 ‘공연 재생’을 눌러 인형이 움직이는지 확인해요. 키프레임이 1개라도 있으면 재생할 수 있어요.",
      hint: "전송 줄의 ‘속도’에서 0.5×로 천천히 확인할 수도 있어요.",
      actionLabel: "0초부터 재생해 보기",
      action: () => opts.onPlay(),
    },
    {
      title: opts.recordingSupported ? "5. 영상으로 남기기" : "5. 포스터로 남기기",
      text: opts.recordingSupported
        ? "상단의 ‘영상 녹화’를 누르면 3·2·1 카운트다운 뒤 1280×720 영상으로 저장해요. 지원하지 않는 브라우저에서는 버튼이 숨겨져요."
        : "이 브라우저에서는 영상 녹화를 지원하지 않지만 ‘포스터 PNG’로 현재 장면을 저장할 수 있어요.",
      hint: "녹화는 항상 1배속이에요. 마이크 내레이션은 녹화 창에서 켰을 때만 권한을 요청해요.",
      actionLabel: opts.recordingSupported ? "녹화 창 열어 보기" : "튜토리얼 마치기",
      action: () => {
        if (opts.recordingSupported) {
          recordTried = true;
          opts.onOpenRecord();
        } else {
          recordTried = true;
        }
      },
    },
  ];

  function isStepDone(index: number): boolean {
    switch (index) {
      case 0:
        return Boolean(store.selectedPuppetId);
      case 1:
        return poseChanged();
      case 2:
        return hasNewKeyframe() || (store.selectedPuppetId ? store.project.tracks.some((t) => t.puppetId === store.selectedPuppetId && t.keyframes.length > 0) : false);
      case 3:
        return playDetected;
      case 4:
        return recordTried || !opts.recordingSupported;
      default:
        return false;
    }
  }

  const liveEl = h("p", { class: "sr-only", "aria-live": "polite", "aria-atomic": "true" });
  const panel = h("aside", {
    class: "tutorial-coach",
    id: "tutorial-coach",
    role: "region",
    "aria-labelledby": "tutorial-coach-title",
  });
  document.body.appendChild(panel);

  let announceTimer = 0;
  function announce(message: string): void {
    liveEl.textContent = "";
    window.clearTimeout(announceTimer);
    announceTimer = window.setTimeout(() => {
      if (!disposed) liveEl.textContent = message;
    }, 30);
  }

  function finish(): void {
    if (disposed) return;
    dispose();
    opts.onFinish();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    window.clearInterval(timer);
    window.clearTimeout(announceTimer);
    unsubscribe();
    panel.remove();
  }

  function render(): void {
    const step = steps[stepIndex];
    const done = isStepDone(stepIndex);
    const isLast = stepIndex === steps.length - 1;
    panel.replaceChildren(
      h(
        "div",
        { class: "tutorial-top" },
        h("span", { class: "tutorial-badge" }, "3분 튜토리얼"),
        h("span", { class: "tutorial-progress" }, `${stepIndex + 1} / ${steps.length}`),
        h(
          "button",
          {
            type: "button",
            class: "tutorial-skip",
            id: "tutorial-skip",
            onclick: () => {
              announce("튜토리얼을 건너뛰었어요.");
              finish();
            },
          },
          "건너뛰기",
        ),
      ),
      h("h2", { id: "tutorial-coach-title", class: "tutorial-title" }, step.title),
      h("p", { class: "tutorial-text" }, step.text),
      h("p", { class: "tutorial-hint" }, step.hint),
      h(
        "p",
        { class: `tutorial-status${done ? " is-done" : ""}`, id: "tutorial-status" },
        icon(done ? "check" : "clock", 14),
        done ? "잘했어요! ‘다음’을 눌러 이어 가요." : "위 안내를 해 보거나 아래 연습 버튼을 눌러요.",
      ),
      h(
        "div",
        { class: "tutorial-actions" },
        step.actionLabel && step.action
          ? h(
              "button",
              {
                type: "button",
                id: "tutorial-practice",
                class: "btn btn-ghost btn-sm tutorial-practice",
                onclick: () => {
                  step.action?.();
                  checkNow();
                },
              },
              step.actionLabel,
            )
          : null,
        h(
          "button",
          {
            type: "button",
            id: "tutorial-next",
            class: `btn btn-primary btn-sm${done ? " btn-pulse" : " is-waiting"}`,
            "aria-disabled": done ? "false" : "true",
            onclick: () => {
              if (!isStepDone(stepIndex)) {
                announce("아직 단계를 마치지 않았어요. 안내나 연습 버튼을 먼저 해 보세요.");
                return;
              }
              if (isLast) {
                announce("3분 튜토리얼을 모두 마쳤어요. 이제 자유롭게 공연을 만들어 보세요.");
                finish();
                return;
              }
              stepIndex += 1;
              render();
              announce(`${steps[stepIndex].title} 단계로 이동했어요.`);
            },
          },
          isLast ? "튜토리얼 마치기" : "다음",
        ),
      ),
      liveEl,
    );
  }

  let lastSignature = "";
  function checkNow(): void {
    if (disposed) return;
    const signature = `${stepIndex}|${isStepDone(stepIndex)}`;
    if (signature !== lastSignature) {
      lastSignature = signature;
      render();
    }
  }

  const unsubscribe = store.subscribe((event) => {
    if (event.type === "playback" && event.playing) playDetected = true;
    if (event.type === "time" && event.source === "play") playDetected = true;
    checkNow();
  });

  timer = window.setInterval(checkNow, 250);
  render();
  announce("3분 튜토리얼을 시작해요. 인형 선택, 관절 움직이기, K 저장, 재생, 녹화 순서로 진행해요.");

  return dispose;
}
