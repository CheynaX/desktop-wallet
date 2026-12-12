import { Component, type ReactNode } from "react";
import { LockKeyhole } from "lucide-react";
import Brand from "./Brand";

export class WalletErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="load-failure" data-theme="dark">
      <Brand />
      <section className="load-failure-card" role="alert">
        <LockKeyhole size={28} aria-hidden="true" />
        <h1>The wallet screen could not be opened.</h1>
        <p>Your local wallet files have been left untouched. Reopen the wallet to try again.</p>
        <p><button className="button button-primary" type="button" onClick={() => window.location.reload()}>Try again</button></p>
      </section>
    </main>;
  }
}
