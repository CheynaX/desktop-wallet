// @vitest-environment jsdom
// The full Activity page (reached from "View activity" after a transaction) lays out its three figures and its
// Sent / Received tabs with the same classes as the Activity tab of a wallet, and the sizes those classes give
// do not depend on container query units: a WebKit that does not read `cqi` drops a declaration that uses it,
// and without a plain size declared first the figures ran together and the tabs lost their spacing.

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { WalletActivity } from "./WalletPages";
import { recordedHistories, recordedNetwork } from "./test/replay";
import { loadWalletData } from "./walletData";

/** The part of Node's `fs` module used here (the project has no Node types). */
interface NodeFs { readFileSync(path: URL, encoding: "utf8"): string }
// Imported by a name held in a variable, which the type checker accepts without type declarations.
const fsModule: string = "node:fs";
const fs: NodeFs = await import(/* @vite-ignore */ fsModule);
/** The src directory, which holds this file. Built from a variable: Vite rewrites a literal one. */
const here: string = "./";
const sheet = (file: string) => fs.readFileSync(new URL(file, new URL(here, import.meta.url)), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function render_(props: { embedded?: boolean }) {
  const { net } = await recordedNetwork();
  const [address] = recordedHistories();
  const data = await loadWalletData(net, [{ id: "me", name: "Watched", address }]);
  const view = render(<WalletActivity net={net} data={data} selectedWalletId="me" onSelectWallet={vi.fn()} {...props} />);
  await screen.findAllByText(/Received|Sent/);
  return view.container;
}

test("the full Activity page has the figures and the tabs the stylesheet lays out", async () => {
  const page = await render_({});
  const root = page.querySelector(".wt-history");
  expect(root).not.toBeNull();
  const stats = root!.querySelector(":scope > dl.wt-stats");
  expect(Array.from(stats!.querySelectorAll(":scope > div"), item => item.querySelector("dt")?.textContent))
    .toEqual(["Available balance", "Transactions on page", "Pending on page"]);
  for (const item of Array.from(stats!.children)) expect(item.querySelectorAll(":scope > dt, :scope > dd")).toHaveLength(2);
  const tabs = root!.querySelector(".wt-history-body.panel > .wt-toolbar > .wt-tabs");
  expect(tabs?.getAttribute("role")).toBe("group");
  expect(Array.from(tabs!.querySelectorAll(":scope > button"), button => button.textContent?.replace(/\d+$/, "").trim()))
    .toEqual(["All activity", "Sent", "Received"]);
  expect(Array.from(tabs!.querySelectorAll("button"), button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
});

test("the Activity tab of a wallet uses the same tabs and leaves the figures to the wallet page", async () => {
  const tab = await render_({ embedded: true });
  expect(tab.querySelector(".wt-stats")).toBeNull();
  expect(tab.querySelectorAll(".wt-toolbar > .wt-tabs > button")).toHaveLength(3);
});

type Rule = { prelude: string[]; declarations: [string, string][] };

/** The style rules of a sheet with the at-rules around each one; only the blocks that hold declarations are kept. */
function rules(text: string): Rule[] {
  const found: Rule[] = [];
  const stack: { prelude: string; body: string }[] = [];
  let word = "";
  for (const character of text) {
    if (character === "{") { stack.push({ prelude: word.trim(), body: "" }); word = ""; }
    else if (character === "}") {
      const closed = stack.pop()!;
      const body = closed.body + word;
      word = "";
      const declarations = body.split(";").map(part => part.trim()).filter(part => /^[-\w]+\s*:/.test(part))
        .map(part => [part.slice(0, part.indexOf(":")).trim(), part.slice(part.indexOf(":") + 1).trim()] as [string, string]);
      if (declarations.length) found.push({ prelude: [...stack.map(open => open.prelude), closed.prelude], declarations });
    } else word += character;
  }
  return found;
}

const usesContainerUnit = (value: string) => /\d\s*cq(?:i|w|h|b|min|max)\b/.test(value);

test.each(["wallet-tables.css", "validator-table.css"])("%s sets a size in a container query unit only where the unit is read", file => {
  const unguarded: string[] = [];
  for (const { prelude, declarations } of rules(sheet(file))) {
    // A block inside @container or a @supports for the unit is read only where the unit is.
    if (prelude.some(text => text.startsWith("@container") || /^@supports\s*\(\s*width\s*:\s*1cqi\s*\)/.test(text))) continue;
    for (const [property, value] of declarations) if (usesContainerUnit(value)) unguarded.push(`${prelude[prelude.length - 1]} { ${property}: ${value} }`);
  }
  expect(unguarded).toEqual([]);
});

// A minifier keeps only the last of two declarations of one property, so a plain size written just before a cqi one
// would be lost from the built sheet: the plain size is the rule's own and the cqi one is a later @supports rule.
test.each(["wallet-tables.css", "validator-table.css"])("%s has a plain size for each size it gives in a container query unit", file => {
  const all = rules(sheet(file));
  const guarded = all.filter(rule => rule.prelude.some(text => /^@supports\s*\(\s*width\s*:\s*1cqi\s*\)/.test(text)));
  expect(guarded.length).toBeGreaterThan(0);
  for (const rule of guarded) {
    const selector = rule.prelude[rule.prelude.length - 1]!;
    for (const [property] of rule.declarations.filter(([, value]) => usesContainerUnit(value))) {
      const base = all.find(other => other !== rule && other.prelude.length === 1 && other.prelude[0] === selector && other.declarations.some(([name, value]) => name === property && !usesContainerUnit(value)));
      expect(base, `${selector} { ${property} }`).toBeDefined();
    }
  }
});

test("the stylesheet reader keeps the at-rules around each rule", () => {
  const found = rules(".a { width: clamp(1px, 2cqi, 3px); } @supports (width: 1cqi) { .c { --x: 3cqi; } }");
  expect(found.map(rule => rule.prelude)).toEqual([[".a"], ["@supports (width: 1cqi)", ".c"]]);
  expect(found.map(rule => rule.declarations.some(([, value]) => usesContainerUnit(value)))).toEqual([true, true]);
});
