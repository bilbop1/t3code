import { useAtomValue } from "@effect/atom-react";
import {
  type DockCard,
  dockMachines,
  dockMediaSource,
  dockVideoKey,
  isHostOnlyDockUrl,
  isSnoozed,
  layoutDockCards,
  snoozeUntil,
} from "@t3tools/client-runtime/state/needs-you";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type DockVideo, safeDockUrl } from "@t3tools/contracts/needsYou";
import { mediaMimeType } from "@t3tools/shared/mediaPreview";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { useAssetUrl } from "../../state/assets.ts";
import { preferencesAtom, readPreferences, savePreferences } from "../../state/preferences.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentServerConfigsAtom } from "../../state/threadList.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { openUrl } from "../../platform/native.ts";
import { VideoFilePreview } from "../files/VideoFilePreview.tsx";

const needsYouEnvironmentIdsAtom = Atom.make((get) =>
  dockMachines(get(environmentServerConfigsAtom), null).map(({ environmentId }) => environmentId),
).pipe(
  Atom.withEquality((a: ReadonlyArray<EnvironmentId>, b: ReadonlyArray<EnvironmentId>) =>
    Equal.equals(a, b),
  ),
);

/** The connected machines that serve decisions waiting on the user. */
export const useNeedsYouEnvironmentIds = () => useAtomValue(needsYouEnvironmentIdsAtom);

function DockVideoRow(props: {
  readonly environmentId: EnvironmentId;
  readonly video: DockVideo;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { video, expanded } = props;
  const source = dockMediaSource(video.url, false);
  const signed = useAssetUrl(props.environmentId, source?.kind === "file" ? source.resource : null);
  const url = source?.kind === "url" ? source.url : signed;
  const mimeType = mediaMimeType(video.url);
  return (
    <View layout={{ marginTop: 8, gap: 4 }}>
      {source !== null && expanded ? (
        <VideoFilePreview
          url={url}
          inline
          autoplay
          media={{ name: video.title, ...(mimeType === null ? {} : { mimeType }) }}
        />
      ) : null}
      <Pressable
        onPress={source === null ? () => undefined : props.onToggle}
        layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}
      >
        <Icon name={expanded ? "xmark" : "play.fill"} size={14} color={theme.muted} />
        <Text fontSize={14} color={theme.muted} numberOfLines={2} layout={{ flex: 1 }}>
          {source === null
            ? m(msg`${{ title: video.title }} plays on your computer only`)
            : video.title}
        </Text>
      </Pressable>
    </View>
  );
}

