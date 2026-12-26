import { useAtomValue } from "@effect/atom-react";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  DRAFT_VOICE_HOVER_DWELL_MS,
  canTranscribeDraftVoice,
  describeVoiceAttachmentTranscriptionError,
  getCachedVoiceAttachmentTranscript,
  loadVoiceAttachmentTranscript,
  prepareDraftVoiceSpeechUpload,
  transcribeEnvironmentPcm,
  transcribeVoiceAttachment,
  type VoiceAttachmentTranscriptionFailure,
} from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import type { SpeechTranscriptionOptions } from "@t3tools/contracts/speech";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T, useGT, useMessages } from "gt-react";
import {
  createContext,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { getClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { runEnvironmentSpeech } from "~/speech/runEnvironmentSpeech";
import { environmentPresentations } from "~/state/presentation";
import { useEnvironmentScope, usePreparedConnection } from "~/state/session";
import { textDirection } from "~/textDirection";

import { Button } from "../ui/button";
import { Popover, PopoverPopup } from "../ui/popover";
import { composerFloatingLayerProps } from "./composerEventScope";
import { MessageCopyButton } from "./MessageCopyButton";

const POPOVER_CLOSE_DELAY_MS = 180;
const WHEEL_RADIUS = 7;
const WHEEL_CIRCUMFERENCE = 2 * Math.PI * WHEEL_RADIUS;

export interface DraftVoiceConvertAction {
  readonly onConvertClick: (() => void) | undefined;
  readonly converting: boolean;
}

export const DraftVoiceConvertContext = createContext<DraftVoiceConvertAction | null>(null);

function currentVoiceTranscriptOptions(): SpeechTranscriptionOptions {
  const settings = getClientSettings();
  return {
    speechLanguage: settings.speechLanguage,
    speechTranslateToEnglish: settings.speechTranslateToEnglish,
    speechCustomWords: settings.speechCustomWords,
    speechRemoveFillerWords: settings.speechRemoveFillerWords,
    speechSilenceFiltering: settings.speechSilenceFiltering,
  };
}

async function fetchDraftVoiceTranscript(input: {
  readonly prepared: PreparedConnection;
  readonly file: File | null;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly uploadedAttachmentId?: string | undefined;
  readonly capabilities?: object | undefined;
}): Promise<string> {
  const options = currentVoiceTranscriptOptions();
  if (input.file !== null) {
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    const upload = prepareDraftVoiceSpeechUpload({
      bytes,
      name: input.name,
      mimeType: input.mimeType ?? input.file.type,
      capabilities: input.capabilities,
    });
    if (upload !== null) {
      const result = await runEnvironmentSpeech(
        transcribeEnvironmentPcm(input.prepared, upload, options, () => true),
      );
      return result.text;
    }
    if (!input.uploadedAttachmentId) {
      throw new EnvironmentRequestInvalidError({
        code: "invalid_request",
        reason: "invalid_audio",
        traceId: "draft-voice-invalid-audio",
      });
    }
  }
  if (input.uploadedAttachmentId) {
    const result = await runEnvironmentSpeech(
      transcribeVoiceAttachment(input.prepared, input.uploadedAttachmentId, options),
    );
    return result.text;
  }
  throw new EnvironmentRequestInvalidError({
    code: "invalid_request",
    reason: "invalid_audio",
    traceId: "draft-voice-missing-source",
  });
}

export function DraftVoiceWheel(props: {
  readonly mode: "dwell" | "loading";
  readonly dwellMs?: number;
  readonly size?: "sm" | "md";
}) {
  const dwellMs = props.dwellMs ?? DRAFT_VOICE_HOVER_DWELL_MS;
  const sizeClass = props.size === "sm" ? "size-3.5" : "size-[18px]";
  return (
    <span
      data-testid={props.mode === "dwell" ? "draft-voice-dwell-wheel" : "draft-voice-loading-wheel"}
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center text-info-foreground",
        sizeClass,
        props.mode === "dwell"
          ? "animate-voice-wheel-pop motion-reduce:animate-none"
          : "animate-voice-wheel-lock motion-reduce:animate-none",
      )}
    >
      <svg
        viewBox="0 0 20 20"
        className={cn(
          "size-full overflow-visible",
          props.mode === "dwell"
            ? "-rotate-90"
            : "animate-voice-wheel-bounce-spin motion-reduce:animate-none",
        )}
      >
        <circle
          cx="10"
          cy="10"
          r={WHEEL_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          className="opacity-20"
        />
        {props.mode === "dwell" ? (
          <circle
            cx="10"
            cy="10"
            r={WHEEL_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray={WHEEL_CIRCUMFERENCE}
            className="motion-reduce:animate-none"
            style={{
              animationName: "voice-dwell-sweep",
              animationDuration: `${dwellMs}ms`,
              animationTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
              animationFillMode: "forwards",
            }}
          />
        ) : (
          <circle
            cx="10"
            cy="10"
            r={WHEEL_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            className="animate-voice-wheel-arc motion-reduce:animate-none"
          />
        )}
      </svg>
    </span>
  );
}

export interface DraftVoicePreviewControlProps {
  readonly environmentId: EnvironmentId;
  readonly cacheId: string;
  readonly loadTranscript: (() => Promise<string>) | null;
  readonly onConvertToText?: ((transcript: string) => void) | undefined;
  readonly hoverDwellMs?: number;
  readonly children: ReactNode;
}

type PreviewStage = "closed" | "dwelling" | "open";

export function DraftVoicePreviewControl(props: DraftVoicePreviewControlProps) {
  const gt = useGT();
  const m = useMessages();
  const dwellMs = props.hoverDwellMs ?? DRAFT_VOICE_HOVER_DWELL_MS;
  const [anchorEl, setAnchorEl] = useState<HTMLSpanElement | null>(null);
  const [stage, setStage] = useState<PreviewStage>("closed");
  const [transcript, setTranscript] = useState<string | null>(
    () => getCachedVoiceAttachmentTranscript(props.environmentId, props.cacheId) ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [converting, setConverting] = useState(false);
  const [failure, setFailure] = useState<VoiceAttachmentTranscriptionFailure | null>(null);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const dwellTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const convertOnResolveRef = useRef(false);

  const clearDwellTimer = () => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
  };

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears hover timers and prevents stale transcription updates after unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      if (dwellTimerRef.current !== null) {
        window.clearTimeout(dwellTimerRef.current);
        dwellTimerRef.current = null;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  const closeAll = () => {
    clearDwellTimer();
    clearCloseTimer();
    convertOnResolveRef.current = false;
    setStage("closed");
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (mountedRef.current) setStage("closed");
    }, POPOVER_CLOSE_DELAY_MS);
  };

  const applyConvert = (text: string) => {
    if (!props.onConvertToText) return;
    if (text.trim().length === 0) {
      setStage("open");
      return;
    }
    closeAll();
    props.onConvertToText(text);
  };

  const requestTranscription = (convertAfter: boolean) => {
    const cached = getCachedVoiceAttachmentTranscript(props.environmentId, props.cacheId);
    if (cached !== undefined) {
      setTranscript(cached);
      setFailure(null);
      setLoading(false);
      setConverting(false);
      if (convertAfter) {
        applyConvert(cached);
      } else {
        setStage("open");
      }
      return;
    }
    const load = props.loadTranscript;
    if (!load) {
      setLoading(false);
      setConverting(false);
      setFailure(describeVoiceAttachmentTranscriptionError(new Error("Environment disconnected")));
      setStage("open");
      return;
    }
    if (convertAfter) {
      convertOnResolveRef.current = true;
      setConverting(true);
    }
    if (loading) {
      setStage("open");
      return;
    }
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setFailure(null);
    setStage("open");
    void loadVoiceAttachmentTranscript(props.environmentId, props.cacheId, load).then(
      (text) => {
        if (!mountedRef.current || requestIdRef.current !== requestId) return;
        const shouldConvert = convertOnResolveRef.current;
        convertOnResolveRef.current = false;
        setTranscript(text);
        setLoading(false);
        setConverting(false);
        if (shouldConvert) {
          applyConvert(text);
        }
      },
      (error: unknown) => {
        if (!mountedRef.current || requestIdRef.current !== requestId) return;
        convertOnResolveRef.current = false;
        setFailure(describeVoiceAttachmentTranscriptionError(error));
        setLoading(false);
        setConverting(false);
      },
    );
  };

  const handleChipPointerEnter = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === "touch") return;
    clearCloseTimer();
    const cached = getCachedVoiceAttachmentTranscript(props.environmentId, props.cacheId);
    if (cached !== undefined) {
      setTranscript(cached);
      setFailure(null);
      setLoading(false);
      clearDwellTimer();
      setStage("open");
      return;
    }
    if (loading || stage === "open") {
      setStage("open");
      return;
    }
    if (stage === "dwelling") return;
    setStage("dwelling");
    clearDwellTimer();
    dwellTimerRef.current = window.setTimeout(() => {
      dwellTimerRef.current = null;
      if (!mountedRef.current) return;
      requestTranscription(false);
    }, dwellMs);
  };

  const handleChipPointerLeave = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === "touch") return;
    if (stage === "dwelling") {
      clearDwellTimer();
      setStage("closed");
      return;
    }
    if (stage === "open") {
      scheduleClose();
    }
  };

  const handlePopupPointerEnter = () => {
    clearCloseTimer();
  };

  const handlePopupPointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    if (event.buttons !== 0) return;
    scheduleClose();
  };

  const handleConvertClick = props.onConvertToText
    ? () => {
        clearDwellTimer();
        clearCloseTimer();
        requestTranscription(true);
      }
    : undefined;

  const hasText = transcript !== null && transcript.trim().length > 0;
  const isOpen = stage !== "closed" && anchorEl !== null;
  const showDwellView =
    stage === "dwelling" || (!loading && transcript === null && failure === null);

  return (
    <DraftVoiceConvertContext
      value={{
        onConvertClick: handleConvertClick,
        converting,
      }}
    >
      <span
        ref={setAnchorEl}
        data-testid="draft-voice-preview-anchor"
        className="inline-flex max-w-full align-middle"
        onPointerEnter={handleChipPointerEnter}
        onPointerLeave={handleChipPointerLeave}
      >
        {props.children}
        <Popover
          open={isOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) closeAll();
          }}
        >
          <PopoverPopup
            {...composerFloatingLayerProps}
            anchor={anchorEl}
            side="top"
            align="start"
            sideOffset={8}
            padding="compact"
            width={showDwellView ? "auto" : "md"}
            initialFocus={false}
            finalFocus={false}
            onPointerEnter={stage === "open" ? handlePopupPointerEnter : undefined}
            onPointerLeave={stage === "open" ? handlePopupPointerLeave : undefined}
          >
            {showDwellView ? (
              <div
                data-testid="draft-voice-dwell-popover"
                className="pointer-events-none flex animate-voice-popover-pop items-center gap-2 py-0.5 text-xs font-medium text-popover-foreground motion-reduce:animate-none"
              >
                <DraftVoiceWheel mode="dwell" dwellMs={dwellMs} />
                <span>
                  <T>Hover to transcribe</T>
                </span>
              </div>
            ) : (
              <div
                data-testid="draft-voice-transcript-popover"
                className="flex animate-voice-popover-pop flex-col motion-reduce:animate-none"
              >
                <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    <T>Voice transcript</T>
                  </span>
                  <div className="flex items-center gap-1">
                    {hasText ? (
                      <MessageCopyButton
                        text={transcript}
                        label={gt`Copy transcript`}
                        variant="ghost"
                      />
                    ) : null}
                    {hasText && props.onConvertToText ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => applyConvert(transcript)}
                      >
                        <T>Convert to text</T>
                      </Button>
                    ) : null}
                  </div>
                </div>
                <div
                  data-testid="draft-voice-transcript-scroll"
                  className="max-h-60 overflow-y-auto overscroll-contain pt-2 pr-1 text-left"
                >
                  {loading ? (
                    <div
                      role="status"
                      className="flex items-center gap-2 py-1 text-xs font-medium text-muted-foreground"
                    >
                      <DraftVoiceWheel mode="loading" />
                      <span>
                        <T>Transcribing…</T>
                      </span>
                    </div>
                  ) : failure !== null ? (
                    <div
                      role="alert"
                      className="flex flex-col items-start gap-1.5 text-xs text-muted-foreground"
                    >
                      <p>{m(failure.message)}</p>
                      {failure.kind === "missing-model" ? (
                        <Link
                          to="/settings/voice"
                          className="rounded-sm font-medium text-foreground underline underline-offset-2 hover:text-foreground/80 focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <T>Open Voice settings</T>
                        </Link>
                      ) : failure.kind === "busy" || failure.kind === "failed" ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost-muted"
                          onClick={() => requestTranscription(false)}
                        >
                          <T>Try again</T>
                        </Button>
                      ) : null}
                    </div>
                  ) : transcript !== null ? (
                    hasText ? (
                      <p
                        dir={textDirection(transcript)}
                        className="animate-voice-transcript-bloom select-text whitespace-pre-wrap break-words text-sm leading-relaxed text-popover-foreground motion-reduce:animate-none"
                      >
                        {transcript}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        <T>No speech detected.</T>
                      </p>
                    )
                  ) : null}
                </div>
              </div>
            )}
          </PopoverPopup>
        </Popover>
      </span>
    </DraftVoiceConvertContext>
  );
}

