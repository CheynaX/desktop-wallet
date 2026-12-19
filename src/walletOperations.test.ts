import { expect, test } from "vitest";
import { canVote, openHeartwood } from "./heartwoodNetwork";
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

function votingRelay(details: unknown) {
  return replay({
    "/network/configuration": {
      ...RECORDED.configuration,
      milestone: { ...RECORDED.configuration.milestone, vote: { minEntries: 2, maxEntries: 3, maxBasisPointsPerValidator: 5000 } },
    },
    "/validator/list": { validators: [], next_offset: null },
    "/account/details": details,
  });
}

test.each([
  { scenario: "ordinary named account", ever: false, validator: null, allowed: true },
  { scenario: "active", ever: true, validator: { status: "active" }, allowed: false },
  { scenario: "temporary", ever: true, validator: { status: "resigned_temporary" }, allowed: false },
  { scenario: "permanent", ever: true, validator: { status: "resigned_permanent" }, allowed: true },
  { scenario: "missing record", ever: true, validator: null, allowed: false },
  { scenario: "missing status", ever: true, validator: {}, allowed: false },
  { scenario: "missing history", ever: undefined, validator: { status: "resigned_permanent" }, allowed: false },
  { scenario: "conflicting name", ever: true, validator: { status: "resigned_permanent", name: "another" }, allowed: false },
  { scenario: "unknown status", ever: true, validator: { status: "unknown" }, allowed: false },
  { scenario: "conflicting history", ever: false, validator: { status: "resigned_permanent" }, allowed: false },
])("wallet shortcuts and voting agree for $scenario without losing validator history", async ({ ever, validator, allowed }) => {
  const { post, calls } = votingRelay({
    ...RECORDED.details, name: "alder", ever_validator: ever, validator,
    vote: [{ validator: "birch", basis_points: 5000 }, { validator: "cedar", basis_points: 5000 }],
  });
  const { net } = await openHeartwood(setting, post);
  const operations = walletOperations(net, setting, "profile", wallet);
  const info = await net.accounts.get(wallet.address);
  expect(canVote(info)).toBe(allowed);
  if (ever) expect(info.validatorName).toBe(validator?.name ?? "alder");
  expect((await operations.identity()).validator).toBe(ever === true);
  const before = calls.length;
  const options = await operations.votingOptions();
  expect(options.identity.canVote).toBe(allowed);
  expect(options.identity.vote).toEqual(info.vote);
  expect(calls.slice(before).filter(call => call.route === "/account/details")).toHaveLength(1);
});

test("voting rejects a mismatched account or malformed vote and reads fresh data on retry", async () => {
  const details = {
    ...RECORDED.details, ever_validator: true, validator: { name: "alder", status: "resigned_permanent" },
  };
  let response: unknown = { ...details, address: "other-account" };
  const { post } = votingRelay(() => response);
  const { net } = await openHeartwood(setting, post);
  const operations = walletOperations(net, setting, "profile", wallet);
  await expect(operations.votingOptions()).rejects.toMatchObject({ code: "bad-answer", details: { what: "address" } });
  response = { ...details, vote: [{ validator: "birch", basis_points: 10001 }] };
  await expect(operations.votingOptions()).rejects.toMatchObject({ code: "bad-answer", details: { what: "vote[]" } });
  response = details;
  expect((await operations.votingOptions()).identity.canVote).toBe(true);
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
