import type { Avatar, Group, GroupPhase } from "@open-bot/contracts";
import { holesFor, TILE_RADIUS, tiles } from "@open-bot/client/avatarCluster";
import { useActivity } from "@open-bot/client/state/activity";
import { View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { useColors } from "../theme.ts";
import { BlobAvatar, type BlobState } from "./BlobAvatar.tsx";

export const PHASE_BLOB: Record<GroupPhase, BlobState> = {
  reading: "thinking",
  working: "working",
  typing: "working",
  waiting: "waiting",
};

export interface ClusterMember {
  readonly id: string;
  readonly avatar: Avatar;
  readonly state?: BlobState | undefined;
}

/**
 * A group's avatar from its bots': up to four members' in one square, with a gap where they meet.
 * Web cuts the gaps out with a CSS mask. React Native has none for views, so they're painted in
 * the colour behind the avatar: `on`, the page's unless it sits on something else.
 */
export function AvatarCluster({
  members,
  size,
  on,
  hopping = false,
}: {
  members: ReadonlyArray<ClusterMember>;
  size: number;
  on?: string | undefined;
  hopping?: boolean;
}) {
  const colors = useColors();
  const layout = tiles(members.length, size);
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      {members.length === 0 ? (
        <View
          className="size-full border border-dashed border-line-strong bg-field"
          style={{ borderRadius: size * TILE_RADIUS }}
        />
      ) : null}
      {layout.map((tile, i) => {
        const member = members[i]!;
        const holes = holesFor(layout, i, size);
        return (
          <View
            key={member.id}
            style={{
              position: "absolute",
              left: tile.x,
              top: tile.y,
              width: tile.size,
              height: tile.size,
              // As web's mask does: nothing outside the tile, neither its hops nor the gaps.
              overflow: holes.length ? "hidden" : "visible",
            }}
          >
            <BlobAvatar
              avatar={member.avatar}
              size={tile.size}
              state={member.state ?? "idle"}
              seed={member.id}
              hopping={hopping}
            />
            {holes.map((h) => (
              <View
                key={`${h.x}:${h.y}`}
                style={{
                  position: "absolute",
                  left: h.x,
                  top: h.y,
                  width: h.size,
                  height: h.size,
                  borderRadius: h.radius,
                  backgroundColor: on ?? colors.panel,
                }}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}

/** A group's avatar: its own if it was given one, else its members' (each showing what it's up to). */
export function GroupAvatar({
  group,
  size,
  on,
  hopping = false,
}: {
  group: Pick<Group, "id" | "avatar" | "memberIds" | "turns">;
  size: number;
  /** The solid colour it sits on (see AvatarCluster). */
  on?: string | undefined;
  hopping?: boolean;
}) {
  const bots = useActivity(useShallow((s) => group.memberIds.map((id) => s.bots[id])));
  if (group.avatar) {
    const phase = group.turns[0]?.phase;
    return (
      <BlobAvatar
        avatar={group.avatar}
        size={size}
        state={phase ? PHASE_BLOB[phase] : "idle"}
        seed={group.id}
        hopping={hopping}
      />
    );
  }
  const members = bots.flatMap((bot): ClusterMember[] => {
    if (!bot) return [];
    const phase = group.turns.find((t) => t.botId === bot.id)?.phase;
    return [{ id: bot.id, avatar: bot.avatar, state: phase ? PHASE_BLOB[phase] : "idle" }];
  });
  return <AvatarCluster members={members} size={size} on={on} hopping={hopping} />;
}
