import { PROTOCOL_VERSION } from "@open-bot/contracts";
import type { PairedDevice } from "@open-bot/contracts";
import {
  BarChart3,
  Bot,
  Info,
  KeyRound,
  Laptop,
  RefreshCw,
  Settings,
  Shield,
  User,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";

import {
  Button,
  cx,
  GroupLabel,
  ICON,
  IconButton,
  Kbd,
  keyName,
  Row,
  RowCard,
  Spinner,
  useEscape,
  useFocusTrap,
} from "../../components/ui.tsx";
import { Select } from "../../components/Select.tsx";
import { call, disconnect, retryNow } from "@open-bot/client/rpc/gateway";
import { PermissionsSection } from "./PermissionsSection.tsx";
import { UsageSection } from "./UsageSection.tsx";
import { VaultSection } from "./VaultSection.tsx";
import { ShortcutRows } from "./Shortcuts.tsx";
import {
  buildTime,
  checkForUpdates,
  installUpdate,
  UI_BUILD,
  useDesktopApp,
  type UpdateState,
} from "../../state/desktopApp.ts";
import { detailBesideStatus } from "@open-bot/client/botForm";
import { providerDetail } from "../botEditor/BotForm.tsx";
import { formatCode } from "@open-bot/client/rpc/pairing";
import { normalizeUrl, settingsSource } from "@open-bot/client/rpc/settings";
import { relativeTime, shortTimeUntil } from "@open-bot/client/lib/time";
import { useConnection } from "@open-bot/client/state/connection";
import {
  loadGatewaySettings,
  MID_TURN_INFO,
  updateGatewaySettings,
  useGatewaySettings,
} from "@open-bot/client/state/gatewaySettings";
import { usePendingPairings } from "@open-bot/client/state/devices";
import { loadProviders, useProviders } from "@open-bot/client/state/providers";
import {
  closeSettings,
  openSettings,
  setTheme,
  useUi,
  type SettingsSection,
  type Theme,
} from "../../state/ui.ts";

const SECTIONS: ReadonlyArray<{
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string }>;
}> = [
  { id: "general", label: "General", icon: Settings },
  { id: "account", label: "Account", icon: User },
  { id: "usage", label: "Usage", icon: BarChart3 },
  { id: "agents", label: "Agents", icon: Bot },
  { id: "permissions", label: "Permissions", icon: Shield },
  { id: "vault", label: "Vault", icon: KeyRound },
  { id: "devices", label: "Devices", icon: Laptop },
  { id: "about", label: "About", icon: Info },
];

export function SettingsHost() {
  const section = useUi((s) => s.settings);
  return <>{section ? <SettingsDialog section={section} /> : <PairingToast />}</>;
}

/** "A device wants to connect" — floating, top-centre, like the status pills. */
function PairingToast() {
  const { pending } = usePendingPairings(30000);
  const first = pending[0];
  if (!first) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto flex animate-pop-in items-center gap-3 rounded-full bg-[#141414] py-1.5 pr-1.5 pl-4 text-[14px] text-[#fcfcfc] shadow-pop"
      >
        <Laptop className={ICON} />
        <span>
          <span className="font-medium">{first.name}</span> wants to connect
          {pending.length > 1 ? ` (+${pending.length - 1} more)` : ""}
        </span>
        <button
          type="button"
          onClick={() => openSettings("devices")}
          className="h-7 rounded-full bg-[#fcfcfc] px-3 font-medium text-[#141414] hover:bg-white"
        >
          Review
        </button>
      </div>
    </div>
  );
}

