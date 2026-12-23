const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_FILES = 10;
const BASE64_CHUNK = 3 * 8192;

export function validateAttachments<T extends Pick<File, "name" | "size">>(
  existing: number,
  incoming: readonly T[],
): { accepted: T[]; error: string | null } {
  const accepted: T[] = [];
  let error: string | null = null;
  for (const file of incoming) {
    if (file.size > MAX_BYTES) error ??= `${file.name} exceeds the 25 MB limit.`;
    else if (existing + accepted.length >= MAX_FILES)
      error ??= "Attach up to 10 files per message.";
    else accepted.push(file);
  }
  return { accepted, error };
}

/**
 * The files to attach from a paste. A spreadsheet or document puts a picture of what's copied beside
 * its text, and there it's the text that's wanted; a picture without a file of its own is always
 * called "image.png".
 */
export const pastedFiles = <T extends Pick<File, "name">>(
  files: readonly T[],
  text: string,
): T[] => (text && files.every((file) => file.name === "image.png") ? [] : [...files]);

export function encodeBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + BASE64_CHUNK))));
  }
  return chunks.join("");
}

export function fileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
