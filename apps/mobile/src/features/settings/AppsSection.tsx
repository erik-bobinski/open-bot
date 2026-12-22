import type { AppConnection, AppInput } from "@open-bot/contracts";
import {
  APP_CATALOG,
  APP_CATEGORIES,
  catalogApp,
  checkApp,
  fieldValue,
  inputFromApp,
  newAppInput,
  removeApp,
  saveApp,
  useApps,
  useAppsLoaded,
  withField,
} from "@open-bot/client/apps";
import { errorText } from "@open-bot/client/state/actions";
import { sortBots, useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Folder, Globe, Plus } from "lucide-react-native";
import Svg, { Path } from "react-native-svg";
import { APP_LOGOS, logoInk } from "@open-bot/client/appLogos";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import {
  Button,
  CARD,
  cx,
  Field,
  GroupLabel,
  Icon,
  Spinner,
  Text,
  TextField,
  Toggle,
} from "../../components/ui.tsx";
import { SettingsPage } from "./parts.tsx";

/** Settings stack routes this page pushes (see SettingsScreen). */
export type AppsStackParams = {
  appEditor: { id: string | null; catalogId: string | null };
};
type Nav = NativeStackNavigationProp<AppsStackParams>;

const toolCount = (n: number) => (n === 1 ? "1 tool" : `${n} tools`);

/** The app's mark on its brand colour (Simple Icons), else a letter tile, as on web. */
export function AppIcon({
  input,
  size = 40,
}: {
  input: Pick<AppInput, "name" | "catalogId">;
  size?: number;
}) {
  const entry = catalogApp(input.catalogId);
  const logo = input.catalogId ? APP_LOGOS[input.catalogId] : undefined;
  const Generic =
    input.catalogId === "filesystem" ? Folder : input.catalogId === "fetch" ? Globe : null;
  return (
    <View
      className="items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        backgroundColor: logo?.hex ?? entry?.color ?? "#45454f",
      }}
    >
      {logo ? (
        <Svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56}>
          <Path d={logo.path} fill={logoInk(logo.hex)} />
        </Svg>
      ) : Generic ? (
        <Generic size={size * 0.52} color="#ffffff" strokeWidth={1.75} />
      ) : (
        <Text className="font-semibold text-white" style={{ fontSize: size * 0.42 }}>
          {(input.name.trim()[0] ?? "?").toUpperCase()}
        </Text>
      )}
    </View>
  );
}

/** Web's Connect apps on the phone: the connected apps, then the catalog. */
export function AppsSection() {
  const navigation = useNavigation<Nav>();
  const apps = useAppsLoaded();
  const checks = useApps((s) => s.checks);
  const bots = useActivity((s) => s.bots);
  const connected = new Set((apps ?? []).map((a) => a.catalogId));
  const edit = (id: string | null, catalogId: string | null) =>
    navigation.push("appEditor", { id, catalogId });

  return (
    <SettingsPage title="Connect apps">
      <Text className="mt-1 px-1 text-[15px] leading-[22px] text-ink-60">
        MCP servers your bots can use next to their own tools. A chat picks up changes at its next
        message.
      </Text>
      <GroupLabel>Connected</GroupLabel>
      {apps === null ? (
        <View className="items-center py-6">
          <Spinner />
        </View>
      ) : apps.length === 0 ? (
        <View className={cx(CARD, "px-4 py-3")}>
          <Text className="text-[15px] text-ink-60">No apps yet. Pick one below.</Text>
        </View>
      ) : (
        <View className={CARD}>
          {apps.map((app, i) => (
            <ConnectedRow
              key={app.id}
              app={app}
              first={i === 0}
              check={checks[app.id]}
              scope={
                app.botIds === null
                  ? "All bots"
                  : app.botIds
                      .map((id) => bots[id]?.name)
                      .filter(Boolean)
                      .join(", ") || "No bots"
              }
              onEdit={() => edit(app.id, app.catalogId)}
            />
          ))}
        </View>
      )}
      {APP_CATEGORIES.map((category) => {
        const items = APP_CATALOG.filter((a) => a.category === category);
        if (!items.length) return null;
        return (
          <View key={category}>
            <GroupLabel>{category}</GroupLabel>
            <View className={CARD}>
              {items.map((entry, i) => (
                <View
                  key={entry.id}
                  className={cx(
                    "flex-row items-center gap-3 py-2.5 pr-3 pl-3.5",
                    i > 0 && "border-t border-line",
                  )}
                >
                  <AppIcon input={{ name: entry.name, catalogId: entry.id }} />
                  <View className="min-w-0 flex-1">
                    <Text className="text-[15px] font-medium" numberOfLines={1}>
                      {entry.name}
                    </Text>
                    <Text className="text-[14px] text-ink-60" numberOfLines={2}>
                      {entry.description}
                    </Text>
                  </View>
                  {connected.has(entry.id) ? (
                    <Text className="px-1 text-[14px] text-ink-60">Connected</Text>
                  ) : (
                    <Button size="sm" onPress={() => edit(null, entry.id)}>
                      Connect
                    </Button>
                  )}
                </View>
              ))}
            </View>
          </View>
        );
      })}
      <Pressable
        accessibilityRole="button"
        onPress={() => edit(null, null)}
        className={cx(CARD, "mt-6 flex-row items-center gap-3 px-3.5 py-3 active:bg-pressed")}
      >
        <View className="size-10 items-center justify-center rounded-xl bg-field">
          <Icon icon={Plus} size={20} />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-[15px] font-medium">Custom app</Text>
          <Text className="text-[14px] text-ink-60">
            Any MCP server: a command on the gateway, or a URL.
          </Text>
        </View>
      </Pressable>
    </SettingsPage>
  );
}

