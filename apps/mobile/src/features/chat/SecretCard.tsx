import type { ChatItem } from "@open-bot/client/state/threadReducer";
import { call } from "@open-bot/client/rpc/gateway";
import { errorText } from "@open-bot/client/state/actions";
import { Ban, Check, KeyRound } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button, Icon, TextField } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { Text } from "./Text.tsx";

type SecretItem = Extract<ChatItem, { type: "secret" }>;

/** A bot asking for a secret (web's SecretCard): secure fields, sent straight to the gateway. */
export function SecretCard({ item, threadId }: { item: SecretItem; threadId: string }) {
  const colors = useColors();
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"send" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (item.status) {
    const provided = item.status === "provided";
    return (
      <View className="max-w-[85%] flex-row items-center gap-1.5 px-1">
        <Icon icon={provided ? Check : Ban} size={14} color={colors.ink40} />
        <Text className="text-[14px] text-ink-60">
          {provided ? "Provided" : item.status === "expired" ? "Not answered" : "Declined"}
        </Text>
        <Text className="min-w-0 shrink text-[14px] text-ink-40" numberOfLines={1}>
          · {item.label}
        </Text>
      </View>
    );
  }

  const answer = async (send: boolean) => {
    setBusy(send ? "send" : "decline");
    setError(null);
    try {
      await call((c) =>
        c["threads.provideSecret"]({
          threadId,
          requestId: item.requestId,
          values: send ? values : null,
        }),
      );
      setValues({});
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  };
  const complete = item.fields.every((f) => values[f.name]);

  return (
    <View accessibilityLabel="Secret requested" className="w-full rounded-2xl bg-card p-3">
      <View className="flex-row items-center gap-2">
        <Icon icon={KeyRound} size={16} color={colors.ink60} />
        <Text className="min-w-0 shrink text-[15px] font-semibold">{item.label}</Text>
      </View>
      {item.reason ? (
        <Text className="mt-1 text-[14px] leading-[20px] text-ink-60">{item.reason}</Text>
      ) : null}
      <View className="mt-3 gap-2">
        {item.fields.map((f, i) => (
          <View key={f.name} className="gap-1">
            {item.fields.length > 1 ? (
              <Text className="text-[13.5px] text-ink-60">{f.label}</Text>
            ) : null}
            <TextField
              secureTextEntry
              autoCorrect={false}
              autoCapitalize="none"
              autoComplete="off"
              textContentType="none"
              autoFocus={i === 0}
              accessibilityLabel={f.label}
              value={values[f.name] ?? ""}
              onChangeText={(v) => setValues({ ...values, [f.name]: v })}
              editable={busy === null}
              returnKeyType={i === item.fields.length - 1 ? "done" : "next"}
              onSubmitEditing={() => {
                if (complete && !busy) void answer(true);
              }}
            />
          </View>
        ))}
      </View>
      <Text className="mt-2 text-[13px] leading-[18px] text-ink-40">
        Only the bot's command reads it, from a temporary file. It's never shown in the chat or to
        the AI, and it's deleted when the bot's turn ends.
      </Text>
      {error ? <Text className="mt-2 text-[14px] text-red">{error}</Text> : null}
      <View className="mt-3 flex-row gap-2">
        <Button
          variant="primary"
          loading={busy === "send"}
          disabled={!complete || busy !== null}
          onPress={() => void answer(true)}
        >
          Provide
        </Button>
        <Button
          variant="ghost"
          loading={busy === "decline"}
          disabled={busy !== null}
          onPress={() => void answer(false)}
        >
          Decline
        </Button>
      </View>
    </View>
  );
}
