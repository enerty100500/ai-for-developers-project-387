import { expect, test, type Route } from "@playwright/test";

test("the owner calendar filters upcoming meetings by selected date", async ({ page }) => {
  const title = "Обсуждение проекта";
  const firstGuest = { name: "Анна Петрова", email: "anna@example.com", comment: "Поговорим о запуске" };
  const secondGuest = { name: "Пётр Смирнов", email: "petr@example.com", comment: "Вторая встреча" };

  await page.goto("/owner");
  await page.getByLabel("Идентификатор").fill("project-review");
  await page.getByLabel("Название").fill(title);
  await page.getByLabel("Описание").fill("Встреча на полчаса");
  await page.getByLabel("Длительность (минуты)").fill("30");
  await page.getByRole("button", { name: "Создать тип встречи" }).click();
  await expect(page.getByText(`Тип встречи «${title}» создан.`)).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: "Записаться" }).click();
  await page.getByRole("button", { name: `Выбрать тип встречи: ${title}` }).click();

  const dateCalendar = page.getByRole("group", { name: "Календарь доступных дат" });
  const unavailableDate = dateCalendar.getByRole("button", { name: /нет свободного времени/ }).first();
  await expect(unavailableDate).toBeDisabled();
  await expect(unavailableDate).toHaveCSS("color", "rgb(125, 136, 128)");
  await expect(unavailableDate).toHaveCSS("background-color", "rgb(230, 233, 229)");

  // Skip the first available date to give the booking time to complete even near a slot boundary.
  const firstDateButton = dateCalendar.getByRole("button", { name: /доступно/ }).nth(1);
  const firstDate = (await firstDateButton.getAttribute("data-date"))!;
  await firstDateButton.click();
  await expect(firstDateButton).toHaveAttribute("aria-pressed", "true");
  await expect(firstDateButton).toHaveCSS("background-color", "rgb(24, 91, 73)");
  const availableTimes = page.getByRole("group", { name: "Свободное время" });
  await availableTimes.getByRole("radio", { name: "09:00–09:30" }).check();

  const confirmation = page.getByRole("form", { name: "Подтверждение записи" });
  await confirmation.getByLabel("Имя").fill(firstGuest.name);
  await confirmation.getByLabel("Email").fill(firstGuest.email);
  await confirmation.getByLabel("Комментарий (необязательно)").fill(firstGuest.comment);
  await confirmation.getByRole("button", { name: "Подтвердить запись" }).click();
  await expect(page.getByRole("heading", { name: "Запись подтверждена" })).toBeVisible();

  await page.goto("/booking");
  await page.getByRole("button", { name: `Выбрать тип встречи: ${title}` }).click();
  const secondDateCalendar = page.getByRole("group", { name: "Календарь доступных дат" });
  // Pick a later date so the owner calendar must filter between two separate days.
  const secondDateButton = secondDateCalendar.getByRole("button", { name: /доступно/ }).nth(2);
  const secondDate = (await secondDateButton.getAttribute("data-date"))!;
  await secondDateButton.click();
  await page.getByRole("group", { name: "Свободное время" }).getByRole("radio", { name: "09:00–09:30" }).check();
  const secondConfirmation = page.getByRole("form", { name: "Подтверждение записи" });
  await secondConfirmation.getByLabel("Имя").fill(secondGuest.name);
  await secondConfirmation.getByLabel("Email").fill(secondGuest.email);
  await secondConfirmation.getByLabel("Комментарий (необязательно)").fill(secondGuest.comment);
  await secondConfirmation.getByRole("button", { name: "Подтвердить запись" }).click();
  await expect(page.getByRole("heading", { name: "Запись подтверждена" })).toBeVisible();

  await page.goto("/owner");
  const ownerCalendar = page.getByRole("group", { name: "Календарь предстоящих встреч" });
  const bookings = page.getByRole("region", { name: "Предстоящие записи" });
  await expect(ownerCalendar).toBeVisible();
  const selectOwnerDate = async (date: string) => {
    const dateButton = ownerCalendar.locator(`[data-date="${date}"]`);
    while (await dateButton.count() === 0) {
      const nextMonth = ownerCalendar.getByRole("button", { name: "Следующий месяц" });
      await expect(nextMonth).toBeEnabled();
      await nextMonth.click();
    }
    await dateButton.click();
    return dateButton;
  };
  const firstOwnerDate = await selectOwnerDate(firstDate);
  await expect(ownerCalendar).toBeVisible();
  await expect(firstOwnerDate).toHaveAttribute("aria-pressed", "true");
  await expect(firstOwnerDate).toHaveCSS("background-color", "rgb(24, 91, 73)");
  const firstBooking = bookings.getByRole("listitem").filter({ hasText: firstGuest.name });
  await expect(firstBooking).toHaveCount(1);
  await expect(firstBooking.getByText(firstGuest.email)).toBeVisible();
  await expect(firstBooking.getByText(firstGuest.comment)).toBeVisible();
  await expect(bookings.getByRole("listitem")).toHaveCount(1);

  const secondOwnerDate = await selectOwnerDate(secondDate);
  await expect(ownerCalendar).toBeVisible();
  await expect(secondOwnerDate).toHaveAttribute("aria-pressed", "true");
  await expect(secondOwnerDate).toHaveCSS("background-color", "rgb(24, 91, 73)");
  const secondBooking = bookings.getByRole("listitem").filter({ hasText: secondGuest.name });
  await expect(secondBooking).toHaveCount(1);
  await expect(secondBooking.getByText(secondGuest.email)).toBeVisible();
  await expect(secondBooking.getByText(secondGuest.comment)).toBeVisible();
  await expect(bookings.getByRole("listitem")).toHaveCount(1);

  await selectOwnerDate(firstDate);
  const firstCancelButton = firstBooking.getByRole("button", { name: /^Отменить встречу/ });
  await firstCancelButton.click();
  const cancellationDialog = page.getByRole("dialog", { name: "Отменить встречу?" });
  const keepMeetingButton = cancellationDialog.getByRole("button", { name: "Нет, оставить" });
  await expect(cancellationDialog).toContainText(title);
  await expect(cancellationDialog).toContainText(firstGuest.name);
  await expect(keepMeetingButton).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cancellationDialog).not.toBeVisible();
  await expect(firstBooking).toHaveCount(1);
  await expect(firstCancelButton).toBeFocused();

  await firstCancelButton.click();
  await keepMeetingButton.click();
  await expect(cancellationDialog).not.toBeVisible();
  await expect(firstBooking).toHaveCount(1);

  let failCancellationOnce = true;
  let releaseTemporaryFailure!: () => void;
  const temporaryFailurePending = new Promise<void>((resolve) => {
    releaseTemporaryFailure = resolve;
  });
  const failCancellationOnceRoute = async (route: Route) => {
    if (failCancellationOnce) {
      failCancellationOnce = false;
      await temporaryFailurePending;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          code: "TEMPORARY_UNAVAILABLE",
          message: "Не удалось отменить встречу. Попробуйте позже.",
        }),
      });
      return;
    }
    await route.continue();
  };
  await page.route("**/bookings/*/cancel", failCancellationOnceRoute);
  await firstCancelButton.click();
  const confirmCancellationButton = cancellationDialog.getByRole("button").first();
  await confirmCancellationButton.click();
  try {
    await expect(confirmCancellationButton).toHaveText("Отменяем…");
    await expect(confirmCancellationButton).toBeDisabled();
    await expect(keepMeetingButton).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(cancellationDialog).toBeVisible();
  } finally {
    releaseTemporaryFailure();
  }
  await expect(cancellationDialog.getByRole("alert")).toContainText("Не удалось отменить встречу.");
  await expect(cancellationDialog).toBeVisible();
  await expect(firstBooking).toHaveCount(1);

  await confirmCancellationButton.click();
  await expect(page.getByRole("status")).toContainText("Встреча отменена.");
  await expect(firstBooking).toHaveCount(0);
  await expect(bookings.getByRole("listitem")).toHaveCount(0);
  await page.unroute("**/bookings/*/cancel", failCancellationOnceRoute);
  await expect(firstOwnerDate).toHaveAttribute("aria-label", /встреч нет/);
  await page.screenshot({ path: "test-results/booking-cancellation-owner.png", fullPage: true });

  await selectOwnerDate(secondDate);
  const currentSecondBooking = bookings.getByRole("listitem").filter({ hasText: secondGuest.name });
  await currentSecondBooking.getByRole("button", { name: /^Отменить встречу/ }).click();
  const conflictRoute = async (route: Route) => {
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        code: "BOOKING_NOT_CANCELLABLE",
        message: "Встречу уже нельзя отменить.",
      }),
    });
  };
  let releaseConflictRefresh!: () => void;
  const conflictRefreshPending = new Promise<void>((resolve) => {
    releaseConflictRefresh = resolve;
  });
  const emptyBookingsRoute = async (route: Route) => {
    await conflictRefreshPending;
    await route.fulfill({ json: [] });
  };
  await page.route("**/bookings/*/cancel", conflictRoute);
  await page.route("**/bookings", emptyBookingsRoute);
  await page.getByRole("dialog", { name: "Отменить встречу?" })
    .getByRole("button", { name: "Да, отменить" })
    .click();
  try {
    await expect(page.getByRole("dialog", { name: "Отменить встречу?" })).not.toBeVisible({ timeout: 1_000 });
  } finally {
    releaseConflictRefresh();
  }
  await expect(page.getByRole("alert")).toContainText("Эту встречу уже нельзя отменить.");
  await expect(page.getByRole("dialog", { name: "Отменить встречу?" })).not.toBeVisible();
  await expect(currentSecondBooking).toHaveCount(0);
  await expect(ownerCalendar.locator(`[data-date="${secondDate}"]`)).toHaveAttribute("aria-label", /встреч нет/);
  await expect(bookings.locator(".owner-day-bookings h3")).toBeFocused();
  await expect(page.getByRole("heading", { name: /история отмен/i })).toHaveCount(0);
  await page.unroute("**/bookings/*/cancel", conflictRoute);
  await page.unroute("**/bookings", emptyBookingsRoute);

  await page.goto("/booking");
  await page.getByRole("button", { name: `Выбрать тип встречи: ${title}` }).click();
  const rebookingCalendar = page.getByRole("group", { name: "Календарь доступных дат" });
  const rebookingDate = rebookingCalendar.locator(`[data-date="${firstDate}"]`);
  await rebookingDate.click();
  await page.getByRole("group", { name: "Свободное время" }).getByRole("radio", { name: "09:00–09:30" }).check();
  const rebookingConfirmation = page.getByRole("form", { name: "Подтверждение записи" });
  await rebookingConfirmation.getByLabel("Имя").fill("Мария Соколова");
  await rebookingConfirmation.getByLabel("Email").fill("maria@example.com");
  await rebookingConfirmation.getByRole("button", { name: "Подтвердить запись" }).click();
  await expect(page.getByRole("heading", { name: "Запись подтверждена" })).toBeVisible();
  await page.screenshot({ path: "test-results/booking-cancellation-rebooked.png", fullPage: true });
});
