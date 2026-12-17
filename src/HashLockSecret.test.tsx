// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LocksPage } from "./LocksPage";
import { FUNDED_ADDRESS } from "./test/heartwoodReplay";
import { testOperationScreen } from "./test/operationScreen";
import type { AccountOperations } from "./walletOperations";
import type { DataProps } from "./requestKit";

// The page makes a secret through the plugin command of pqKeys; the test answers it itself.
const commands = vi.hoisted(() => ({ handler: (_name: string, _args: Record<string, unknown>): Promise<unknown> => Promise.reject(new Error("no handler")) }));
vi.mock("./pqKeys", async importOriginal => ({ ...(await importOriginal<typeof import("./pqKeys")>()), pqCommand: (name: string, args: Record<string, unknown> = {}) => commands.handler(name, args) }));

const ROOT_BALANCE = 5_000_000_000_000_000_000n;
const SECRETS = ["a", "b", "c"].map(letter => letter.repeat(64));
const hashOf = (secret: string) => secret.replace(/[a-f]/g, letter => String(letter.charCodeAt(0) - 96));

/** A deferred answer: the test decides when, and in which order, the commands of the plugin come back. */
function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>(resolve => { settle = resolve; });
  return { promise, settle };
}

let writeText: ReturnType<typeof vi.fn>;
let made = 0;
beforeEach(() => {
  made = 0;
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  commands.handler = async (name, args) => {
    if (name === "id_htlc_secret_new") return SECRETS[made++]!;
    if (name === "id_htlc_hash_lock") return hashOf(String(args["secret"]));
    throw new Error(name);
  };
});
afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, "clipboard"); });

function openLockWithHash() {
  const screenOps = testOperationScreen({});
  const reader = {
    networkName: "devnet", target: { relay: "relay", indexer: "indexer" }, configuration: async () => undefined,
    status: async () => ({ height: 40, hash: "b".repeat(64), timestampMs: 1_700_000_000_000, synced: true, chainId: 27668, genesisHash: "a".repeat(64), finalizedHeight: 40 }),
    account: async () => ({ balance: ROOT_BALANCE }), assetBalances: async () => [],
    post: async (_base: string, route: string) => {
      if (route === "/network/configuration") return { epoch_unix: 1_700_000_000, seedbed: { assets: true, time_locks: true, htlc: true, swaps: true }, milestone: { blockTime: 8 } };
      if (route === "/account/locks") return { locks: [] };
      throw new Error(route);
    },
  };
  const wallet = { id: "w1", name: "Devnet wallet", kind: "phrase", address: FUNDED_ADDRESS, createdAt: "" };
  const operations = {
    ...screenOps.props.operations,
    platform: { command: async <T,>(name: string, args: Record<string, unknown>) => await screenOps.command(name, args) as T, lockSettled: vi.fn() },
    read: async <T,>(query: (reader: never) => Promise<T>) => query(reader as never),
    wallet: () => wallet, addressCheck: (text: string) => text.startsWith("tice1") ? null : "That address is not valid.",
    peers: () => [{ wallet, open: true }], unlockPeer: vi.fn(), dropSigner: vi.fn(async () => undefined), makeSigner: vi.fn(), signingKey: vi.fn(async () => 2),
    pin: () => null, profileId: "profile", hrp: () => "tice",
  } as unknown as AccountOperations;
  const props: DataProps = { operations, walletName: "Devnet wallet", onExit: vi.fn(), onActivity: vi.fn(), onChanged: vi.fn(), height: 40n };
  render(<LocksPage {...props} />);
  return screen.findByRole("button", { name: "Lock with a hash", description: /secret/ }).then(button => { fireEvent.click(button); });
}

async function fillTheForm() {
  fireEvent.change(await screen.findByLabelText("Recipient address"), { target: { value: "tice1recipient0000" } });
  fireEvent.change(screen.getByLabelText("Amount in ROOT"), { target: { value: "1" } });
  fireEvent.change(screen.getByLabelText("Expiry block"), { target: { value: "5000" } });
}

const review = () => screen.getByRole("button", { name: "Review transaction" }) as HTMLButtonElement;
const confirmBox = () => screen.getByRole("checkbox", { name: "I have saved the secret" }) as HTMLInputElement;
const shownSecret = () => screen.getByLabelText("The secret").textContent;
const shownHash = () => screen.getByText(/^Hash lock/).querySelector("code")!.textContent;

async function makeSecret() { fireEvent.click(screen.getByRole("button", { name: "Make a secret" })); await screen.findByLabelText("The secret"); }
async function copyAndConfirm() {
  fireEvent.click(screen.getByRole("button", { name: "Copy the secret" }));
  await screen.findByText("Secret copied.");
  fireEvent.click(confirmBox());
}

