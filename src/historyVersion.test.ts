import { expect, test, vi } from "vitest";
import { describeTransaction, readActivity } from "./activityDetail";
import { activityRowsOf } from "./activityRows";
import { createAlertReader } from "./alerts";
import { ask } from "./chainReads";
import { ChainError, HeartwoodReader, readHistory } from "./heartwood";
import { openHeartwood } from "./heartwoodNetwork";
import { transactionState } from "./pqSend";
import { HeartwoodReader as SharedReader, decodeNodeAnswer } from "./shared/wallet-ops/heartwood";
import { holdUnresolved, settleUnresolved, unresolvedSend } from "./shared/wallet-ops/transferSession";
import { FUNDED_ADDRESS, INDEXER_BASE, RECORDED, RELAY_BASE, historyReplay, replay, type Call } from "./test/heartwoodReplay";
import block from "./test/fixtures/sealed-v1/block.sealed.json";
import transaction from "./test/fixtures/sealed-v1/block-transaction.sealed.json";
import full from "./test/fixtures/sealed-v1/search.full-negotiated.json";
import mixed from "./test/fixtures/sealed-v1/search.mixed.json";
import sealed from "./test/fixtures/sealed-v1/search.sealed.json";
import required from "./test/fixtures/sealed-v1/error-history-version-required.json";
import unknown from "./test/fixtures/sealed-v1/error-unknown-field.json";
import { validatorReads } from "./validatorReads";
import { historyOf, loadWalletData } from "./walletData";

const target = { relay: RELAY_BASE, indexer: INDEXER_BASE };
const search = "/search/transactions";
const { metadata: { sender }, transaction_identifier: { hash } } = sealed.transactions[0]!.transaction;
const versions = (calls: Call[], route = search) => calls.filter(call => call.route === route).map(call => call.body.history_version);

test("unconfigured history, lookup, Activity and validator block reads keep the original request bytes", async () => {
  const { post, calls } = historyReplay();
  for (const base of Object.values(target)) expect(await post(base, "/network/options", {})).not.toHaveProperty("history_versions");
  const reader = new HeartwoodReader(target, post);
  const shared = new SharedReader(target, post);
  await reader.configuration();
  const id = RECORDED.history.transactions[0]!.transaction.transaction_identifier.hash;
  expect((await reader.history(FUNDED_ADDRESS)).entries).toEqual(readHistory(RECORDED.history, FUNDED_ADDRESS).entries);
  await reader.lookup(FUNDED_ADDRESS, id);
  await readActivity(shared, FUNDED_ADDRESS, 25, 10);
  expect(await validatorReads(shared).blockTime(2)).toBe(block.block.timestamp);
  expect(calls.every(({ body }) => !("history_version" in body))).toBe(true);
  const network = { network_identifier: { blockchain: "iceroot", network: "devnet" } };
  expect(calls.filter(c => c.route === search || c.route === "/block").map(c => JSON.stringify(c.body))).toEqual([
    JSON.stringify({ ...network, address: FUNDED_ADDRESS, offset: 0, limit: 25 }),
    JSON.stringify({ ...network, transaction_identifier: { hash: id }, limit: 1 }),
    JSON.stringify({ ...network, address: FUNDED_ADDRESS, offset: 25, limit: 10 }),
    JSON.stringify({ ...network, block_identifier: { index: 2 } }),
  ]);
});

test("Activity, history, and ID lookup share negotiation and match every field of the original page", async () => {
  const { post, calls, configured } = historyReplay();
  configured.add(INDEXER_BASE);
  expect(await post(INDEXER_BASE, "/network/options", {})).toHaveProperty("history_versions", [1]);
  const { net } = await openHeartwood(target, post);
  const before = replay({ [search]: full });
  const baseline = await openHeartwood(target, before.post);
  const rows = await activityRowsOf(net, sender, 1);
  expect(rows.size).toBe(4);
  expect(rows).toEqual(await activityRowsOf(baseline.net, sender, 1));
  expect(await historyOf(net, sender)).toEqual(await historyOf(baseline.net, sender));
  const reader = new HeartwoodReader(target, post);
  await reader.configuration();
  const page = await reader.history(sender);
  expect(page.skipped).toBe(0);
  expect(page.entries).toEqual(readHistory(full, sender).entries);
  expect(page.entries.map(entry => entry.type)).toEqual(["TRANSFER", "SECOND_KEY_REGISTER", "TRANSFER", "TRANSFER"]);
  expect(await reader.lookup(sender, hash)).toEqual(page.entries.filter(entry => entry.id === hash));
  expect(versions(calls)).toEqual([undefined, 1, 1, 1, 1]);
  expect(calls.filter(c => c.route !== search).every(c => !("history_version" in c.body))).toBe(true);
});

test("validator rewards negotiate the registration block separately and forget a downgraded relay", async () => {
  const { post, calls, configured } = historyReplay();
  configured.add(RELAY_BASE);
  configured.add(INDEXER_BASE);
  const reader = new SharedReader(target, post);
  const rewards = validatorReads(reader);
  expect(await rewards.blockTime(2)).toBe(block.block.timestamp);
  const ids = { block_identifier: block.block.block_identifier, transaction_identifier: transaction.transaction.transaction_identifier };
  expect(await ask(reader, "relay", "/block/transaction", ids)).toEqual(transaction);
  await readActivity(reader, sender, 0, 25);
  configured.delete(RELAY_BASE);
  expect(await rewards.blockTime(2)).toBe(block.block.timestamp);
  await ask(reader, "relay", "/block/transaction", ids);
  await reader.lookup(sender, hash);
  expect(versions(calls, "/block")).toEqual([undefined, 1, 1, undefined]);
  expect(versions(calls, "/block/transaction")).toEqual([1, undefined]);
  expect(versions(calls)).toEqual([undefined, 1, 1]);
  expect(rewards.queue.maxRunning).toBe(1);
});

