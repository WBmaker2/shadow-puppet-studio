import { expect, test, type Page } from "@playwright/test";

/**
 * 3차 개선 E2E 명세
 * - 홈: 백업 알림, 휴지통 이동/복원, 이전 버전 되돌리기, 선택 백업, 상영 목록(플레이리스트)
 * - 템플릿 필터·수업 가이드 연계 성취기준·따라 만들기·교사 둘러보기·모둠 관찰표 저장
 * - 편집기: 연출 탭(배경·오프닝·BGM·카메라), 동작 프리셋, 키프레임 다중 선택, 설정(고대비·큰 글씨·양언어)
 * - 포스터 3종 대화상자, 보관함 인형과 공유, 정밀 렌더(Chromium WebCodecs)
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

async function waitForSaved(page: Page): Promise<void> {
  await expect(page.locator("#save-status")).toContainText("저장됨", { timeout: 8_000 });
}

test.describe("3차 개선 기능", () => {
  test("홈: 백업 알림·이전 버전 되돌리기·휴지통 이동과 복원·선택 백업", async ({ page }) => {
    await page.goto("/#/home");
    await expect(page.locator(".home-shell")).toBeVisible();
    // 공연이 없을 때는 백업 알림이 없다.
    await expect(page.locator("#backup-reminder")).toHaveCount(0);

    await newProject(page, "휴지통 공연");
    await page.locator("#stage-canvas").focus();
    await page.keyboard.press("k");
    await expect(page.locator(".kf-row")).toHaveCount(1);
    await waitForSaved(page);
    await goHome(page);
    // 공연이 생겼고 아직 백업한 적이 없으면 백업 알림이 보인다.
    await expect(page.locator("#backup-reminder")).toBeVisible();

    // 이전 버전 스냅샷: 키프레임을 넣기 전 저장본이 남아 있다.
    const card = page.locator(".show-card").filter({ hasText: "휴지통 공연" });
    await card.locator('[data-action="revisions"]').click();
    await expect(page.locator(".revisions-dialog")).toBeVisible();
    const rows = page.locator(".revision-row");
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeGreaterThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // 삭제 → 휴지통으로 이동 → 복원
    await card.locator('[data-action="delete"]').click();
    await expect(page.locator("dialog[open] .confirm-message")).toContainText("휴지통으로 옮길까요");
    await page.locator("dialog[open] .btn-danger").click();
    await expect(page.locator(".show-card").filter({ hasText: "휴지통 공연" })).toHaveCount(0);
    await expect(page.locator("#btn-open-trash")).toContainText("휴지통 (1)");

    await page.locator("#btn-open-trash").click();
    await expect(page.locator(".trash-dialog")).toBeVisible();
    await expect(page.locator(".trash-row")).toHaveCount(1);
    await page.locator(".trash-restore-btn").click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator(".show-card").filter({ hasText: "휴지통 공연" })).toHaveCount(1);
    await expect(page.locator("#btn-open-trash")).toContainText("휴지통 (0)");

    // 선택 백업 대화상자: 공연을 골라 백업할 수 있다.
    await page.locator("#btn-export-selected").click();
    await expect(page.locator(".selected-backup-dialog")).toBeVisible();
    await expect(page.locator(".selected-backup-row")).toHaveCount(1);
    await expect(page.locator("#selected-backup-download")).toBeEnabled();
    await page.locator("dialog[open] .modal-foot button", { hasText: "취소" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });

  test("상영 목록: 두 공연을 이어 상영하고 다음/이전·박수를 사용한다", async ({ page }) => {
    await newProject(page, "첫 번째 공연");
    await waitForSaved(page);
    await goHome(page);
    await newProject(page, "두 번째 공연");
    await waitForSaved(page);
    await goHome(page);

    await page.locator("#btn-open-playlist").click();
    await expect(page.locator(".playlist-dialog")).toBeVisible();
    const addButtons = page.locator(".playlist-add-btn");
    await expect(addButtons).toHaveCount(2);
    await addButtons.nth(0).click();
    await addButtons.nth(1).click();
    await expect(page.locator(".playlist-order-row")).toHaveCount(2);
    await page.locator("#playlist-start").click();

    const presentation = page.locator("dialog.presentation-dialog[open]");
    await expect(presentation).toBeVisible();
    await expect(page.locator("#presentation-index")).toHaveText("1 / 2");
    await expect(page.locator("#presentation-prev")).toBeDisabled();
    await expect(page.locator("#presentation-applause")).toBeVisible();

    await page.locator("#presentation-next").click();
    await expect(page.locator("#presentation-index")).toHaveText("2 / 2");
    await expect(page.locator("#presentation-next")).toBeDisabled();
    await page.locator("#presentation-prev").click();
    await expect(page.locator("#presentation-index")).toHaveText("1 / 2");
    await page.locator("#presentation-applause").click();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });

  test("템플릿 필터·수업 가이드 연계 기준·따라 만들기·교사 둘러보기·관찰표 저장", async ({ page }) => {
    await page.goto("/#/home");
    await expect(page.locator(".home-shell")).toBeVisible();

    // 템플릿 갤러리: 교과 필터와 검색
    await page.getByTestId("open-template-gallery").click();
    const gallery = page.locator("dialog[open] .gallery-dialog");
    await expect(gallery).toBeVisible();
    await expect(gallery.locator(".gallery-card")).toHaveCount(6);
    await gallery.locator("#gallery-subject").selectOption("음악");
    await expect(gallery.locator(".gallery-card")).toHaveCount(2);
    await gallery.locator("#gallery-subject").selectOption("");
    // ‘고양이’는 두 템플릿에 나오고, ‘설날’은 고양이와 등불에만 나온다.
    await gallery.locator("#gallery-search").fill("고양이");
    await expect(gallery.locator(".gallery-card")).toHaveCount(2);
    await gallery.locator("#gallery-search").fill("설날");
    await expect(gallery.locator(".gallery-card")).toHaveCount(1);
    await gallery.locator(".gallery-card").locator(".gallery-standard-chip").first().waitFor();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // 수업 가이드: 연계 성취기준, 따라 만들기, 교사 둘러보기
    await page.locator(".home-nav button").first().click();
    const guide = page.locator("dialog[open] .guide-dialog");
    await expect(guide).toBeVisible();
    await expect(guide.locator(".pack-standards li").first()).toBeVisible();
    await expect(guide.locator("#pack-start-template")).toBeVisible();
    await guide.locator("#guide-teacher-tour").click();
    await expect(page.locator(".tour-shell")).toBeVisible();
    await expect(page.locator("#tour-progress")).toContainText("1 /");
    await page.locator("#tour-next").click();
    await expect(page.locator("#tour-progress")).toContainText("2 /");
    await page.locator("#tour-close").click();
    await expect(page.locator(".tour-shell")).toHaveCount(0);
    // 가이드가 닫혔으면 다시 열어 따라 만들기를 확인한다.
    if ((await page.locator("dialog[open]").count()) === 0) {
      await page.locator(".home-nav button").first().click();
    }
    await expect(page.locator("dialog[open] .guide-dialog")).toBeVisible();
    await page.locator("#pack-start-template").click();
    await expect(page.locator("#stage-canvas")).toBeVisible();
    await expect(page.locator("#project-title")).toHaveValue(/./);

    // 관찰표는 이 기기에 저장된다.
    await goHome(page);
    await page.locator(".home-nav button").first().click();
    await page.locator("#obs-group").fill("달빛 모둠");
    await page.locator('input[name="obs-rate-0"][value="good"]').check();
    await page.locator(".obs-memo-input").first().fill("포즈가 또렷해요");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("shadow-puppet-studio:v1:observation") || "{}"));
    expect(stored.groupName).toBe("달빛 모둠");
    expect(stored.ratings["0"]).toBe("good");
    await page.keyboard.press("Escape");
  });

  test("편집기: 연출 탭·동작 프리셋·키프레임 다중 선택·포스터 대화상자·설정(고대비·양언어)", async ({ page }) => {
    await newProject(page, "연출 시험");

    // 연출 탭: 배경·오프닝·BGM·페이드·카메라
    await page.locator("#tab-direction").click();
    await page.locator('.direction-bg-grid button[data-bg-tone="forest"]').click();
    await page.locator("#direction-intro-select").selectOption("title");
    await page.locator("#direction-bgm-select").selectOption("calm");
    await page.locator("#direction-fade").check();
    await page.locator("#camera-zoom").evaluate((el) => {
      const input = el as HTMLInputElement;
      input.value = "140";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(page.locator("#camera-zoom-value")).toHaveText("140%");
    await waitForSaved(page);

    // 동작 프리셋
    await page.locator("#tab-puppet").click();
    await expect(page.locator(".motion-preset-btn")).toHaveCount(6);
    await page.locator('.motion-preset-btn[data-motion-preset="wave"]').click();
    // 기본 사람 인형은 두 팔이 있어 손 흔들기 프리셋이 키프레임 6개를 만든다.
    await expect(page.locator(".kf-row")).toHaveCount(6);

    // 키프레임 다중 선택 → 복사 → 0.5초 뒤로 이동 → 선택 삭제
    const checks = page.locator(".kf-select-check");
    await checks.nth(0).check();
    await checks.nth(1).check();
    await expect(page.locator("#btn-kf-copy")).toBeEnabled();
    await page.locator("#btn-kf-shift-fwd").click();
    await expect(page.locator("#kf-time-" + (await checks.nth(0).getAttribute("data-kf-select")))).toHaveValue(/0\.50/);
    await page.locator("#btn-kf-delete-selected").click();
    await expect(page.locator(".kf-row")).toHaveCount(4);

    // 설정: 고대비·큰 글씨·양언어·버전 표시
    await page.locator("#btn-settings").click();
    await expect(page.locator("dialog[open] .settings-form")).toBeVisible();
    await expect(page.locator("#settings-version")).toContainText("3.0.0");
    await page.locator("#settings-high-contrast").check();
    await page.locator("#settings-large-text").check();
    await page.locator("#settings-bilingual").check();
    await expect(page.locator("html")).toHaveClass(/high-contrast/);
    await expect(page.locator("html")).toHaveClass(/text-large/);
    await expect(page.locator("html")).toHaveClass(/bilingual/);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // 양언어 표시가 켜지면 영어 라벨이 보인다.
    expect(await page.locator(".editor-top .en-label").first().evaluate((el) => getComputedStyle(el).display)).not.toBe("none");

    // 포스터 3종 대화상자
    await page.getByTestId("export-poster").click();
    await expect(page.locator(".poster-preview-canvas")).toHaveCount(1);
    await expect(page.locator(".poster-preview-canvas")).toHaveJSProperty("width", 1280);
    await page.locator("#poster-format-portrait").click();
    await expect(page.locator(".poster-preview-canvas")).toHaveJSProperty("width", 720);
    await expect(page.locator(".poster-preview-canvas")).toHaveJSProperty("height", 1280);
    await page.locator("#poster-format-square").click();
    await expect(page.locator(".poster-preview-canvas")).toHaveJSProperty("height", 720);
    const posterPixels = await page.locator(".poster-preview-canvas").evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const ctx = canvas.getContext("2d");
      if (!ctx) return { sampled: 0, visible: 0, warm: 0 };
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let sampled = 0;
      let visible = 0;
      let warm = 0;
      for (let i = 0; i < data.length; i += 4 * 97) {
        sampled += 1;
        if (data[i + 3] > 0 && data[i] + data[i + 1] + data[i + 2] > 45) visible += 1;
        if (data[i] >= data[i + 2]) warm += 1;
      }
      return { sampled, visible, warm };
    });
    expect(posterPixels.sampled).toBeGreaterThan(1000);
    expect(posterPixels.visible / posterPixels.sampled).toBeGreaterThan(0.9);
    // 따뜻한 극장 팔레트(빨강 채널 >= 파랑)가 유지된다.
    expect(posterPixels.warm / posterPixels.sampled).toBeGreaterThan(0.5);
    await page.locator("#poster-download").click({ trial: true });
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // 보관함에 인형을 저장하고 공유 대화상자에서 함께 보내기 옵션 확인
    await page.locator("#btn-save-library").click();
    await page.locator("#btn-share").click();
    const share = page.locator("dialog[open] .share-dialog");
    await expect(share).toBeVisible();
    await expect(page.locator("#share-include-puppets")).toBeVisible();
    await expect(page.locator("#share-qr-save")).toBeVisible();
    await expect(page.locator("#share-link-input")).toHaveValue(/#\/import\?d=/, { timeout: 10_000 });
    await page.locator("#share-include-puppets").check();
    await expect(page.locator("#share-link-input")).toHaveValue(/#\/import\?d=/, { timeout: 10_000 });
    await page.keyboard.press("Escape");
  });

  test("정밀 렌더(Chromium WebCodecs): 세로 9:16 영상을 내려받는다", async ({ page, browserName }, testInfo) => {
    test.setTimeout(180_000);
    test.skip(browserName !== "chromium", "WebCodecs 정밀 렌더는 Chromium에서만 검증한다.");
    await newProject(page, "정밀 렌더 시험");
    // 공연 길이는 5초부터 줄일 수 있다.
    await page.locator("#timeline-duration").fill("5");
    await page.locator("#timeline-duration").press("Tab");
    await expect(page.locator("#transport-time")).toContainText("0:05.0");

    await page.getByTestId("open-record").click();
    await expect(page.locator("#record-canvas")).toBeVisible();
    const precise = await page.locator("#record-engine").inputValue();
    test.skip(precise !== "precise", "이 브라우저 실행 환경에서는 WebCodecs 정밀 렌더를 지원하지 않는다.");
    await page.locator("#record-aspect").selectOption("portrait");
    await expect(page.locator("#record-canvas")).toHaveJSProperty("width", 720);
    await expect(page.locator("#record-canvas")).toHaveJSProperty("height", 1280);

    const downloadPromise = page.waitForEvent("download", { timeout: 120_000 });
    await page.getByTestId("record-start").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^shadow-puppet_\d{8}\.webm$/);
    await download.saveAs(testInfo.outputPath("precise-portrait.webm"));
    await expect(page.locator("#record-result")).toContainText("정밀 렌더 완료", { timeout: 60_000 });
    await expect(page.locator("#record-error")).toBeHidden();
    await page.locator("#record-close").click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });
});
