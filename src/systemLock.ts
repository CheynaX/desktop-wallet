import { Channel, invoke, isTauri } from "@tauri-apps/api/core";

// The native host locks the vault and signer first, even if the webview is suspended.
// The channel only tells the screen to discard its view of the session.
export async function configureSystemLock(enabled: boolean, onLock: () => void): Promise<void> {
  if (!isTauri()) return;
  const notify = new Channel<null>(onLock);
  await invoke("configure_system_lock", { enabled, notify });
}
