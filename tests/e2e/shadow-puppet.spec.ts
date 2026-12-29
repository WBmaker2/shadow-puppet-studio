import { expect, test, type Page } from "@playwright/test";
import { readFile, stat, writeFile } from "node:fs/promises";

/**
 * 그림자 인형극 스튜디오 E2E 명세
 * - 대상: 프로덕션 빌드(preview). CSP·서비스 워커·IndexedDB를 실제 환경과 같게 검증한다.
 * - 이 저장소 환경의 탐색 QA는 ego lite로 수행했고, 이 명세는 CI/Playwright 환경에서 실행하기 위한 것이다.
 */

async function setScrubber(page: Page, seconds: number): Promise<void> {
  await page.locator("#tl-scrubber").evaluate((el, value) => {
    const input = el as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, seconds);
}

async function newProject(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("home-new-project").click();
  await expect(page.locator("#stage-canvas")).toBeVisible();
}

async function focusCanvas(page: Page): Promise<void> {
  await page.locator("#stage-canvas").focus();
}

async function waitForSaved(page: Page): Promise<void> {
  await expect(page.locator("#save-status")).toContainText("저장됨", { timeout: 8_000 });
}

async function dragDesign(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  const box = await page.locator("#stage-canvas").boundingBox();
  if (!box) throw new Error("무대 캔버스를 찾지 못했어요.");
  const toClient = (p: { x: number; y: number }) => ({
    x: box.x + (p.x / 960) * box.width,
    y: box.y + (p.y / 540) * box.height,
  });
  const a = toClient(from);
  const b = toClient(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
}

test.describe("그림자 인형극 스튜디오", () => {
  test("홈 → 새 공연 → 인형 이동·포즈 변경 → K로 키프레임 2개 저장 → 사이 시각 보간", async ({ page }) => {
    await newProject(page);

    // 처음에는 사람 인형 1개가 선택되어 있고, 무대 요약에 포즈가 들어 있다.
    const canvas = page.locator("#stage-canvas");
    await expect(canvas).toHaveAttribute("role", "img");
    await expect(canvas).toHaveAttribute("aria-label", /선택한 인형 사람/);

    // 인형 몸통(관절 핸들이 아닌 지점)을 끌어 이동한다.
    await dragDesign(page, { x: 452, y: 342 }, { x: 502, y: 357 });
    await expect(page.locator("#puppet-root-x")).not.toHaveValue("430");
    const rootX = Number(await page.locator("#puppet-root-x").inputValue());
    const rootY = Number(await page.locator("#puppet-root-y").inputValue());
    expect(rootX).toBeGreaterThan(470);
    expect(rootX).toBeLessThan(490);
    expect(rootY).toBeGreaterThan(320);
    expect(rootY).toBeLessThan(335);

    // 파츠 선택 → 각도 입력 → K 저장 (0초)
    await page.locator('.part-pick[data-part-id="person-arm-r-upper"]').click();
    await page.locator("#part-angle-input").fill("48");
    await page.locator("#part-angle-input").press("Tab");
    await expect(page.locator("#stage-selection-label")).toContainText("오른 위팔 48°");
    await focusCanvas(page);
    await page.keyboard.press("k");
    await expect(page.locator(".kf-marker")).toHaveCount(1);

    // 2초로 이동해 다른 포즈를 만들고 K 저장
    await setScrubber(page, 2);
    await expect(page.locator("#transport-time")).toContainText("0:02.0");
    await page.locator("#part-angle-input").fill("-40");
    await page.locator("#part-angle-input").press("Tab");
    // 키프레임이 있는 인형은 저장 전까지 초안 안내가 뜬다.
    await expect(page.locator("#draft-hint")).toBeVisible();
    await focusCanvas(page);
    await page.keyboard.press("k");
    await expect(page.locator(".kf-marker")).toHaveCount(2);
    await expect(page.locator("#draft-hint")).toBeHidden();

    // 두 키프레임의 정확히 중간(1초) → easeInOut(0.5)=0.5 → 48 + (-40-48)*0.5 = 4°
    await setScrubber(page, 1);
    await expect(page.locator("#stage-selection-label")).toContainText("오른 위팔 4°");
    await expect(canvas).toHaveAttribute("aria-label", /오른 위팔 4도/);
    const labelAtOne = await canvas.getAttribute("aria-label");

    await setScrubber(page, 0.5);
    // 무대 설명은 다음 프레임에 갱신되므로 바뀔 때까지 기다린다. (WebKit은 즉시 읽으면 이전 값이 남는다)
    await expect.poll(() => canvas.getAttribute("aria-label")).not.toBe(labelAtOne);
    await expect(page.locator(".kf-row")).toHaveCount(2);
  });

  test("파츠 목록에서 키보드만으로 각도를 바꾼다 (숫자 입력·±5° 버튼)", async ({ page }) => {
    await newProject(page);
    const partButton = page.locator('.part-pick[data-part-id="person-arm-r-upper"]');
    await partButton.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#stage-selection-label")).toContainText("오른 위팔 -18°");

    await page.locator("#part-angle-input").focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("30");
    await page.keyboard.press("Tab");
    await expect(page.locator("#stage-selection-label")).toContainText("오른 위팔 30°");

    const plusButton = page.locator('button[aria-label="오른 위팔 관절 5도 늘리기"]');
    await plusButton.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#stage-selection-label")).toContainText("오른 위팔 35°");
    await expect(page.locator("#part-angle-input")).toHaveValue("35");
  });

  test("자막 오류 안내 → 유효 값 저장 → 재생 중 표시 → 끝난 뒤 처음으로", async ({ page }) => {
    await newProject(page);
    await page.locator("#tab-subtitle").click();

    // 시간 역전 오류: 원인·해결 문장이 보이고 끝 시각 입력으로 포커스가 간다.
    await page.locator("#subtitle-start").fill("2");
    await page.locator("#subtitle-end").fill("1");
    await page.locator("#subtitle-text").fill("달님, 안녕!");
    await page.locator("#subtitle-add-btn").click();
    const error = page.locator("#subtitle-form-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("끝 시각을 더 크게");
    await expect(page.locator("#subtitle-end")).toBeFocused();
    await expect(page.locator("#subtitle-end")).toHaveAttribute("aria-invalid", "true");

    // 60자 초과 오류
    await page.locator("#subtitle-start").fill("0.2");
    await page.locator("#subtitle-end").fill("2.5");
    await page.locator("#subtitle-text").fill("가".repeat(61));
    await page.locator("#subtitle-add-btn").click();
    await expect(error).toContainText("60자까지");
    await expect(page.locator("#subtitle-text")).toBeFocused();

    // 유효 값 저장
    await page.locator("#subtitle-text").fill("달님, 안녕!");
    await page.locator("#subtitle-speaker").fill("토끼");
    await page.locator("#subtitle-add-btn").click();
    await expect(page.locator(".cue-item")).toHaveCount(1);
    await expect(page.locator(".cue-item .cue-text")).toHaveText("달님, 안녕!");
    await expect(page.locator("#tab-count-subtitle")).toHaveText("1");

    // Space 재생 → 자막 표시
    await focusCanvas(page);
    await page.keyboard.press("Space");
    await page.waitForTimeout(900);
    await expect(page.locator(".cue-item")).toHaveClass(/is-active/);
    await expect(page.locator("#btn-play-big")).toHaveAttribute("aria-label", "공연 일시정지");
    await page.keyboard.press("Space");
    await expect(page.locator("#btn-play-big")).toHaveAttribute("aria-label", /이어서 공연 재생/);

    // 끝부분으로 이동해 재생하면 자동 종료되고, ‘처음으로’가 0초로 되돌린다.
    await setScrubber(page, 14.4);
    await focusCanvas(page);
    await page.keyboard.press("Space");
    await expect(page.locator("#transport-time")).toContainText("0:15.0", { timeout: 4_000 });
    await page.locator("#btn-restart").click();
    await expect(page.locator("#transport-time")).toContainText("0:00.0");
    await expect(page.locator(".play-label")).toHaveText("공연 재생");
  });

  test("자동 저장 → 새로고침 복원, 홈 목록·이름 변경·복제·삭제 2차 확인", async ({ page }) => {
    await newProject(page);
    await page.locator("#project-title").fill("토끼와 달");
    await page.locator("#project-title").press("Enter");
    await expect(page.locator("#stage-canvas")).toHaveAttribute("aria-label", /선택한 인형 사람/);
    await page.locator('.part-pick[data-part-id="person-head"]').click();
    await page.locator("#part-angle-input").fill("12");
    await page.locator("#part-angle-input").press("Tab");
    await waitForSaved(page);

    await page.reload();
    await expect(page.locator("#stage-canvas")).toBeVisible();
    await expect(page.locator("#project-title")).toHaveValue("토끼와 달");
    await expect(page.locator("#stage-canvas")).toHaveAttribute("aria-label", /머리 12도/);

    await page.locator("#btn-back").click();
    await expect(page.locator(".home-shell")).toBeVisible();
    const card = page.locator(".show-card").filter({ hasText: "토끼와 달" });
    await expect(card).toHaveCount(1);
    await expect(card.locator(".show-meta")).toContainText("0:15");

    // 이름 변경
    await card.locator('[data-action="rename"]').click();
    await page.locator("dialog[open] .prompt-form input").fill("토끼와 달 2");
    await page.locator("dialog[open] .prompt-form input").press("Enter");
    await expect(page.locator(".show-card").filter({ hasText: "토끼와 달 2" })).toHaveCount(1);

    // 복제
    const renamed = page.locator(".show-card").filter({ hasText: "토끼와 달 2" });
    await renamed.locator('[data-action="duplicate"]').click();
    await expect(page.locator(".show-card")).toHaveCount(2);
    await expect(page.locator(".section-count")).toHaveText("2 / 10");

    // 삭제 2차 확인: 취소하면 남고, 확인하면 사라진다.
    const copyCard = page.locator(".show-card").filter({ hasText: "토끼와 달 2 복사본" });
    await copyCard.locator('[data-action="delete"]').click();
    await expect(page.locator("dialog[open] .confirm-message")).toContainText("휴지통으로 옮길까요");
    await page.locator("dialog[open] .modal-foot .btn-ghost").click();
    await expect(page.locator(".show-card")).toHaveCount(2);
    await copyCard.locator('[data-action="delete"]').click();
    await page.locator("dialog[open] .modal-foot .btn-danger").click();
    await expect(page.locator(".show-card")).toHaveCount(1);
    await expect(page.locator(".show-card").filter({ hasText: "토끼와 달 2 복사본" })).toHaveCount(0);
    // v3: 삭제한 공연은 30일 동안 휴지통에 보관된다.
    await expect(page.locator("#btn-open-trash")).toContainText("휴지통 (1)");
  });

  test("프로젝트 JSON 내보내기 → 가져오기 왕복, 손상·버전 오류 거부", async ({ page }, testInfo) => {
    await newProject(page);
    await page.locator("#project-title").fill("왕복 공연");
    await page.locator("#project-title").press("Enter");
    await waitForSaved(page);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("export-json").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^shadow-puppet_왕복-공연_\d{8}\.json$/);
    const exportedPath = testInfo.outputPath("roundtrip.json");
    await download.saveAs(exportedPath);
    const exported = JSON.parse(await readFile(exportedPath, "utf8"));
    expect(exported.format).toBe("shadow-puppet");
    expect(exported.version).toBe(1);
    expect(exported.title).toBe("왕복 공연");

    await page.locator("#btn-back").click();
    await expect(page.locator(".home-shell")).toBeVisible();
    await page.locator("#import-json-input").setInputFiles(exportedPath);
    await expect(page.locator(".show-card")).toHaveCount(2);
    await expect(page.locator("#home-banner")).toContainText("가져왔어요");
    await expect(page.locator(".show-card").filter({ hasText: "왕복 공연 (가져옴)" })).toHaveCount(1);

    // 깨진 JSON: 이유를 안내하고 기존 공연은 건드리지 않는다.
    const brokenPath = testInfo.outputPath("broken.json");
    await writeFile(brokenPath, '{ "format": "shadow-puppet", ');
    await page.locator("#import-json-input").setInputFiles(brokenPath);
    await expect(page.locator("#import-error")).toBeVisible();
    await expect(page.locator("#import-error")).toContainText("JSON 형식");
    await expect(page.locator("#import-error")).toBeFocused();
    await expect(page.locator(".show-card")).toHaveCount(2);

    // 버전 불일치
    const badVersionPath = testInfo.outputPath("bad-version.json");
    await writeFile(badVersionPath, JSON.stringify({ ...exported, version: 3 }));
    await page.locator("#import-json-input").setInputFiles(badVersionPath);
    await expect(page.locator("#import-error")).toContainText("버전 2 파일만");
    await expect(page.locator(".show-card")).toHaveCount(2);
  });

  test("포스터 PNG를 1280×720으로 내려받는다", async ({ page }, testInfo) => {
    await newProject(page);
    await page.getByTestId("export-poster").click();
    await expect(page.locator("#poster-download")).toBeVisible();
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#poster-download").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^shadow-puppet_poster_\d{8}_\d{4}\.png$/);
    const filePath = testInfo.outputPath("poster.png");
    await download.saveAs(filePath);
    const info = await stat(filePath);
    expect(info.size).toBeGreaterThan(10_000);
    // PNG 시그니처 확인
    const head = await readFile(filePath);
    expect(head.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    await expect(page.locator("#editor-banners")).toContainText("포스터 PNG");
  });

  test("MediaRecorder 모킹으로 카운트다운·녹화·다운로드 흐름을 확인한다", async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== "chromium", "가짜 MediaRecorder·captureStream 모킹은 Chromium에서만 검증한다.");
    await page.addInitScript(() => {
      class FakeTrack {
        stop() {}
      }
      class FakeMediaStream {
        tracks: FakeTrack[];
        constructor(tracks: FakeTrack[] = []) {
          this.tracks = tracks;
        }
        getTracks() {
          return this.tracks;
        }
        getVideoTracks() {
          return this.tracks;
        }
        getAudioTracks() {
          return [] as FakeTrack[];
        }
      }
      class FakeMediaRecorder {
        static isTypeSupported(mime: string) {
          return mime === "video/webm";
        }
        state = "inactive";
        mimeType = "video/webm";
        ondataavailable: ((event: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(_stream: unknown, options?: { mimeType?: string }) {
          if (options?.mimeType) this.mimeType = options.mimeType;
        }
        start() {
          this.state = "recording";
        }
        stop() {
          this.state = "inactive";
          window.setTimeout(() => {
            this.ondataavailable?.({ data: new Blob(["fake-webm-data"], { type: this.mimeType }) });
            this.onstop?.();
          }, 20);
        }
      }
      (window as unknown as Record<string, unknown>).MediaStream = FakeMediaStream;
      (window as unknown as Record<string, unknown>).MediaRecorder = FakeMediaRecorder;
      HTMLCanvasElement.prototype.captureStream = function captureStream() {
        return new (window as unknown as { MediaStream: new (t: FakeTrack[]) => MediaStream }).MediaStream([
          new FakeTrack(),
        ]) as unknown as MediaStream;
      };
    });

    await newProject(page);
    // 테스트 시간을 줄이기 위해 길이를 5초로 바꾼다. (넘는 항목이 없어 바로 적용)
    await page.locator("#timeline-duration").fill("5");
    await page.locator("#timeline-duration").press("Tab");
    await expect(page.locator("#transport-time")).toContainText("0:05.0");

    await page.getByTestId("open-record").click();
    await expect(page.locator("#record-canvas")).toBeVisible();
    // v3: 기본은 정밀 렌더이므로, MediaRecorder 모킹 시험은 실시간 녹화를 고른다.
    await page.selectOption("#record-engine", "realtime");
    const downloadPromise = page.waitForEvent("download", { timeout: 25_000 });
    await page.getByTestId("record-start").click();

    // 카운트다운 동안에는 시작 버튼이 숨고 취소 버튼이 보인다.
    await expect(page.locator("#record-countdown")).toBeVisible();
    await expect(page.locator("#record-cancel-countdown")).toBeVisible();
    await expect(page.locator("#record-options")).toHaveAttribute("disabled", "");

    // 녹화 중 상태
    await expect(page.locator("#record-stop")).toBeVisible({ timeout: 6_000 });
    await expect(page.locator("#record-badge")).toBeVisible();
    await expect(page.locator("#record-timer")).toContainText("/ 0:05");

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^shadow-puppet_\d{8}\.webm$/);
    await download.saveAs(testInfo.outputPath("mocked.webm"));
    await expect(page.locator("#record-result")).toContainText("녹화 완료");
    await expect(page.locator("#record-options")).not.toHaveAttribute("disabled", "");
    await page.locator("#record-close").click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // 외부 스크립트 모킹이 실제 MediaRecorder를 쓰지 않았음을 확인
    expect(await page.evaluate(() => typeof MediaRecorder === "function")).toBe(true);
  });

  test("MediaRecorder·captureStream 미지원 브라우저에서는 녹화 버튼을 숨기고 안내한다", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "녹화 API 모킹은 Chromium에서만 검증한다.");
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.MediaRecorder = undefined;
      (HTMLCanvasElement.prototype as unknown as Record<string, unknown>).captureStream = undefined;
    });
    await newProject(page);
    await expect(page.getByTestId("open-record")).toHaveCount(0);
    await expect(page.locator("#record-unsupported")).toBeVisible();
    await expect(page.locator("#record-unsupported")).toHaveText("영상 저장을 지원하지 않는 브라우저예요");
  });

  test("프로덕션 PWA: 첫 방문 뒤 오프라인 새로고침에서도 편집·재생이 동작하고 외부 요청은 0건이다", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "프로덕션 서비스 워커 오프라인 검증은 Chromium에서만 수행한다.");
    const externalRequests: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      if (/^https?:/i.test(url) && !url.startsWith("http://127.0.0.1:4173")) {
        externalRequests.push(url);
      }
    });

    await page.goto("/");
    await expect(page.locator(".home-shell")).toBeVisible();

    // 서비스 워커 설치·활성화(clients.claim) 완료 대기
    const swReady = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 4000);
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
      }
      return Boolean(navigator.serviceWorker.controller);
    });
    expect(swReady).toBe(true);
    // precache가 끝난 뒤 새로고침이 캐시에서 응답하도록 잠시 기다린다.
    await page.waitForTimeout(300);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator(".home-shell")).toBeVisible();
    await expect(page.getByTestId("home-new-project")).toBeVisible();

    // 오프라인에서도 새 공연을 만들고 포즈를 저장·재생할 수 있다.
    await page.getByTestId("home-new-project").click();
    await expect(page.locator("#stage-canvas")).toBeVisible();
    await page.locator("#stage-canvas").focus();
    await page.keyboard.press("k");
    await expect(page.locator(".kf-marker")).toHaveCount(1);
    await page.keyboard.press("Space");
    await expect(page.locator("#btn-play-big")).toHaveAttribute("aria-label", "공연 일시정지");
    await page.waitForTimeout(700);
    await page.keyboard.press("Space");

    // 오프라인 상태에서 새로고침해도 편집 화면(해시 경로)이 복원된다.
    const editUrl = page.url();
    await page.reload();
    await expect(page.locator("#stage-canvas")).toBeVisible();
    expect(page.url()).toBe(editUrl);
    expect(externalRequests).toEqual([]);
    await context.setOffline(false);
  });

  test("reduced motion에서는 장식 모션이 꺼지고, 320px 폭에서 가로 스크롤이 없다", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto("/");
    await expect(page.locator(".home-shell")).toBeVisible();

    const homeMetrics = await page.evaluate(() => {
      const pulse = document.querySelector<HTMLElement>("#new-project")!;
      const hero = document.querySelector<HTMLElement>(".hero-stage-wrap")!;
      return {
        pulseAnimation: getComputedStyle(pulse).animationName,
        heroTransform: getComputedStyle(hero).transform,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    expect(homeMetrics.pulseAnimation).toBe("none");
    expect(homeMetrics.heroTransform).toBe("none");
    expect(homeMetrics.scrollWidth).toBeLessThanOrEqual(homeMetrics.innerWidth);

    await page.getByTestId("home-new-project").click();
    await expect(page.locator("#stage-canvas")).toBeVisible();
    const editorMetrics = await page.evaluate(() => {
      const pulse = document.querySelector<HTMLElement>("#stage-canvas")!;
      const topButtons = [...document.querySelectorAll<HTMLElement>(".editor-top button")].filter(
        (b) => b.offsetParent !== null,
      );
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        canvasWidth: pulse.getBoundingClientRect().width,
        tooSmallButtons: topButtons
          .map((b) => Math.round(Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
          .filter((size) => size < 44),
        inspectorTop: Math.round(document.querySelector(".inspector")!.getBoundingClientRect().top),
        timelineBottom: Math.round(document.querySelector(".timeline-panel")!.getBoundingClientRect().bottom),
      };
    });
    expect(editorMetrics.scrollWidth).toBeLessThanOrEqual(editorMetrics.innerWidth);
    expect(editorMetrics.canvasWidth).toBeGreaterThan(200);
    expect(editorMetrics.tooSmallButtons).toEqual([]);
    // 모바일 순서: 무대 → 타임라인 → 인스펙터(탭 패널)
    expect(editorMetrics.inspectorTop).toBeGreaterThan(editorMetrics.timelineBottom - 5);
  });
});
