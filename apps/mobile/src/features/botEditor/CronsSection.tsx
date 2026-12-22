import type { Bot, CronWithRuns } from "@open-bot/contracts";
import { latestThreadOfBot, useActivity } from "@open-bot/client/state/activity";
import {
  ADD_CRON_PROMPT,
  cronTime,
  editCronPrompt,
  RUN_STATUS_LABEL,
  untilLabel,
  useBotCrons,
} from "@open-bot/client/state/crons";
import { setDraft } from "@open-bot/client/state/drafts";
import { toast } from "@open-bot/client/state/toast";
import { ChevronRight, Clock, Plus } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { Button, ConfirmSheet, cx, Icon, Text, Toggle } from "../../components/ui.tsx";
import { navigate } from "../../navigation.ts";
import { useColors } from "../../theme.ts";

/** Web's CronsSection: a bot's crons, set up by asking it in chat. */
export function CronsSection({ bot }: { bot: Bot }) {
  const colors = useColors();
  const threadId = useActivity((s) => latestThreadOfBot(s.threads, bot.id)?.id);
  const { crons, error, setActive, test, remove } = useBotCrons(bot.id);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "test" | "delete"; cron: CronWithRuns } | null>(
    null,
  );
  const ask = (text: string) => {
    if (!threadId) return;
    setDraft(threadId, text);
    navigate("Chat", { threadId });
  };
  return (
    <View className="gap-2">
      <View className="min-h-6 flex-row items-center justify-between pr-1 pl-3.5">
        <Text className="text-[14px] text-ink-60">Crons</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => ask(ADD_CRON_PROMPT)}
          className="flex-row items-center gap-1 rounded-md px-1.5 py-1 active:bg-pressed"
        >
          <Icon icon={Plus} size={14} color={colors.ink60} />
          <Text className="text-[14px] text-ink-60">Add</Text>
        </Pressable>
      </View>
      {error ? <Text className="pl-3.5 text-[14px] text-red">{error}</Text> : null}
      {crons && crons.length === 0 ? (
        <Text className="overflow-hidden rounded-xl border border-line bg-card px-3.5 py-3 text-[15px] leading-[22px] text-ink-60">
          Ask in chat to set up a cron, e.g. "check example.com every 4 hours and tell me if it
          changed".
        </Text>
      ) : null}
      {crons?.map((cron) => {
        const expanded = open === cron.id;
        const next = cron.active ? untilLabel(cron.nextRunAt) : null;
        return (
          <View key={cron.id} className="overflow-hidden rounded-xl border border-line bg-card">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => setOpen(expanded ? null : cron.id)}
              className="flex-row items-center gap-2.5 px-3 py-2.5"
            >
              <Icon icon={Clock} size={16} color={cron.active ? colors.ink60 : colors.ink40} />
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] leading-5" numberOfLines={1}>
                  {cron.name}
                </Text>
                <Text className="text-[14px] leading-[20px] text-ink-60" numberOfLines={1}>
                  {cron.when}
                  {cron.active ? (next ? ` · next ${next}` : "") : " · paused"}
                </Text>
              </View>
              <View style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }}>
                <Icon icon={ChevronRight} size={16} color={colors.ink40} />
              </View>
            </Pressable>
            {expanded ? (
              <View className="gap-3 border-t border-line px-3 pt-2.5 pb-3">
                <View className="flex-row items-center justify-between">
                  <Text className="text-[15px]">Active</Text>
                  <Toggle
                    label="Active"
                    checked={cron.active}
                    onChange={(v) => void setActive(cron.id, v)}
                  />
                </View>
                <Detail label="Schedule">
                  {cron.when} ({cron.schedule}, {cron.timezone})
                </Detail>
                <Detail label="Next run">
                  {cron.active ? cronTime(cron.nextRunAt, cron.timezone) : "Paused"}
                </Detail>
                <Detail label="Instruction">{cron.instruction}</Detail>
                <View className="gap-1">
                  <Text className="text-[13px] text-ink-40">Run history</Text>
                  {cron.runs.length === 0 ? (
                    <Text className="text-[14px] text-ink-40">No runs yet.</Text>
                  ) : (
                    cron.runs.map((run) => (
                      <View key={run.id}>
                        <Text
                          className={cx(
                            "text-[14px]",
                            run.status === "failed" ? "text-red" : "text-ink-60",
                          )}
                        >
                          {cronTime(run.startedAt, cron.timezone)} · {RUN_STATUS_LABEL[run.status]}
                          {run.trigger === "test" ? " · test" : ""}
                        </Text>
                        {run.summary ? (
                          <Text className="text-[14px] text-ink-40" numberOfLines={2}>
                            {run.summary}
                          </Text>
                        ) : null}
                      </View>
                    ))
                  )}
                </View>
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="tonal"
                    onPress={() => setConfirm({ kind: "test", cron })}
                  >
                    Test
                  </Button>
                  <Button size="sm" variant="tonal" onPress={() => ask(editCronPrompt(cron.name))}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onPress={() => setConfirm({ kind: "delete", cron })}
                  >
                    Delete
                  </Button>
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
      <ConfirmSheet
        visible={confirm !== null}
        title={
          confirm?.kind === "test"
            ? `Run "${confirm.cron.name}" now?`
            : `Delete "${confirm?.cron.name ?? ""}"?`
        }
        confirmLabel={confirm?.kind === "test" ? "Run now" : "Delete"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm;
          setConfirm(null);
          if (!c) return;
          if (c.kind === "test")
            void test(c.cron.id).then(() => toast(`Running "${c.cron.name}" now. Watch the chat.`));
          else void remove(c.cron.id);
        }}
      >
        <Text className="text-[15px] leading-[21px] text-ink-60">
          {confirm?.kind === "test"
            ? "The bot does the real work, just as on schedule. Its scheduled runs carry on as before."
            : "The bot stops running it. Its run history goes too."}
        </Text>
      </ConfirmSheet>
    </View>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="gap-0.5">
      <Text className="text-[13px] text-ink-40">{label}</Text>
      <Text className="text-[15px]">{children}</Text>
    </View>
  );
}
