// Offline. Serve two relay pages in reverse rank order and advance the chain on each poll.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { checkNode, completeProfilePassword, finishProfileAndTrack, openPage, openWalletDetails, startProfile } from "./devnet";
import { addressFor } from "../src/test/addresses";
import { installBridge } from "./mockBridge";

const recorded = JSON.parse(readFileSync(new URL("../src/test/heartwood-answers.json", import.meta.url), "utf8"));
const first = recorded.validators.validators[0];

async function serveDirectory(page: Page, seats = 53) {
  const vote = { minEntries: 20, maxEntries: 25, maxBasisPointsPerValidator: 500 };
  const validators = Array.from({ length: 112 }, (_, i) => {
    const suffix = String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26);
    return { ...first, name: "validator" + suffix, address: addressFor(suffix),
      ranking: { ...first.ranking, rank: i + 1, seated: i < seats }, attestation: i === 1 ? null : first.attestation };
  }).reverse();
  const responses: Record<string, unknown> = {
    "/network/list": recorded.list,
    "/network/configuration": { ...recorded.configuration, milestone: { ...recorded.configuration.milestone, vote, activeValidators: seats, blockTime: 1 } },
    "/indexer/status": recorded.indexerStatus,
    "/account/balance": recorded.balance,
    "/finality/validator": { enforced: true, seated: true, eligible: true, pending_change: null },
    "/account/details": { ...recorded.details, vote: [] },
    "/search/transactions": recorded.history,
    "/search/blocks": recorded.blocks,
  };
  let height = recorded.status.current_block_identifier.index;
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, accept", "access-control-allow-methods": "POST, OPTIONS" };
  await page.route("**/api/**", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const path = new URL(request.url()).pathname.slice("/api".length);
    if (path === "/validator/list") {
      const { offset, limit } = request.postDataJSON();
      const next = offset + limit;
      return route.fulfill({ headers, json: {
        ...recorded.validators, total_count: validators.length, next_offset: next < validators.length ? next : null,
        validators: validators.slice(offset, next).map(row => ({ ...row, ranking: { ...row.ranking, voters: height } })),
      } });
    }
    if (path === "/network/status") return route.fulfill({ headers, json: {
      ...recorded.status, metadata: { ...recorded.status.metadata, seats },
      current_block_identifier: { ...recorded.status.current_block_identifier, index: height++ },
    } });
    return route.fulfill({ headers, status: Object.hasOwn(responses, path) ? 200 : 404, json: responses[path] ?? {} });
  });
}

async function openTable(page: Page, signing: boolean, seats?: number) {
  await installBridge(page, { address: recorded.address, ...(signing && { preview: { contacts: [] } }) });
  await serveDirectory(page, seats);
  await startProfile(page);
  await checkNode(page, "127.0.0.1:27669", "127.0.0.1:28670");
  if (signing) {
    await completeProfilePassword(page);
    const wallet = await openWalletDetails(page);
    await wallet.getByRole("button", { name: "Start voting" }).click();
  } else {
    await finishProfileAndTrack(page, recorded.address);
    await openPage(page, "Validators");
  }
  await expect(page.getByRole("table", { name: signing ? "Voting validators" : "Validator directory" })).toBeVisible();
}

async function expectRanks(page: Page, first: number, last: number) {
  await expect(page.locator(".vt-range")).toHaveText(`${first}–${last} of 112`);
  expect(await page.locator("tbody .vt-rank").evaluateAll(cells => cells.map(cell => Number(cell.firstChild?.textContent))))
    .toEqual(Array.from({ length: last - first + 1 }, (_, i) => i + first));
}

