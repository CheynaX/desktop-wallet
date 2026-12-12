// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { AccountOperations } from "./walletOperations";
import { AssetPage } from "./AssetPage";
import { FUNDED_ADDRESS } from "./test/heartwoodReplay";
import { testOperationScreen } from "./test/operationScreen";

afterEach(cleanup);

const asset = { id: "a".repeat(64), symbol: "GOLD", decimals: 2, balance: 1205n };

test("the asset page displays the exact balance and reviews a multi-recipient transfer", async () => {
  const outputs = [{ address: FUNDED_ADDRESS, amount: "5" }, { address: "other recipient", amount: "110" }];
  const { props, command } = testOperationScreen({ kind: "transfer", operation: { asset: asset.id, outputs } });
  props.operations.assetBalances.mockResolvedValue([asset]);
  render(<AssetPage {...props} canSign privateMode={false}><p>ROOT balance panel</p></AssetPage>);
  expect(await screen.findByText("12.05")).toBeTruthy();
  expect(screen.getByText("ROOT balance panel")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Send GOLD" }));
  expect(screen.getByText("Fee is paid in ROOT.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add recipient" }));
  fireEvent.change(screen.getByLabelText("Recipient 1 address"), { target: { value: FUNDED_ADDRESS } });
  fireEvent.change(screen.getByLabelText("Amount in GOLD for recipient 1"), { target: { value: "0.05" } });
  fireEvent.change(screen.getByLabelText("Recipient 2 address"), { target: { value: "other recipient" } });
  fireEvent.change(screen.getByLabelText("Amount in GOLD for recipient 2"), { target: { value: "1.1" } });
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  await screen.findByRole("button", { name: "Sign and send" });
  const review = within(screen.getByLabelText("What you sign"));
  expect(review.getByText(asset.id)).toBeTruthy();
  expect(review.getByText("0.05 GOLD · 5 base units")).toBeTruthy();
  expect(review.getByText("1.1 GOLD · 110 base units")).toBeTruthy();
  expect(review.getByText("Fee").nextElementSibling?.textContent).toBe("0.000000000000001 ROOT");
  expect(review.getByText("Total ROOT leaving the account").nextElementSibling?.textContent).toBe("0.000000000000001 ROOT");
  expect(command).toHaveBeenCalledWith("id_draft_asset_transfer", { link: 3, key: 2, asset: asset.id, outputs: JSON.stringify(outputs), memo: null });
  fireEvent.click(screen.getByRole("button", { name: "Sign and send" }));
  expect(await screen.findByText("1.15 GOLD sent. Network fee: 0.000000000000001 ROOT.")).toBeTruthy();
});

test.each(["SILVER", "GOLD"])("each operation identifies its asset when the other asset is %s", async symbol => {
  const { props } = testOperationScreen({});
  const other = { ...asset, id: "b".repeat(64), symbol };
  props.operations.assetBalances.mockResolvedValue([asset, other]);
  render(<AssetPage {...props} account={props.operations as unknown as AccountOperations} canSign privateMode={false}>ROOT balance panel</AssetPage>);
  await screen.findByText(other.id);
  for (const item of [asset, other]) {
    for (const name of [`Send ${item.symbol}`, `Burn ${item.symbol}`, `Take ${item.symbol} out of this network`]) {
      expect(screen.getByRole("button", { name, description: item.id })).toBeTruthy();
    }
  }
});

test("a tracked wallet can read concealed balances but cannot send", async () => {
  const { props } = testOperationScreen({});
  props.operations.assetBalances.mockResolvedValue([asset]);
  render(<AssetPage {...props} canSign={false} privateMode>ROOT balance panel</AssetPage>);
  expect(await screen.findByText("••••")).toBeTruthy();
  expect(screen.queryByText("12.05")).toBeNull();
  expect(screen.queryByRole("button", { name: "Send GOLD" })).toBeNull();
});

