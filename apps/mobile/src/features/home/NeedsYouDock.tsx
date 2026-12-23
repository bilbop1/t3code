import { useAtomValue } from "@effect/atom-react";
import { deadlineStore } from "@t3tools/client-runtime/clock";
import {
  type DockCard,
  dockMediaSource,
  dockProjectStyle,
  dockVideoKey,
  formatDockDuration,
  isHostOnlyDockUrl,
  isSnoozed,
  layoutDockCards,
  snoozeUntil,
} from "@t3tools/client-runtime/state/needs-you";
import {
  AuthFilesystemReadScope,
  type DockVideo,
  type EnvironmentId,
  safeDockUrl,
} from "@t3tools/contracts";
import { mediaMimeType } from "@t3tools/shared/mediaPreview";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";

import { MediaVideoPlayer } from "../../components/MediaVideoPlayer";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { VideoPreviewModal } from "../../components/ui/VideoPreviewModal";
import { VideoThumbnailImage } from "../../components/VideoThumbnailImage";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { type MediaVideoPreviewSource, mediaVideoThumbnailKey } from "../../lib/videoPreviewSource";
import { useAssetUrlState, useRefreshAssetUrl } from "../../state/assets";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

const NO_SNOOZES: Readonly<Record<string, number>> = {};

/** What the player and the full-size viewer load; null when only the host can reach it. */
function previewSource(
  environmentId: EnvironmentId,
  video: DockVideo,
): MediaVideoPreviewSource | null {
  const source = dockMediaSource(video.url, false);
  if (source === null) return null;
  const shared = {
    type: "media",
    name: video.title,
    mimeType: mediaMimeType(video.url) ?? "video/mp4",
  } as const;
  return source.kind === "url"
    ? { ...shared, uri: source.url }
    : source.resource._tag === "draft-workspace-file"
      ? { ...shared, environmentId, resource: source.resource }
      : null;
}

function DockVideoRow(props: {
  readonly environmentId: EnvironmentId;
  readonly video: DockVideo;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
}) {
  const gt = useGT();
  const { environmentId, video, expanded } = props;
  const [fullSize, setFullSize] = useState(false);
  const source = previewSource(environmentId, video);
  const resource = source !== null && "resource" in source ? source.resource : null;
  const asset = useAssetUrlState(resource === null ? null : environmentId, resource);
  const refresh = useRefreshAssetUrl(resource === null ? null : environmentId, resource);
  if (source === null) {
    return (
      <View className="mt-2 min-h-[44px] flex-row items-center gap-2 rounded-lg bg-subtle px-3">
        <SymbolView name="play" size={14} tintColorClassName="accent-foreground-muted" />
        <AppText className="min-w-0 flex-1 text-sm text-foreground-muted" numberOfLines={2}>
          {gt`${{ title: video.title }} plays on your computer only`}
        </AppText>
      </View>
    );
  }
  const uri = "uri" in source ? source.uri : asset._tag === "Success" ? asset.url : null;
  const failed = resource !== null && asset._tag === "Failure";
  const thumbnailKey = mediaVideoThumbnailKey(source);
  return (
    <View className="mt-2">
      {expanded ? (
        <View style={{ width: "100%", aspectRatio: 16 / 9 }}>
          <MediaVideoPlayer
            uri={uri}
            {...(resource === null ? {} : { resolvePlaybackUri: refresh })}
            name={video.title}
            thumbnailKey={thumbnailKey}
            unavailable={failed}
            expanded
            autoPlay
            paused={fullSize}
          />
        </View>
      ) : null}
      <View className="flex-row items-center gap-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            expanded ? gt`Close ${{ title: video.title }}` : gt`Play ${{ name: video.title }}`
          }
          accessibilityState={{ expanded }}
          className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-3"
          onPress={() => props.onExpandedChange(!expanded)}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        >
          {expanded ? null : (
            <View
              className="items-center justify-center overflow-hidden rounded-lg bg-black"
              style={{ width: 112, height: 63 }}
            >
              <VideoThumbnailImage cacheKey={thumbnailKey} source={uri} />
              <View className="size-7 items-center justify-center rounded-full bg-black/55">
                <SymbolView name="play" size={15} tintColor="#ffffff" type="monochrome" />
              </View>
              {video.durationSeconds === undefined ? null : (
                <AppText className="absolute right-1 bottom-1 rounded bg-black/65 px-1 text-2xs text-white tabular-nums">
                  {formatDockDuration(video.durationSeconds)}
                </AppText>
              )}
            </View>
          )}
          <AppText className="min-w-0 flex-1 text-sm text-foreground-muted" numberOfLines={2}>
            {video.title}
          </AppText>
        </Pressable>
        {expanded ? (
          <>
            <IconButton
              icon="arrow.up.left.and.arrow.down.right"
              label={gt`Open full size`}
              onPress={() => setFullSize(true)}
            />
            <IconButton
              icon="xmark"
              label={gt`Close video`}
              onPress={() => props.onExpandedChange(false)}
            />
          </>
        ) : null}
      </View>
      <VideoPreviewModal
        source={fullSize ? source : null}
        onRequestClose={() => setFullSize(false)}
      />
    </View>
  );
}

