import { downloadBlob } from "../features/computer/recorder.ts";

/**
 * Saves a file from the gateway. A plain link won't do: in the desktop app the gateway is another
 * site, so it would open in the browser, with this device's token in the address.
 */
export async function saveFile(url: string, name: string): Promise<void> {
  const response = await fetch(url, { referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error("Download failed");
  downloadBlob(await response.blob(), name);
}
