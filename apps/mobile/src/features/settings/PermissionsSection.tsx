import type { PermissionRule } from "@open-bot/contracts";
import { errorText } from "@open-bot/client/state/actions";
import {
  addPermissionRules,
  loadGatewaySettings,
  removePermissionRule,
  useGatewaySettings,
} from "@open-bot/client/state/gatewaySettings";
import { toast } from "@open-bot/client/state/toast";
import { CircleCheck, CircleX, Trash2 } from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button, CARD, cx, IconButton, Spinner, Text, TextField } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { SettingsPage } from "./parts.tsx";

/** Web's Settings → Permissions: rules that answer a bot's request before you're asked. */
export function PermissionsSection() {
  const settings = useGatewaySettings((s) => s.settings);
  const error = useGatewaySettings((s) => s.error);
  useEffect(() => {
    void loadGatewaySettings();
  }, []);
  const rules = settings?.rules;
  return (
    <SettingsPage title="Permissions">
      <Text className="mt-1 mb-5 px-1 text-[15px] leading-[22px] text-ink-60">
        When a bot asks to run a command or change a file, these rules answer for you. * stands for
        anything (npm run *). Never ask has to cover the whole request, and every command in it.
        Always deny works on any part of it, and wins. Bots with Full access never ask.
      </Text>
      {error ? <Text className="mb-3 px-1 text-[14px] text-red">{error}</Text> : null}
      {!settings ? (
        <View className="items-center py-6">
          <Spinner />
        </View>
      ) : rules === undefined ? (
        <Text className="px-1 text-[15px] text-ink-60">Update the gateway to use rules.</Text>
      ) : (
        <>
          <Group action="allow" title="Never ask" hint="Approved on their own" rules={rules} />
          <Group action="deny" title="Always deny" hint="Refused without asking" rules={rules} />
        </>
      )}
    </SettingsPage>
  );
}

function Group({
  action,
  title,
  hint,
  rules,
}: {
  action: PermissionRule["action"];
  title: string;
  hint: string;
  rules: ReadonlyArray<PermissionRule>;
}) {
  const colors = useColors();
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const mine = rules.filter((r) => r.action === action);
  const Glyph = action === "allow" ? CircleCheck : CircleX;
  const add = () => {
    if (!draft.trim() || saving) return;
    setSaving(true);
    addPermissionRules(action, [draft])
      .then(() => setDraft(""))
      .catch((e: unknown) => toast(errorText(e)))
      .finally(() => setSaving(false));
  };
  return (
    <View className={cx(CARD, "mb-5")}>
      <View className="flex-row items-center gap-2.5 px-4 py-3">
        <Glyph size={19} color={action === "allow" ? colors.green : colors.red} strokeWidth={1.8} />
        <Text className="text-[15px] font-medium">{title}</Text>
        <Text className="text-[14px] text-ink-40">{hint}</Text>
      </View>
      {mine.map((rule) => (
        <View
          key={rule.id}
          className="flex-row items-center gap-2 border-t border-line py-1.5 pr-1.5 pl-11"
        >
          <Text selectable className="flex-1 font-mono text-[15px]" numberOfLines={2}>
            {rule.pattern}
          </Text>
          <IconButton
            label={`Remove ${rule.pattern}`}
            icon={Trash2}
            size={16}
            onPress={() =>
              void removePermissionRule(rule.id).catch((e: unknown) => toast(errorText(e)))
            }
          />
        </View>
      ))}
      <View className="flex-row items-center gap-2 border-t border-line p-2.5">
        <TextField
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={add}
          returnKeyType="done"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={action === "allow" ? "Add rule, e.g. git status" : "e.g. git push --force*"}
          className="min-h-10 flex-1 py-2 font-mono text-[15px]"
        />
        <Button size="sm" variant="primary" disabled={!draft.trim()} loading={saving} onPress={add}>
          Add
        </Button>
      </View>
    </View>
  );
}
