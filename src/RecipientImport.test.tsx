// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RecipientImport } from "./RecipientImport";
import { lockAll } from "./keys";
import type { TransferEntry } from "./pqSend";

afterEach(cleanup);

function setup(rows: TransferEntry[] = [], resolve: (name: string) => Promise<string | null> = async () => "sample-two") {
  const add = vi.fn();
  const check = (text: string) => text.startsWith("sample-") ? null : "Wrong network.";
  render(<RecipientImport rows={rows} limit={3} decimals={2} check={check} resolve={resolve} onAdd={add} />);
  const trigger = screen.getByRole("button", { name: "Import recipients" });
  fireEvent.click(trigger);
  const paste = (value: string) => fireEvent.change(screen.getByLabelText("Paste recipients"), { target: { value } });
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Add recipients" }));
  return { add, trigger, paste, submit };
}

test("the dialog explains both formats on opening without prefilling any amounts", () => {
  setup();
  expect(screen.getByRole("heading", { name: "Example formats" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 4, name: "With amounts" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 4, name: "Addresses only" })).toBeTruthy();
  const area = screen.getByLabelText<HTMLTextAreaElement>("Paste recipients");
  const guide = document.getElementById(area.getAttribute("aria-describedby")!)!;
  expect(guide.textContent).toContain("wallet address 1, amount 1");
  expect(guide.textContent).toContain("wallet address 2, amount 2");
  expect(guide.textContent).toContain("Same amount for everyone");
  expect(area.value).toBe("");
  expect(screen.queryByLabelText("Amount per recipient")).toBeNull();
});

test("invalid rows leave the entire form untouched and a correction adds just the new recipients", async () => {
  const manual = { recipient: "sample-one", amount: "4" };
  const { add, trigger, paste, submit } = setup([manual]);
  paste("address,amount\nsample-one,3\nforeign-two,1");
  submit();
  expect((await screen.findByRole("alert")).textContent).toContain("Line 2: Duplicate recipient.");
  expect(screen.getByRole("alert").textContent).toContain("Line 3: Wrong network.");
  expect(add).not.toHaveBeenCalled();
  paste("sample-two,1\nsample-three,2\nsample-four,4");
  submit();
  expect(screen.getByRole("alert").textContent).toContain("Line 3: Too many recipients.");
  expect(add).not.toHaveBeenCalled();
  paste("orchard,1\nsample-three,2");
  submit();
  await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
  expect(add).toHaveBeenCalledWith([{ recipient: "orchard", amount: "1" }, { recipient: "sample-three", amount: "2" }]);
  expect(manual).toEqual({ recipient: "sample-one", amount: "4" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

test("registered names are compared by destination and checked once per distinct name", async () => {
  const resolve = vi.fn(async () => "sample-two");
  const { add, paste, submit } = setup([], resolve);
  paste("Orchard\nORCHARD\nmarket");
  fireEvent.click(screen.getByLabelText("Same amount for everyone"));
  fireEvent.change(screen.getByLabelText("Amount per recipient"), { target: { value: "2" } });
  submit();
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Line 2: Duplicate recipient.");
  expect(alert.textContent).toContain("Line 3: Duplicate recipient.");
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(add).not.toHaveBeenCalled();
});

test("a lookup failure or missing name can be retried without losing the paste", async () => {
  const resolve = vi.fn(async (): Promise<string | null> => "sample-two").mockRejectedValueOnce(new Error()).mockResolvedValueOnce(null);
  const { add, paste, submit } = setup([], resolve);
  paste("sample-one,1\norchard,2");
  submit();
  expect((await screen.findByRole("alert")).textContent).toContain("Line 2: Could not check orchard.");
  submit();
  expect((await screen.findByRole("alert")).textContent).toContain("Line 2: No registered name found for orchard.");
  expect(add).not.toHaveBeenCalled();
  submit();
  await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
});

test("file selection rejects invalid type, size and encoding, then accepts a corrected file", async () => {
  const { add, submit } = setup();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.accept).toBe(".csv,.txt");
  const pick = (name: string, content: Uint8Array) => {
    const file = { name, size: content.byteLength, arrayBuffer: async () => content.buffer };
    fireEvent.change(input, { target: { files: [file] } });
  };
  pick("sample.xls", new Uint8Array());
  expect(screen.getByRole("alert").textContent).toContain("CSV or TXT");
  pick("sample.txt", new Uint8Array(128 * 1024 + 1));
  expect(screen.getByRole("alert").textContent).toContain("128 KB");
  pick("sample.csv", new Uint8Array([255]));
  expect((await screen.findByRole("alert")).textContent).toContain("UTF-8");
  expect(add).not.toHaveBeenCalled();
  pick("sample.csv", new TextEncoder().encode("sample-one,1\nsample-two,2"));
  await screen.findByDisplayValue(/sample-one,1/);
  submit();
  await waitFor(() => expect(add).toHaveBeenCalledWith([{ recipient: "sample-one", amount: "1" }, { recipient: "sample-two", amount: "2" }]));
});

test.each(["lock", "cancel"])("%s ignores pending results and discards the import", async mode => {
  let finish!: (address: string) => void;
  const pending = new Promise<string>(done => { finish = done; });
  const { add, paste, submit } = setup([], () => pending);
  paste("orchard,2");
  submit();
  if (mode === "lock") act(() => lockAll());
  else fireEvent.keyDown(document, { key: "Escape" });
  await act(async () => { finish("sample-one"); await pending; });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(add).not.toHaveBeenCalled();
});
