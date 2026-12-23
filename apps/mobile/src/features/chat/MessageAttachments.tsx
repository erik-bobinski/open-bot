import type { AttachmentRef } from "@open-bot/contracts";
import { fileSize } from "@open-bot/client/lib/attachments";
import { normalizeUrl } from "@open-bot/client/rpc/settings";
import { useConnection } from "@open-bot/client/state/connection";
import { Image } from "expo-image";
import { Download, FileText } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { cx, Icon, Spinner } from "../../components/ui.tsx";
import { saveFile } from "../../saveFile.ts";
import { useColors } from "../../theme.ts";
import { ImagePreview } from "./ImagePreview.tsx";
import { Text } from "./Text.tsx";

/** A sent message's files (web's MessageAttachments): image thumbnails, then file rows. */
export function MessageAttachments({
  files,
  threadId,
}: {
  files: readonly AttachmentRef[];
  threadId: string;
}) {
  const settings = useConnection((s) => s.settings);
  const [preview, setPreview] = useState<AttachmentRef | null>(null);
  const [gridWidth, setGridWidth] = useState(0);
  if (!settings) return null;

  const base = `${normalizeUrl(settings.url)}/attachments/${encodeURIComponent(threadId)}`;
  const url = (file: AttachmentRef) =>
    `${base}/${encodeURIComponent(file.id)}?token=${encodeURIComponent(settings.token)}`;
  const images = files.filter((file) => file.kind === "image");
  const grid = images.length > 1;

  return (
    <>
      {images.length ? (
        <View
          className={cx("gap-1.5", grid && "flex-row flex-wrap")}
          onLayout={grid ? (e) => setGridWidth(e.nativeEvent.layout.width) : undefined}
        >
          {images.map((file) =>
            grid ? (
              <Pressable
                key={file.id}
                accessibilityRole="button"
                accessibilityLabel={`View ${file.name}`}
                onPress={() => setPreview(file)}
                className="overflow-hidden rounded-xl bg-card active:opacity-85"
                // Whole points: half a point rounds up to the next pixel, and two no longer fit a row.
                style={{
                  width: gridWidth > 6 ? Math.floor((gridWidth - 6) / 2) : "48%",
                  aspectRatio: 1,
                }}
              >
                <Image
                  source={{ uri: url(file) }}
                  // Fill the square; the full image is a tap away.
                  contentFit="cover"
                  accessibilityLabel={file.name}
                  style={{ width: "100%", height: "100%" }}
                />
              </Pressable>
            ) : (
              <SingleImage
                key={file.id}
                file={file}
                uri={url(file)}
                onPress={() => setPreview(file)}
              />
            ),
          )}
        </View>
      ) : null}
      {files
        .filter((file) => file.kind === "file")
        .map((file) => (
          <FileDownload key={file.id} file={file} url={url(file)} />
        ))}
      <ImagePreview
        uri={preview ? url(preview) : null}
        title={preview?.name ?? ""}
        onClose={() => setPreview(null)}
      />
    </>
  );
}

/**
 * One image at its own shape: as wide as the column allows and at most 320pt tall, right-aligned
 * like the message bubble. (A fixed full-width box left a tall screenshot as a thin strip between
 * wide grey bars.)
 */
const MAX_IMAGE_HEIGHT = 320;
function SingleImage({
  file,
  uri,
  onPress,
}: {
  file: AttachmentRef;
  uri: string;
  onPress: () => void;
}) {
  const [aspect, setAspect] = useState(4 / 3);
  const [column, setColumn] = useState(0);
  const width = column ? Math.min(column, MAX_IMAGE_HEIGHT * aspect) : 0;
  const height = width ? width / aspect : 160;
  return (
    <View className="w-full items-end" onLayout={(e) => setColumn(e.nativeEvent.layout.width)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View ${file.name}`}
        onPress={onPress}
        className="overflow-hidden rounded-xl bg-card active:opacity-85"
        style={{ width: width || "100%", height }}
      >
        <Image
          source={{ uri }}
          contentFit="cover"
          accessibilityLabel={file.name}
          onLoad={(e) => {
            if (e.source.width && e.source.height) setAspect(e.source.width / e.source.height);
          }}
          style={{ width: "100%", height: "100%" }}
        />
      </Pressable>
    </View>
  );
}

/** Fetches the file and hands it to the phone (web downloads it in place). */
function FileDownload({ file, url }: { file: AttachmentRef; url: string }) {
  const colors = useColors();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <View className="min-w-0">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Download ${file.name}`}
        accessibilityState={{ busy }}
        disabled={busy}
        onPress={() => {
          setError(false);
          setBusy(true);
          saveFile(url, file.name, file.mimeType)
            .catch(() => setError(true))
            .finally(() => setBusy(false));
        }}
        className="min-w-0 flex-row items-center gap-2.5 rounded-xl border border-ink-15 bg-panel px-3 py-2 active:bg-inset"
      >
        <Icon icon={FileText} size={20} color={colors.ink60} />
        <View className="min-w-0 flex-1">
          <Text className="text-[14px]" numberOfLines={1}>
            {file.name}
          </Text>
          <Text className="text-[13px] text-ink-60">{fileSize(file.size)}</Text>
        </View>
        {busy ? <Spinner /> : <Icon icon={Download} size={16} color={colors.ink60} />}
      </Pressable>
      {error ? (
        <Text accessibilityRole="alert" className="mt-1 text-[13px] text-ink-60">
          Couldn’t download this file.
        </Text>
      ) : null}
    </View>
  );
}