function ConnectedRow({
  app,
  first,
  check,
  scope,
  onEdit,
}: {
  app: AppConnection;
  first: boolean;
  check: ReturnType<typeof useApps.getState>["checks"][string] | undefined;
  scope: string;
  onEdit: () => void;
}) {
  return (
    <View
      className={cx(
        "flex-row items-center gap-3 py-2.5 pr-3 pl-3.5",
        !first && "border-t border-line",
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Edit ${app.name}`}
        onPress={onEdit}
        className="min-w-0 flex-1 flex-row items-center gap-3"
      >
        <AppIcon input={app} />
        <View className="min-w-0 flex-1">
          <Text className="text-[15px] font-medium" numberOfLines={1}>
            {app.name}
          </Text>
          <Text className="text-[14px] text-ink-60" numberOfLines={1}>
            {scope}
            {check === "checking"
              ? " · checking…"
              : check
                ? check.ok
                  ? ` · ${toolCount(check.tools.length)}`
                  : ` · ${check.error ?? "didn't start"}`
                : ""}
          </Text>
        </View>
      </Pressable>
      <Button
        size="sm"
        variant="ghost"
        loading={check === "checking"}
        onPress={() => void checkApp(app.id)}
      >
        Check
      </Button>
      <Toggle
        label={`${app.name} on`}
        checked={app.enabled}
        onChange={(enabled) =>
          void saveApp(app.id, { ...inputFromApp(app), enabled }).catch((e: unknown) =>
            toast(errorText(e)),
          )
        }
      />
    </View>
  );
}

/** Connect (or edit) one app: its few fields, which bots get it, and the raw command / URL. */
export function AppEditorPage() {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<RouteProp<AppsStackParams, "appEditor">>();
  const existing = useApps((s) => s.apps?.find((a) => a.id === params.id));
  const entry = catalogApp(existing?.catalogId ?? params.catalogId);
  const [input, setInput] = useState<AppInput>(() =>
    existing ? inputFromApp(existing) : newAppInput(entry),
  );
  const [advanced, setAdvanced] = useState(!entry);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const botMap = useActivity((s) => s.bots);
  const bots = useMemo(() => sortBots(Object.values(botMap)), [botMap]);
  const set = (patch: Partial<AppInput>) => setInput((i) => ({ ...i, ...patch }));
  const id = params.id;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const app = await saveApp(id, input);
      const check = await checkApp(app.id);
      toast(
        check.ok
          ? `${app.name} is connected: ${toolCount(check.tools.length)}.`
          : `${app.name} saved, but it didn't start: ${check.error ?? "unknown error"}`,
      );
      navigation.goBack();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsPage title={id ? input.name || "App" : `Connect ${entry?.name ?? "an app"}`}>
      <View className="mt-2 gap-4">
        <View className="flex-row items-center gap-3">
          <AppIcon input={input} size={48} />
          <Text className="flex-1 text-[15px] leading-[22px] text-ink-60">
            {entry?.description ??
              "Any MCP server: a command the gateway runs, or a URL it talks to."}
          </Text>
        </View>
        <Field label="Name">
          <TextField value={input.name} onChangeText={(name) => set({ name })} />
        </Field>
        {entry?.fields.map((field, i) => (
          <Field
            key={`${field.to}-${field.label}`}
            label={field.label}
            hint={i === entry.fields.length - 1 ? entry.help : undefined}
          >
            <TextField
              value={fieldValue(input, field)}
              placeholder={field.placeholder}
              secureTextEntry={"secret" in field && field.secret === true}
              autoCapitalize="none"
              autoCorrect={false}
              className="font-mono text-[15px]"
              onChangeText={(v) => setInput((cur) => withField(cur, field, v))}
            />
          </Field>
        ))}
        <Field label="Bots">
          <View className="flex-row flex-wrap gap-1.5">
            <Chip
              on={input.botIds === null}
              label="Every bot"
              onPress={() => set({ botIds: input.botIds === null ? [] : null })}
            />
            {bots.map((bot) => {
              const on = input.botIds?.includes(bot.id) ?? false;
              return (
                <Chip
                  key={bot.id}
                  on={on}
                  label={bot.name}
                  avatar={<BlobAvatar avatar={bot.avatar} size={20} state="still" seed={bot.id} />}
                  onPress={() =>
                    set({
                      botIds: on
                        ? (input.botIds ?? []).filter((x) => x !== bot.id)
                        : [...(input.botIds ?? []), bot.id],
                    })
                  }
                />
              );
            })}
          </View>
        </Field>
        <Pressable
          accessibilityRole="button"
          onPress={() => setAdvanced(!advanced)}
          className="self-start py-1"
        >
          <Text className="text-[15px] text-ink-60">
            {advanced ? "Hide details" : "Show command and settings…"}
          </Text>
        </Pressable>
        {advanced ? (
          <View className={cx(CARD, "gap-4 p-4")}>
            <View className="flex-row gap-1.5">
              <Chip
                on={input.transport === "stdio"}
                label="Command"
                onPress={() => set({ transport: "stdio" })}
              />
              <Chip
                on={input.transport === "http"}
                label="URL"
                onPress={() => set({ transport: "http" })}
              />
            </View>
            {input.transport === "stdio" ? (
              <>
                <Field label="Command">
                  <TextField
                    value={input.command}
                    placeholder="npx"
                    autoCapitalize="none"
                    autoCorrect={false}
                    className="font-mono text-[15px]"
                    onChangeText={(command) => set({ command })}
                  />
                </Field>
                <Field label="Arguments" hint="One per line.">
                  <TextField
                    multiline
                    value={input.args.join("\n")}
                    autoCapitalize="none"
                    autoCorrect={false}
                    className="min-h-[72px] font-mono text-[15px]"
                    onChangeText={(v) => set({ args: v.split("\n") })}
                  />
                </Field>
              </>
            ) : (
              <Field label="URL">
                <TextField
                  value={input.url}
                  placeholder="https://example.com/mcp"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  className="font-mono text-[15px]"
                  onChangeText={(url) => set({ url })}
                />
              </Field>
            )}
          </View>
        ) : null}
        {error ? <Text className="text-[14px] text-red">{error}</Text> : null}
        <Button variant="primary" size="lg" loading={saving} onPress={() => void save()}>
          {id ? "Save" : "Connect"}
        </Button>
        {id ? (
          <Button
            variant="danger"
            onPress={() =>
              void removeApp(id)
                .then(() => navigation.goBack())
                .catch((e: unknown) => setError(errorText(e)))
            }
          >
            Remove app
          </Button>
        ) : null}
      </View>
    </SettingsPage>
  );
}

function Chip({
  on,
  label,
  avatar,
  onPress,
}: {
  on: boolean;
  label: string;
  avatar?: React.ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      className={cx(
        "h-9 flex-row items-center gap-1.5 rounded-full px-3.5",
        avatar ? "pl-1.5" : "",
        on ? "bg-primary" : "bg-field active:bg-pressed",
      )}
    >
      {avatar}
      <Text className={cx("text-[15px] font-medium", on ? "text-primary-fg" : "text-ink")}>
        {label}
      </Text>
    </Pressable>
  );
}
