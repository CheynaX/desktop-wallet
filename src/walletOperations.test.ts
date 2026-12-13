import { expect, test } from "vitest";
import { openHeartwood } from "./heartwoodNetwork";
import { FUNDED_ADDRESS, INDEXER_BASE, RECORDED, RELAY_BASE, replay } from "./test/heartwoodReplay";
import { walletOperations } from "./walletOperations";

const setting = {
  kind: "custom" as const, relay: RELAY_BASE, indexer: INDEXER_BASE,
  chainId: String(RECORDED.configuration.chain_id), nethash: RECORDED.configuration.genesis_hash,
};
const wallet = { id: "wallet", name: "Wallet", kind: "watch" as const, address: FUNDED_ADDRESS, createdAt: "" };

test("the adapter loads asset balances and identity on the saved connection", async () => {
  const { post, calls } = replay({
    "/account/balance": { balances: [...RECORDED.balance.balances, { value: "123", currency: { symbol: "GOLD", decimals: 2, metadata: { asset_id: "a".repeat(64) } } }] },
    "/account/details": { address: wallet.address, name: "frost", mempool_nonce: "3", vote: [{ validator: "frost", basis_points: 500 }] },
  });
  const { net } = await openHeartwood(setting, post);
  const operations = walletOperations(net, setting, "profile", wallet);
  const [assets, identity] = await Promise.all([operations.assetBalances(), operations.identity()]);
  expect(assets).toEqual([{ id: "a".repeat(64), symbol: "GOLD", decimals: 2, balance: 123n }]);
  expect(identity).toEqual({ name: "frost", validator: false, nonce: 3n, vote: [{ validator: "frost", basisPoints: 500 }] });
  expect(calls.filter(call => call.route === "/network/configuration")).toHaveLength(2);
  for (const call of calls.filter(call => call.route.startsWith("/account/"))) {
    expect(call).toMatchObject({ base: RELAY_BASE, body: { network_identifier: { network: "devnet" }, account_identifier: { address: wallet.address } } });
  }
});

test("the adapter blocks operations without a pin or with another chain", async () => {
  const { post, calls } = replay();
  const { net } = await openHeartwood(setting, post);
  await expect(walletOperations(net, { ...setting, nethash: undefined }, "profile", wallet).assetBalances()).rejects.toThrow(/Confirm the network/);
  await expect(walletOperations(net, { ...setting, nethash: "b".repeat(64) }, "profile", wallet).identity()).rejects.toThrow(/confirmed chain/);
  expect(calls.some(call => call.route.startsWith("/account/"))).toBe(false);
});

test("a tracked wallet cannot unlock or prepare a draft", async () => {
  const { net } = await openHeartwood(setting, replay().post);
  const operations = walletOperations(net, setting, "profile", wallet);
  await expect(operations.unlock(() => true)).rejects.toThrow(/tracked wallet cannot sign/);
  const session = operations.session(() => {});
  await session.prepareOperation({ kind: "burn", amount: "1", memo: "" });
  expect(session.view.error).toMatch(/wallet is locked/i);
  await session.close();
});

test("a payment name always reads its current holder on the pinned relay", async () => {
  const first = FUNDED_ADDRESS;
  const second = RECORDED.validators.validators[0]!.address;
  let holder = first;
  const { post, calls } = replay({ "/name": () => ({ name: { name: "genesisbr", holder } }) });
  const { net } = await openHeartwood(setting, post);
  const operations = walletOperations(net, setting, "profile", wallet);
  expect(await operations.resolveName("GenesisBR")).toBe(first);
  holder = second;
  expect(await operations.resolveName("genesisbr")).toBe(second);
  const request = { base: RELAY_BASE, route: "/name", body: { network_identifier: { blockchain: "iceroot", network: "devnet" }, name: "genesisbr" } };
  expect(calls.filter(call => call.route === "/name")).toEqual([request, request]);
});

test("invalid names and unconfirmed connections cannot send lookup requests", async () => {
  const { post, calls } = replay();
  const { net } = await openHeartwood(setting, post);
  const operations = walletOperations(net, setting, "profile", wallet);
  for (const name of ["", "a".repeat(21), "a1", "Kelvin", "alice\n"]) {
    await expect(operations.resolveName(name)).rejects.toMatchObject({ code: "bad-answer" });
  }
  await expect(walletOperations(net, { ...setting, nethash: undefined }, "profile", wallet).resolveName("alice")).rejects.toThrow(/Confirm/);
  await expect(walletOperations(net, { ...setting, chainId: "1" }, "profile", wallet).resolveName("alice")).rejects.toThrow(/confirmed chain/);
  expect(calls.some(call => call.route === "/name")).toBe(false);
});
