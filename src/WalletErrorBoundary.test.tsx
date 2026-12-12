// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { WalletErrorBoundary } from "./WalletErrorBoundary";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test("an unexpected render error shows recovery without reading or writing local data", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const read = vi.spyOn(Storage.prototype, "getItem");
  const write = vi.spyOn(Storage.prototype, "setItem");
  const remove = vi.spyOn(Storage.prototype, "removeItem");
  function BrokenScreen(): never { throw new Error("Render failed"); }

  render(<WalletErrorBoundary><BrokenScreen /></WalletErrorBoundary>, { onCaughtError: () => {} });
  expect(screen.getByRole("alert").textContent).toContain("Your local wallet files have been left untouched.");
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});