function IconButton(props: {
  readonly icon: "arrow.up.left.and.arrow.down.right" | "xmark" | "clock";
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      className="size-[44px] items-center justify-center active:opacity-60 android:size-[48px]"
      onPress={props.onPress}
    >
      <SymbolView name={props.icon} size={16} tintColorClassName="accent-foreground-muted" />
    </Pressable>
  );
}

function DockCardView(props: {
  readonly environmentId: EnvironmentId;
  readonly card: DockCard;
  readonly openVideo: string | null;
  readonly onOpenVideoChange: (key: string | null) => void;
  readonly onSnooze: () => void;
}) {
  const gt = useGT();
  const { card, environmentId } = props;
  const { hue } = dockProjectStyle(card.project);
  return (
    <View
      className="mt-2 rounded-2xl border bg-card px-3 pb-3"
      style={{ borderColor: `hsla(${hue}, 60%, 55%, 0.45)` }}
    >
      <View className="flex-row items-center gap-2">
        <View
          className="size-2 rounded-full"
          style={{ backgroundColor: `hsl(${hue}, 60%, 55%)` }}
        />
        <AppText
          className="min-w-0 flex-1 text-xs font-t3-medium text-foreground-muted"
          numberOfLines={1}
        >
          {card.project}
        </AppText>
        <IconButton
          icon="clock"
          label={gt`Snooze ${{ title: card.title }} for two hours`}
          onPress={props.onSnooze}
        />
      </View>
      <AppText className="text-sm text-foreground">{card.title}</AppText>
      {card.videos?.map((video) => {
        const key = dockVideoKey(card.id, video);
        return (
          <DockVideoRow
            key={key}
            environmentId={environmentId}
            video={video}
            expanded={props.openVideo === key}
            onExpandedChange={(expanded) => props.onOpenVideoChange(expanded ? key : null)}
          />
        );
      })}
      <View className="mt-1 flex-row flex-wrap gap-2">
        {card.actions
          // A phone has no route to the host's own loopback pages or folders.
          .filter((action) => !isHostOnlyDockUrl(action.url))
          .map((action) => (
            <Pressable
              key={action.url}
              accessibilityRole="link"
              className="min-h-[44px] justify-center rounded-full bg-secondary px-4 active:opacity-70"
              onPress={() => {
                const url = safeDockUrl(action.url);
                if (url) void tryOpenExternalUrl(url);
              }}
            >
              <AppText className="text-sm font-t3-medium text-secondary-foreground">
                {action.label}
              </AppText>
            </Pressable>
          ))}
      </View>
    </View>
  );
}