function SettingsDialog({ section }: { section: SettingsSection }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  useEscape(closeSettings);
  const current = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  // Settings pages: once the big title scrolls away, a compact one takes the top.
  const [scrolledIn, setScrolledIn] = useState<SettingsSection | null>(null);
  const scrolled = scrolledIn === section;

  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-overlay sm:p-[max(4vh,env(titlebar-area-height,0px))_4vw]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeSettings();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        tabIndex={-1}
        className="flex h-full w-full max-w-[900px] animate-pop-in overflow-hidden bg-panel shadow-modal outline-none max-sm:flex-col sm:max-h-[700px] sm:rounded-[20px]"
      >
        <nav
          aria-label="Settings sections"
          className="flex shrink-0 gap-0.5 p-2 sm:w-[216px] sm:flex-col sm:border-r sm:border-line sm:p-3 max-sm:pl-lights max-sm:overflow-x-auto max-sm:pr-12"
        >
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => openSettings(s.id)}
              aria-current={s.id === section ? "page" : undefined}
              className={cx(
                "flex h-9 shrink-0 items-center gap-[9px] rounded-lg px-[9px] text-left text-[15px] leading-[22px] transition-colors duration-100",
                s.id === section ? "bg-selected" : "hover:bg-hover",
              )}
            >
              <s.icon className={ICON} />
              {s.label}
            </button>
          ))}
        </nav>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="absolute top-2.5 right-2.5 z-20 max-sm:-top-[46px] max-sm:rounded-full max-sm:bg-panel">
            <IconButton label="Close settings" className="size-8" onClick={closeSettings}>
              <X className="size-5 [stroke-width:1.5]" />
            </IconButton>
          </div>
          <div
            aria-hidden
            className={cx(
              "pointer-events-none absolute inset-x-0 top-0 z-10 flex h-[52px] items-center justify-center border-b border-line bg-panel px-12 transition-opacity duration-150 ease-out max-sm:hidden",
              scrolled ? "opacity-100" : "opacity-0",
            )}
          >
            <span className="truncate text-[15px] leading-[22px] font-medium">
              {current?.label}
            </span>
          </div>
          <div
            // A new section starts at its top.
            key={section}
            onScroll={(e) => setScrolledIn(e.currentTarget.scrollTop > 36 ? section : null)}
            className="min-h-0 flex-1 overflow-y-auto px-5 pt-6 pb-8 sm:px-8 sm:pt-8"
          >
            <h2 className="mb-7 pl-3.5 text-[22px] leading-7 font-medium">{current?.label}</h2>
            {section === "general" ? <GeneralSection /> : null}
            {section === "account" ? <ConnectionSection /> : null}
            {section === "devices" ? <DevicesSection /> : null}
            {section === "agents" ? <ProvidersSection /> : null}
            {section === "permissions" ? <PermissionsSection /> : null}
            {section === "vault" ? <VaultSection /> : null}
            {section === "usage" ? <UsageSection /> : null}
            {section === "about" ? <AboutSection /> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function ConnectionSection() {
  const status = useConnection((s) => s.status);
  const settings = useConnection((s) => s.settings);
  const info = useConnection((s) => s.serverInfo);
  const error = useConnection((s) => s.error);
  const stateText =
    status === "connected"
      ? "Connected"
      : status === "reconnecting"
        ? "Reconnecting…"
        : status === "connecting"
          ? "Connecting…"
          : "Offline";
  return (
    <>
      <GroupLabel>Gateway</GroupLabel>
      <RowCard>
        <Row
          title="Gateway URL"
          description={
            <span className="font-mono text-[13.5px]">
              {settings ? normalizeUrl(settings.url) : "Not set"}
            </span>
          }
        />
        <Row title="Status" description={status === "connected" ? undefined : (error ?? undefined)}>
          <span
            className={cx(
              "flex items-center gap-1.5 text-[14px]",
              status === "connected" ? "text-green" : "text-ink-60",
            )}
          >
            <span
              className={cx(
                "size-1.5 rounded-full",
                status === "connected" ? "bg-green" : "bg-orange",
              )}
            />
            {stateText}
          </span>
          {status !== "connected" ? (
            <Button size="sm" onClick={retryNow}>
              Retry now
            </Button>
          ) : null}
        </Row>
        {info ? (
          <>
            <Row title="Host" description={`The machine the gateway runs on (${info.platform}).`}>
              <span className="text-[14px] text-ink-60">{info.hostname}</span>
            </Row>
            <Row title="Gateway version">
              <span className="text-[14px] text-ink-60">
                {info.name} {info.version}
              </span>
            </Row>
          </>
        ) : null}
      </RowCard>
      <GroupLabel>This device</GroupLabel>
      <RowCard>
        <Row
          title="Change gateway"
          description={
            settingsSource() === "desktop"
              ? "Go back to the connect screen to change the gateway URL or token. The desktop app keeps the saved token until you replace it."
              : "Go back to the connect screen to change the gateway URL or token. The token stays in this browser until you replace it."
          }
        >
          <Button
            onClick={() => {
              closeSettings();
              disconnect();
            }}
          >
            Change gateway
          </Button>
        </Row>
      </RowCard>
    </>
  );
}

/** Desktop updates: where the updater is, with the one action that makes sense right now. */
function UpdateRow({ update }: { update: UpdateState }) {
  const [text, action] = ((): [string, ReactNode] => {
    switch (update.status) {
      case "available":
        return update.download
          ? [
              `Version ${update.version} is available. Download it, then drag Open Bot to Applications to replace this one.`,
              <Button key="u" size="sm" onClick={installUpdate}>
                Download
              </Button>,
            ]
          : [
              update.older
                ? `This track is on version ${update.version}, which is older than yours.`
                : `Version ${update.version} is available.`,
              <Button key="u" size="sm" onClick={installUpdate}>
                {update.older ? "Switch and restart" : "Update and restart"}
              </Button>,
            ];
      case "downloading":
        return [`Downloading ${update.version}… ${update.percent}%`, null];
      case "installing":
        return [`Installing ${update.version}…`, null];
      case "checking":
        return ["Checking for updates…", null];
      case "error":
        return [
          `Couldn’t check for updates: ${update.message}`,
          <Button key="c" size="sm" variant="secondary" onClick={checkForUpdates}>
            Try again
          </Button>,
        ];
      case "idle":
      case "unsupported":
        return [
          update.status === "idle" && update.checkedAt
            ? `Up to date (checked ${buildTime(update.checkedAt)}).`
            : "Checks for updates every few minutes.",
          <Button key="c" size="sm" variant="secondary" onClick={checkForUpdates}>
            Check for updates
          </Button>,
        ];
    }
  })();
  return (
    <Row title="Updates" description={text}>
      {action}
    </Row>
  );
}

function DevicesSection() {
  const { pending, refresh } = usePendingPairings(2500);
  const [devices, setDevices] = useState<ReadonlyArray<PairedDevice> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadDevices = useCallback(async () => {
    try {
      setDevices(await call((c) => c["devices.list"]()));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void loadDevices(), 0);
    return () => clearTimeout(t);
  }, [loadDevices]);

  const act = async (key: string, f: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      await Promise.all([refresh(), loadDevices()]);
    }
  };

  return (
    <>
      <p className="mb-4 pr-1 pl-3.5 text-[14px] leading-[20px] text-ink-60">
        A new device clicks <span className="text-ink">Request access</span> and shows a code.
        Approve it here only if the code matches what that device shows.
      </p>
      {error ? <p className="mb-3 pl-3.5 text-[14px] text-red">{error}</p> : null}
      <GroupLabel>Waiting for approval</GroupLabel>
      <RowCard>
        {pending.length === 0 ? (
          <Row title="No requests" description="Requests expire after 10 minutes." />
        ) : (
          pending.map((p) => (
            <Row
              key={p.code}
              title={
                <span>
                  <span className="font-mono font-semibold tracking-[0.08em]">
                    {formatCode(p.code)}
                  </span>
                  <span className="ml-2">{p.name}</span>
                </span>
              }
              description={`From ${p.from} · expires ${shortTimeUntil(p.expiresAt)}`}
            >
              <Button
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onClick={() =>
                  void act(`deny:${p.code}`, () => call((c) => c["pairing.deny"]({ code: p.code })))
                }
              >
                Deny
              </Button>
              <Button
                size="sm"
                variant="primary"
                loading={busy === `approve:${p.code}`}
                disabled={busy !== null}
                onClick={() =>
                  void act(`approve:${p.code}`, () =>
                    call((c) => c["pairing.approve"]({ code: p.code })),
                  )
                }
              >
                Approve
              </Button>
            </Row>
          ))
        )}
      </RowCard>
      <GroupLabel>Paired devices</GroupLabel>
      <RowCard>
        {devices === null ? (
          <div className="flex justify-center py-6 text-ink-40">
            <Spinner />
          </div>
        ) : devices.length === 0 ? (
          <Row
            title="No paired devices yet"
            description="Devices using the gateway's owner token don't appear here."
          />
        ) : (
          devices.map((d) => (
            <Row
              key={d.id}
              title={d.name}
              description={`Paired ${new Date(d.createdAt).toLocaleDateString()}${
                d.lastSeenAt ? ` · last seen ${relativeTime(d.lastSeenAt)}` : ""
              }`}
            >
              {confirmRevoke === d.id ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    ref={(button) => button?.focus({ preventScroll: true })}
                    onClick={() => setConfirmRevoke(null)}
                  >
                    Keep
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    loading={busy === `revoke:${d.id}`}
                    onClick={() =>
                      void act(`revoke:${d.id}`, () =>
                        call((c) => c["devices.revoke"]({ deviceId: d.id })),
                      )
                    }
                  >
                    Revoke access
                  </Button>
                </>
              ) : (
                <Button size="sm" onClick={() => setConfirmRevoke(d.id)}>
                  Revoke
                </Button>
              )}
            </Row>
          ))
        )}
      </RowCard>
    </>
  );
}

