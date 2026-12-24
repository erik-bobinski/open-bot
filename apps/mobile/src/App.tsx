import "../global.css";

import { boot } from "@open-bot/client/rpc/gateway";
import { useGatewayStream } from "@open-bot/client/rpc/hooks";
import { applyActivity } from "@open-bot/client/state/activity";
import { startAttentionWatcher } from "@open-bot/client/state/attention";
import { useConnection } from "@open-bot/client/state/connection";
import { applyGroups, groupsUnavailable } from "@open-bot/client/state/groups";
import { dismissToast, useToast } from "@open-bot/client/state/toast";
import { DarkTheme, DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, Keyboard, Pressable, StatusBar as NativeStatusBar, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppUpdates } from "./appUpdates.ts";
import { BlobAvatar } from "./components/BlobAvatar.tsx";
import { MenuLayer } from "./components/Menu.tsx";
import { Text } from "./components/ui.tsx";
import { BotDetailsScreen } from "./features/botEditor/BotDetailsScreen.tsx";
import { CreateBotScreen } from "./features/botEditor/CreateBotScreen.tsx";
import { ChatScreen } from "./features/chat/ChatScreen.tsx";
import { MessageMenu } from "./features/chat/MessageMenu.tsx";
import { ComputerScreen } from "./features/computer/ComputerScreen.tsx";
import { ConnectScreen } from "./features/connect/ConnectScreen.tsx";
import { ReconnectPill } from "./features/connect/ConnectionStatus.tsx";
import { GroupDetailsScreen } from "./features/groups/GroupDetailsScreen.tsx";
import { GroupSettingsScreen, NewGroupScreen } from "./features/groups/GroupForm.tsx";
import { PairingToast } from "./features/settings/PairingToast.tsx";
import { HomeScreen } from "./features/home/HomeScreen.tsx";
import { SettingsScreen } from "./features/settings/SettingsScreen.tsx";
import { flushPendingNavigation, navigationRef, type RootStackParams } from "./navigation.ts";
import { installMobilePlatform } from "./platform.ts";
import { applyThemePreference, useColors, useIsDark } from "./theme.ts";

installMobilePlatform();
applyThemePreference();
startAttentionWatcher();
boot().catch((error: unknown) => {
  useConnection.setState({
    status: "unconfigured",
    error: error instanceof Error ? error.message : String(error),
  });
});

const Stack = createNativeStackNavigator<RootStackParams>();

export function App() {
  const dark = useIsDark();
  // Signing out / reconnecting swaps whole screens without a navigation event.
  const status = useConnection((s) => s.status);
  useStatusBarResync(dark, status);
  useAppUpdates();
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar style={dark ? "light" : "dark"} />
        <Gate />
        <Toast />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** Same gating as web's App: splash → Connect screen → the app (with a Reconnecting pill). */
function Gate() {
  const status = useConnection((s) => s.status);
  const hasClient = useConnection((s) => s.client !== null);
  const [showConnect, setShowConnect] = useState(false);
  // Once the app is up, a reconnect (or Settings → Retry now) keeps it mounted under the
  // Reconnecting pill instead of dropping back to the splash and closing open screens.
  const [inShell, setInShell] = useState(false);
  const wantShell =
    status === "connected"
      ? true
      : status === "unconfigured" || status === "failed"
        ? false
        : inShell;
  if (wantShell !== inShell) setInShell(wantShell);
  const wantConnect =
    status === "unconfigured" || status === "failed"
      ? true
      : status === "connected"
        ? false
        : showConnect;
  if (wantConnect !== showConnect) setShowConnect(wantConnect);

  if (inShell) return <Shell />;
  if (status === "loading" || (status === "connecting" && !showConnect && !hasClient)) {
    return <Splash />;
  }
  if (
    status === "unconfigured" ||
    status === "failed" ||
    (status === "connecting" && showConnect)
  ) {
    return <ConnectScreen />;
  }
  return <Shell />;
}

function Splash() {
  const url = useConnection((s) => s.settings?.url);
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-panel">
      <BlobAvatar avatar={{ shape: "cat", color: "white" }} size={56} state="thinking" />
      <Text className="text-[15px] text-ink-60">
        {url ? `Connecting to ${url.replace(/^https?:\/\//, "")}…` : "Starting…"}
      </Text>
    </View>
  );
}

/**
 * Presenting a sheet or the full-screen computer makes iOS switch the status bar to light text,
 * and `<StatusBar>` doesn't re-send its style afterwards because it believes nothing changed. That
 * left the roster and chat with white-on-white status bars. Whenever navigation settles on a
 * screen (or the app returns to the foreground, or the keyboard comes or goes), the theme's style
 * is set again directly. Mounted at the root so it also covers the Connect screen. Sheets get the
 * theme's style too (their backdrop is light in light mode); the computer sets its own.
 */
