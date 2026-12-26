import { useAtomValue } from "@effect/atom-react";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  describeVoiceAttachmentTranscriptionError,
  getCachedVoiceAttachmentTranscript,
  loadVoiceAttachmentTranscript,
  transcribeVoiceAttachment,
  type VoiceAttachmentTranscriptionFailure,
} from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SpeechTranscriptionOptions } from "@t3tools/contracts/speech";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { getClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { runEnvironmentSpeech } from "~/speech/runEnvironmentSpeech";
import { environmentPresentations } from "~/state/presentation";
import { useEnvironmentScope, usePreparedConnection } from "~/state/session";
import { textDirection } from "~/textDirection";

import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { MessageCopyButton } from "./MessageCopyButton";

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

function fetchVoiceAttachmentTranscript(
  prepared: PreparedConnection,
  attachmentId: string,
): Promise<string> {
  return runEnvironmentSpeech(
    transcribeVoiceAttachment(prepared, attachmentId, currentVoiceTranscriptOptions()),
  ).then((result) => result.text);
}

export function VoiceMessageTranscriptControl(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly standalone: boolean;
  readonly loadTranscript: (() => Promise<string>) | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(
    () => getCachedVoiceAttachmentTranscript(props.environmentId, props.attachmentId) ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<VoiceAttachmentTranscriptionFailure | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prevents in-flight transcription updates after unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  const requestTranscription = () => {
    const cached = getCachedVoiceAttachmentTranscript(props.environmentId, props.attachmentId);
    if (cached !== undefined) {
      setTranscript(cached);
      setFailure(null);
      setLoading(false);
      return;
    }
    const load = props.loadTranscript;
    if (!load) {
      setLoading(false);
      setFailure(describeVoiceAttachmentTranscriptionError(new Error("Environment disconnected")));
      return;
    }
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setFailure(null);
    void loadVoiceAttachmentTranscript(props.environmentId, props.attachmentId, load).then(
      (text) => {
        if (!mountedRef.current || requestIdRef.current !== requestId) return;
        setTranscript(text);
        setLoading(false);
      },
      (error: unknown) => {
        if (!mountedRef.current || requestIdRef.current !== requestId) return;
        setFailure(describeVoiceAttachmentTranscriptionError(error));
        setLoading(false);
      },
    );
  };

  const toggle = () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (transcript === null && !loading) {
      requestTranscription();
    }
  };

  const hasText = transcript !== null && transcript.trim().length > 0;
  const panelClassName = props.standalone
    ? "w-full max-w-80 rounded-2xl bg-message px-3 py-2 text-left text-message-foreground"
    : "w-full rounded-xl border border-border/60 bg-background/60 px-2.5 py-2 text-left text-message-foreground";

  return (
    <div
      className={cn(
        "flex max-w-full flex-col gap-1",
        props.standalone ? "items-end" : "items-start",
      )}
    >
      <div className="flex items-center gap-0.5">
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          data-scroll-anchor-ignore
          onClick={toggle}
        >
          {expanded ? <T>Hide text</T> : <T>Show text</T>}
        </Button>
        {expanded && hasText ? (
          <MessageCopyButton text={transcript} label={gt`Copy transcript`} variant="ghost" />
        ) : null}
      </div>
      {expanded ? (
        loading ? (
          <div className={panelClassName} role="status">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Spinner aria-hidden />
              <T>Transcribing…</T>
            </span>
          </div>
        ) : failure !== null ? (
          <div className={panelClassName} role="alert">
            <div className="flex flex-col items-start gap-1.5 text-xs text-muted-foreground">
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
                  data-scroll-anchor-ignore
                  onClick={requestTranscription}
                >
                  <T>Try again</T>
                </Button>
              ) : null}
            </div>
          </div>
        ) : transcript !== null ? (
          <div className={panelClassName} data-thread-find-text={hasText ? "true" : undefined}>
            {hasText ? (
              <p
                dir={textDirection(transcript)}
                className="select-text whitespace-pre-wrap break-words text-sm leading-relaxed"
              >
                {transcript}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                <T>No speech detected.</T>
              </p>
            )}
          </div>
        ) : null
      ) : null}
    </div>
  );
}

export function VoiceMessageTranscript(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly standalone: boolean;
}) {
  const supported = useAtomValue(
    environmentPresentations.presentationAtom(props.environmentId),
    (presentation) =>
      presentation?.serverConfig?.environment.capabilities.voiceAttachmentTranscription === true,
  );
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));

  if (!supported || !canOperate) return null;

  return (
    <VoiceMessageTranscriptControl
      environmentId={props.environmentId}
      attachmentId={props.attachmentId}
      standalone={props.standalone}
      loadTranscript={
        prepared ? () => fetchVoiceAttachmentTranscript(prepared, props.attachmentId) : null
      }
    />
  );
}
