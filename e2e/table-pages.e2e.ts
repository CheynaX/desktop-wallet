// Exercise page controls against the built app, including the indexer offsets and
// the last partial page. All responses are local and the bridge cannot sign.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { checkNode, completeProfilePassword, openWalletAction, openWalletDetails, startProfile } from "./devnet";
import { installBridge } from "./mockBridge";

const recorded = JSON.parse(readFileSync(new URL("../src/test/heartwood-answers.json", import.meta.url), "utf8"));
const { address, details, validators } = recorded;
const stamp = { block_identifier: details.block_identifier, timestamp: details.timestamp };
const validator = { ...validators.validators[0], address };
const block = recorded.blocks.blocks[0];
const entry = recorded.history.transactions[0];
const assets = Array.from({ length: 17 }, (_, i) => ({
  value: "1000", currency: { symbol: "GOLD" + (i + 10), decimals: 3, metadata: { asset_id: (i + 1).toString(16).padStart(64, "0") } },
}));
const answers: Record<string, unknown> = {
  "/network/list": recorded.list, "/network/configuration": recorded.configuration,
  "/network/status": recorded.status, "/indexer/status": recorded.indexerStatus,
  "/validator/list": { ...validators, validators: [validator], next_offset: null, total_count: 1 }, "/validator": { ...stamp, validator },
  "/finality/validator": { enforced: false },
  "/block": { block }, "/validator/reliability": { ...stamp, windows: [] },
  "/account/balance": { ...recorded.balance, balances: [...recorded.balance.balances, ...assets] },
};

async function connect(page: Page) {
  await installBridge(page, { address, preview: { contacts: [] } });
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, accept", "access-control-allow-methods": "POST, OPTIONS" };
  await page.route("**/api/**", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const path = new URL(request.url()).pathname.slice(4);
    const body = request.postDataJSON();
    const { limit = 25, offset = 0 } = body;
    const total = 51;
    const list = (key: string, row: (index: number) => unknown) => ({
      ...stamp, total_count: total, next_offset: offset + limit < total ? offset + limit : null,
      [key]: Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => row(100 - offset - i)),
    });
    let json = answers[path];
    if (path === "/account/details") {
      const account = body.account_identifier.address;
      json = { ...details, address: account, ever_validator: account === address, name: account === address ? validator.name : "maple" };
    }
    if (path === "/search/missed-slots") json = list("missed_slots", slot => ({ slot, time_ms: stamp.timestamp, next_block_identifier: stamp.block_identifier }));
    if (path === "/validator/rounds") json = list("rounds", round => ({ round, rank: 1, seated: true, vote_weight: "1", voters: 1, snapshot_time_ms: stamp.timestamp }));
    if (path === "/validator/voters") json = list("voters", n => ({ address: "voter" + n, basis_points: 10000, counts: true, weight: String(n) }));
    if (path === "/search/blocks") json = body.validator_identifier ? list("blocks", index => ({
      ...block, producer: address, block_identifier: { ...stamp.block_identifier, index },
    })) : recorded.blocks;
    if (path === "/search/transactions") json = list("transactions", index => ({
      ...entry, block_identifier: { ...stamp.block_identifier, index },
      transaction: { ...entry.transaction, transaction_identifier: { hash: String(index).padStart(64, "0") } },
    }));
    return route.fulfill({ status: json ? 200 : 404, headers, json: json ?? {} });
  });
  await startProfile(page);
  await checkNode(page, "127.0.0.1:27669", "127.0.0.1:28670");
  await completeProfilePassword(page);
  await page.setViewportSize({ width: 1000, height: 560 });
}

