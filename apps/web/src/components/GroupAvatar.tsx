import type { Avatar, Group, GroupPhase } from "@open-bot/contracts";
import { holesFor, TILE_RADIUS, tilePath, tiles } from "@open-bot/client/avatarCluster";
import { useActivity } from "@open-bot/client/state/activity";
import type { CSSProperties } from "react";
import { useShallow } from "zustand/react/shallow";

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

/** A group's avatar from its bots': up to four members' in one square, with a gap where they meet. */
export function AvatarCluster({
  members,
  size,
  className,
}: {
  members: ReadonlyArray<ClusterMember>;
  size: number;
  className?: string | undefined;
}) {
  const layout = tiles(members.length, size);
  return (
    <span
      aria-hidden
      className={["relative inline-block shrink-0", className].filter(Boolean).join(" ")}
      style={{ width: size, height: size }}
    >
      {members.length === 0 ? (
        <span
          className="absolute inset-0 border border-dashed border-line-strong bg-field"
          style={{ borderRadius: size * TILE_RADIUS }}
        />
      ) : null}
      {layout.map((tile, i) => {
        const member = members[i]!;
        const holes = holesFor(layout, i, size);
        const style: CSSProperties = {
          left: tile.x,
          top: tile.y,
          width: tile.size,
          height: tile.size,
          ...(holes.length ? { clipPath: `path(evenodd, "${tilePath(tile.size, holes)}")` } : {}),
        };
        return (
          <span key={member.id} className="absolute block leading-none" style={style}>
            <BlobAvatar
              avatar={member.avatar}
              size={tile.size}
              state={member.state ?? "idle"}
              seed={member.id}
            />
          </span>
        );
      })}
    </span>
  );
}

/** A group's avatar: its own if it was given one, else its members' (each showing what it's up to). */
export function GroupAvatar({
  group,
  size,
  className,
}: {
  group: Pick<Group, "id" | "avatar" | "memberIds" | "turns">;
  size: number;
  className?: string | undefined;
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
        {...(className ? { className } : {})}
      />
    );
  }
  const members = bots.flatMap((bot): ClusterMember[] => {
    if (!bot) return [];
    const phase = group.turns.find((t) => t.botId === bot.id)?.phase;
    return [{ id: bot.id, avatar: bot.avatar, state: phase ? PHASE_BLOB[phase] : "idle" }];
  });
  return <AvatarCluster members={members} size={size} className={className} />;
}
