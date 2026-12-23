import type { LibraryItem } from "@open-bot/contracts";
import { fileSize } from "@open-bot/client/lib/attachments";
import { normalizeUrl } from "@open-bot/client/rpc/settings";
import { errorText } from "@open-bot/client/state/actions";
import { useConnection } from "@open-bot/client/state/connection";
import {
  isMedia,
  libraryGroups,
  useBotLibrary,
  type LibraryFilter,
} from "@open-bot/client/state/knowledge";
import { toast } from "@open-bot/client/state/toast";
import { Image } from "expo-image";
import { FileText, Music, Search, Video } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { cx, PANE_CARD, Spinner, Text, TEXT_GROWS } from "../../components/ui.tsx";
import { saveFile } from "../../saveFile.ts";
import { useColors } from "../../theme.ts";
import { ImagePreview } from "../chat/ImagePreview.tsx";

/** Web's Library tab: every file in the bot's chats (or the group's), searchable, by Today / …. */
export function LibraryTab({
  id,
  name,
}: {
  /** The bot, or the group chat. */
  id: string;
  /** Who the files were sent to. */
  name: string;
}) {
  const colors = useColors();
  const { items, error } = useBotLibrary(id);
  const settings = useConnection((s) => s.settings);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [preview, setPreview] = useState<LibraryItem | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return libraryGroups(
      (items ?? []).filter(
        (item) =>
          (!q || item.name.toLowerCase().includes(q)) &&
          (filter === "all" || (filter === "media") === isMedia(item)),
      ),
    );
  }, [items, query, filter]);

  const url = (item: LibraryItem) =>
    settings
      ? `${normalizeUrl(settings.url)}/attachments/${encodeURIComponent(item.threadId)}/${encodeURIComponent(item.id)}?token=${encodeURIComponent(settings.token)}`
      : "";

  const save = (item: LibraryItem) => {
    setSaving(item.id);
    saveFile(url(item), item.name, item.mimeType)
      .catch((e: unknown) => toast(`Couldn't get ${item.name}: ${errorText(e)}`))
      .finally(() => setSaving(null));
  };

  return (
    <View className="gap-3">
      <View className="h-11 flex-row items-center rounded-full border border-line bg-card px-3.5">
        <Search size={17} color={colors.ink40} strokeWidth={1.6} />
        <TextInput
          maxFontSizeMultiplier={TEXT_GROWS}
          value={query}
          onChangeText={setQuery}
          placeholder="Search"
          placeholderTextColor={colors.ink40}
          selectionColor={colors.focus}
          accessibilityLabel="Search the library"
          autoCorrect={false}
          className="h-full flex-1 pl-2 text-[16px] text-ink"
        />
      </View>
      <View className="flex-row gap-1.5">
        {(
          [
            ["all", "All"],
            ["media", "Media"],
            ["files", "Files"],
          ] as const
        ).map(([id, label]) => (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityState={{ checked: filter === id }}
            onPress={() => setFilter(id)}
            className={cx(
              "h-8 justify-center rounded-full px-3.5",
              filter === id ? "bg-primary" : "bg-field active:bg-pressed",
            )}
          >
            <Text
              className={cx(
                "text-[15px] font-medium",
                filter === id ? "text-primary-fg" : "text-ink",
              )}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      {error ? <Text className="px-3 text-[14px] text-red">{error}</Text> : null}
      {items === null && !error ? (
        <View className="items-center py-6">
          <Spinner />
        </View>
      ) : null}
      {items !== null && groups.length === 0 ? (
        <View className={cx(PANE_CARD, "px-3.5 py-3")}>
          <Text className="text-[15px] text-ink-60">
            {items.length === 0 ? `Files you send ${name} show up here.` : "Nothing matches."}
          </Text>
        </View>
      ) : null}
      {groups.map((group) => (
        <View key={group.label}>
          <Text className="mb-2 px-3 text-[14px] font-medium text-ink-60">{group.label}</Text>
          <View className={cx(PANE_CARD, "p-1")}>
            {group.items.map((item) => {
              const Kind = item.mimeType.startsWith("audio/")
                ? Music
                : item.mimeType.startsWith("video/")
                  ? Video
                  : FileText;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={item.name}
                  accessibilityState={{ busy: saving === item.id }}
                  disabled={saving !== null}
                  onPress={() => (item.kind === "image" ? setPreview(item) : save(item))}
                  className="min-h-11 flex-row items-center gap-3 rounded-xl px-2.5 py-1.5 active:bg-pressed"
                >
                  {item.kind === "image" ? (
                    <Image
                      source={{ uri: url(item) }}
                      style={{ width: 28, height: 28, borderRadius: 6 }}
                      contentFit="cover"
                    />
                  ) : (
                    <View className="size-7 items-center justify-center rounded-md bg-field">
                      <Kind size={15} color={colors.ink60} strokeWidth={1.6} />
                    </View>
                  )}
                  <Text className="flex-1 text-[15px]" numberOfLines={1}>
                    {item.name}
                  </Text>
                  {saving === item.id ? (
                    <Spinner />
                  ) : (
                    <Text className="text-[13px] text-ink-40">{fileSize(item.size)}</Text>
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
      {preview ? (
        <ImagePreview uri={url(preview)} title={preview.name} onClose={() => setPreview(null)} />
      ) : null}
    </View>
  );
}