function ConnectedDraftVoicePreview(props: {
  readonly environmentId: EnvironmentId;
  readonly cacheId: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly file: File | null;
  readonly uploadedAttachmentId?: string | undefined;
  readonly onConvertToText?: ((transcript: string) => void) | undefined;
  readonly children: ReactNode;
}) {
  const capabilities = useAtomValue(
    environmentPresentations.presentationAtom(props.environmentId),
    (presentation) => presentation?.serverConfig?.environment.capabilities,
  );
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));

  const supported =
    canOperate &&
    canTranscribeDraftVoice(capabilities, {
      name: props.name,
      mimeType: props.mimeType,
      hasLocalBytes: props.file !== null,
      hasUploadedAttachment: Boolean(props.uploadedAttachmentId),
    });

  if (!supported) {
    return props.children;
  }

  return (
    <DraftVoicePreviewControl
      environmentId={props.environmentId}
      cacheId={props.cacheId}
      onConvertToText={props.onConvertToText}
      loadTranscript={
        prepared
          ? () =>
              fetchDraftVoiceTranscript({
                prepared,
                file: props.file,
                name: props.name,
                mimeType: props.mimeType,
                uploadedAttachmentId: props.uploadedAttachmentId,
                capabilities,
              })
          : null
      }
    >
      {props.children}
    </DraftVoicePreviewControl>
  );
}

export function DraftVoicePreview(props: {
  readonly environmentId: EnvironmentId | null;
  readonly cacheId: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly file: File | null;
  readonly uploadedAttachmentId?: string | undefined;
  readonly onConvertToText?: ((transcript: string) => void) | undefined;
  readonly children: ReactNode;
}) {
  if (props.environmentId === null) {
    return props.children;
  }
  return <ConnectedDraftVoicePreview {...props} environmentId={props.environmentId} />;
}
