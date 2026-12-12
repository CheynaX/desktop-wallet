import { createContext, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { ArrowLeft, Lock } from "lucide-react";

// A nested flow gets the first Back, through its own Cancel or Close action.
// An absent exit blocks Back while the flow is busy. The callback is never
// added to page history and is released when the flow closes.
export type FlowReturn = { exit?: () => void };
export const ReportFlowReturn = createContext<((target: FlowReturn | null) => void) | null>(null);

export function useFlowReturn(exit?: () => void, active = true) {
  const report = useContext(ReportFlowReturn);
  const latest = useRef(exit);
  useLayoutEffect(() => { latest.current = exit; });
  const canExit = !!exit;
  useLayoutEffect(() => {
    if (!active || !report) return;
    report({ exit: canExit ? () => latest.current?.() : undefined });
    return () => report(null);
  }, [active, report, canExit]);
}

export function BackButton({ onBack }: { onBack?: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "ArrowLeft" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      // Keep the webview on this document even at the start of the stack.
      event.preventDefault();
      const target = button.current;
      if (target && !event.repeat && !event.isComposing && !target.closest("[inert]")) target.click();
    };
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, []);
  return <button ref={button} type="button" className="header-control" aria-label="Back to previous page"
    aria-keyshortcuts="Alt+ArrowLeft" title="Back (Alt+Left)" disabled={!onBack} onClick={onBack}>
    <ArrowLeft size={17} aria-hidden="true" /><span>Back</span>
  </button>;
}

export function LockNowButton({ onLock }: { onLock: () => void }) {
  return <button type="button" className="header-control" aria-label="Lock now" title="Lock now" onClick={onLock}>
    <Lock size={16} aria-hidden="true" /><span>Lock now</span>
  </button>;
}
