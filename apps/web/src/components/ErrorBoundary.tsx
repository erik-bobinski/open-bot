import { Component, useRef, type ReactNode } from "react";

import { Button, useEscape, useFocusTrap } from "./ui.tsx";

export class ErrorBoundary extends Component<
  {
    children: ReactNode;
    onClose?: () => void;
  },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorFallback
        onClose={
          this.props.onClose
            ? () => {
                this.props.onClose?.();
                this.setState({ failed: false });
              }
            : undefined
        }
        onReload={() => {
          if (this.props.onClose) this.setState({ failed: false });
          else window.location.reload();
        }}
      />
    );
  }
}

function ErrorFallback({
  onClose,
  onReload,
}: {
  onClose: (() => void) | undefined;
  onReload: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  useEscape(() => onClose?.(), Boolean(onClose));
  return (
    <div role="alert" className="fixed inset-0 z-40 grid place-items-center bg-panel p-6 text-ink">
      <div ref={ref} tabIndex={-1} className="flex flex-col items-center gap-4 text-center">
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <div className="flex gap-2">
          {onClose ? <Button onClick={onClose}>Close computer</Button> : null}
          <Button variant="primary" data-autofocus onClick={onReload}>
            Reload
          </Button>
        </div>
      </div>
    </div>
  );
}
