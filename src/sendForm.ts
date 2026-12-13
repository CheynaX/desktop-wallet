// What the Send page keeps of a half-filled form while the page itself goes away and comes back: a
// connection check that closes the page's gate for a moment, for example. Only non-secret details
// (the payments, name comparisons, memo and Max choice), never a password, key or preview. It lives in
// memory, for one wallet of one profile at a time, and is dropped when the holder leaves the Send
// page, when a transfer was sent, and when the page's flow is closed (`clearSendForm`).

import type { MaxQuote } from "./MaxAmount";

export type SendFormEntry = { readonly id: string; readonly recipient: string; readonly amount: string };
export type SendForm = {
  readonly mode: "single" | "multiple";
  readonly single: SendFormEntry;
  readonly rows: readonly SendFormEntry[];
  readonly memo: string;
  readonly max: MaxQuote;
  /** Comparison only. A restored form must resolve each name again before drafting. */
  readonly nameHistory: Map<string, string>;
};

let saved: { readonly key: string; readonly form: SendForm } | null = null;

/** The form kept for this profile and wallet, or null. */
export function savedSendForm(profileId: string, walletId: string): SendForm | null {
  return saved !== null && saved.key === `${profileId}/${walletId}` ? saved.form : null;
}

/** Keeps the form for this profile and wallet in place of any other. */
export function saveSendForm(profileId: string, walletId: string, form: SendForm): void {
  saved = { key: `${profileId}/${walletId}`, form };
}

/** Drops whatever form is kept. */
export function clearSendForm(): void {
  saved = null;
}