function useStatusBarResync(dark: boolean, status: string) {
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const apply = () => {
      const state = navigationRef.isReady() ? navigationRef.getRootState() : undefined;
      const top = state?.routes[state.index]?.name;
      if (top === "Computer") return;
      NativeStatusBar.setBarStyle(dark ? "light-content" : "dark-content", true);
    };
    // Once right away and again after a dismiss animation has finished.
    const schedule = () => {
      for (const ms of [0, 450, 900, 1600]) timers.push(setTimeout(apply, ms));
    };
    schedule();
    const unsubscribe = navigationRef.addListener("state", schedule);
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") schedule();
    });
    // Showing or hiding the keyboard can flip it too (seen in Expo Go with its dev tools button).
    const keyboard = [
      Keyboard.addListener("keyboardDidShow", schedule),
      Keyboard.addListener("keyboardDidHide", schedule),
    ];
    return () => {
      unsubscribe();
      appState.remove();
      for (const k of keyboard) k.remove();
      for (const t of timers) clearTimeout(t);
    };
  }, [dark, status]);
}

function Shell() {
  const colors = useColors();
  const dark = useIsDark();
  useGatewayStream({
    open: (client) => client["activity.subscribe"](),
    onItem: applyActivity,
    deps: [],
    retryMs: 2000,
  });
  const groupsError = useGatewayStream({
    open: (client) => client["groups.subscribe"](),
    onItem: applyGroups,
    deps: [],
    // An older gateway has no group chats: no hurry to ask again.
    retryMs: 15_000,
  });
  useEffect(() => {
    if (groupsError) groupsUnavailable();
  }, [groupsError]);
  const base = dark ? DarkTheme : DefaultTheme;
  return (
    <View className="flex-1 bg-panel">
      <MenuLayer>
        <NavigationContainer
          ref={navigationRef}
          onReady={flushPendingNavigation}
          theme={{
            ...base,
            colors: {
              ...base.colors,
              background: colors.panel,
              card: colors.panel,
              text: colors.ink,
              border: colors.ink10,
              primary: colors.ink,
            },
          }}
        >
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen name="Home" component={HomeScreen} />
            <Stack.Screen name="Chat" component={ChatScreen} />
            <Stack.Screen
              name="BotDetails"
              component={BotDetailsScreen}
              options={{ presentation: "modal" }}
            />
            <Stack.Screen
              name="CreateBot"
              component={CreateBotScreen}
              options={{ presentation: "modal" }}
            />
            <Stack.Screen
              name="NewGroup"
              component={NewGroupScreen}
              options={{ presentation: "modal" }}
            />
            <Stack.Screen
              name="GroupDetails"
              component={GroupDetailsScreen}
              options={{ presentation: "modal" }}
            />
            <Stack.Screen
              name="GroupSettings"
              component={GroupSettingsScreen}
              options={{ presentation: "modal" }}
            />
            <Stack.Screen
              name="Settings"
              component={SettingsScreen}
              options={{ presentation: "modal" }}
            />
            <Stack.Screen
              name="Computer"
              component={ComputerScreen}
              options={{
                presentation: "fullScreenModal",
                animation: "slide_from_bottom",
                // Dark in both themes. iOS asks the screen on top, whatever <StatusBar> says.
                statusBarStyle: "light",
              }}
            />
          </Stack.Navigator>
        </NavigationContainer>
      </MenuLayer>
      <ReconnectPill />
      <PairingToast />
      <MessageMenu />
    </View>
  );
}

/** One transient message at a time (errors from actions with no inline place to show). */
function Toast() {
  const text = useToast((s) => s.text);
  const id = useToast((s) => s.id);
  const insets = useSafeAreaInsets();
  if (!text) return null;
  return (
    <Animated.View
      key={id}
      entering={FadeInDown.duration(200)}
      exiting={FadeOutDown.duration(150)}
      pointerEvents="box-none"
      className="absolute inset-x-4 items-center"
      style={{ bottom: insets.bottom + 84 }}
    >
      <View
        accessibilityRole="alert"
        className="max-w-[520px] flex-row items-center gap-3 rounded-3xl bg-computer-bar py-2 pr-2 pl-4 shadow-lg"
      >
        <Text className="min-w-0 flex-1 text-[15px] text-white">{text}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={dismissToast}
          className="h-8 justify-center rounded-full px-3"
        >
          <Text className="text-[15px] text-white/70">Dismiss</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}
