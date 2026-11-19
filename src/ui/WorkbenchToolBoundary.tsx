import { Component, type ReactNode } from "react";

// A stale lazy asset or failed tool must not unmount the project workbench.
export class WorkbenchToolBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <section className="tool-load-error" role="alert">
          <h2>这个工具暂时无法打开</h2>
          <p>
            可能是版本已更新或网络中断。当前编辑器仍可使用；重新载入后可再次打开工程。
          </p>
          <button className="button" onClick={() => window.location.reload()}>
            重新载入应用
          </button>
        </section>
      );
    return this.props.children;
  }
}
