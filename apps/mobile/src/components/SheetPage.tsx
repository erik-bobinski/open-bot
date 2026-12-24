import { useNavigation, useNavigationState } from "@react-navigation/native";
import { ChevronLeft, X } from "lucide-react-native";
import type { ComponentRef, ReactNode, RefObject } from "react";
import { ScrollView, View } from "react-native";

import { SheetHeader } from "./SheetHeader.tsx";
import { IconButton } from "./ui.tsx";

/** Back to the page before, or out of the sheet from its first one. */
export function LeaveButton() {
  const navigation = useNavigation();
  const first = useNavigationState((state) => state.index === 0);
  return (
    <IconButton
      label={first ? "Close" : "Back"}
      icon={first ? X : ChevronLeft}
      size={first ? 22 : 26}
      round
      onPress={() => navigation.goBack()}
    />
  );
}

/** A page of a sheet that has several (a bot's details, a group's), scrolling under its header. */
export function SheetPage({
  title,
  action,
  scroll,
  children,
}: {
  title?: string;
  /** On the right of the header. */
  action?: ReactNode;
  scroll?: RefObject<ComponentRef<typeof ScrollView> | null>;
  children: ReactNode;
}) {
  return (
    <View className="flex-1 bg-panel">
      <SheetHeader {...(title ? { title } : {})} left={<LeaveButton />}>
        {action}
      </SheetHeader>
      <ScrollView
        ref={scroll}
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="gap-5 px-4 pb-10"
      >
        {children}
      </ScrollView>
    </View>
  );
}
