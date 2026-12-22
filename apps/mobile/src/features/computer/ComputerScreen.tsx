import { useClient } from "@open-bot/client/rpc/hooks";
import {
  defaultDisplay,
  desktopArg,
  loadComputerInfo,
  setComputerTarget,
  useComputerInfo,
  useComputerTarget,
  type Fps,
  type Quality,
  useControlLease,
} from "@open-bot/client/state/computer";
import type { LaunchApp } from "@open-bot/contracts";
import { call } from "@open-bot/client/rpc/gateway";
import { useActivity } from "@open-bot/client/state/activity";
import { toast } from "@open-bot/client/state/toast";
import { Pressable } from "react-native";
import { useIsFocused, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { StatusBar } from "expo-status-bar";
import { Eye, Hand, Minimize2, Monitor, SquareTerminal } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cx, Icon, Spinner, Text } from "../../components/ui.tsx";
import { openHome, type RootStackParams } from "../../navigation.ts";
import { BarButton, DarkSelect, Segmented } from "./chrome.tsx";
import { ControlKeys } from "./ControlKeys.tsx";
import { ScreenStage, useInputQueue } from "./ScreenStage.tsx";
import { TerminalPanel } from "./TerminalPanel.tsx";
import { useKeyboardHeight } from "./useKeyboardHeight.ts";

type Tab = "screen" | "terminal";

const FPS_OPTIONS = [
  { value: "15", label: "15 fps" },
  { value: "30", label: "30 fps" },
  { value: "60", label: "60 fps" },
] as const;
const QUALITY_OPTIONS = [
  { value: "low", label: "Low quality" },
  { value: "medium", label: "Medium quality" },
  { value: "high", label: "High quality" },
] as const;

/**
 * The bot's computer (web's ComputerView), full screen: the live screen and the terminal as two
 * tabs. Opens "Watching" (view only, pinch to zoom); Take control turns touches into mouse input
 * and brings up a keyboard row until "I'm done". Shells keep running after it closes.
 */
const APP_LABELS: Record<LaunchApp, string> = {
  browser: "Browser",
  files: "Files",
  terminal: "Terminal",
};