function DockCardView(props: {
  readonly environmentId: EnvironmentId;
  readonly card: DockCard;
  readonly openVideo: string | null;
  readonly onOpenVideoChange: (key: string | null) => void;
  readonly onSnooze: () => void;
}) {
  const theme = useTheme();
  const { card } = props;
  return (
    <View
      layout={{ marginTop: 8, paddingLeft: 12, paddingRight: 12, paddingBottom: 12 }}
      style={{ background: theme.subtle, cornerRadius: 16 }}
    >
      <View layout={{ flexDirection: "row", alignItems: "center" }}>
        <Text
          fontSize={12}
          fontWeight="medium"
          color={theme.muted}
          numberOfLines={1}
          layout={{ flex: 1 }}
        >
          {card.project}
        </Text>
        <Pressable
          onPress={props.onSnooze}
          layout={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="clock" size={16} color={theme.muted} />
        </Pressable>
      </View>
      <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
        {card.title}
      </Text>
      {card.videos?.map((video) => {
        const key = dockVideoKey(card.id, video);
        const expanded = props.openVideo === key;
        return (
          <DockVideoRow
            key={key}
            environmentId={props.environmentId}
            video={video}
            expanded={expanded}
            onToggle={() => props.onOpenVideoChange(expanded ? null : key)}
          />
        );
      })}
      {card.actions
        // A phone has no route to the host's own loopback pages or folders.
        .filter((action) => !isHostOnlyDockUrl(action.url))
        .map((action) => (
          <Pressable
            key={action.url}
            onPress={() => {
              const url = safeDockUrl(action.url);
              if (url) void openUrl(url);
            }}
            layout={{
              minHeight: 44,
              marginTop: 8,
              alignItems: "center",
              justifyContent: "center",
            }}
            style={{ background: theme.secondaryButton, cornerRadius: 22 }}
          >
            <Text fontSize={14} fontWeight="medium" color={theme.secondaryButtonForeground}>
              {action.label}
            </Text>
          </Pressable>
        ))}
    </View>
  );
}

/** apps/mobile's NeedsYouDock: one machine's waiting decisions, folded until opened. */
export function NeedsYouDock({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const theme = useTheme();
  const m = useMessages();
  const cards = AsyncResult.getOrElse(
    useAtomValue(serverEnvironment.needsYou({ environmentId, input: {} })),
    () => null,
  );
  const snoozes = useAtomValue(preferencesAtom, (prefs) => prefs.needsYouSnoozes);
  const expanded = useAtomValue(preferencesAtom, (prefs) => prefs.needsYouExpanded);
  const [openVideo, setOpenVideo] = useState<string | null>(null);
  // Read again when the cards refresh each minute, which also returns snoozed cards.
  const [clock, setClock] = useState(() => ({ cards, now: Date.now() }));
  if (clock.cards !== cards) setClock(() => ({ cards, now: Date.now() }));
  if (cards === null || cards.length === 0) return null;
  const snoozeKey = (id: string) => `${environmentId}:${id}`;
  const { openCount, groups, waiting, snoozed } = layoutDockCards(
    cards,
    (id) => snoozes[snoozeKey(id)],
    clock.now,
  );
  const setSnooze = (id: string, until: number | null) => {
    const now = Date.now();
    setClock({ cards, now });
    void savePreferences({
      needsYouSnoozes: Object.fromEntries([
        ...Object.entries(readPreferences().needsYouSnoozes).filter(
          ([key, value]) => key !== snoozeKey(id) && isSnoozed(value, now),
        ),
        ...(until === null ? [] : [[snoozeKey(id), until] as const]),
      ]),
    });
  };
  return (
    <View layout={{ paddingLeft: 20, paddingRight: 20, paddingBottom: 8 }}>
      <Pressable
        onPress={() => {
          setOpenVideo(null);
          void savePreferences({ needsYouExpanded: !expanded });
        }}
        layout={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8 }}
      >
        <Text fontSize={16} fontWeight="bold" color={theme.foreground} layout={{ flex: 1 }}>
          {m(msg("Needs You"))}
        </Text>
        <Text fontSize={12} fontWeight="medium" color={theme.muted}>
          {String(openCount)}
        </Text>
        <Icon name={expanded ? "chevron.down" : "chevron.right"} size={12} color={theme.muted} />
      </Pressable>
      {expanded
        ? groups.flatMap(({ items }) =>
            items.map((card) => (
              <DockCardView
                key={card.id}
                environmentId={environmentId}
                card={card}
                openVideo={openVideo}
                onOpenVideoChange={setOpenVideo}
                onSnooze={() => setSnooze(card.id, snoozeUntil(Date.now()))}
              />
            )),
          )
        : null}
      {expanded && waiting.length > 0 ? (
        <Text fontSize={12} color={theme.muted} layout={{ marginTop: 12 }}>
          {m(msg`Waiting on prerequisites · ${{ count: waiting.length }}`)}
        </Text>
      ) : null}
      {expanded
        ? snoozed.map((card) => (
            <Pressable
              key={card.id}
              onPress={() => setSnooze(card.id, null)}
              layout={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text fontSize={14} color={theme.muted} numberOfLines={1}>
                {m(msg`Restore ${{ title: card.title }}`)}
              </Text>
            </Pressable>
          ))
        : null}
    </View>
  );
}
