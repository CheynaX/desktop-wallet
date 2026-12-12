import { useEffect, useEffectEvent, useId, type ReactNode } from "react";
import { subscribeLocks } from "./keys";
import { exactAmount } from "./shared/wallet-ops/pqOperations";
import "./transfer-pages.css";

// A manual amount has no quote. Editing the memo or recipient clears the old
// amount immediately, then refreshes the quote once typing pauses.
export type MaxQuote = null | "refresh" | { fee: string; height?: bigint; balance?: bigint };
export type FillMax = (refresh?: AbortSignal) => void;

export function MaxAmount({ children, quote, ticker, disabled, unlocked, privateMode, asset, onMax, recipient, memo, height, balance }: {
  children: ReactNode; quote: MaxQuote; ticker: string; disabled: boolean; unlocked: boolean;
  privateMode: boolean; asset?: boolean; onMax: FillMax;
  recipient: string; memo: string; height?: bigint; balance?: bigint;
}) {
  const id = useId();
  // The builder reads the next block's fee. Refresh on each new tip or
  // balance, and discard late replies if the user edits the form or locks.
  const refresh = useEffectEvent((signal: AbortSignal) => onMax(signal));
  useEffect(() => {
    if (!quote || disabled || !unlocked) return;
    if (quote !== "refresh" && quote.height === height && quote.balance === balance) return;
    const request = new AbortController();
    const unsubscribe = subscribeLocks(() => request.abort());
    const timer = setTimeout(() => { if (!request.signal.aborted) refresh(request.signal); }, 400);
    return () => { clearTimeout(timer); request.abort(); unsubscribe(); };
  }, [quote, disabled, unlocked, recipient, memo, height, balance]);

  const fee = quote && quote !== "refresh" ? `${exactAmount(BigInt(quote.fee), 18)} ${ticker}` : "";
  return <>
    <div className="send-max">
      {children}
      <button type="button" className="button button-secondary" aria-describedby={quote || privateMode ? id : undefined}
        disabled={disabled} onClick={() => onMax()}>Max</button>
    </div>
    {quote === "refresh"
      ? <small id={id} role="status">{disabled ? "Check the recipient and memo to update Max." : unlocked ? "Updating Max…" : "Choose Max again to continue."}</small>
      : quote ? <small id={id} role="status">
        {asset ? `Full asset balance. The ${fee} fee comes from your ${ticker} balance.` : `Available balance minus the ${fee} network fee.`} Both are checked again on review.
      </small> : privateMode && <small id={id}>Max will show the amount, even with balances hidden.</small>}
  </>;
}

export function MultipleMax() {
  const id = useId();
  return <div className="send-max">
    <small id={id} className="flow-note">Max is available for one recipient. Enter each amount separately.</small>
    <button type="button" className="button button-secondary" aria-describedby={id} disabled>Max</button>
  </div>;
}