test("a secret that is copied and confirmed lets the lock be reviewed", async () => {
  await openLockWithHash(); await fillTheForm(); await makeSecret();
  expect(review().disabled).toBe(true);
  await copyAndConfirm();
  expect(writeText).toHaveBeenCalledWith(SECRETS[0]);
  expect(review().disabled).toBe(false);
});

test("a new secret after a confirmed one starts again: not copied, not confirmed, not ready to review", async () => {
  await openLockWithHash(); await fillTheForm(); await makeSecret(); await copyAndConfirm();
  expect(review().disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "New secret" }));
  // Nothing of the old secret is left on the page, and a lock cannot be reviewed without a secret.
  expect(screen.queryByText("Secret copied.")).toBeNull();
  expect(screen.queryByLabelText("The secret")).toBeNull();
  expect(review().disabled).toBe(true);
  await makeSecret();
  expect(shownSecret()).toBe(SECRETS[1]);
  expect(screen.queryByText("Secret copied.")).toBeNull();
  expect(confirmBox().checked).toBe(false);
  expect(review().disabled).toBe(true);
  // The old secret is still what the clipboard holds: confirming the new one needs its own copy.
  expect(writeText).toHaveBeenCalledTimes(1);
  await copyAndConfirm();
  expect(writeText).toHaveBeenLastCalledWith(SECRETS[1]);
  expect(review().disabled).toBe(false);
});

test("switching between a new secret and a pasted hash resets what was copied and confirmed", async () => {
  await openLockWithHash(); await fillTheForm(); await makeSecret(); await copyAndConfirm();
  fireEvent.click(screen.getByRole("button", { name: "I have a hash" }));
  fireEvent.change(screen.getByLabelText("Hash lock"), { target: { value: "9".repeat(64) } });
  expect(review().disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "New secret" }));
  expect(screen.queryByText("Secret copied.")).toBeNull();
  expect(review().disabled).toBe(true);
  await makeSecret();
  expect(shownSecret()).toBe(SECRETS[1]);
  expect(confirmBox().checked).toBe(false);
  expect(screen.queryByText("Secret copied.")).toBeNull();
  expect(review().disabled).toBe(true);
});

test("a second click on Make a secret before the first answer shows one secret with its own hash", async () => {
  await openLockWithHash(); await fillTheForm();
  const hashes = [later<string>(), later<string>()];
  let asked = 0;
  commands.handler = async (name, args) => {
    if (name === "id_htlc_secret_new") return SECRETS[made++]!;
    if (name === "id_htlc_hash_lock") return hashes[asked++]!.promise.then(() => hashOf(String(args["secret"])));
    throw new Error(name);
  };
  const button = screen.getByRole("button", { name: "Make a secret" });
  fireEvent.click(button); fireEvent.click(button);
  // The answers come back in the other order.
  await waitFor(() => expect(asked).toBeGreaterThan(0));
  if (asked > 1) hashes[1]!.settle(""); hashes[0]!.settle("");
  await screen.findByLabelText("The secret");
  await waitFor(() => expect(shownHash()).toBe(hashOf(shownSecret()!)));
  await copyAndConfirm();
  expect(review().disabled).toBe(false);
  expect(writeText).toHaveBeenCalledWith(shownSecret());
});

test("a secret that was being made when the page changed to a pasted hash does not replace that hash", async () => {
  await openLockWithHash(); await fillTheForm();
  const pending = later<string>();
  commands.handler = async (name, args) => {
    if (name === "id_htlc_secret_new") return SECRETS[made++]!;
    if (name === "id_htlc_hash_lock") return pending.promise.then(() => hashOf(String(args["secret"])));
    throw new Error(name);
  };
  fireEvent.click(screen.getByRole("button", { name: "Make a secret" }));
  await waitFor(() => expect(made).toBe(1));
  fireEvent.click(screen.getByRole("button", { name: "I have a hash" }));
  fireEvent.change(screen.getByLabelText("Hash lock"), { target: { value: "9".repeat(64) } });
  pending.settle("");
  await new Promise(resolve => setTimeout(resolve, 20));
  // The pasted hash stays, and no secret that nobody was shown stands behind a hash on the page.
  expect((screen.getByLabelText("Hash lock") as HTMLInputElement).value).toBe("9".repeat(64));
  fireEvent.click(screen.getByRole("button", { name: "New secret" }));
  expect(screen.queryByLabelText("The secret")).toBeNull();
  expect(review().disabled).toBe(true);
});