test("missed slots, voters and rewards page in both directions and earlier rounds append", async ({ page }) => {
  await connect(page);
  await openWalletAction(page, "Validator dashboard");
  for (const [section, caption, prefix] of [
    ["Production", /Missed slots, newest first/, ""],
    ["Voters", /Voters, heaviest first/, "voter"],
    ["Rewards", /Blocks forged by this validator/, ""],
  ] as const) {
    await page.getByRole("button", { name: section, exact: true }).click();
    const rows = page.getByRole("table", { name: caption }).locator("tbody tr");
    const older = page.getByRole("button", { name: "Older", exact: true });
    const newer = page.getByRole("button", { name: "Newer", exact: true });
    const top = rows.first().locator("th, td").first();
    await expect(top).toHaveText(prefix + "100");
    await expect(newer).toBeDisabled();
    await older.click();
    await expect(top).toHaveText(prefix + "75");
    await expect(rows).toHaveCount(25);
    await older.click();
    await expect(top).toHaveText(prefix + "50");
    await expect(rows).toHaveCount(1);
    await expect(older).toBeDisabled();
    await newer.click();
    await expect(top).toHaveText(prefix + "75");
  }
  await page.getByRole("button", { name: "Ranking history", exact: true }).click();
  const rounds = page.getByRole("table", { name: /Vote ranking by round/ }).locator("tbody tr");
  await expect(rounds).toHaveCount(50);
  await page.getByRole("button", { name: "Show earlier rounds" }).click();
  await expect(rounds).toHaveCount(51);
  await expect(rounds.last().locator("th")).toHaveText("50");
});

test("wallet history and asset holdings reach their last row in a short window", async ({ page }) => {
  await connect(page);
  const detail = await openWalletDetails(page);
  const records = detail.locator(".wt-entry");
  const older = detail.getByRole("button", { name: "Older" });
  const newer = detail.getByRole("button", { name: "Newer" });
  await expect(records.first().locator(".wt-when")).toHaveText("Block 100");
  await older.click();
  await expect(records.first().locator(".wt-when")).toHaveText("Block 75");
  await older.click();
  await expect(records).toHaveCount(1);
  await expect(records.first().locator(".wt-when")).toHaveText("Block 50");
  await expect(older).toBeDisabled();
  await newer.click();
  await expect(records.first().locator(".wt-when")).toHaveText("Block 75");
  await detail.locator(".wallet-tabs").getByRole("button", { name: /Assets/i }).click();
  const holdings = page.getByRole("table", { name: "Asset holdings" }).locator("tbody tr");
  const next = page.getByRole("button", { name: "Next", exact: true });
  await expect(holdings.first()).toContainText("GOLD10");
  await next.click();
  await expect(holdings.first()).toContainText("GOLD18");
  await next.click();
  await expect(holdings).toHaveCount(1);
  await expect(holdings.first()).toContainText("GOLD26");
  await expect(next).toBeDisabled();
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(holdings.first()).toContainText("GOLD18");
});

test("activity shows the current name on narrow screens and copies each full address", async ({ page }) => {
  await page.addInitScript(() => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async (value: string) => { copied = value; },
      readText: async () => copied,
    } });
  });
  await connect(page);
  const detail = await openWalletDetails(page);
  const [first, second] = entry.transaction.metadata.body.outputs.map((output: { recipient: string }) => output.recipient);
  const tx = detail.locator(".wt-entry").first();
  const party = tx.locator(".tx-party");
  await expect(party.locator(".wt-registered-name")).toHaveText("maple");
  for (const width of [1366, 1000, 850]) {
    await page.setViewportSize({ width, height: 560 });
    await party.hover();
    await expect(party).toHaveAttribute("title", first);
    await expect(party).toContainText(first.slice(-6));
    await expect(party.locator(".wt-registered-name")).toBeVisible();
  }
  await party.click();
  await expect(tx.locator("dt .wt-registered-name")).toHaveText(["maple", "maple"]);
  await expect(tx.locator("dt code")).toHaveText([first, second]);
  for (const recipient of [first, second]) {
    await tx.getByRole("button", { name: "Copy address " + recipient }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(recipient);
  }
});
