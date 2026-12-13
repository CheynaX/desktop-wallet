// @vitest-environment jsdom
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CreateWalletFlow } from "./CreateWallet";

const bridge = vi.hoisted(() => ({ check: vi.fn(), seal: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(),
  isTauri: () => true,
  invoke: (command: string, args: { text: number[] }) => {
    if (command === "plugin:iceroot|phrase_check") return bridge.check(new TextDecoder().decode(Uint8Array.from(args.text)));
    throw new Error("Unexpected native call");
  }
}));
vi.mock("./profileVault", async original => ({
  ...await original<typeof import("./profileVault")>(),
  sealTypedWithVault: bridge.seal
}));

// Public zero-entropy fixtures, also checked with the real plugin in native_flow.rs.
const vector = (count = 24) => [...Array(count - 1).fill("abandon"), count === 18 ? "agent" : count === 21 ? "admit" : "art"];
const word = (index: number, count = 24) => screen.getByLabelText<HTMLInputElement>(`Word ${index} of ${count}`);
const change = (index: number, value: string) => fireEvent.change(word(index), { target: { value } });
const paste = (field: HTMLInputElement, text: string) => fireEvent.paste(field, {
  clipboardData: { getData: (type: string) => type === "text/plain" ? text : "" }
});
const next = () => screen.getByRole<HTMLButtonElement>("button", { name: "Continue" });
const values = () => [...document.querySelectorAll<HTMLInputElement>(".word-fields input")].map(field => field.value);
const importFlow = () => render(<StrictMode><CreateWalletFlow theme="light" profileId="test" mode="import" onFinish={vi.fn()} onExit={vi.fn()} /></StrictMode>);

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  bridge.check.mockReset().mockImplementation(async (text: string) => {
    const count = text.split(" ").length;
    return JSON.stringify({ ok: text === vector(count).join(" "), words: count, reason: "checksum" });
  });
});
afterEach(() => {
  cleanup();
  expect(bridge.seal).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([18, 21, 24])("pasting %i words in the middle sets the size and checks the normalized phrase once", async count => {
  importFlow();
  expect(values()).toHaveLength(24);
  expect(paste(word(13), " \t" + vector(count).join(" \n\t ").toUpperCase() + "   ")).toBe(false);
  await waitFor(() => expect(next().disabled).toBe(false));
  expect(values()).toEqual(vector(count));
  expect(word(count, count).value).toBe(vector(count).at(-1));
  expect(screen.getByLabelText<HTMLSelectElement>("Phrase length").value).toBe(String(count));
  expect(bridge.check).toHaveBeenCalledExactlyOnceWith(vector(count).join(" "));
});

test("marks every unknown word, edits one in place and checks the checksum only after the last correction", async () => {
  importFlow();
  const words = vector();
  words[6] = "abamdon";
  words[17] = "zzz";
  paste(word(24), words.join(" "));
  expect(word(7).getAttribute("aria-invalid")).toBe("true");
  expect(word(18).getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText(/Words 7, 18 are not on the English word list/)).toBeTruthy();
  change(7, "ABANDON");
  words[6] = "abandon";
  expect(values()).toEqual(words);
  expect(bridge.check).not.toHaveBeenCalled();
  expect(next().disabled).toBe(true);
  paste(word(18), "ABANDON");
  await waitFor(() => expect(next().disabled).toBe(false));
  expect(values()).toEqual(vector());
  change(7, "ability");
  expect(next().disabled).toBe(true);
  await screen.findByText(/checksum failed/);
  expect(document.querySelector(".word-fields [aria-invalid=true]")).toBeNull();
  change(7, "abandon");
  await waitFor(() => expect(next().disabled).toBe(false));
  expect(values()).toEqual(vector());
});

test("unsupported counts never truncate a paste, reuse a valid result or submit a partial phrase", async () => {
  importFlow();
  paste(word(1), vector().join(" "));
  await waitFor(() => expect(next().disabled).toBe(false));
  for (const count of [12, 15, 17, 23, 25]) {
    paste(word(2), vector(count).join(" "));
    expect(screen.getByText(new RegExp(`Pasted ${count} words`))).toBeTruthy();
    expect(next().disabled).toBe(true);
    expect(values()).toEqual(vector());
  }
  expect(bridge.check).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("Phrase length"), { target: { value: "18" } });
  await screen.findByText(/checksum failed/);
  fireEvent.change(screen.getByLabelText("Phrase length"), { target: { value: "24" } });
  expect(values().slice(-6)).toEqual(Array(6).fill(""));
  expect(next().disabled).toBe(true);
});

test("a delayed check cannot approve a later edit, and check failures never echo input", async () => {
  let finish!: (result: string) => void;
  bridge.check.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  importFlow();
  paste(word(8), vector().join(" "));
  change(11, "zoo");
  await screen.findByText(/checksum failed/);
  await act(async () => finish(JSON.stringify({ ok: true, words: 24 })));
  expect(next().disabled).toBe(true);
  bridge.check.mockRejectedValueOnce(new Error("secret details"));
  change(11, "abandon");
  await screen.findByText(/Could not check/);
  expect(document.body.textContent).not.toContain("secret details");
  expect(next().disabled).toBe(true);
});

test("local suggestions, masking and the privacy flags protect individual fields", () => {
  const clipboard = { readText: vi.fn(), writeText: vi.fn() };
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  try {
    importFlow();
    const field = word(1);
    expect(field.type).toBe("text");
    for (const [attribute, value] of Object.entries({ autocomplete: "off", autocorrect: "off", autocapitalize: "none", spellcheck: "false", writingsuggestions: "false" })) {
      expect(field.getAttribute(attribute)).toBe(value);
    }
    act(() => field.focus());
    change(1, "aban");
    expect(screen.getByRole("option", { name: "abandon" })).toBeTruthy();
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.value).toBe("abandon");
    expect(document.activeElement).toBe(word(2));
    fireEvent.keyDown(word(2), { key: "Backspace" });
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: " " });
    fireEvent.keyDown(word(2), { key: "Tab" });
    expect(document.activeElement).toBe(word(3));
    change(3, "aban");
    fireEvent.click(screen.getByRole("button", { name: "Hide words" }));
    expect(word(3).type).toBe("password");
    expect(screen.queryByRole("listbox")).toBeNull();
    for (const event of ["copy", "cut", "dragstart"]) expect(fireEvent(field, new Event(event, { bubbles: true, cancelable: true }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Show words" }));
    expect(word(3).value).toBe("aban");
    expect(clipboard.readText).not.toHaveBeenCalled();
    expect(clipboard.writeText).not.toHaveBeenCalled();
  } finally { Reflect.deleteProperty(navigator, "clipboard"); }
});

test("leaving clears the DOM immediately, editing within the flow keeps the mask, cancelling resets the draft", async () => {
  const view = importFlow();
  const original = word(1);
  paste(original, vector().join(" "));
  await waitFor(() => expect(next().disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Hide words" }));
  fireEvent.click(next());
  expect(original.value).toBe("");
  expect(original.getAttribute("value")).toBeNull();
  expect(values()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(values()).toEqual(vector());
  expect(word(1).type).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(values()).toEqual(Array(24).fill(""));
  change(1, "art");
  const detached = word(1);
  view.unmount();
  expect(detached.value).toBe("");
});
