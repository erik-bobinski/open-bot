import type { PairedDevice } from "@open-bot/contracts";
import { call } from "@open-bot/client/rpc/gateway";
import { normalizeUrl } from "@open-bot/client/rpc/settings";
import { useConnection } from "@open-bot/client/state/connection";
import { usePendingPairings } from "@open-bot/client/state/devices";
import { loadProviders, providerUsable, useProviders } from "@open-bot/client/state/providers";
import { useIsFocused, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationProp,
} from "@react-navigation/native-stack";
import {
  BarChart3,
  Bell,
  Bot,
  ChevronRight,
  Info,
  KeyRound,
  Laptop,
  LayoutGrid,
  MessageSquare,
  Palette,
  Server,
  Shield,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { GroupLabel, Icon, RowCard, Text } from "../../components/ui.tsx";
import type { RootStackParams, SettingsSection } from "../../navigation.ts";
import { useColors, useThemePreference } from "../../theme.ts";
import { AboutSection, appVersion } from "./AboutSection.tsx";
import { AgentsSection } from "./AgentsSection.tsx";
import { AppearanceSection, THEMES } from "./AppearanceSection.tsx";
import { ChatSection } from "./ChatSection.tsx";
import { MID_TURN_INFO, useGatewaySettings } from "@open-bot/client/state/gatewaySettings";
import { ConnectionSection, statusText } from "./ConnectionSection.tsx";
import { DevicesSection, PendingRequests } from "./DevicesSection.tsx";
import {
  NotificationsSection,
  permissionLabel,
  useNotificationPermission,
} from "./NotificationsSection.tsx";
import { Dot, Note, NavRow, SettingsPage } from "./parts.tsx";
import { AppEditorPage, AppsSection, type AppsStackParams } from "./AppsSection.tsx";
import { PermissionsSection } from "./PermissionsSection.tsx";
import { UsageSection } from "./UsageSection.tsx";
import { VaultEditorPage, VaultSection, type VaultStackParams } from "./VaultSection.tsx";
import { useAppsLoaded } from "@open-bot/client/apps";

/**
 * Settings as an iOS settings sheet: a list of sections that push into their own pages (a small
 * stack inside the modal, so Back and swipe-back work), Done closes. Opening with `section`
 * lands on that page with the list underneath. Port of web's SettingsDialog (Connection,
 * Devices, Providers → "Agents", Appearance, About) plus a phone-only Notifications page.
 */
type Section = SettingsSection;
type Params = { instant?: boolean | undefined } | undefined;
type SettingsStackParams = { Index: { jump?: Section | undefined } | undefined } & Record<
  Section,
  Params
> &
  AppsStackParams &
  VaultStackParams;

const Stack = createNativeStackNavigator<SettingsStackParams>();
const SECTIONS: Record<Section, () => React.JSX.Element> = {
  connection: ConnectionSection,
  devices: DevicesSection,
  providers: AgentsSection,
  appearance: AppearanceSection,
  chat: ChatSection,
  notifications: NotificationsSection,
  about: AboutSection,
  usage: UsageSection,
  permissions: PermissionsSection,
  apps: AppsSection,
  vault: VaultSection,
};

export function SettingsScreen() {
  const colors = useColors();
  const route = useRoute<RouteProp<RootStackParams, "Settings">>();
  const section = route.params?.section;
  return (
    <Stack.Navigator
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.panel } }}
    >
      <Stack.Screen name="Index" component={IndexScreen} initialParams={{ jump: section }} />
      {(Object.keys(SECTIONS) as Section[]).map((name) => (
        <Stack.Screen
          key={name}
          name={name}
          component={SECTIONS[name]}
          options={({ route: r }) => ({
            animation: (r.params as Params)?.instant ? "none" : "default",
          })}
        />
      ))}
      <Stack.Screen name="appEditor" component={AppEditorPage} />
      <Stack.Screen name="vaultEditor" component={VaultEditorPage} />
    </Stack.Navigator>
  );
}

type Nav = NativeStackNavigationProp<SettingsStackParams, "Index">;

function IndexScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<SettingsStackParams, "Index">>();
  const focused = useIsFocused();
  const jump = route.params?.jump;
  useEffect(() => {
    if (!jump) return;
    navigation.setParams({ jump: undefined });
    navigation.push(jump, { instant: true });
  }, [jump, navigation]);

  const open = (s: Section) => navigation.push(s);
  const status = useConnection((s) => s.status);
  const info = useConnection((s) => s.serverInfo);
  const settings = useConnection((s) => s.settings);
  const connected = status === "connected";
  const { pending, refresh } = usePendingPairings(2500, focused);
  const devices = usePairedDevices(connected && focused);
  const providers = useProviders((s) => s.list);
  const theme = useThemePreference((s) => s.preference);
  const midTurn = useGatewaySettings((s) => s.settings?.midTurn ?? "steer");
  const rules = useGatewaySettings((s) => s.settings?.rules);
  const apps = useAppsLoaded();
  const notifications = useNotificationPermission();
  useEffect(() => {
    void loadProviders();
  }, []);

  const ready = providers?.filter((p) => providerUsable(p)).length ?? 0;
  const host = info?.hostname ?? hostOf(settings?.url);

  return (
    <SettingsPage title="Settings" back={false}>
      <GatewayCard
        host={host}
        line={`${statusText(status)}${connected && info ? ` · ${info.name} ${info.version}` : ""}`}
        ok={connected}
        onPress={() => open("connection")}
      />

      {pending.length > 0 ? (
        <>
          <GroupLabel>
            {pending.length === 1
              ? "A device wants to connect"
              : `${pending.length} devices want to connect`}
          </GroupLabel>
          <PendingRequests
            pending={pending}
            onSettled={() => Promise.all([refresh(), devices.reload()])}
          />
          <Note className="mt-2">
            Approve only if the code matches what that device shows. Requests expire after 10
            minutes.
          </Note>
        </>
      ) : null}

      <GroupLabel>Gateway</GroupLabel>
      <RowCard>
        <NavRow
          icon={Server}
          label="Connection"
          value={<StatusValue ok={connected} text={statusText(status)} />}
          onPress={() => open("connection")}
        />
        <NavRow
          icon={Laptop}
          label="Devices"
          value={
            pending.length > 0
              ? `${pending.length} waiting`
              : devices.list
                ? `${devices.list.length} paired`
                : undefined
          }
          onPress={() => open("devices")}
        />
        <NavRow
          icon={Bot}
          label="Agents"
          value={providers ? `${ready} of ${providers.length} ready` : undefined}
          onPress={() => open("providers")}
        />
        <NavRow icon={BarChart3} label="Usage" onPress={() => open("usage")} />
      </RowCard>

      <GroupLabel>Bots</GroupLabel>
      <RowCard>
        <NavRow
          icon={LayoutGrid}
          label="Connect apps"
          value={apps ? (apps.length ? `${apps.length} connected` : "None yet") : undefined}
          onPress={() => open("apps")}
        />
        <NavRow icon={KeyRound} label="Vault" onPress={() => open("vault")} />
        <NavRow
          icon={Shield}
          label="Permissions"
          value={rules ? (rules.length ? `${rules.length} rules` : "No rules") : undefined}
          onPress={() => open("permissions")}
        />
      </RowCard>

      <GroupLabel>This phone</GroupLabel>
      <RowCard>
        <NavRow
          icon={Palette}
          label="Appearance"
          value={THEMES.find((t) => t.value === theme)?.label}
          onPress={() => open("appearance")}
        />
        <NavRow
          icon={MessageSquare}
          label="Chat"
          value={MID_TURN_INFO[midTurn].label}
          onPress={() => open("chat")}
        />
        <NavRow
          icon={Bell}
          label="Notifications"
          value={permissionLabel(notifications.state?.status)}
          onPress={() => open("notifications")}
        />
        <NavRow
          icon={Info}
          label="About"
          value={`Version ${appVersion()}`}
          onPress={() => open("about")}
        />
      </RowCard>
    </SettingsPage>
  );
}

const hostOf = (url: string | undefined): string => {
  if (!url) return "Gateway";
  try {
    return new URL(normalizeUrl(url)).hostname;
  } catch {
    return url;
  }
};

/** Paired devices for the index row's count (refreshed while the index is on screen). */
function usePairedDevices(enabled: boolean) {
  const [list, setList] = useState<ReadonlyArray<PairedDevice> | null>(null);
  const reload = useCallback(async () => {
    try {
      setList(await call((c) => c["devices.list"]()));
    } catch {
      // offline: keep the last count
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const t = setTimeout(() => void reload(), 0);
    return () => clearTimeout(t);
  }, [enabled, reload]);
  return { list, reload };
}

function StatusValue({ ok, text }: { ok: boolean; text: string }) {
  return (
    <View className="flex-row items-center gap-1.5">
      <Dot ok={ok} />
      <Text className="text-[15px] text-ink-40">{text}</Text>
    </View>
  );
}

/** The gateway at the top, like the account card atop iOS Settings. */
function GatewayCard({
  host,
  line,
  ok,
  onPress,
}: {
  host: string;
  line: string;
  ok: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Gateway ${host}, ${line}`}
      onPress={onPress}
      className="mt-2 flex-row items-center gap-3.5 rounded-2xl bg-card py-3.5 pr-3 pl-4 active:bg-pressed"
    >
      <View className="size-12 items-center justify-center rounded-xl bg-panel">
        <Icon icon={Server} size={24} color={colors.ink} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-[18px] leading-6 font-medium" numberOfLines={1}>
          {host}
        </Text>
        <View className="mt-0.5 flex-row items-center gap-1.5">
          <Dot ok={ok} />
          <Text className="shrink text-[13px] text-ink-60" numberOfLines={1}>
            {line}
          </Text>
        </View>
      </View>
      <Icon icon={ChevronRight} size={18} color={colors.ink30} />
    </Pressable>
  );
}
