import {
  dockFilePath,
  dockMediaSource,
  formatDockDuration,
  isHostOnlyDockUrl,
} from "@t3tools/client-runtime/state/needs-you";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DockVideo } from "@t3tools/contracts/needsYou";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, FolderOpenIcon, Maximize2Icon, RepeatIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useAssetUrlRefresh, useAssetUrlState } from "../../assets/assetUrls";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** The address this client can load, signed by the host when it is a host file. */
function useDockMedia(environmentId: EnvironmentId, raw: string | undefined, onHost: boolean) {
  const source = raw === undefined ? null : dockMediaSource(raw, onHost);
  const resource = source?.kind === "file" ? source.resource : null;
  const asset = useAssetUrlState(environmentId, resource);
  const refresh = useAssetUrlRefresh(environmentId, resource);
  return {
    resource,
    refresh,
    src: source?.kind === "url" ? source.url : asset._tag === "Success" ? asset.url : null,
    revision: asset._tag === "Success" ? (asset.fileRevision ?? null) : null,
    failed: source === null || asset._tag === "Failure",
  };
}

function BarButton(props: {
  readonly label: string;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={props.label}
          aria-pressed={props.pressed}
          disabled={props.disabled}
          onClick={props.onClick}
        />
      }
      label={props.label}
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

/**
 * A video on a Needs You card. Closed, it shows one muted frame and loads nothing else. Open, it
 * plays in the card, and the full-size viewer is one press away.
 */
export function NeedsYouVideo(props: {
  readonly environmentId: EnvironmentId;
  readonly video: DockVideo;
  /** This client runs on the machine that serves the cards. */
  readonly onHost: boolean;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onVisit: (url: string) => void;
}) {
  const gt = useGT();
  const { environmentId, video, onHost, expanded } = props;
  const [loop, setLoop] = useState(false);
  const [fullSize, setFullSize] = useState(false);
  const [measured, setMeasured] = useState<number | null>(null);
  const media = useDockMedia(environmentId, video.url, onHost);
  const poster = useDockMedia(environmentId, video.posterUrl, onHost);
  const seconds = video.durationSeconds ?? measured;
  const isFile = dockFilePath(video.url) !== null;
  const canVisit = onHost || !isHostOnlyDockUrl(video.url);
  return (
    <div data-slot="needs-you-video" data-expanded={expanded || undefined}>
      <div data-slot="needs-you-video-frame">
        <MediaVideoPlayer
          // The poster and the player are separate elements, so opening one starts from the top.
          key={expanded ? "player" : "poster"}
          src={media.src}
          label={video.title}
          revision={media.revision}
          sourceFailed={media.failed}
          poster={poster.src ?? undefined}
          loop={loop}
          autoPlay={expanded}
          preload={expanded ? "metadata" : "visible"}
          onDuration={setMeasured}
          onOpen={expanded || media.failed ? undefined : () => props.onExpandedChange(true)}
          onRetry={media.resource ? media.refresh : undefined}
          className="block w-full"
          videoClassName="rounded-lg"
        />
        {!expanded && seconds !== null ? (
          <span data-slot="needs-you-video-time">{formatDockDuration(seconds)}</span>
        ) : null}
      </div>
      <div data-slot="needs-you-video-bar">
        <SharedTooltipTrigger render={<span />} label={video.title}>
          {video.title}
        </SharedTooltipTrigger>
        {expanded ? (
          <>
            <BarButton
              label={gt`Loop video`}
              pressed={loop}
              onClick={() => setLoop((current) => !current)}
            >
              <RepeatIcon />
            </BarButton>
            <BarButton
              label={gt`Open full size`}
              disabled={media.src === null}
              onClick={() => {
                // Folding the card stops its player, so only one plays.
                props.onExpandedChange(false);
                setFullSize(true);
              }}
            >
              <Maximize2Icon />
            </BarButton>
          </>
        ) : null}
        {canVisit ? (
          <BarButton
            label={isFile ? gt`Show file` : gt`Open video link`}
            onClick={() => props.onVisit(video.url)}
          >
            {isFile ? <FolderOpenIcon /> : <ArrowUpRightIcon />}
          </BarButton>
        ) : null}
        {expanded ? (
          <BarButton label={gt`Close video`} onClick={() => props.onExpandedChange(false)}>
            <XIcon />
          </BarButton>
        ) : null}
      </div>
      {fullSize ? (
        <ExpandedImageDialog
          preview={{
            index: 0,
            images: [
              {
                type: "video",
                name: video.title,
                src: media.src,
                actionsSource: {
                  kind: "video",
                  name: video.title,
                  src: media.src,
                  ...(media.resource ? { asset: { environmentId, resource: media.resource } } : {}),
                },
              },
            ],
          }}
          onClose={() => setFullSize(false)}
        />
      ) : null}
    </div>
  );
}
