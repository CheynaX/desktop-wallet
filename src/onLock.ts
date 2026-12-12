// Describes an open flow for navigation, deletion and connection recovery.
// A profile lock always closes the flow and releases every key. A wallet-key
// lock alone (for example during a reconnect) can leave the screen open.

import { useLayoutEffect, useRef } from "react";

/**
 * - "close": a password, a recovery phrase or an unsigned signing step.
 * - "keep": a signed record or an active submission. Keep the outcome across
 *   connection checks. If the profile locks, warn against submitting twice.
 * - "stay": an unsigned form whose non-secret details can survive a key lock.
 *   A fresh review is required after the previous draft has been released.
 */
export type OnLock = "close" | "keep" | "stay";

const asked = new Map<object, OnLock>();
const listeners = new Set<() => void>();

/** Whether an open flow asks the lock for `onLock` now. */
export function askedOnLock(onLock: OnLock): boolean {
  for (const value of asked.values()) if (value === onLock) return true;
  return false;
}

/** Calls `listener` after every change of what the open flows ask; returns the function that stops it. */
export function subscribeOnLock(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Asks the lock for `onLock` while the calling component is mounted, or for nothing with null. It
 * is set in a layout effect, so the lock never runs between a render and what it asks. The returned
 * function sets it at once, for a step the next render would come too late for, such as a
 * transaction going to the network. It asks nothing once the component unmounted: a step that ends
 * after its flow closed, such as a submission the node answers later, would otherwise leave a
 * request that no cleanup removes.
 */
export function useOnLock(onLock: OnLock | null): (now: OnLock | null) => void {
  const owner = useRef({}).current;
  // True from the layout effect until its cleanup.
  const mounted = useRef(false);
  const set = (now: OnLock | null) => {
    const before = asked.get(owner);
    if (now && mounted.current) asked.set(owner, now); else asked.delete(owner);
    if (asked.get(owner) !== before) for (const listener of listeners) listener();
  };
  useLayoutEffect(() => {
    mounted.current = true;
    set(onLock);
    return () => { mounted.current = false; set(null); };
  }, [onLock]);
  return set;
}
