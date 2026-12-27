import { expect, test } from "@playwright/test";
import messages from "../messages/en-US.json" with { type: "json" };

const m = messages.components;
const widths = [{ name: "320px", width: 320, height: 640 }, null] as const;

for (const size of widths) {
  test.describe(`data table${size ? `, ${size.name}` : ""}`, () => {
    if (size) test.use({ viewport: { width: size.width, height: size.height } });

    test("sorts with its header buttons and scrolls inside its container", async ({ page }) => {
      await page.goto("/components");
      const region = page.getByRole("region", { name: m.tableLabel });
      const table = region.getByRole("table");
      const header = table.getByRole("columnheader", { name: m.colCallsign });
      const callsignOfFirstRow = table.locator("tbody tr").first().locator("td").nth(1);

      // Header cells use the small size.
      expect(await table.locator("th").first().evaluate((el) => getComputedStyle(el).fontSize)).toBe("14px");
      await expect(header).toHaveAttribute("aria-sort", "none");
      await header.getByRole("button").click();
      await expect(header).toHaveAttribute("aria-sort", "ascending");
      await expect(table.getByRole("columnheader", { name: m.colName })).toHaveAttribute("aria-sort", "none");
      await expect(callsignOfFirstRow).toHaveText("N0CALL");
      await header.getByRole("button").press("Enter");
      await expect(header).toHaveAttribute("aria-sort", "descending");
      await expect(callsignOfFirstRow).toHaveText("N0CALL/P");

      if (size) {
        expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
        // The first column stays in view while the table scrolls.
        const firstCell = table.locator("tbody td").first();
        const before = (await firstCell.boundingBox())!.x;
        await region.evaluate((el) => el.scrollBy({ left: 200 }));
        expect((await firstCell.boundingBox())!.x).toBe(before);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      }
    });
  });
}