function ProvidersSection() {
  const list = useProviders((s) => s.list);
  const loading = useProviders((s) => s.loading);
  const error = useProviders((s) => s.error);
  useEffect(() => {
    void loadProviders(true);
  }, []);
  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-3 pl-3.5">
        <span className="text-[14px] text-ink-60">
          The coding CLIs installed on the gateway host, using its own logins.
        </span>
        <Button
          size="sm"
          variant="ghost"
          disabled={loading}
          onClick={() => void loadProviders(true)}
        >
          <RefreshCw className={cx("size-3.5 [stroke-width:1.5]", loading && "animate-spin")} />
          Check again
        </Button>
      </div>
      {error ? <p className="mb-3 pl-3.5 text-[14px] text-red">{error}</p> : null}
      {!list ? (
        <div aria-label="Loading providers" role="status" className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 rounded-xl bg-card" />
          ))}
        </div>
      ) : (
        <RowCard>
          {list.map((p) => {
            const state = !p.installed
              ? { text: "Not installed", tone: "text-ink-40" }
              : p.authenticated === false
                ? { text: "Not signed in", tone: "text-orange" }
                : p.authenticated === null
                  ? { text: "Installed", tone: "text-ink-60" }
                  : { text: "Ready", tone: "text-green" };
            return (
              <Row
                key={p.kind}
                title={
                  <span>
                    {p.label}
                    {p.version ? (
                      <span className="ml-2 text-[14px] text-ink-40">{p.version}</span>
                    ) : null}
                  </span>
                }
                description={
                  <>
                    {providerDetail(detailBesideStatus(p))}
                    {p.models.length > 0 ? (
                      <span className="text-ink-40">
                        {" "}
                        · {p.models.length} {p.models.length === 1 ? "model" : "models"}
                      </span>
                    ) : null}
                  </>
                }
              >
                <span className={cx("text-[14px]", state.tone)}>{state.text}</span>
              </Row>
            );
          })}
        </RowCard>
      )}
    </>
  );
}

