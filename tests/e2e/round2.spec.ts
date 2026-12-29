import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

/**
 * 2차 개선 E2E 명세
 * - 새 편집 도구(속도·온전 스킨·단축키·무대 크게·상영·타임라인 확대/전체 트랙·키프레임 복제/보간)
 * - 데이터 안전망(전체 백업/복원), QR 공유 링크 왕복, 템플릿 갤러리·스토리보드·튜토리얼·수업 팩
 * - 가짜 마이크 성공 경로(Chromium 전용)
 */

async function newProject(page: Page, title?: string): Promise<void> {
  await page.goto("/#/home");
  await expect(page.locator(".home-shell")).toBeVisible();
  await page.getByTestId("home-new-project").click();
  await expect(page.locator("#stage-canvas")).toBeVisible();
  if (title) {
    await page.locator("#project-title").fill(title);
    await page.locator("#project-title").press("Enter");
  }
}

async function goHome(page: Page): Promise<void> {
  await page.locator("#btn-back").click();
  await expect(page.locator(".home-shell")).toBeVisible();
}

async function setScrubber(page: Page, seconds: number): Promise<void> {
  await page.locator("#tl-scrubber").evaluate((el, value) => {
    const input = el as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, seconds);
}

async function setDuration(page: Page, seconds: number): Promise<void> {
  await page.locator("#timeline-duration").fill(String(seconds));
  await page.locator("#timeline-duration").press("Tab");
}

test.describe("2차 개선 기능", () => {
  test("재생 속도·온전 스킨·단축키·무대 크게·상영 모드·접기 섹션", async ({ page }) => {
    await newProject(page);

    // 재생 속도 0.5× / 1× 토글
    await expect(page.locator("#btn-speed-1")).toHaveAttribute("aria-pressed", "true");
    await page.locator("#btn-speed-05").click();
    await expect(page.locator("#btn-speed-05")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#btn-speed-1")).toHaveAttribute("aria-pressed", "false");
    await page.locator("#btn-speed-1").click();

    // 온전 스킨 토글
    await expect(page.locator("#btn-onion")).toHaveAttribute("aria-pressed", "false");
    await page.locator("#btn-onion").click();
    await expect(page.locator("#btn-onion")).toHaveAttribute("aria-pressed", "true");

    // ? 키로 단축키 도움말
    await page.keyboard.press("?");
    const shortcuts = page.locator("dialog[open]");
    await expect(shortcuts.locator("h2")).toHaveText("키보드 단축키");
    await expect(shortcuts.locator(".shortcut-group")).toHaveCount(3);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // 무대 크게 보기
    await page.locator("#btn-stage-focus").click();
    await expect(page.locator(".editor-shell")).toHaveClass(/is-stage-focus/);
    await expect(page.locator("#btn-stage-focus")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".inspector")).toBeHidden();
    await page.locator("#btn-stage-focus").click();
    await expect(page.locator(".editor-shell")).not.toHaveClass(/is-stage-focus/);
    await expect(page.locator(".inspector")).toBeVisible();

    // 접기/펼치기 섹션
    const firstSection = page.locator("details.panel-section.collapsible").first();
    await expect(firstSection).toHaveAttribute("open", "");
    await firstSection.locator("summary").click();
    await expect(firstSection).not.toHaveAttribute("open", "");
    await firstSection.locator("summary").click();
    await expect(firstSection).toHaveAttribute("open", "");

    // 상영 모드: 자동 재생 → Esc로 닫기
    await page.locator("#btn-present").click();
    const presentation = page.locator("dialog.presentation-dialog[open]");
    await expect(presentation).toBeVisible();
    await expect(page.locator("#presentation-title")).toHaveText("새 공연");
    await expect(page.locator("#presentation-play")).toHaveAttribute("aria-label", "공연 일시정지");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });

  test("키프레임별 보간 변경·복제와 타임라인 전체 트랙·확대", async ({ page }) => {
    await newProject(page);
    await page.locator("#stage-canvas").focus();
    await page.keyboard.press("k");
    await setScrubber(page, 2);
    await page.locator("#stage-canvas").focus();
    await page.keyboard.press("k");
    await expect(page.locator(".kf-marker:not(.kf-summary-marker)")).toHaveCount(2);

    // 전체 트랙 보기: 요약 마커가 나타나고 버튼이 눌림 상태가 된다
    await page.locator("#tl-tracks-btn").click();
    await expect(page.locator("#tl-tracks-btn")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".kf-summary-marker")).toHaveCount(2);
    await page.locator("#tl-tracks-btn").click();
    await expect(page.locator(".kf-summary-marker")).toHaveCount(0);

    // 타임라인 확대 1× → 2× → 4× → 1×
    await page.locator("#tl-zoom-btn").click();
    await expect(page.locator("#tl-zoom-btn")).toContainText("확대 2×");
    await page.locator("#tl-zoom-btn").click();
    await expect(page.locator("#tl-zoom-btn")).toContainText("확대 4×");
    await page.locator("#tl-zoom-btn").click();
    await expect(page.locator("#tl-zoom-btn")).toContainText("확대 1×");

    // 1초로 이동해 0초 키프레임을 복제하면 3개가 된다
    await setScrubber(page, 1);
    const duplicateBtn = page.locator('.kf-row button[aria-label*="현재 시각에 복제"]').first();
    await duplicateBtn.click();
    await expect(page.locator(".kf-marker:not(.kf-summary-marker)")).toHaveCount(3);
    await expect(page.locator(".kf-row")).toHaveCount(3);

    // 키프레임별 보간을 일정하게(linear)로 바꾼다
    const firstSelect = page.locator(".kf-row .kf-easing-select").first();
    await firstSelect.selectOption("linear");
    await expect(page.locator(".kf-row .kf-easing-select").first()).toHaveValue("linear");

    // 되돌리기 두 번이면 원래 2개로 돌아간다
    await page.locator("#btn-undo").click();
    await page.locator("#btn-undo").click();
    await expect(page.locator(".kf-marker:not(.kf-summary-marker)")).toHaveCount(2);
  });

  test("공유 링크를 다시 열면 새 공연으로 가져오고 제목에 (공유받음)이 붙는다", async ({ page }) => {
    await newProject(page, "공유할 공연");
    await page.locator("#stage-canvas").focus();
    await page.keyboard.press("k");
    await expect(page.locator(".kf-marker:not(.kf-summary-marker)")).toHaveCount(1);

    await page.locator("#btn-share").click();
    const linkInput = page.locator("#share-link-input");
    await expect(linkInput).toBeVisible({ timeout: 10_000 });
    const shareUrl = await linkInput.inputValue();
    expect(shareUrl).toContain("#/import?d=");
    expect(shareUrl).toMatch(/#\/import\?d=[zp]\.[A-Za-z0-9_-]+$/);
    await expect(page.locator(".share-qr-canvas")).toBeVisible();
    await expect(page.locator(".share-qr-canvas")).toHaveAttribute("role", "img");

    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // 같은 기기에서 링크를 다시 열면 id가 겹치므로 새 공연으로 추가된다
    await page.goto(shareUrl);
    await expect(page.locator("#stage-canvas")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("#project-title")).toHaveValue("공유할 공연 (공유받음)");
    await expect(page.locator(".kf-marker:not(.kf-summary-marker)")).toHaveCount(1);

    await goHome(page);
    await expect(page.locator(".show-card")).toHaveCount(2);
    await expect(page.locator(".show-card").filter({ hasText: "공유할 공연 (공유받음)" })).toHaveCount(1);

    // 손상된 링크는 홈에서 오류 안내를 보여 준다
    await page.goto("/#/import?d=z.AAAA");
    await expect(page.locator(".home-shell")).toBeVisible();
    await expect(page.locator("#home-banner")).toContainText("공유 링크를 읽지 못했어요");
    expect(page.url()).toContain("#/home");
  });

  test("전체 백업 내보내기 → 합치기(정원까지) → 백업으로 바꾸기", async ({ page }, testInfo) => {
    await newProject(page, "백업 원본");
    await goHome(page);
    await expect(page.locator(".show-card")).toHaveCount(1);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("export-backup").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^shadow-puppet_backup_\d{8}\.json$/);
    const backupPath = testInfo.outputPath("backup.json");
    await download.saveAs(backupPath);
    const backup = JSON.parse(await readFile(backupPath, "utf8"));
    expect(backup.format).toBe("shadow-puppet-backup");
    expect(backup.version).toBe(1);
    expect(backup.projects).toHaveLength(1);
    expect(backup.settings).not.toHaveProperty("lastProjectId");
    await expect(page.locator("#home-banner")).toContainText("전체 백업을 내려받았어요");

    // 백업을 받은 뒤 새 공연을 하나 더 만든다
    await newProject(page, "추가 공연");
    await goHome(page);
    await expect(page.locator(".show-card")).toHaveCount(2);

    // 합치기: 기존 데이터 유지 + id가 겹치는 백업 공연은 새 id·이름으로 추가
    await page.locator("#import-backup-input").setInputFiles(backupPath);
    const dialog = page.locator("dialog[open]");
    await expect(dialog.locator("h2")).toHaveText("백업을 복원할까요?");
    await page.locator("#backup-merge-btn").click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator(".show-card")).toHaveCount(3);
    await expect(page.locator(".show-card").filter({ hasText: "백업 원본 (가져옴)" })).toHaveCount(1);
    await expect(page.locator("#home-banner")).toContainText("백업을 합쳤어요");

    // 백업으로 바꾸기: 기존 공연을 모두 지우고 백업 내용만 남긴다
    await page.locator("#import-backup-input").setInputFiles(backupPath);
    await expect(page.locator("dialog[open]")).toBeVisible();
    await page.locator("#backup-replace-btn").click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator(".show-card")).toHaveCount(1);
    await expect(page.locator(".show-card")).toContainText("백업 원본");
    await expect(page.locator(".section-count")).toHaveText("1 / 10");
    await expect(page.locator("#home-banner")).toContainText("백업으로 복원했어요");
  });

  test("템플릿 갤러리 6종·스토리보드·수업 팩·3분 튜토리얼", async ({ page }) => {
    await page.goto("/#/home");
    await expect(page.locator(".home-shell")).toBeVisible();
    // 첫 방문 안내 띠와 3분 튜토리얼 버튼
    await expect(page.locator(".welcome-strip")).toBeVisible();
    await expect(page.getByTestId("start-tutorial")).toBeVisible();

    // 템플릿 갤러리: 6종 모두 보이고 새 템플릿으로 시작
    await page.getByTestId("open-template-gallery").click();
    const gallery = page.locator("dialog[open]");
    await expect(gallery.locator(".gallery-card")).toHaveCount(6);
    await expect(gallery.locator(".gallery-card").filter({ hasText: "고양이와 등불" })).toHaveCount(1);
    await page.getByTestId("gallery-start-cat-lantern").click();
    await expect(page.locator("#stage-canvas")).toBeVisible();
    await expect(page.locator("#project-title")).toHaveValue("고양이와 등불");

    // 스토리보드 도우미: 16초 공연 + 자막 초안
    await goHome(page);
    await page.getByTestId("open-storyboard").click();
    await expect(page.locator("#storyboard-form")).toBeVisible();
    await page.locator("#storyboard-title").fill("가을 이야기");
    await page.locator("#storyboard-scene-0").fill("해님이 산 너머로 천천히 내려갔어요.");
    await page.locator("#storyboard-scene-1").fill("토끼가 친구를 만나러 나왔어요.");
    await page.locator("#storyboard-submit").click();
    await expect(page.locator("#stage-canvas")).toBeVisible();
    await expect(page.locator("#project-title")).toHaveValue("가을 이야기");
    await expect(page.locator("#transport-time")).toContainText("/ 0:16.0");
    await expect(page.locator(".cue-block")).toHaveCount(2);

    // 교사용 수업 가이드: 수업 팩 4종 전환
    await goHome(page);
    await page.locator(".home-nav button").first().click();
    const guide = page.locator("dialog[open] .guide-dialog");
    await expect(guide).toBeVisible();
    await expect(guide.locator(".pack-tab")).toHaveCount(4);
    await expect(guide.locator(".pack-title")).toContainText("국어");
    await guide.locator('.pack-tab[data-pack-id="music"]').click();
    await expect(guide.locator(".pack-title")).toContainText("음악");
    await expect(guide.locator(".pack-tab.is-active")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // 3분 튜토리얼 코치
    await page.getByTestId("start-tutorial").click();
    const coach = page.locator("#tutorial-coach");
    await expect(coach).toBeVisible();
    await expect(page.locator("#project-title")).toHaveValue("3분 튜토리얼");
    await expect(coach.locator(".tutorial-progress")).toHaveText("1 / 5");
    await coach.locator("#tutorial-next").click();
    await expect(coach.locator(".tutorial-progress")).toHaveText("2 / 5");
    await page.locator("#tutorial-practice").click();
    await expect(page.locator("#tutorial-status")).toHaveClass(/is-done/);
    await page.locator("#tutorial-skip").click();
    await expect(coach).toHaveCount(0);
  });

  test("가짜 마이크 스트림으로 마이크 병합 녹화와 종료 정리를 확인한다", async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== "chromium", "가짜 MediaRecorder·마이크 모킹은 Chromium에서만 검증한다.");
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      const audioCtx = new AudioContext();
      const micDestination = audioCtx.createMediaStreamDestination();
      w.__micDestination = micDestination;
      class FakeMediaRecorder {
        static isTypeSupported(mime: string) {
          return mime === "video/webm" || mime.startsWith("video/webm;");
        }
        state = "inactive";
        mimeType = "video/webm";
        ondataavailable: ((event: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(stream: MediaStream, options?: { mimeType?: string; videoBitsPerSecond?: number; audioBitsPerSecond?: number }) {
          if (options?.mimeType) this.mimeType = options.mimeType;
          w.__recInfo = {
            options: options ?? {},
            trackKinds: stream.getTracks().map((track) => track.kind),
            audioTrackCount: stream.getAudioTracks().length,
          };
        }
        start() {
          this.state = "recording";
        }
        stop() {
          this.state = "inactive";
          window.setTimeout(() => {
            this.ondataavailable?.({ data: new Blob(["fake-webm-with-mic"], { type: this.mimeType }) });
            this.onstop?.();
          }, 20);
        }
      }
      w.MediaRecorder = FakeMediaRecorder;
      HTMLCanvasElement.prototype.captureStream = function captureStream() {
        return new MediaStream();
      };
      const mediaDevices = navigator.mediaDevices ?? ({} as MediaDevices);
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { ...mediaDevices, getUserMedia: async () => micDestination.stream },
      });
    });

    await newProject(page);
    await setDuration(page, 5);
    await expect(page.locator("#transport-time")).toContainText("0:05.0");
    await page.getByTestId("open-record").click();
    await expect(page.locator("#record-canvas")).toBeVisible();
    // v3: 마이크 병합은 실시간 녹화 방식에서 시험한다.
    await page.selectOption("#record-engine", "realtime");
    await expect(page.locator("#record-mic")).toBeEnabled();
    await page.locator("#record-mic").check();
    await page.locator("#record-quality").selectOption("standard");

    const downloadPromise = page.waitForEvent("download", { timeout: 25_000 });
    await page.getByTestId("record-start").click();
    await expect(page.locator("#record-stop")).toBeVisible({ timeout: 8_000 });
    const recInfo = await page.evaluate(() => (window as unknown as { __recInfo: { options: Record<string, number>; trackKinds: string[]; audioTrackCount: number } }).__recInfo);
    expect(recInfo.options.videoBitsPerSecond).toBe(3_000_000);
    expect(recInfo.options.audioBitsPerSecond).toBe(128_000);
    expect(recInfo.audioTrackCount).toBeGreaterThanOrEqual(1);

    const download = await downloadPromise;
    await download.saveAs(testInfo.outputPath("mocked-mic.webm"));
    expect(download.suggestedFilename()).toMatch(/^shadow-puppet_\d{8}\.webm$/);
    await expect(page.locator("#record-result")).toContainText("녹화 완료");

    // 녹화가 끝나면 마이크 스트림을 바로 정리한다
    const micEnded = await page.evaluate(() => {
      const dest = (window as unknown as { __micDestination: MediaStreamAudioDestinationNode }).__micDestination;
      return dest.stream.getAudioTracks().every((track) => track.readyState === "ended");
    });
    expect(micEnded).toBe(true);
    await page.locator("#record-close").click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });
});