for (const signing of [true, false]) {
  test(`${signing ? "Signing wallet vote" : "Tracked wallet directory"} keeps pages through scrolling, density and a new block`, async ({ page }) => {
    await openTable(page, signing);
    const next = page.getByRole("button", { name: "Next page" });
    const prev = page.getByRole("button", { name: "Previous page", exact: true });
    const density = page.getByRole("button", { name: "Compact rows" });
    const rows = page.locator(".vt-scroll");
    const header = rows.locator("thead");
    const firstPick = rows.locator("tbody input").first();
    const voters = rows.locator("tbody .vt-blocks").first();
    if (!signing) await expect(rows.getByRole("checkbox")).toHaveCount(0);
    await expectRanks(page, 1, 53);
    await expect(prev).toBeDisabled();

    for (const [width, height] of [[1000, 480], [1000, 560], [1280, 720], [1440, 1000]]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator(".vt-footer")).toBeInViewport({ ratio: 0.99 });
      await expect(next).toBeInViewport({ ratio: 1 });
      const top = await header.evaluate(el => el.getBoundingClientRect().top);
      await rows.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await expect(rows.getByText("Seat line")).toBeInViewport({ ratio: 0.99 });
      expect(Math.abs(await header.evaluate(el => el.getBoundingClientRect().top) - top)).toBeLessThan(1);
      await expect(next).toBeInViewport({ ratio: 1 });
      await next.click();
      await expectRanks(page, 54, 106);
      expect(await rows.evaluate(el => el.scrollTop)).toBe(0);
      await expect(rows.getByText("Seat line")).toHaveCount(0);
      await density.click();
      const before = await voters.textContent();
      await expect(voters).not.toHaveText(before!);
      await expectRanks(page, 54, 106);
      if (signing && height === 480) await firstPick.check();
      await expect(page.locator(".vt-footer")).toBeInViewport({ ratio: 0.99 });
      if (signing) await expect(firstPick).toBeChecked();
      await next.click();
      await expectRanks(page, 107, 112);
      await expect(next).toBeDisabled();
      await prev.click();
      await expectRanks(page, 54, 106);
      if (signing) await expect(firstPick).toBeChecked();
      await page.getByRole("button", { name: "Page 1", exact: true }).click();
    }
    await next.click();
    await page.getByLabel("Filter validators by status").selectOption("active");
    await expectRanks(page, 1, 53);
    await next.click();
    await rows.getByRole("button", { name: "Rank" }).click();
    await expect(rows.locator("tbody .vt-rank").first()).toHaveText("112");
    await next.click();
    await expect(rows.locator("tbody .vt-rank").first()).toHaveText("59");
    await expect(rows.locator("tr[data-seat-line=above] .vt-rank")).toContainText("53");
    const search = page.getByLabel("Find a validator");
    await search.fill("VALIDATORAA");
    await expect(rows.locator("tbody .vt-rank")).toHaveText(["1"]);
    await search.fill(addressFor("cb"));
    await expect(rows.locator("tbody .vt-rank")).toHaveText(["54"]);
    if (signing) await expect(firstPick).toBeChecked();
    await search.clear();
    await rows.getByRole("button", { name: "Rank" }).click();
    await expectRanks(page, 1, 53);
    if (signing) {
      await firstPick.check();
      await page.getByRole("button", { name: /^Selected/ }).click();
      await expect(rows.locator("tbody .vt-rank")).toHaveText(["1", "54"]);
      await expect(page.locator(".vt-selection strong")).toHaveText("2");
    }
  });
}

test("repeated clicks at the same point advance through long page lists on a smaller network", async ({ page }) => {
  await openTable(page, true, 9);
  const next = page.getByRole("button", { name: "Next page" });
  await expectRanks(page, 1, 9);
  const box = (await next.boundingBox())!;
  for (let rank = 10; rank <= 112; rank += 9) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expectRanks(page, rank, Math.min(rank + 8, 112));
  }
  await expect(next).toBeDisabled();
  await page.setViewportSize({ width: 1000, height: 560 });
  await expectRanks(page, 109, 112);
  await expect(next).toBeInViewport({ ratio: 1 });
});