const THEMES: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: "system", label: "Follow system" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** General: Appearance, then how chatting works. */
function GeneralSection() {
  const { version, quickShortcut } = useDesktopApp();
  return (
    <>
      <GroupLabel>Appearance</GroupLabel>
      <AppearanceSection />
      <GroupLabel>Chat</GroupLabel>
      <ChatSection />
      {version ? (
        <>
          <GroupLabel>Quick chat</GroupLabel>
          <RowCard>
            <Row
              title="Keyboard shortcut"
              description={
                quickShortcut
                  ? "Press it anywhere to message a bot without switching windows."
                  : `${keyName("Alt")}+Space and ${keyName("Ctrl")}+${keyName("Alt")}+Space are both taken by other apps, so quick chat is off.`
              }
            >
              {quickShortcut ? (
                <span className="flex gap-1 rounded-full bg-field px-1.5 py-1.5">
                  {quickShortcut.split("+").map((k) => (
                    <Kbd key={k}>
                      {k === "Control" ? keyName("Ctrl") : k === "Alt" ? keyName("Alt") : k}
                    </Kbd>
                  ))}
                </span>
              ) : null}
            </Row>
          </RowCard>
        </>
      ) : null}
    </>
  );
}

function ChatSection() {
  const settings = useGatewaySettings((s) => s.settings);
  const error = useGatewaySettings((s) => s.error);
  useEffect(() => {
    void loadGatewaySettings();
  }, []);
  const mode = settings?.midTurn ?? "steer";
  return (
    <RowCard>
      <Row title="When you message a bot mid-turn" description={MID_TURN_INFO[mode].detail}>
        <Select
          variant="chip"
          label="When you message a bot mid-turn"
          value={mode}
          disabled={!settings}
          onChange={(midTurn) => void updateGatewaySettings({ midTurn })}
          options={[
            { value: "steer", label: MID_TURN_INFO.steer.label },
            { value: "queue", label: MID_TURN_INFO.queue.label },
          ]}
        />
      </Row>
      {error ? <Row title="Couldn't load this setting" description={error} /> : null}
    </RowCard>
  );
}

