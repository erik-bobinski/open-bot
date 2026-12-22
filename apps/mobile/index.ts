// Must stay first: a synchronous localStorage (SQLite-backed) for the shared client's stores.
import "expo-sqlite/localStorage/install";
import "./src/polyfills.ts";
import "react-native-gesture-handler";
import { registerRootComponent } from "expo";

import { App } from "./src/App.tsx";

registerRootComponent(App);
