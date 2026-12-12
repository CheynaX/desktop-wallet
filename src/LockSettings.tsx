import { useId, useRef, useState } from "react";
import { LOCK_CHOICES, LOCK_PERIODS, parseLockMinutes, type LockPeriod } from "./autoLock";

export function LockSettings({ period, onPeriod, systemLock, onSystemLock }: {
  period: LockPeriod;
  onPeriod: (period: LockPeriod) => void;
  systemLock: boolean;
  onSystemLock: (enabled: boolean) => void;
}) {
  const id = useId();
  const select = useRef<HTMLSelectElement>(null);
  const [pending, setPending] = useState<LockPeriod | null>(null);
  function choose(value: string) {
    const next = parseLockMinutes(value);
    setPending(null);
    if (next === null || next === period) return;
    if (next === "session" || next > 30) setPending(next);
    else onPeriod(next);
  }
  function finish(confirm: boolean) {
    if (confirm && pending !== null) onPeriod(pending);
    setPending(null);
    select.current?.focus();
  }
  return <>
    <div className="setting-row lock-period">
      <label htmlFor={id}><strong>Lock profile after</strong></label>
      <select ref={select} id={id} value={pending ?? period} aria-describedby={pending ? id + "-warning" : id + "-hint"}
        onChange={event => choose(event.target.value)}
        onKeyDown={event => { if (pending && event.key === "Escape") finish(false); }}>
        {LOCK_PERIODS.map(choice => <option key={choice} value={choice}>{LOCK_CHOICES[choice]}</option>)}
      </select>
    </div>
    {pending !== null && <div className="lock-warning">
      <div role="alert"><p id={id + "-warning"}>Anyone with access to this device can send funds while the wallet is unlocked. {pending === "session"
        ? "Turn off the inactivity timer?" : "Lock after " + LOCK_CHOICES[pending] + " without input?"}</p></div>
      <div className="data-actions">
        <button type="button" className="button button-secondary" onClick={() => finish(false)}>Cancel</button>
        <button type="button" className="button button-primary" onClick={() => finish(true)}>Confirm</button>
      </div>
    </div>}
    <p className="settings-copy" id={id + "-hint"}>{period === "session"
      ? "Inactivity won’t lock your profile. Use Lock now or quit the app to end the session."
      : "After this long without a click or key press, your profile and wallet keys lock. Wallet creation and recovery phrase screens close."} This applies to every profile on this device.</p>
    <button type="button" role="switch" className="setting-row privacy-switch" aria-checked={systemLock}
      aria-describedby={id + "-system"} onClick={() => onSystemLock(!systemLock)}>
      <strong>Lock on sleep or screen lock</strong>
      <span className={systemLock ? "toggle on" : "toggle"} aria-hidden="true"><span /></span>
    </button>
    <p className="settings-copy" id={id + "-system"}>Locks when the operating system reports either event, even with the inactivity timer off.</p>
  </>;
}
