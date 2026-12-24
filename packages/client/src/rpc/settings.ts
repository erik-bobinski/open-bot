import { PROTOCOL_VERSION } from "@open-bot/contracts";

import { platform } from "../platform.ts";

export interface ConnectionSettings {
  readonly url: string;
  readonly token: string;
}

export const EXAMPLE_GATEWAY_URL = "https://my-server.your-tailnet.ts.net:8448";

/** Installs a gateway, on the machine it's run on (install.sh in the repository). */
export const INSTALL_GATEWAY =
  "curl -fsSL https://raw.githubusercontent.com/erik-bobinski/open-bot/main/install.sh | sh";

/** Where the access token lives — for the Connect screen's hint. */
export const settingsSource = () => platform().kind;

export const loadSettings = (): Promise<ConnectionSettings | null> => platform().loadSettings();
export const draftSettings = (): ConnectionSettings => platform().draftSettings();
export const saveSettings = (settings: ConnectionSettings): Promise<void> =>
  platform().saveSettings(settings);

/** Also takes an address copied from a browser that has a chat open (`…/#thread=…`). */
export function normalizeUrl(input: string): string {
  let url = input
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
  if (url && !/^[a-z]+:\/\//i.test(url)) url = `https://${url}`;
  return url;
}

export const socketUrl = (settings: ConnectionSettings): string =>
  `${normalizeUrl(settings.url).replace(/^http/, "ws")}/ws?token=${encodeURIComponent(settings.token)}&v=${PROTOCOL_VERSION}`;
