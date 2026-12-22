import type { Card, CardTone } from "@open-bot/contracts";
import { progressShare, progressTone, trendPath, useSiteIcon } from "@open-bot/client/state/cards";
import { Image } from "expo-image";
import { ArrowUpRight, Check, X } from "lucide-react-native";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { cx, Icon } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { Text } from "./Text.tsx";

const DOT: Record<CardTone, string> = {
  neutral: "bg-ink-40",
  good: "bg-green",
  warn: "bg-orange",
  bad: "bg-red",
};
const BADGE: Record<CardTone, readonly [fill: string, text: string]> = {
  neutral: ["bg-ink-10", "text-ink-60"],
  good: ["bg-green-soft", "text-green"],
  warn: ["bg-ink-10", "text-orange"],
  bad: ["bg-red-soft", "text-red"],
};
const FILL = { neutral: "bg-ink", good: "bg-green", bad: "bg-red" } as const;
const open = (url: string) => void Linking.openURL(url).catch(() => undefined);

/** What a bot shows with `show_card` (web's CardView): a delivery, a price, a build… */
export function CardView({ card }: { card: Card }) {
  const colors = useColors();
  return (
    <View className="w-full gap-3.5 rounded-[20px] bg-bubble-bot p-4">
      <View className="flex-row items-center gap-2.5">
        <SiteIcon name={card.source.name} site={card.source.site} />
        <Text className="min-w-0 flex-1 text-[15px] font-medium" numberOfLines={1}>
          {card.source.name}
          {card.source.site ? (
            <Text className="text-[14px] font-normal text-ink-60">{`  ${card.source.site}`}</Text>
          ) : null}
        </Text>
        {card.status ? (
          <View className={cx("rounded-full px-2 py-0.5", BADGE[card.status.tone][0])}>
            <Text
              className={cx("text-[13px] leading-[18px] font-medium", BADGE[card.status.tone][1])}
            >
              {card.status.text}
            </Text>
          </View>
        ) : null}
      </View>
      <View className="gap-0.5">
        <Text className="text-[17px] leading-[22px] font-semibold">{card.title}</Text>
        {card.subtitle ? (
          <Text className="text-[15px] leading-5 text-ink-60">{card.subtitle}</Text>
        ) : null}
        {card.detail ? (
          <Text className="text-[14px] leading-[20px] text-ink-40">{card.detail}</Text>
        ) : null}
      </View>
      {card.progress ? <Progress progress={card.progress} /> : null}
      {card.trend.length > 1 ? <Trend values={card.trend} /> : null}
      {card.fields.length ? (
        <View className="flex-row flex-wrap gap-y-2.5">
          {card.fields.map((f) => (
            <View key={f.label} className="w-1/2 pr-3">
              <Text className="text-[13px] leading-[18px] text-ink-60">{f.label}</Text>
              <Text className="text-[15px] leading-5">{f.value}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {card.items.length ? (
        <View className="-mx-2">
          {card.items.map((item, i) => (
            <Pressable
              key={i}
              disabled={!item.url}
              accessibilityRole={item.url ? "link" : undefined}
              onPress={() => open(item.url)}
              className="flex-row gap-2.5 rounded-xl px-2 py-1.5 active:bg-hover"
            >
              <View className={cx("mt-1.5 size-2 rounded-full", DOT[item.tone])} />
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] leading-5">{item.title}</Text>
                {item.detail ? (
                  <Text className="text-[14px] leading-[20px] text-ink-60">{item.detail}</Text>
                ) : null}
              </View>
              {item.url ? <Icon icon={ArrowUpRight} size={16} color={colors.ink40} /> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      {card.links.length ? (
        <View className="flex-row flex-wrap gap-2">
          {card.links.map((l) => (
            <Pressable
              key={l.url}
              accessibilityRole="link"
              onPress={() => open(l.url)}
              className="h-11 min-w-[40%] flex-1 items-center justify-center rounded-full bg-ink-10 px-4 active:bg-pressed"
            >
              <Text className="text-[15px] font-medium" numberOfLines={1}>
                {l.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** The site's own logo; its first letter until that's here, or when it has none. */
function SiteIcon({ name, site }: { name: string; site: string }) {
  const url = useSiteIcon(site);
  const [shown, setShown] = useState<string | null>(null);
  return (
    <View className="size-7 items-center justify-center overflow-hidden rounded-lg bg-ink-10">
      {url && shown === url ? null : (
        <Text className="text-[14px] font-semibold text-ink-60">{name[0]?.toUpperCase()}</Text>
      )}
      {url ? (
        <Image
          source={{ uri: url }}
          contentFit="contain"
          onLoad={() => setShown(url)}
          onError={() => setShown(null)}
          style={{ position: "absolute", width: 28, height: 28, opacity: shown === url ? 1 : 0 }}
        />
      ) : null}
    </View>
  );
}

function Progress({ progress }: { progress: NonNullable<Card["progress"]> }) {
  const colors = useColors();
  const { steps, current } = progress;
  const tone = progressTone(progress);
  const End = tone === "good" ? Check : tone === "bad" ? X : null;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`${steps[current]}${progress.failed ? ", stuck" : ""}, step ${current + 1} of ${steps.length}`}
      className="gap-3 pt-2"
    >
      <View className="mx-2.5 h-1 rounded-full bg-track">
        <View
          className={cx("absolute inset-y-0 left-0 rounded-full", FILL[tone])}
          style={{ width: `${progressShare(progress) * 100}%` }}
        />
        {steps.map((step, i) => {
          const size = i === current ? 28 : 8;
          return (
            <View
              key={step}
              className={cx(
                "absolute items-center justify-center rounded-full",
                i === current ? "border-4 border-bubble-bot" : "",
                i <= current ? FILL[tone] : "bg-track",
              )}
              style={{
                width: size,
                height: size,
                top: 2 - size / 2,
                left: `${(i / (steps.length - 1)) * 100}%`,
                marginLeft: -size / 2,
              }}
            >
              {i !== current ? null : End ? (
                <Icon icon={End} size={12} color={colors.bubbleBot} />
              ) : (
                <View className="size-1.5 rounded-full bg-bubble-bot" />
              )}
            </View>
          );
        })}
      </View>
      <View className="mt-1 flex-row justify-between gap-2">
        {steps.map((step, i) => (
          <Text
            key={step}
            className={cx(
              "min-w-0 flex-1 text-[13px] leading-[18px]",
              i === 0 ? "text-left" : i === steps.length - 1 ? "text-right" : "text-center",
              i === current ? "font-medium text-ink" : "text-ink-40",
            )}
          >
            {step}
          </Text>
        ))}
      </View>
    </View>
  );
}

function Trend({ values }: { values: ReadonlyArray<number> }) {
  const colors = useColors();
  const trend = trendPath(values, 400, 44);
  if (!trend) return null;
  return (
    <Svg viewBox="-4 -5 408 54" style={{ width: "100%", aspectRatio: 408 / 54 }}>
      <Path
        d={trend.path}
        fill="none"
        stroke={colors.ink}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <Circle cx={trend.end.x} cy={trend.end.y} r={4} fill={colors.ink} />
    </Svg>
  );
}
