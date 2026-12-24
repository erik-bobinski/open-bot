import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { Button, cx, Field, inputClass, Spinner } from "../../components/ui.tsx";
import { connectWith } from "@open-bot/client/rpc/gateway";
import { formatCode, usePairing } from "@open-bot/client/rpc/pairing";
import { explainProbe, needsUpdate, probeAuth } from "@open-bot/client/rpc/probe";
import {
  draftSettings,
  EXAMPLE_GATEWAY_URL,
  normalizeUrl,
  settingsSource,
} from "@open-bot/client/rpc/settings";
import { platform } from "@open-bot/client/platform";
import { useConnection } from "@open-bot/client/state/connection";
import { installUpdate, useDesktopApp } from "../../state/desktopApp.ts";
import { useRetryCountdown } from "./ConnectionStatus.tsx";

export function ConnectScreen() {
  const status = useConnection((s) => s.status);
  const error = useConnection((s) => s.error);
  const current = useConnection((s) => s.settings);
  const countdown = useRetryCountdown();
  const [draft] = useState(() => current ?? draftSettings());
  const [url, setUrl] = useState(draft.url);
  const [token, setToken] = useState(draft.token);
  const [reveal, setReveal] = useState(false);
  // Pairing is the default way in; a raw token is the fallback (e.g. the gateway host itself).
  const [mode, setMode] = useState<"pair" | "token">(draft.token ? "token" : "pair");
  const pairing = usePairing(url);

  // Desktop builds carry the gateway URL, so a fresh install only needs "Request access".
  useEffect(() => {
    if (url) return;
    if (pairing.url) {
      setUrl(pairing.url); // waiting on a request from before the app was closed
      return;
    }
    void platform()
      .defaultUrl()
      .then((d) => {
        if (d) setUrl((current) => current || d);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on first mount
  }, []);
  const [why, setWhy] = useState<{ key: string; text: string; old: boolean } | null>(null);
  const trying = status === "connecting";

  // When a connection attempt failed, ask the gateway's HTTP probe why.
  const failedKey = status === "failed" && current ? `${current.url}|${current.token}` : null;
  useEffect(() => {
    if (!failedKey || !current) return;
    let cancelled = false;
    void probeAuth(current).then((result) => {
      if (!cancelled)
        setWhy({
          key: failedKey,
          text: explainProbe(result, current.url),
          old: needsUpdate(result),
        });
    });
    return () => {
      cancelled = true;
    };
  }, [failedKey, current]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const normalized = normalizeUrl(url);
    if (!normalized || !token.trim()) return;
    void connectWith({ url: normalized, token: token.trim() });
  };

  const reason = why && why.key === failedKey ? why : null;
  const explanation = reason?.text ?? null;
  const showError = (status === "failed" || status === "unconfigured") && (explanation ?? error);

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-panel px-4 py-10">
      <form onSubmit={submit} className="w-full max-w-[380px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <BlobAvatar avatar={{ shape: "cat", color: "white" }} size={56} state="idle" />
          <h1 className="mt-4 text-[22px] leading-7 font-semibold">Connect to your gateway</h1>
          <p className="mt-1 text-[15px] leading-[22px] text-ink-60">
            The open-bot gateway on your home server.
          </p>
        </div>

        <div className="flex flex-col gap-4">
          <Field label="Gateway URL">
            <input
              className={inputClass}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={EXAMPLE_GATEWAY_URL}
              autoComplete="url"
              spellCheck={false}
              autoCapitalize="off"
              inputMode="url"
              autoFocus={!url}
            />
          </Field>
          {mode === "pair" ? (
            <PairPanel url={url} pairing={pairing} />
          ) : (
            <>
              <Field
                label="Access token"
                hint={
                  settingsSource() === "desktop"
                    ? "Saved by the desktop app on this computer."
                    : "Stored in this browser only. Opening the gateway URL with #token=… fills it in."
                }
              >
                <span className="relative flex">
                  <input
                    className={cx(inputClass, "pr-10 font-mono text-[14px]")}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    type={reveal ? "text" : "password"}
                    autoComplete="current-password"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoFocus={!!url && !token}
                  />
                  <button
                    type="button"
                    aria-label={reveal ? "Hide token" : "Show token"}
                    onClick={() => setReveal((r) => !r)}
                    className="absolute top-0 right-0 flex size-9 items-center justify-center rounded-lg text-ink-40 hover:text-ink"
                  >
                    {reveal ? (
                      <EyeOff className="size-4 [stroke-width:1.5]" />
                    ) : (
                      <Eye className="size-4 [stroke-width:1.5]" />
                    )}
                  </button>
                </span>
              </Field>

              {showError ? (
                <div
                  role="alert"
                  className="rounded-xl bg-red-soft px-3 py-2.5 text-[14px] leading-[20px] text-red"
                >
                  <div className="break-words">{explanation ?? error}</div>
                  {reason?.old ? (
                    <UpdateNow />
                  ) : status === "failed" ? (
                    <div className="mt-1 text-ink-60">
                      {explanation ? null : <Spinner className="mr-1.5 size-3 align-[-2px]" />}
                      Trying again{countdown ? ` in ${countdown}s` : "…"}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <Button
                type="submit"
                variant="primary"
                className="h-10 w-full text-[15px]"
                loading={trying}
                disabled={!url.trim() || !token.trim()}
              >
                {status === "failed" ? "Connect again" : "Connect"}
              </Button>
            </>
          )}
          <button
            type="button"
            className="mx-auto text-[14px] text-ink-60 underline-offset-2 hover:text-ink hover:underline"
            onClick={() => {
              pairing.cancel();
              setMode((m) => (m === "pair" ? "token" : "pair"));
            }}
          >
            {mode === "pair" ? "Use an access token instead" : "Request access with a code instead"}
          </button>
        </div>
        <div className="mt-6 rounded-xl bg-card px-3.5 py-3 text-[13.5px] leading-[20px] text-ink-60">
          <div className="font-medium text-ink">No gateway yet?</div>
          The gateway runs on an always-on machine with your Codex, Claude or Antigravity logins. On
          that machine, run{" "}
          <code className="rounded bg-panel px-1 py-0.5 font-mono text-[13px] whitespace-nowrap text-ink select-all">
            open-bot-gateway setup
          </code>
          . It checks everything, shares the gateway on your tailnet and prints the URL to paste
          here.
        </div>
      </form>
    </div>
  );
}

/** This app is too old for its gateway: the way out, right where it says so. */
function UpdateNow() {
  const { version, update } = useDesktopApp();
  if (version === null)
    // A browser tab from before the gateway moved on: it serves the app that goes with it.
    return (
      <Button size="sm" className="mt-2" onClick={() => window.location.reload()}>
        Reload Open Bot
      </Button>
    );
  if (update?.status === "available")
    return (
      <Button size="sm" className="mt-2" onClick={installUpdate}>
        {update.download ? `Download ${update.version}` : "Update and restart"}
      </Button>
    );
  return (
    <div className="mt-1 text-ink-60">
      {update?.status === "downloading"
        ? `Downloading ${update.version}… ${update.percent}%`
        : update?.status === "installing"
          ? `Installing ${update.version}…`
          : "Looking for the update…"}
    </div>
  );
}

function PairPanel({ url, pairing }: { url: string; pairing: ReturnType<typeof usePairing> }) {
  const { state } = pairing;
  if (state.phase === "waiting") {
    const code = formatCode(state.ticket.code);
    return (
      <div className="rounded-2xl bg-card p-4 text-center" aria-live="polite">
        <div className="text-[14px] text-ink-60">Your pairing code</div>
        <div className="mt-1 font-mono text-[30px] leading-9 font-semibold tracking-[0.12em] select-all">
          {code}
        </div>
        <p className="mt-3 text-[14px] leading-[20px] text-ink-60">
          Approve it in Settings → Devices on a device that's already connected, or on the gateway
          host:
        </p>
        <code className="mt-2 block rounded-lg bg-panel px-2 py-1.5 font-mono text-[13.5px] break-all select-all">
          open-bot-gateway pair approve {code}
        </code>
        <div className="mt-4 flex items-center justify-center gap-2 text-[14px] text-ink-60">
          <Spinner className="size-3.5" />
          Waiting for approval…
        </div>
        <Button variant="ghost" size="sm" className="mt-2" onClick={pairing.cancel}>
          Cancel
        </Button>
      </div>
    );
  }
  return (
    <>
      {state.phase === "failed" ? (
        <div
          role="alert"
          className="rounded-xl bg-red-soft px-3 py-2.5 text-[14px] leading-[20px] text-red"
        >
          {state.message}
        </div>
      ) : null}
      <Button
        type="button"
        variant="primary"
        className="h-10 w-full text-[15px]"
        loading={state.phase === "requesting"}
        disabled={!url.trim()}
        onClick={() => void pairing.start()}
      >
        {state.phase === "failed" ? "Request again" : "Request access"}
      </Button>
      <p className="-mt-1 text-center text-[13.5px] leading-[20px] text-ink-40">
        You'll get a short code to approve from a device that's already connected.
      </p>
    </>
  );
}
