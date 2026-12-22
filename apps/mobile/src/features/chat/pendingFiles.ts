import { encodeBase64 } from "@open-bot/client/lib/attachments";
import type { StashedFile } from "@open-bot/client/state/stash";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File as NativeFile } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";

/**
 * A file waiting in the composer. Its URI is used for previews and its bytes are encoded for
 * the gateway when sending or stashing.
 */
export interface PendingFile {
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly uri: string;
  readonly readBase64: () => Promise<string>;
}

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

const extOf = (path: string): string =>
  /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(path)?.[1]?.toLowerCase() ?? "";

export const isImage = (file: Pick<PendingFile, "mimeType">): boolean =>
  file.mimeType.startsWith("image/");

const base64Size = (b64: string): number =>
  Math.max(
    0,
    Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0),
  );

function fromAsset(asset: ImagePicker.ImagePickerAsset, index: number): PendingFile {
  if (asset.file) {
    const file = asset.file;
    return {
      name: file.name,
      mimeType: file.type || MIME[extOf(file.name)] || "application/octet-stream",
      size: file.size,
      uri: asset.uri,
      readBase64: async () => encodeBase64(new Uint8Array(await file.arrayBuffer())),
    };
  }
  const base64 = asset.base64;
  // iOS exports JPEG bytes for base64 even when the original URI and name end in .heic or .png.
  const isJpeg = Platform.OS === "ios";
  const ext = isJpeg ? "jpg" : extOf(asset.uri) || extOf(asset.fileName ?? "") || "jpg";
  const mimeType = isJpeg ? "image/jpeg" : (MIME[ext] ?? asset.mimeType ?? "image/jpeg");
  const stem = asset.fileName?.replace(/\.[^.]+$/, "") || `Photo ${index + 1}`;
  if (base64 == null) throw new Error(`Couldn’t read ${stem}.`);
  return {
    name: `${stem}.${ext}`,
    mimeType,
    size: base64Size(base64),
    uri: asset.uri,
    readBase64: () => Promise.resolve(base64),
  };
}

const options: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  base64: Platform.OS !== "web",
  quality: 0.9,
  exif: false,
  preferredAssetRepresentationMode:
    ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
};

/** Photo library (multi-select). Null when cancelled. */
export async function pickPhotos(limit: number): Promise<PendingFile[] | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    ...options,
    allowsMultipleSelection: true,
    selectionLimit: Math.max(1, limit),
    orderedSelection: true,
  });
  if (result.canceled) return null;
  return result.assets.map(fromAsset);
}

/** Camera. Null when cancelled; throws when the camera isn't allowed. */
export async function takePhoto(): Promise<PendingFile[] | null> {
  if (Platform.OS !== "web") {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error("Allow camera access in Settings to take a photo.");
  }
  const result = await ImagePicker.launchCameraAsync(options);
  if (result.canceled) return null;
  return result.assets.map(fromAsset);
}

export async function pickDocuments(): Promise<PendingFile[] | null> {
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, base64: false });
  if (result.canceled) return null;
  return result.assets.map(({ name, mimeType, uri, file, size }) => {
    const native = Platform.OS === "web" ? null : new NativeFile(uri);
    return {
      name,
      uri,
      mimeType: mimeType || MIME[extOf(name)] || "application/octet-stream",
      size: size ?? file?.size ?? native?.size ?? 0,
      readBase64: async () => {
        if (native) return native.base64();
        if (file) return encodeBase64(new Uint8Array(await file.arrayBuffer()));
        throw new Error(`Couldn’t read ${name}.`);
      },
    };
  });
}

/**
 * What's on the clipboard: text for the prompt and/or an image to attach. iOS's own edit menu
 * only offers Paste for text, so this is how a copied screenshot gets into a message.
 */
export async function readClipboard(): Promise<{ text: string; files: PendingFile[] }> {
  const [hasImage, hasText] = await Promise.all([
    Clipboard.hasImageAsync().catch(() => false),
    Clipboard.hasStringAsync().catch(() => false),
  ]);
  const text = hasText ? await Clipboard.getStringAsync() : "";
  const files: PendingFile[] = [];
  if (hasImage) {
    const image = await Clipboard.getImageAsync({ format: "png" });
    const base64 = image?.data.replace(/^data:[^,]*,/, "");
    if (base64) {
      files.push({
        name: `Pasted image ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.png`,
        mimeType: "image/png",
        size: base64Size(base64),
        uri: `data:image/png;base64,${base64}`,
        readBase64: () => Promise.resolve(base64),
      });
    }
  }
  return { text, files };
}

// ── stash (data URLs, same entries as web) ───────────────────────────────────
export const toStashed = async (file: PendingFile): Promise<StashedFile> => ({
  name: file.name,
  mimeType: file.mimeType,
  dataUrl: `data:${file.mimeType};base64,${await file.readBase64()}`,
});

export function fromStashed(file: StashedFile): PendingFile {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(file.dataUrl);
  if (!match) throw new Error("Unreadable stashed attachment");
  const [, type = "", isBase64, body = ""] = match;
  const base64 = isBase64 ? body : encodeBase64(new TextEncoder().encode(decodeURIComponent(body)));
  const mimeType = file.mimeType || type || "application/octet-stream";
  return {
    name: file.name,
    mimeType,
    size: base64Size(base64),
    uri: `data:${mimeType};base64,${base64}`,
    readBase64: () => Promise.resolve(base64),
  };
}