test("a followed wallet reads back the whole page and alerts on newly indexed transfers", async () => {
  const { post, calls, configured } = historyReplay();
  const { net } = await openHeartwood(target, post);
  const targetWallet = { address: sender, id: "watch", name: "Watch", rule: { direction: "both" as const, minUnits: "0" } };
  const data = await loadWalletData(net, [targetWallet]);
  const onAlerts = vi.fn();
  const onError = vi.fn();
  const settled = vi.fn(async () => {});
  const follow = createAlertReader((address, page) => historyOf(net, address, page),
    { checked: () => true, settled }, { onAlerts, onError });
  try {
    follow.update(data, [targetWallet]);
    await vi.waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
    configured.add(INDEXER_BASE);
    follow.update({ ...data, wallets: data.wallets.map(w => ({ ...w, balance: w.balance + 1n })) }, [targetWallet]);
    await vi.waitFor(() => expect(onAlerts).toHaveBeenCalledTimes(1));
    expect(onAlerts.mock.calls[0]![0]).toEqual([9n, 7n, 5n].map(units => expect.objectContaining({ units, direction: "outgoing", from: sender })));
    expect(onError).not.toHaveBeenCalled();
    expect(versions(calls)).toEqual([undefined, undefined, 1]);
  } finally { follow.stop(); }
});

test("a pending transaction becomes final only on its own finalized flag", async () => {
  const { post, calls, configured } = historyReplay();
  configured.add(INDEXER_BASE);
  const reader = new HeartwoodReader(target, post);
  await reader.configuration();
  expect(await transactionState(reader, sender, hash)).toEqual({ kind: "final", height: 2 });
  expect(versions(calls)).toEqual([undefined, 1]);
  const found = sealed.transactions[0]!;
  for (const finalized of [false, undefined, "true"]) {
    const row = { ...found, finalized: true, transaction: { ...found.transaction, metadata: { ...found.transaction.metadata, finalized } } };
    const stub = replay({ [search]: { ...sealed, transactions: [row] } });
    const state = transactionState(new HeartwoodReader(target, stub.post), sender, hash);
    if (typeof finalized === "string") await expect(state).rejects.toMatchObject({ code: "bad-answer" });
    else expect(await state).toEqual({ kind: finalized === false ? "included" : "no-finality", height: 2 });
    expect(describeTransaction(row, sender)?.finalized).not.toBe(true);
    expect(versions(stub.calls)).toEqual([undefined]);
  }
});

test("a mixed lookup cannot hide a malformed target behind other records", async () => {
  const page = structuredClone(mixed);
  page.transactions.find(item => item.transaction.transaction_identifier.hash === hash)!.transaction.metadata.fee = "bad";
  const { post, calls } = replay({ [search]: ({ body }: Call) => body.transaction_identifier ? page : mixed });
  await expect(transactionState(new HeartwoodReader(target, post), sender, hash)).rejects.toMatchObject({ code: "bad-answer" });
  expect(versions(calls)).toEqual([undefined]);
});

test("a lookup never retries a different refusal or falls back to a successful history page on error", async () => {
  const pin = { chainId: "27668", genesisHash: RECORDED.configuration.genesis_hash };
  holdUnresolved(sender, hash, pin);
  try {
    for (const [status, error] of [
      [400, unknown], [400, { ...required, code: 1001 }], [400, { ...required, message: "network_mismatch" }],
      [400, { ...required, details: { ...required.details, field: "limit" } }], [503, required],
    ] as const) {
      const { post, calls } = replay({ [search]: ({ body }: Call) =>
        body.transaction_identifier ? decodeNodeAnswer(status, JSON.stringify(error)) : mixed });
      await expect(transactionState(new HeartwoodReader(target, post), sender, hash)).rejects.toBeInstanceOf(ChainError);
      expect(versions(calls)).toEqual([undefined]);
      expect(unresolvedSend(sender, pin)).toBe(hash);
    }
  } finally { settleUnresolved(sender, hash, pin); }
});

test("a node swap during negotiation stops after one retry and clears the version", async () => {
  const { post, calls } = replay({ [search]: ({ body }: Call) =>
    decodeNodeAnswer(400, JSON.stringify(body.history_version ? unknown : required)) });
  const reader = new HeartwoodReader(target, post);
  for (let n = 0; n < 2; n++) {
    await expect(transactionState(reader, sender, hash)).rejects.toMatchObject({ details: unknown.details });
  }
  expect(versions(calls)).toEqual([undefined, 1, undefined, 1]);
});

test("a history record stating asset decimals above 18 is skipped as a bad answer", () => {
  const record = (decimals: number) => ({
    block_identifier: { index: 7, hash: "aa".repeat(32) },
    transaction: {
      transaction_identifier: { hash: "bb".repeat(32) },
      metadata: {
        sender: "tice1sender", type_name: "TRANSFER", nonce: "1", fee: "100",
        body: { outputs: [{ recipient: "tice1recipient", amount: "1000000" }] },
      },
      operations: [{
        type: "TRANSFER", account: { address: "tice1recipient" },
        amount: { value: "1000000", currency: { symbol: "GLD", decimals, metadata: { asset_id: "ee".repeat(32) } } },
      }],
    },
  });
  const page = readHistory({ transactions: [record(18), record(30), record(1000000)] }, "tice1recipient");
  expect(page.entries).toHaveLength(1);
  expect(page.entries[0].asset?.decimals).toBe(18);
  expect(page.skipped).toBe(2);
});
