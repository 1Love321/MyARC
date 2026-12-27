import { expect, test } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };

// The design system loads on every page; the sign-in page is the one anyone can open.
// The signed-in pages (dashboard, admin) have their own tests in modules.spec.ts.

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`design system, ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("loads the design system tokens and fonts from the app itself", async ({ page, baseURL }) => {
      const appOrigin = new URL(baseURL!).origin;
      const outsideRequests: string[] = [];
      page.on("request", (request) => {
        const type = request.resourceType();
        const url = request.url();
        if ((type === "font" || type === "stylesheet") && !url.startsWith("data:") && new URL(url).origin !== appOrigin) {
          outsideRequests.push(request.url());
        }
      });
      await page.goto("/sign-in");
      await page.evaluate(() => document.fonts.ready);

      const styles = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const body = getComputedStyle(document.body);
        return {
          surface: root.getPropertyValue("--surface").trim(),
          bodyBackground: body.backgroundColor,
          fontFamily: body.fontFamily,
          fontLoaded: document.fonts.check('1rem "Atkinson Hyperlegible Next"'),
        };
      });

      expect(styles.surface).toBe(colorScheme === "light" ? "#f7f5f0" : "#0f1719");
      expect(styles.bodyBackground).toBe(colorScheme === "light" ? "rgb(247, 245, 240)" : "rgb(15, 23, 25)");
      expect(styles.fontFamily).toContain("Atkinson Hyperlegible Next");
      expect(styles.fontLoaded).toBe(true);
      // No outside font service: every font and stylesheet comes from the app.
      expect(outsideRequests).toEqual([]);
    });
  });
}

test("takes the page's language and description from the message file (P0-19)", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", messages.app.description);
});

test("reflows at 320px without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/sign-in");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