function EnvironmentDock({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const cards = useEnvironmentQuery(serverEnvironment.needsYou({ environmentId, input: {} })).data;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [openVideo, setOpenVideo] = useState<string | null>(null);
  const loaded = AsyncResult.isSuccess(preferences) ? preferences.value : null;
  const snoozes = loaded?.needsYouSnoozes ?? NO_SNOOZES;
  const expanded = loaded?.needsYouExpanded === true;
  const [now, setNow] = useState(() => Date.now());
  const pendingWakes = Object.values(snoozes).filter((until) => until > now);
  const nextWake = pendingWakes.length > 0 ? Math.min(...pendingWakes) : null;
  const store = deadlineStore(nextWake);
  if (useSyncExternalStore(store.subscribe, store.getSnapshot) && nextWake !== null) {
    setNow((current) => Math.max(current, nextWake));
  }
  if (!cards || cards.length === 0 || loaded === null) return null;
  const snoozeKey = (id: string) => `${environmentId}:${id}`;
  const { openCount, groups, waiting, snoozed } = layoutDockCards(
    cards,
    (id) => snoozes[snoozeKey(id)],
    now,
  );
  const setSnooze = (id: string, until: number | null) => {
    const clock = Date.now();
    setNow(clock);
    void savePreferences({
      transform: (current) => ({
        needsYouSnoozes: Object.fromEntries([
          ...Object.entries(current.needsYouSnoozes ?? {}).filter(
            ([key, value]) => key !== snoozeKey(id) && isSnoozed(value, clock),
          ),
          ...(until === null ? [] : [[snoozeKey(id), until] as const]),
        ]),
      }),
    });
  };
  return (
    <View className="px-4 pb-2" testID="needs-you-dock">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={gt`Needs You, ${{ count: openCount }}`}
        className="min-h-[48px] flex-row items-center gap-2 active:opacity-70"
        onPress={() => {
          setOpenVideo(null);
          void savePreferences({ needsYouExpanded: !expanded });
        }}
      >
        <AppText className="flex-1 text-base font-t3-bold text-foreground">{gt`Needs You`}</AppText>
        <View className="min-w-6 items-center rounded-full bg-secondary px-2 py-0.5">
          <AppText className="text-xs font-t3-medium text-secondary-foreground tabular-nums">
            {openCount}
          </AppText>
        </View>
        <SymbolView
          name="chevron.down"
          size={12}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
          style={{ transform: [{ rotate: expanded ? "0deg" : "-90deg" }] }}
        />
      </Pressable>
      {expanded ? (
        <>
          {groups.map(({ group, items }) => (
            <View key={group} className="mt-1">
              <AppText className="text-xs font-t3-medium text-foreground-muted">{group}</AppText>
              {items.map((card) => (
                <DockCardView
                  key={card.id}
                  environmentId={environmentId}
                  card={card}
                  openVideo={openVideo}
                  onOpenVideoChange={setOpenVideo}
                  onSnooze={() => setSnooze(card.id, snoozeUntil(Date.now()))}
                />
              ))}
            </View>
          ))}
          {waiting.length > 0 ? (
            <AppText className="mt-3 text-xs text-foreground-muted">
              {gt`Waiting on prerequisites · ${{ count: waiting.length }}`}
            </AppText>
          ) : null}
          {snoozed.map((card) => (
            <Pressable
              key={card.id}
              accessibilityRole="button"
              className={cn("min-h-[44px] justify-center active:opacity-70")}
              onPress={() => setSnooze(card.id, null)}
            >
              <AppText className="text-sm text-foreground-muted" numberOfLines={1}>
                {gt`Restore ${{ title: card.title }}`}
              </AppText>
            </Pressable>
          ))}
        </>
      ) : null}
    </View>
  );
}

/** The decisions waiting on the user, from every connected machine that serves them. */
export function NeedsYouDock() {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const serving = [...configs].flatMap(([environmentId, config]) =>
    config.environment.capabilities.needsYou === true ? [{ environmentId }] : [],
  );
  const readable = useEnvironmentsWithScope(serving, AuthFilesystemReadScope);
  return serving
    .filter(({ environmentId }) => readable.has(environmentId))
    .map(({ environmentId }) => (
      <EnvironmentDock key={environmentId} environmentId={environmentId} />
    ));
}