test("a failed asset read can be retried", async () => {
  const { props } = testOperationScreen({});
  props.operations.assetBalances.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce([]);
  render(<AssetPage {...props} canSign privateMode={false}>ROOT balance panel</AssetPage>);
  expect(await screen.findByRole("alert")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("This wallet has no asset balances.")).toBeTruthy();
});

async function assetSend(privateMode = false) {
  const details = {
    kind: "transfer", operation: { asset: asset.id, outputs: [{ address: FUNDED_ADDRESS, amount: "1205" }] },
    memo: "", fee: "1000", feeFloor: "1000",
  };
  const screenData = testOperationScreen(details);
  const { props } = screenData;
  props.operations.assetBalances.mockResolvedValue([{ ...asset, id: "b".repeat(64), balance: 23n }, asset]);
  const view = render(<AssetPage {...props} canSign privateMode={privateMode}>Wallet</AssetPage>);
  fireEvent.click(await screen.findByRole("button", { name: "Send GOLD", description: asset.id }));
  expect(button("Max").disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Recipient address"), { target: { value: FUNDED_ADDRESS } });
  return { ...screenData, details, operations: props.operations, view };
}

const amount = () => screen.getByLabelText<HTMLInputElement>("Amount in GOLD").value;
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

test("Max for an asset fills all units by id, quotes the ROOT fee separately and rebuilds on memo edits and review", async () => {
  const { command, details, operations } = await assetSend(true);
  expect(button("Max").getAttribute("aria-describedby")).toBe(screen.getByText(/Max will show the amount/).id);
  expect(document.body.textContent).not.toContain("12.05");
  fireEvent.click(button("Max"));
  await screen.findByText(/The 0\.000000000000001 ROOT fee comes from your ROOT balance/);
  expect(amount()).toBe("12.05");
  expect(operations.balance).toHaveBeenCalledTimes(1);
  expect(command).toHaveBeenCalledWith("id_draft_asset_transfer", { link: 3, key: 2, asset: asset.id, outputs: JSON.stringify(details.operation.outputs), memo: null });
  expect(command).toHaveBeenCalledWith("id_draft_release", { draft: 7 });
  details.fee = details.feeFloor = "1500";
  details.memo = "three";
  fireEvent.change(screen.getByLabelText(/Memo/), { target: { value: "three" } });
  expect(amount()).toBe("");
  expect(button("Review transaction").disabled).toBe(true);
  await screen.findByText(/The 0\.0000000000000015 ROOT fee/);
  expect(amount()).toBe("12.05");
  details.fee = details.feeFloor = "2000";
  fireEvent.click(button("Review transaction"));
  await screen.findByText(/balance or fee changed/);
  expect(screen.queryByLabelText("What you sign")).toBeNull();
  expect(amount()).toBe("12.05");
  expect(screen.getByText(/The 0\.000000000000002 ROOT fee/)).toBeTruthy();
  operations.assetBalances.mockResolvedValue([{ ...asset, balance: 1206n }]);
  details.operation.outputs[0].amount = "1206";
  fireEvent.click(button("Review transaction"));
  await waitFor(() => expect(amount()).toBe("12.06"));
  expect(screen.queryByLabelText("What you sign")).toBeNull();
  expect(command.mock.calls.filter(([name]) => name === "id_draft_release")).toHaveLength(4);
  fireEvent.click(button("Review transaction"));
  const facts = within(await screen.findByLabelText("What you sign"));
  expect(facts.getByText("12.06 GOLD · 1206 base units")).toBeTruthy();
  expect(facts.getByText("three")).toBeTruthy();
  expect(facts.getByText("Fee").nextElementSibling?.textContent).toBe("0.000000000000002 ROOT");
  expect(operations.balance).toHaveBeenCalledTimes(5);
  expect(command.mock.calls.some(([name]) => name === "id_draft_sign")).toBe(false);
  fireEvent.click(button("Sign and send"));
  expect(await screen.findByText("12.06 GOLD sent. Network fee: 0.000000000000002 ROOT.")).toBeTruthy();
});

test("asset Max rejects a missing asset or ROOT at or below the fee and discards the draft", async () => {
  const { operations, command } = await assetSend();
  operations.balance.mockResolvedValueOnce(999n).mockResolvedValueOnce(1001n).mockResolvedValueOnce(1000n);
  fireEvent.click(button("Max"));
  await screen.findByText(/need more ROOT than the network fee/);
  expect(amount()).toBe("");
  fireEvent.click(button("Max"));
  await waitFor(() => expect(amount()).toBe("12.05"));
  fireEvent.click(button("Review transaction"));
  await screen.findByText(/need more ROOT than the network fee/);
  expect(screen.queryByLabelText("What you sign")).toBeNull();
  expect(amount()).toBe("");
  expect(button("Review transaction").disabled).toBe(true);
  operations.assetBalances.mockResolvedValue([]);
  fireEvent.click(button("Max"));
  await screen.findByText(/no available balance of this asset/);
  expect(command.mock.calls.filter(([name]) => name === "id_draft_release")).toHaveLength(3);
  expect(command.mock.calls.some(([name]) => name === "id_draft_sign")).toBe(false);
});

test("adding an asset recipient clears Max and disables it, while manual amounts survive", async () => {
  await assetSend();
  fireEvent.click(button("Max"));
  await waitFor(() => expect(amount()).toBe("12.05"));
  fireEvent.click(button("Add recipient"));
  expect(button("Max").disabled).toBe(true);
  expect(screen.getByLabelText<HTMLInputElement>("Amount in GOLD for recipient 1").value).toBe("");
  fireEvent.click(button("Remove recipient 2"));
  expect(button("Max").disabled).toBe(false);
  await waitFor(() => expect(amount()).toBe("12.05"));
  fireEvent.change(screen.getByLabelText("Amount in GOLD"), { target: { value: "2" } });
  fireEvent.click(button("Add recipient"));
  expect(screen.getByLabelText<HTMLInputElement>("Amount in GOLD for recipient 1").value).toBe("2");
});

test("an asset quote cannot expose signing controls or fill a late result after lock", async () => {
  const { operations, lockAll, command } = await assetSend();
  let resolve!: (balance: bigint) => void;
  operations.balance.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  fireEvent.click(button("Max"));
  await waitFor(() => expect(operations.balance).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: "Sign and send" })).toBeNull();
  await act(async () => { lockAll(); resolve(1001n); });
  expect(amount()).toBe("");
  expect(command.mock.calls.some(([name]) => name === "id_draft_sign")).toBe(false);
});

test("an asset quote follows block fees and balances while late updates cannot replace a manual amount", async () => {
  const { operations, command, props, details, view } = await assetSend();
  fireEvent.click(button("Max"));
  await waitFor(() => expect(amount()).toBe("12.05"));
  operations.assetBalances.mockResolvedValue([{ ...asset, balance: 1266n }]);
  details.operation.outputs[0].amount = "1266";
  details.fee = details.feeFloor = "2000";
  view.rerender(<AssetPage {...props} canSign privateMode={false} height={4n}>Wallet</AssetPage>);
  await waitFor(() => expect(amount()).toBe("12.66"));
  expect(screen.getByText(/The 0\.000000000000002 ROOT fee/)).toBeTruthy();
  let resolve!: (balance: bigint) => void;
  operations.balance.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  view.rerender(<AssetPage {...props} canSign privateMode={false} height={5n}>Wallet</AssetPage>);
  await waitFor(() => expect(operations.balance).toHaveBeenCalledTimes(3));
  fireEvent.change(screen.getByLabelText("Amount in GOLD"), { target: { value: "2" } });
  await act(async () => { resolve(1n); });
  expect(amount()).toBe("2");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(command.mock.calls.some(([name]) => name === "id_draft_sign")).toBe(false);
});
