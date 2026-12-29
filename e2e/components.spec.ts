import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };

const m = messages.components;
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(results.violations).toEqual([]);
}

async function expectFocusRing(control: Locator, ring: Locator = control) {
  await expect(control).toBeFocused();
  const outline = await ring.evaluate((el) => getComputedStyle(el).outline);
  expect(outline).toMatch(/solid 3px|3px solid/);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`components page, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("has no accessibility violations and big enough targets", async ({ page }) => {
      await page.goto("/components");
      await expect(page.getByRole("heading", { level: 1, name: m.title })).toBeVisible();
      for (const word of [m.badgeActive, m.badgeGrace, m.badgeLapsed, m.badgePending]) {
        const badge = page.getByRole("region", { name: m.badgesHeading }).locator(".ma-badge", { hasText: word });
        await expect(badge.locator("svg.ma-icon")).toHaveCount(1);
      }
      const targets = [
        ...(await page.locator(".ma-btn").all()),
        page.getByRole("textbox", { name: m.callsignLabel }),
        page.locator(".ma-check"),
        ...(await page.locator(".ma-radio").all()),
      ];
      for (const target of targets) {
        expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      // The always-invalid email field shows the error state with its icon.
      await expect(page.getByRole("textbox", { name: m.emailLabel })).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator(".ma-error", { hasText: m.emailError }).locator("svg.ma-icon")).toHaveCount(1);
      await expectNoViolations(page);
      await page.screenshot({ path: `screenshots/components-${test.info().project.name}-${colorScheme}.png`, fullPage: true });
    });

    test("shows the radio group's error, and the chosen option", async ({ page }) => {
      await page.goto("/components");
      const group = page.getByRole("radiogroup", { name: m.radioLabel });
      await page.getByRole("button", { name: m.save }).click();
      await expect(page.locator(".ma-error", { hasText: m.radioError }).locator("svg.ma-icon")).toHaveCount(1);
      await expect(group).toHaveAttribute("aria-invalid", "true");
      await expectNoViolations(page);
      // The whole row is the target.
      await page.locator(".ma-radio", { hasText: m.radioFamily }).click();
      await expect(page.getByRole("radio", { name: new RegExp(m.radioFamily) })).toBeChecked();
      await expect(page.getByText(m.radioError)).toHaveCount(0);
      await expectNoViolations(page);
      await group.screenshot({ path: `screenshots/components-radio-${test.info().project.name}-${colorScheme}.png` });
    });

    test("works with the keyboard alone", async ({ page }) => {
      await page.goto("/components");
      const callsign = page.getByRole("textbox", { name: m.callsignLabel });
      const check = page.getByRole("checkbox", { name: m.directoryLabel });
      const save = page.getByRole("button", { name: m.save });
      const preview = page.getByRole("button", { name: m.preview });

      // Submitting with an empty callsign shows the error, with its icon, under the field.
      await callsign.focus();
      await expectFocusRing(callsign);
      await page.keyboard.press("Tab");
      await expectFocusRing(check, page.locator(".ma-check-box"));
      await page.keyboard.press("Space");
      await expect(check).toBeChecked();
      // The radio group is one Tab stop; arrow keys move between its options and choose.
      await page.keyboard.press("Tab");
      const individual = page.getByRole("radio", { name: new RegExp(m.radioIndividual) });
      await expect(individual).toBeFocused();
      await expectFocusRing(individual, page.locator(".ma-radio").first());
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("radio", { name: new RegExp(m.radioFamily) })).toBeChecked();
      await page.keyboard.press("Tab");
      await expectFocusRing(save);
      await page.keyboard.press("Enter");
      await expect(callsign).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator(".ma-error", { hasText: m.callsignError }).locator("svg.ma-icon")).toHaveCount(1);
      await expect(callsign).toBeFocused();
      await expectNoViolations(page);

      await page.keyboard.type("n0call");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Space");
      const status = page.locator("form p[role=status]");
      await expect(status).toHaveText(m.saved.replace("{callsign}", "N0CALL"));
      await expect(callsign).not.toHaveAttribute("aria-invalid", "true");
      await expectNoViolations(page);

      // Preview and Edit answer both Enter and Space; each press changes the status message.
      for (const key of ["Enter", "Space"]) {
        for (const [button, done] of [
          [preview, m.previewDone],
          [page.getByRole("button", { name: m.edit }), m.editDone],
        ] as const) {
          await button.focus();
          await expectFocusRing(button);
          await page.keyboard.press(key);
          await expect(status).toHaveText(done);
        }
      }

      // An unavailable button stays focusable but ignores Enter and Space.
      const unavailable = page.getByRole("button", { name: m.unavailable });
      await unavailable.focus();
      await expectFocusRing(unavailable);
      await expect(unavailable).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Space");
      await expect(page.getByText(m.unavailablePressed)).toHaveCount(0);
    });

    test("chooses from a select with the keyboard alone", async ({ page }) => {
      await page.goto("/components");
      const label = page.getByText(m.selectLabel, { exact: true });
      const select = page.locator(".ma-select", { has: label }).getByRole("button");
      expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await select.focus();
      await expectFocusRing(select);
      await page.keyboard.press("Enter");
      const list = page.getByRole("listbox");
      await expect(list).toBeVisible();
      // The list opens below the button, so the label stays in view.
      expect((await list.boundingBox())!.y).toBeGreaterThanOrEqual((await select.boundingBox())!.y + 40);
      await expect(label).toBeInViewport();
      await expectNoViolations(page);
      await page.screenshot({ path: `screenshots/select-${test.info().project.name}-${colorScheme}.png` });
      for (const option of await list.getByRole("option").all()) {
        expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(list).toBeHidden();
      await expect(select).toContainText(m.selectCa);
      await expect(select).toBeFocused();
      // The form submits the chosen value under the select's name.
      const submitted = await page.locator("form", { has: select }).evaluate((form) => new FormData(form as HTMLFormElement).get("state"));
      expect(submitted).toBe("CA");
      await page.keyboard.press("Space");
      const chosen = page.getByRole("option", { name: m.selectCa });
      await expect(chosen).toHaveAttribute("aria-selected", "true");
      // Chosen shows with a check icon, not color alone.
      await expect(chosen.locator("svg.ma-icon")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
    });

    test("confirms in a dialog that names the thing, with focus on the safe choice", async ({ page }) => {
      await page.goto("/components");
      const opener = page.getByRole("button", { name: m.dialogOpen });
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("alertdialog", { name: m.dialogTitle });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(m.dialogBody);
      await expectFocusRing(dialog.getByRole("button", { name: m.dialogCancel }));
      await expectNoViolations(page);
      await page.screenshot({ path: `screenshots/confirm-dialog-${test.info().project.name}-${colorScheme}.png` });
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      // Focus stays inside the dialog.
      await opener.click();
      const cancel = dialog.getByRole("button", { name: m.dialogCancel });
      await expect(cancel).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

      // While the action runs, nothing closes or repeats it; then its error shows inside the dialog.
      await dialog.getByRole("button", { name: m.dialogConfirm }).click();
      await expect(dialog.getByRole("status")).toHaveText(m.dialogBusy);
      await expect(cancel).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("Escape");
      // Forced: Playwright would otherwise wait for the button to be available again.
      await cancel.click({ force: true });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("alert")).toHaveText(m.dialogError);
      await expect(dialog.getByRole("status")).toHaveText("");
      await cancel.click();
      await expect(dialog).toBeHidden();
    });

    test("keeps the dialog's buttons reachable on a narrow screen with large text", async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 400 });
      await page.goto("/components");
      await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
      await page.getByRole("button", { name: m.dialogOpen }).focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("alertdialog");
      // The dialog's top, with its title, is on screen, and its buttons are reached by scrolling.
      await expect(dialog.getByRole("heading", { name: m.dialogTitle })).toBeInViewport();
      const confirm = dialog.getByRole("button", { name: m.dialogConfirm });
      await confirm.scrollIntoViewIfNeeded();
      await expect(confirm).toBeInViewport();
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
    });
  });
}