function AppearanceSection() {
  const theme = useUi((s) => s.theme);
  return (
    <RowCard>
      <Row title="Theme" description="Saved on this device only.">
        <Select variant="chip" label="Theme" value={theme} onChange={setTheme} options={THEMES} />
      </Row>
    </RowCard>
  );
}

function AboutSection() {
  const info = useConnection((s) => s.serverInfo);
  const { version, update, track, setTrack } = useDesktopApp();
  // One version for the whole project (root package.json + commit count); the commit and its
  // time are detail for bug reports. Apps and gateway update separately, so their numbers can
  // differ; whether they work together is the protocol's job (a mismatch blocks connecting with
  // a message saying which side to update), and whether this app is current is the Updates row's.
  const detail = (commit: string | undefined, at: number | undefined) =>
    commit ? `Build ${commit}${at ? ` · ${buildTime(at)}` : ""}` : "Development build";
  return (
    <>
      <RowCard>
        <Row title="Open Bot" description="A self-hosted bot messenger for your coding CLIs." />
        <Row
          title={`This app: ${version ? "desktop" : "web"} ${version ?? UI_BUILD.version}`}
          description={detail(UI_BUILD.commit, UI_BUILD.committedAt)}
        />
        {update && update.status !== "unsupported" ? <UpdateRow update={update} /> : null}
        {track ? (
          <Row
            title="Update track"
            description={
              track === "stable"
                ? "Stable: builds that have been tried out first."
                : "Nightly: every change, as soon as it’s built. Things may break."
            }
          >
            <Select
              variant="chip"
              label="Update track"
              value={track}
              onChange={setTrack}
              disabled={update?.status === "downloading" || update?.status === "installing"}
              options={[
                { value: "stable", label: "Stable" },
                { value: "nightly", label: "Nightly" },
              ]}
            />
          </Row>
        ) : null}
        <Row
          title={info ? `Gateway ${info.version}` : "Gateway"}
          description={
            info
              ? `${detail(info.commit, info.committedAt)} · on ${info.hostname}`
              : "Not connected"
          }
        />
        <Row title="Protocol">
          <span className="text-[14px] text-ink-60">v{PROTOCOL_VERSION}</span>
        </Row>
      </RowCard>
      <GroupLabel>Keyboard shortcuts</GroupLabel>
      <ShortcutRows />
    </>
  );
}
