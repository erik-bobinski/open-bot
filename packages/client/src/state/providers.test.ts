import type { ProviderStatus } from "@open-bot/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useConnection } from "./connection.ts";
import { useProviders } from "./providers.ts";

const at = (url: string, token = "a") => useConnection.setState({ settings: { url, token } });
const list: ReadonlyArray<ProviderStatus> = [];

describe("the list of agents and models", () => {
  beforeEach(() => {
    at("https://one.example");
    useProviders.setState({ list });
  });

  it("isn't another gateway's", () => {
    at("https://two.example");
    expect(useProviders.getState().list).toBeNull();
  });

  it("stays when the same gateway gets a new token", () => {
    at("https://one.example", "b");
    expect(useProviders.getState().list).toBe(list);
  });
});
