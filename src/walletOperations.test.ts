import { afterEach, expect, test, vi } from "vitest";
import { openHeartwood } from "./heartwoodNetwork";
import { FUNDED_ADDRESS, INDEXER_BASE, RECORDED, RELAY_BASE, replay } from "./test/heartwoodReplay";
import { MISSING_SIGNERS } from "./accountSigner";
import { lockAll } from "./keys";
import { validatorPlatform } from "./test/validatorPlatform";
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

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: native.invoke }));
afterEach(() => { lockAll(); native.invoke.mockReset(); });

const registration = { name: "alder", heldName: null, passphrase: "correct horse battery", again: "correct horse battery" };

async function validatorAccount(state = "key_and_second", missing = false) {
  const made = validatorPlatform({ genesisHash: setting.nethash });
  native.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    const name = command.replace("plugin:iceroot|", "");
    if (name === "vault_unlock_wallet") return { key: 2, address: wallet.address, publicKey: "cd".repeat(8) };
    if (name === "id_account_signer") {
      if (missing) throw { code: "BuildRefused", details: { problem: "missing-signers" } };
      return { key: 42, address: wallet.address, members: [0, 1], state };
    }
    return made.command(name, args);
  });
  const authentication = state === "none" ? { state } : { state, key_id: "a".repeat(64), second_key_id: "b".repeat(64) };
  const { post } = replay({ "/account/details": { ...RECORDED.details, authentication } });
  const { net } = await openHeartwood(setting, post);
  const operations = walletOperations(net, setting, "profile", { ...wallet, kind: "phrase" });
  await operations.unlock(() => true);
  return { ...made, session: operations.validatorSession(() => {}) };
}

test.each(["register", "temporary", "permanent", "revoke"] as const)("validator %s uses the account signer when a second key is set", async kind => {
  const { session, command } = await validatorAccount();
  if (kind === "register") await session.prepareRegistration(registration);
  else await session.prepareResignation(kind);
  expect(command).toHaveBeenCalledWith(kind === "register" ? "id_draft_validator_register_files" : "id_draft_validator_resign", expect.objectContaining({ key: 42 }));
  expect(session.view.stage).toBe("review");
  await session.close();
});

test("validator registration uses the original key when none is on record", async () => {
  const { session, command } = await validatorAccount("none");
  await session.prepareRegistration(registration);
  expect(command).toHaveBeenCalledWith("id_draft_validator_register_files", expect.objectContaining({ key: 2 }));
  await session.close();
});

test("missing account keys stop registration before making or saving validator keys", async () => {
  const { session, log } = await validatorAccount("key_and_second", true);
  await session.prepareRegistration(registration);
  expect(session.view.error).toContain(MISSING_SIGNERS);
  expect(log).not.toContain("id_validator_keys_new");
  expect(log).not.toContain("id_validator_keys_save");
  expect(log).not.toContain("id_draft_sign");
  await session.close();
});