test("a warning and the voting maximum keep the pager available in a short window", async ({ page }) => {
  await openTable(page, true);
  await page.setViewportSize({ width: 1000, height: 560 });
  await page.getByRole("checkbox", { name: "Select validators on this page" }).click();
  await expect(page.locator(".vt-selection strong")).toHaveText("25");
  await expect(page.getByRole("alert").filter({ hasText: "No recent attestation" })).toBeInViewport();
  const next = page.getByRole("button", { name: "Next page" });
  await expect(next).toBeInViewport({ ratio: 1 });
  await next.click();
  await expectRanks(page, 54, 106);
  await expect(page.locator("tbody input").first()).toBeDisabled();
  await page.getByRole("button", { name: /Remove flagged/ }).click();
  await page.locator("tbody input").first().check();
  await expect(page.locator(".vt-selection strong")).toHaveText("25");
  await page.getByRole("button", { name: "Page 1", exact: true }).click();
  await expect(page.locator("tbody input:checked")).toHaveCount(24);
});

test.describe("Scrolling the voting roster", () => {
  test.use({ hasTouch: true });
  for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900]]) {
    test(`search and scrolling keep the draft unchanged at ${width}×${height}`, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height });
      await openTable(page, true, 72);
      await expectRanks(page, 1, 72);
      const rows = page.locator(".vt-scroll");
      const top = () => rows.evaluate(el => el.scrollTop);
      const search = page.getByLabel("Find a validator");
      const count = page.locator(".vt-selection strong");
      const box = (await page.locator(".vt-search").boundingBox())!;

      // Use real pointer coordinates, without scrolling a locator back into view.
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 260);
      await expect.poll(top).toBeGreaterThan(200);
      await rows.hover();
      const before = await top();
      for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 4.5);
      await expect.poll(top).toBeGreaterThan(before);

      if (browserName === "chromium") {
        const session = await page.context().newCDPSession(page);
        const bounds = (await rows.boundingBox())!;
        const x = bounds.x + bounds.width / 2;
        const y = bounds.y + bounds.height - 20;
        const start = await top();
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        for (const dy of [25, 50, 75, 100]) {
          await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - dy }] });
        }
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await session.detach();
        await expect.poll(top).toBeGreaterThan(start);
      }

      await search.click();
      for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab");
      await expect(rows).toBeFocused();
      await page.keyboard.press("End");
      await expect(rows.locator("tbody tr").last()).toBeInViewport({ ratio: 0.99 });
      await page.keyboard.press("Home");
      await expect.poll(top).toBe(0);
      await page.keyboard.press("PageDown");
      await expect.poll(top).toBeGreaterThan(100);

      for (const offset of [2, 16, box.width / 2, box.width - 18, box.width - 2]) {
        await page.mouse.click(box.x + offset, box.y + box.height / 2);
        await expect(search).toBeFocused();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(count).toHaveText("0");
        await page.keyboard.press("Tab");
      }
      await search.tap();
      await search.fill("validatoraa");
      await search.press("Enter");
      await expect(rows.locator("tbody tr")).toHaveCount(1);
      await rows.locator("tbody .vt-rank").click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(count).toHaveText("0");
      await rows.locator("tbody input").check();
      await search.clear();
      await search.click();
      await search.press("Enter");
      await expect(count).toHaveText("1");
      await expect(rows.locator("tbody input:checked")).toHaveCount(1);

      await page.getByRole("checkbox", { name: "Select validators on this page" }).click();
      await expect(count).toHaveText("25");
      const review = page.getByRole("button", { name: "Review transaction" });
      await expect(review).toBeEnabled();
      const form = page.locator("form:has(.vt-card)");
      await form.evaluate(el => el.addEventListener("submit", () => el.setAttribute("data-submitted", "true")));
      await review.focus();
      await page.keyboard.press("/");
      await expect(search).toBeFocused();
      await search.fill("validatorcb");
      await search.press("Enter");
      await expect(form).not.toHaveAttribute("data-submitted", "true");
      await expect(search).toBeFocused();
      await expect(count).toHaveText("25");
      await expect(page.getByRole("button", { name: "Sign and send" })).toHaveCount(0);
    });
  }
});
