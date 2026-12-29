import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { App } from "./App.tsx";
import { QuickChat } from "./features/quick/QuickChat.tsx";
import { boot } from "@open-bot/client/rpc/gateway";
import { startAttentionWatcher } from "@open-bot/client/state/attention";
import { useConnection } from "@open-bot/client/state/connection";
import { installWebPlatform } from "./platform.ts";
import { installNavigation } from "./navigation.ts";
import { applyTheme, openSettings, openThread, useUi } from "./state/ui.ts";

/** The desktop app's quick chat bar (Alt+Space) loads this page with `#quick=1`. */
const quick = /(^|[#&])quick=1/.test(window.location.hash);

installWebPlatform();
applyTheme(useUi.getState().theme);
if (quick) document.documentElement.dataset.quick = "1";
// The main window owns unread badges and notifications; the quick bar must not double them.
else {
  installNavigation();
  startAttentionWatcher();
}
window.openBot?.onOpenThread?.((threadId) => openThread(threadId));
window.openBot?.onOpenSettings?.(() => {
  // Not over another dialog, nor before there's a gateway to have settings for.
  const { status } = useConnection.getState();
  if (status !== "connected" && status !== "reconnecting") return;
  if (!document.querySelector('[aria-modal="true"]')) openSettings();
});

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>{quick ? <QuickChat /> : <App />}</ErrorBoundary>
    </StrictMode>,
  );
}

boot().catch((error: unknown) => {
  useConnection.setState({
    status: "unconfigured",
    error: error instanceof Error ? error.message : String(error),
  });
});
