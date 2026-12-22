import { disconnect } from "@open-bot/client/rpc/gateway";
import { defaultDeviceName } from "@open-bot/client/rpc/pairing";
import { useConnection } from "@open-bot/client/state/connection";
import { findThisDevice } from "@open-bot/client/state/devices";
import { Platform } from "react-native";

import { forgetToken } from "../../platform.ts";
import { unregisterPush } from "../../push.ts";

/** This phone's entry in `devices.list`, or null (owner token / can't tell). */
export const thisDevice = async (): Promise<string | null> =>
  findThisDevice(await defaultDeviceName());

/** Forget the local token and return to Connect with the gateway URL filled in. */
export async function signOut(): Promise<void> {
  const settings = useConnection.getState().settings;
  await unregisterPush(settings);
  if (Platform.OS !== "web") await forgetToken();
  useConnection.setState({
    settings: settings ? { url: settings.url, token: "" } : null,
    serverInfo: null,
    error: null,
  });
  disconnect();
}
