import type { VaultItem, VaultItemInput, VaultKind } from "@open-bot/contracts";
import { call } from "@open-bot/client/rpc/gateway";
import { errorText } from "@open-bot/client/state/actions";
import { toast } from "@open-bot/client/state/toast";
import { useIsFocused, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { ChevronRight, Eye, EyeOff, Globe, KeyRound, Plus } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import {
  Button,
  CARD,
  cx,
  Field,
  GroupLabel,
  Icon,
  IconButton,
  Spinner,
  Text,
  TextField,
  Toggle,
} from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { SettingsPage } from "./parts.tsx";

/** Settings stack routes this page pushes (see SettingsScreen). */
export type VaultStackParams = {
  vaultEditor: { id: string | null; kind: VaultKind };
};
type Nav = NativeStackNavigationProp<VaultStackParams>;

/** Web's Settings → Vault: logins and secrets your bots can use without seeing them in chat. */
export function VaultSection() {
  const navigation = useNavigation<Nav>();
  const focused = useIsFocused();
  const colors = useColors();
  const [items, setItems] = useState<ReadonlyArray<VaultItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!focused) return;
    call((c) => c["vault.list"]())
      .then((list) => {
        setItems(list);
        setError(null);
      })
      .catch((e: unknown) => setError(errorText(e)));
  }, [focused]);
  const open = (id: string | null, kind: VaultKind) => navigation.push("vaultEditor", { id, kind });

  const group = (kind: VaultKind, title: string) => {
    const list = (items ?? []).filter((i) => i.kind === kind);
    return (
      <>
        <GroupLabel>{title}</GroupLabel>
        <View className={CARD}>
          {list.map((item, i) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={() => open(item.id, item.kind)}
              className={cx(
                "min-h-[56px] flex-row items-center gap-3 py-2.5 pr-3 pl-4 active:bg-pressed",
                i > 0 && "border-t border-line",
              )}
            >
              <View className="size-9 items-center justify-center rounded-xl bg-field">
                <Icon icon={kind === "login" ? Globe : KeyRound} size={18} />
              </View>
              <View className="min-w-0 flex-1">
                <Text
                  className={cx("text-[15px]", kind === "secret" && "font-mono")}
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
                <Text className="text-[14px] text-ink-60" numberOfLines={1}>
                  {kind === "login" ? item.username || item.url || "No username" : "••••••••"}
                  {item.autoUse ? " · no asking" : ""}
                </Text>
              </View>
              <Icon icon={ChevronRight} size={18} color={colors.ink30} />
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            onPress={() => open(null, kind)}
            className={cx(
              "min-h-[52px] flex-row items-center gap-3 px-4 active:bg-pressed",
              list.length > 0 && "border-t border-line",
            )}
          >
            <Icon icon={Plus} size={18} />
            <Text className="text-[15px]">{kind === "login" ? "Add login" : "Add secret"}</Text>
          </Pressable>
        </View>
      </>
    );
  };

  return (
    <SettingsPage title="Vault">
      <Text className="mt-1 px-1 text-[15px] leading-[22px] text-ink-60">
        Logins and secrets your bots can use. A bot gets a value as a private file for one turn, so
        it never shows in the chat; you approve each use unless you let it use one without asking.
      </Text>
      {error ? <Text className="mt-3 px-1 text-[14px] text-red">{error}</Text> : null}
      {items === null && !error ? (
        <View className="items-center py-8">
          <Spinner />
        </View>
      ) : (
        <>
          {group("login", "Logins")}
          {group("secret", "Secrets")}
        </>
      )}
    </SettingsPage>
  );
}

/** Add or edit one item; the eye shows what's saved. */
export function VaultEditorPage() {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<RouteProp<VaultStackParams, "vaultEditor">>();
  const [existing, setExisting] = useState<VaultItem | null>(null);
  const [form, setForm] = useState<VaultItemInput>({
    kind: params.kind,
    name: "",
    url: "",
    username: "",
    secret: "",
    notes: null,
    autoUse: false,
  });
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const login = form.kind === "login";

  useEffect(() => {
    if (!params.id) return;
    call((c) => c["vault.list"]())
      .then((list) => {
        const item = list.find((i) => i.id === params.id);
        if (!item) return;
        setExisting(item);
        setForm({
          kind: item.kind,
          name: item.name,
          url: item.url,
          username: item.username,
          secret: "",
          notes: null,
          autoUse: item.autoUse,
        });
      })
      .catch((e: unknown) => setError(errorText(e)));
  }, [params.id]);

  const reveal = async () => {
    if (show) return setShow(false);
    if (existing && !form.secret) {
      try {
        const saved = await call((c) => c["vault.reveal"]({ id: existing.id }));
        setForm((f) => ({ ...f, secret: saved.secret, notes: f.notes ?? saved.notes }));
      } catch (e) {
        return setError(errorText(e));
      }
    }
    setShow(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await call((c) => c["vault.save"]({ id: existing?.id ?? null, input: form }));
      navigation.goBack();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsPage title={existing ? existing.name : login ? "New login" : "New secret"}>
      <View className="mt-2 gap-4">
        <Field
          label={login ? "Site" : "Name"}
          hint={login ? undefined : "Like an env var, e.g. GITHUB_TOKEN."}
        >
          <TextField
            value={form.name}
            autoCapitalize={login ? "words" : "characters"}
            autoCorrect={false}
            placeholder={login ? "GitHub" : "GITHUB_TOKEN"}
            className={login ? "" : "font-mono"}
            onChangeText={(name) => setForm((f) => ({ ...f, name }))}
          />
        </Field>
        {login ? (
          <>
            <Field label="Address">
              <TextField
                value={form.url}
                keyboardType="url"
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="https://github.com"
                onChangeText={(url) => setForm((f) => ({ ...f, url }))}
              />
            </Field>
            <Field label="Username or email">
              <TextField
                value={form.username}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(username) => setForm((f) => ({ ...f, username }))}
              />
            </Field>
          </>
        ) : null}
        <Field
          label={login ? "Password" : "Value"}
          hint={existing?.hasSecret && !form.secret ? "Saved. Leave empty to keep it." : undefined}
        >
          <View className="flex-row items-center gap-1">
            <TextField
              value={form.secret}
              secureTextEntry={!show}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={existing?.hasSecret ? "••••••••" : undefined}
              className="flex-1 font-mono"
              onChangeText={(secret) => setForm((f) => ({ ...f, secret }))}
            />
            {existing?.hasSecret || form.secret ? (
              <IconButton
                label={show ? "Hide" : "Show"}
                icon={show ? EyeOff : Eye}
                onPress={() => void reveal()}
              />
            ) : null}
          </View>
        </Field>
        <Field label="Notes" hint="Kept with the secret, e.g. recovery codes.">
          <TextField
            multiline
            value={form.notes ?? ""}
            placeholder={
              existing?.hasNotes && form.notes === null ? "Saved notes (tap the eye)" : undefined
            }
            className="min-h-[72px]"
            textAlignVertical="top"
            onChangeText={(notes) => setForm((f) => ({ ...f, notes }))}
          />
        </Field>
        <View className={cx(CARD, "flex-row items-center gap-3 px-4 py-3")}>
          <View className="min-w-0 flex-1">
            <Text className="text-[15px]">Bots can use without asking</Text>
            <Text className="mt-0.5 text-[14px] text-ink-60">
              Off: you approve every use in the chat.
            </Text>
          </View>
          <Toggle
            label="Bots can use without asking"
            checked={form.autoUse}
            onChange={(autoUse) => setForm((f) => ({ ...f, autoUse }))}
          />
        </View>
        {error ? <Text className="text-[14px] text-red">{error}</Text> : null}
        <Button variant="primary" size="lg" loading={saving} onPress={() => void save()}>
          Save
        </Button>
        {existing ? (
          <Button
            variant="danger"
            onPress={() =>
              void call((c) => c["vault.delete"]({ id: existing.id }))
                .then(() => {
                  toast(`Deleted ${existing.name}.`);
                  navigation.goBack();
                })
                .catch((e: unknown) => setError(errorText(e)))
            }
          >
            Delete
          </Button>
        ) : null}
      </View>
    </SettingsPage>
  );
}
