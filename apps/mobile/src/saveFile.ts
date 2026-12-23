import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { Linking, Platform, Share } from "react-native";

import { safeFileName } from "./fileName.ts";

/**
 * Hands a file from the gateway to the phone: the share sheet on iOS (Save to Files, Quick Look,
 * another app), a folder you pick on Android. The app fetches it itself. Never open `url` in the
 * browser: this device's token is in it, and would stay in the browser's history.
 */
export async function saveFile(url: string, name: string, mimeType: string): Promise<void> {
  if (Platform.OS === "web") {
    const response = await fetch(url, { referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error("Download failed");
    await Linking.openURL(URL.createObjectURL(await response.blob()));
    return;
  }
  // Android asks where first: turning that down shouldn't cost the download.
  const target = Platform.OS === "android" ? await pickFolder() : null;
  if (Platform.OS === "android" && !target) return;
  const folder = new Directory(Paths.cache, `file-${randomUUID()}`);
  folder.create();
  try {
    const file = await File.downloadFileAsync(url, new File(folder, safeFileName(name)));
    if (target) target.createFile(safeFileName(name), mimeType).write(await file.bytes());
    else await Share.share({ url: file.uri });
  } finally {
    folder.delete();
  }
}

/** Null: turned down. */
const pickFolder = () => Directory.pickDirectoryAsync().catch(() => null);
