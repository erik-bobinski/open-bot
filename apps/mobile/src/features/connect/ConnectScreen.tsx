import { platform } from "@open-bot/client/platform";
import { connectWith, retryNow } from "@open-bot/client/rpc/gateway";
import { formatCode, usePairing } from "@open-bot/client/rpc/pairing";
import { explainProbe, needsUpdate, probeAuth } from "@open-bot/client/rpc/probe";
import {
  draftSettings,
  EXAMPLE_GATEWAY_URL,
  INSTALL_GATEWAY,
  normalizeUrl,
} from "@open-bot/client/rpc/settings";
import { useConnection } from "@open-bot/client/state/connection";
import * as Clipboard from "expo-clipboard";
import { Eye, EyeOff } from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { updateNow } from "../../appUpdates.ts";
import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { Button, Field, IconButton, Spinner, Text, TextField } from "../../components/ui.tsx";
import { useRetryCountdown } from "./ConnectionStatus.tsx";

/** Port of web's ConnectScreen: pairing by code is the way in, a raw token is the fallback. */
export function ConnectScreen() {
  const status = useConnection((s) => s.status);
  const error = useConnection((s) => s.error);
  const current = useConnection((s) => s.settings);
  const countdown = useRetryCountdown();
  const insets = useSafeAreaInsets();
  const [draft] = useState(() => current ?? draftSettings());
  const [url, setUrl] = useState(draft.url);
  const [token, setToken] = useState(draft.token);
  const [reveal, setReveal] = useState(false);
  const [mode, setMode] = useState<"pair" | "token">(draft.token ? "token" : "pair");
  const pairing = usePairing(url);

  useEffect(() => {
    if (url) return;
    if (pairing.url) {
      setUrl(pairing.url); // waiting on a request from before the app was closed
      return;
    }
    void platform()
      .defaultUrl()
      .then((d) => {
        if (d) setUrl((current) => current || d);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on first mount
  }, []);

  const [why, setWhy] = useState<{ key: string; text: string; old: boolean } | null>(null);
  const trying = status === "connecting";
  const failedKey = status === "failed" && current ? `${current.url}|${current.token}` : null;
  useEffect(() => {
    if (!failedKey || !current) return;
    let cancelled = false;
    void probeAuth(current).then((result) => {
      if (!cancelled)
        setWhy({
          key: failedKey,
          text: explainProbe(result, current.url),
          old: needsUpdate(result),
        });
    });
    return () => {
      cancelled = true;
    };
  }, [failedKey, current]);

  const submit = () => {
    const normalized = normalizeUrl(url);
    if (!normalized || !token.trim()) return;
    void connectWith({ url: normalized, token: token.trim() });
  };

  const reason = why && why.key === failedKey ? why : null;
  const explanation = reason?.text ?? null;
  const showError = (status === "failed" || status === "unconfigured") && (explanation ?? error);

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-panel"
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      // The inset sits outside the scroller so content scrolls away below the status bar, not
      // under the clock (the page outgrows the screen once the pairing card shows).
      style={{ paddingTop: insets.top }}
    >
      {/* Settings → Change lands here with the old URL and token still saved: offer the way back. */}
      {status === "unconfigured" && current?.token ? (
        <View className="flex-row px-2 pt-1">
          <Button variant="ghost" size="sm" onPress={retryNow}>
            Cancel
          </Button>
        </View>
      ) : null}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="grow justify-center px-6"
        contentContainerStyle={{ paddingTop: 32, paddingBottom: insets.bottom + 32 }}
      >
        <View className="w-full max-w-[400px] self-center">
          <View className="mb-8 items-center">
            <BlobAvatar avatar={{ shape: "cat", color: "white" }} size={64} state="idle" />
            <Text className="mt-4 text-center text-[24px] leading-8 font-semibold">
              Connect to your gateway
            </Text>
            <Text className="mt-1 text-center text-[15px] leading-5 text-ink-60">
              The open-bot gateway on your home server.
            </Text>
          </View>

          <View className="gap-4">
            <Field label="Gateway URL">
              <TextField
                value={url}
                onChangeText={setUrl}
                placeholder={EXAMPLE_GATEWAY_URL}
                autoComplete="url"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                textContentType="URL"
                returnKeyType="go"
                onSubmitEditing={() => (mode === "pair" ? void pairing.start() : submit())}
                autoFocus={!url}
              />
            </Field>
            {mode === "pair" ? (
              <PairPanel url={url} pairing={pairing} />
            ) : (
              <>
                <Field
                  label="Access token"
                  hint="Saved in this phone's Keychain. Get one by pairing, or from the gateway host."
                >
                  <View className="relative justify-center">
                    <TextField
                      className="pr-12 font-mono text-[15px]"
                      value={token}
                      onChangeText={setToken}
                      secureTextEntry={!reveal}
                      autoCapitalize="none"
                      autoCorrect={false}
                      textContentType="password"
                      returnKeyType="go"
                      onSubmitEditing={submit}
                      autoFocus={!!url && !token}
                    />
                    <View className="absolute right-1">
                      <IconButton
                        label={reveal ? "Hide token" : "Show token"}
                        icon={reveal ? EyeOff : Eye}
                        size={18}
                        onPress={() => setReveal((r) => !r)}
                      />
                    </View>
                  </View>
                </Field>

                {showError ? (
                  <View accessibilityRole="alert" className="rounded-xl bg-red-soft px-3.5 py-3">
                    <Text className="text-[15px] leading-[22px] text-red">
                      {explanation ?? error}
                    </Text>
                    {reason?.old ? (
                      <UpdateNow />
                    ) : status === "failed" ? (
                      <View className="mt-1 flex-row items-center gap-1.5">
                        {explanation ? null : <Spinner />}
                        <Text className="text-[14px] text-ink-60">
                          Trying again{countdown ? ` in ${countdown}s` : "…"}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                <Button
                  variant="primary"
                  size="lg"
                  loading={trying}
                  disabled={!url.trim() || !token.trim()}
                  onPress={submit}
                >
                  {status === "failed" ? "Connect again" : "Connect"}
                </Button>
              </>
            )}
            <Pressable
              accessibilityRole="button"
              className="self-center px-2 py-2"
              onPress={() => {
                pairing.cancel();
                setMode((m) => (m === "pair" ? "token" : "pair"));
              }}
            >
              <Text className="text-[15px] text-ink-60">
                {mode === "pair"
                  ? "Use an access token instead"
                  : "Request access with a code instead"}
              </Text>
            </Pressable>
          </View>

          <View className="mt-6 rounded-2xl bg-card px-4 py-3.5">
            <Text className="text-[15px] font-medium">No gateway yet?</Text>
            <Text className="mt-0.5 text-[14.5px] leading-[20px] text-ink-60">
              It runs on a Linux machine that stays on, with your Codex, Claude or Antigravity
              login. Run this there, and paste the URL it gives you here:
            </Text>
            <Text
              selectable
              className="mt-2 rounded-lg bg-panel px-2.5 py-2 font-mono text-[13px] leading-[19px]"
            >
              {INSTALL_GATEWAY}
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** This app is too old for its gateway: the way out, right where it says so. */
function UpdateNow() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <View className="mt-2.5 items-start gap-2">
      <Button
        size="sm"
        loading={busy}
        onPress={() => {
          setBusy(true);
          setProblem(null);
          void updateNow().then((said) => {
            setProblem(said);
            setBusy(false);
          });
        }}
      >
        Update Open Bot
      </Button>
      {problem ? <Text className="text-[14px] leading-5 text-ink-60">{problem}</Text> : null}
    </View>
  );
}

function PairPanel({ url, pairing }: { url: string; pairing: ReturnType<typeof usePairing> }) {
  const { state } = pairing;
  const [copied, setCopied] = useState(false);
  if (state.phase === "waiting") {
    const code = formatCode(state.ticket.code);
    const command = `open-bot-gateway pair approve ${code}`;
    return (
      <View className="items-center rounded-3xl bg-card p-5" accessibilityLiveRegion="polite">
        <Text className="text-[15px] text-ink-60">Your pairing code</Text>
        <Text
          selectable
          className="mt-1 font-mono text-[34px] leading-10 font-semibold tracking-[4px]"
        >
          {code}
        </Text>
        <Text className="mt-3 text-center text-[15px] leading-[22px] text-ink-60">
          Approve it in Settings → Devices on a device that's already connected, or on the gateway
          host:
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Copies the command"
          onPress={() => {
            void Clipboard.setStringAsync(command).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="mt-2 w-full rounded-xl bg-panel px-3 py-2"
        >
          <Text selectable className="text-center font-mono text-[14px]">
            {command}
          </Text>
          <Text className="mt-0.5 text-center text-[13px] text-ink-40">
            {copied ? "Copied" : "Tap to copy"}
          </Text>
        </Pressable>
        <View className="mt-4 flex-row items-center gap-2">
          <Spinner />
          <Text className="text-[15px] text-ink-60">Waiting for approval…</Text>
        </View>
        <Button variant="ghost" size="sm" className="mt-2" onPress={pairing.cancel}>
          Cancel
        </Button>
      </View>
    );
  }
  return (
    <>
      {state.phase === "failed" ? (
        <View accessibilityRole="alert" className="rounded-xl bg-red-soft px-3.5 py-3">
          <Text className="text-[15px] leading-[22px] text-red">{state.message}</Text>
        </View>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        loading={state.phase === "requesting"}
        disabled={!url.trim()}
        onPress={() => {
          // The code and how to approve it take the keyboard's place.
          Keyboard.dismiss();
          void pairing.start();
        }}
      >
        {state.phase === "failed" ? "Request again" : "Request access"}
      </Button>
      <Text className="-mt-1 text-center text-[14px] leading-[20px] text-ink-40">
        You'll get a short code to approve from a device that's already connected.
      </Text>
    </>
  );
}