export function ComputerScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<RootStackParams, "Computer">>();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight();
  const client = useClient();
  const info = useComputerInfo((s) => s.info);
  const error = useComputerInfo((s) => s.error);
  const wide = width - insets.left - insets.right >= ((info?.displays.length ?? 0) > 1 ? 900 : 720);
  const [tab, setTab] = useState<Tab>(route.params?.tab ?? "screen");
  // navigate("Computer", { tab }) while it's already open switches tabs.
  const [paramTab, setParamTab] = useState(route.params?.tab);
  if (route.params?.tab !== paramTab) {
    setParamTab(route.params?.tab);
    if (route.params?.tab) setTab(route.params.tab);
  }
  const [control, setControl] = useState(false);
  // Bots on this desktop pause while you're in control.
  useControlLease(control);
  const [display, setDisplay] = useState<string | null>(null);
  const [fps, setFps] = useState<Fps>(30);
  const [quality, setQuality] = useState<Quality>("medium");
  const [hasFrame, setHasFrame] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const [controlHint, setControlHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const input = useInputQueue();
  const target = useComputerTarget((s) => s.desktop);
  const bots = useActivity((s) => s.bots);
  // Bots with a desktop of their own, for the switcher (as on web).
  const ownDesktops = Object.values(bots)
    .filter((b) => b.computerUse && b.computerDesktop === "own")
    .sort((a, b) => a.name.localeCompare(b.name));
  // Keep the shell views mounted after the terminal is first opened.
  const [terminalMounted, setTerminalMounted] = useState(tab === "terminal");
  if (tab === "terminal" && !terminalMounted) setTerminalMounted(true);

  useEffect(() => {
    if (client) void loadComputerInfo(true);
  }, [client]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setForeground(s === "active"));
    return () => sub.remove();
  }, []);
  useEffect(() => () => clearTimeout(hintTimer.current), []);

  // Losing the connection, leaving the screen tab or backgrounding the app hands control back.
  const screenActive = focused && foreground && client !== null && tab === "screen";
  const [frameClient, setFrameClient] = useState(client);
  if (client !== frameClient || (!screenActive && (control || hasFrame))) {
    setFrameClient(client);
    setControl(false);
    setHasFrame(false);
  }
  // Leaving control (or closing) never leaves a button or key held on the computer.
  const { enqueue, used } = input;
  useEffect(() => {
    if (!control && used.current) enqueue({ _tag: "ReleaseAll" });
  }, [control, enqueue, used]);
  useEffect(
    () => () => {
      if (used.current) enqueue({ _tag: "ReleaseAll" });
    },
    [enqueue, used],
  );

  const shownDisplay = info?.displays.some((d) => d.name === display)
    ? display
    : defaultDisplay(info);

  const takeControl = () => {
    if (!screenActive || !hasFrame || !info?.canControl) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setControl(true);
    setControlHint(true);
    clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setControlHint(false), 3500);
  };
  const close = () => {
    setControl(false);
    if (navigation.canGoBack()) navigation.goBack();
    else openHome();
  };

  const keyboardOpen = keyboardHeight > 0;
  const status = (
    <View
      className={cx(
        "h-7 shrink-0 flex-row items-center gap-1.5 rounded-full px-2.5",
        control ? "bg-purple" : "bg-white/10",
      )}
    >
      <Icon
        icon={control ? Hand : Eye}
        size={14}
        color={control ? "#ffffff" : "rgba(255,255,255,0.8)"}
      />
      <Text className={cx("text-[13px] font-medium", control ? "text-white" : "text-white/80")}>
        {control ? "In control" : "Watching"}
      </Text>
    </View>
  );
  const pickers =
    tab === "screen" ? (
      <>
        {ownDesktops.length ? (
          <DarkSelect
            title="Desktop"
            value={target ?? ""}
            options={[
              { value: "", label: `My desktop · ${info?.hostname ?? "gateway"}` },
              ...ownDesktops.map((b) => ({ value: b.id, label: `${b.name}'s computer` })),
            ]}
            onChange={(next) => {
              setControl(false);
              setHasFrame(false);
              setComputerTarget(next || null);
              void loadComputerInfo(true);
            }}
          />
        ) : null}
        {info?.apps?.length ? (
          <DarkSelect<LaunchApp | "">
            title="Open an app"
            value=""
            options={[
              { value: "", label: "Open…" },
              ...info.apps.map((app) => ({ value: app, label: APP_LABELS[app] })),
            ]}
            onChange={(app) => {
              if (!app) return;
              void call((c) => c["computer.openApp"]({ app, ...desktopArg() })).catch(
                (e: unknown) => toast(e instanceof Error ? e.message : String(e)),
              );
            }}
          />
        ) : null}
        {info && info.displays.length > 1 && shownDisplay ? (
          <DarkSelect
            title="Display"
            value={shownDisplay}
            options={info.displays.map((d) => ({
              value: d.name,
              label: `${d.name} · ${d.width}×${d.height}`,
            }))}
            onChange={(next) => {
              if (next !== shownDisplay) {
                setControl(false);
                setHasFrame(false);
                setDisplay(next);
              }
            }}
          />
        ) : null}
        <DarkSelect
          title="Frame rate"
          value={String(fps) as "15" | "30" | "60"}
          options={FPS_OPTIONS}
          onChange={(v) => setFps(Number(v) as Fps)}
        />
        <DarkSelect
          title="Quality"
          value={quality}
          options={QUALITY_OPTIONS}
          onChange={setQuality}
        />
      </>
    ) : null;
  // Watching: a pill at the bottom (thumb reach); in control, I'm done up top.
  const primary =
    tab === "screen" && control ? (
      <BarButton primary label="I'm done" onPress={() => setControl(false)}>
        I'm done
      </BarButton>
    ) : null;
  const watchPill =
    tab === "screen" && !control ? (
      <View className="items-center px-3 pt-2 pb-2">
        <View className="h-12 flex-row items-center gap-2 rounded-full border border-white/10 bg-[#1f1f1f] py-1 pr-1 pl-4">
          <Eye size={16} color="rgba(255,255,255,0.7)" strokeWidth={1.75} />
          <Text className="text-[15px] font-medium text-white">Watching</Text>
          <View className="mx-1 h-4 w-px bg-white/15" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Take control"
            disabled={!info?.canControl || !hasFrame}
            onPress={takeControl}
            className={cx(
              "h-10 flex-row items-center gap-1.5 rounded-full bg-white px-4 active:opacity-80",
              (!info?.canControl || !hasFrame) && "opacity-40",
            )}
          >
            <Hand size={16} color="#141414" strokeWidth={1.75} />
            <Text className="text-[15px] font-medium text-[#141414]">Take control</Text>
          </Pressable>
        </View>
      </View>
    ) : null;

  return (
    <View className="flex-1 bg-[#0b0b0b]">
      <StatusBar style="light" />
      {/* Dark top bar */}
      <View
        className="bg-computer-bar"
        style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}
      >
        <View className="h-12 flex-row items-center gap-2 px-2">
          <BarButton label="Close computer" icon={Minimize2} onPress={close} />
          <Segmented<Tab>
            value={tab}
            onChange={setTab}
            options={[
              { value: "screen", label: "Screen", icon: Monitor },
              {
                value: "terminal",
                label: "Terminal",
                icon: SquareTerminal,
                disabled: info !== null && !info.canTerminal,
              },
            ]}
          />
          {wide && tab === "screen" ? (
            <>
              {status}
              <Text className="min-w-0 shrink text-[13px] text-white/50" numberOfLines={1}>
                {info?.hostname ?? ""}
              </Text>
            </>
          ) : null}
          <View className="flex-1" />
          {wide ? pickers : null}
          {primary}
        </View>
        {!wide && tab === "screen" ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="h-11 items-center gap-2 px-2"
          >
            {status}
            <Text className="max-w-[140px] text-[13px] text-white/50" numberOfLines={1}>
              {info?.hostname ?? ""}
            </Text>
            {pickers}
          </ScrollView>
        ) : null}
      </View>

      {/* Stage */}
      <View
        className="flex-1"
        style={{
          paddingLeft: insets.left,
          paddingRight: insets.right,
          marginBottom: keyboardHeight,
        }}
      >
        <View className={cx("flex-1", tab !== "screen" && "hidden")}>
          {!info ? (
            <View className="flex-1 items-center justify-center">
              {error ? (
                <Text className="px-6 text-center text-[13px] text-[#ff8a94]">{error}</Text>
              ) : (
                <Spinner color="rgba(255,255,255,0.6)" />
              )}
            </View>
          ) : (
            <ScreenStage
              key={shownDisplay}
              info={info}
              active={screenActive}
              control={control}
              display={shownDisplay}
              fps={fps}
              quality={quality}
              enqueue={enqueue}
              onFrame={() => {
                if (screenActive) setHasFrame(true);
              }}
              onFrameLost={() => {
                setControl(false);
                setHasFrame(false);
              }}
            />
          )}
          {control && controlHint ? (
            <View pointerEvents="none" className="absolute top-2 right-3 left-3 items-center">
              <View className="flex-row items-center gap-2.5 rounded-2xl bg-computer-bar px-3.5 py-2">
                <View className="size-2 rounded-full bg-purple" />
                <Text className="shrink text-[13px] leading-[18px] text-white/60">
                  <Text className="text-[13px] font-medium text-white">You're in control</Text> ·
                  tap to click, drag to select, two fingers to scroll, long-press to right-click
                </Text>
              </View>
            </View>
          ) : null}
          {control && input.error ? (
            <View pointerEvents="none" className="absolute right-3 bottom-3 left-3 items-center">
              <Text
                numberOfLines={1}
                className="overflow-hidden rounded-full bg-[#c21d2e] px-3 py-1 text-[12px] text-white"
              >
                {input.error}
              </Text>
            </View>
          ) : null}
        </View>
        {control ? (
          <View
            style={{ paddingBottom: keyboardOpen ? 0 : insets.bottom }}
            className="bg-computer-bar"
          >
            <ControlKeys enqueue={enqueue} keyboardOpen={keyboardOpen} />
          </View>
        ) : tab === "screen" ? (
          <View style={{ paddingBottom: insets.bottom }}>{watchPill}</View>
        ) : null}

        {terminalMounted ? (
          <View className={cx("flex-1", tab !== "terminal" && "hidden")}>
            <TerminalPanel
              visible={tab === "terminal" && focused && foreground}
              canTerminal={info?.canTerminal ?? true}
              detail={info?.detail ?? ""}
              keyboardHeight={keyboardHeight}
              bottomInset={insets.bottom}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}
