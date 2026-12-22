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
