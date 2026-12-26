import {
  EnvironmentRequestInvalidError,
  EnvironmentResourceNotFoundError,
} from "@t3tools/contracts/environmentHttp";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { decodeSpeechWavPcm16, voiceM4aMode, type SpeechUpload } from "@t3tools/shared/speech";
import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-i18n";

export const DRAFT_VOICE_HOVER_DWELL_MS = 500;

const MAX_CACHED_TRANSCRIPTS = 500;
const transcriptCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<string>>();

const isEnvironmentRequestInvalidError = Schema.is(EnvironmentRequestInvalidError);
const isEnvironmentResourceNotFoundError = Schema.is(EnvironmentResourceNotFoundError);

function cacheKey(environmentId: EnvironmentId, attachmentId: string): string {
  return `${environmentId}:${attachmentId}`;
}

export function getCachedVoiceAttachmentTranscript(
  environmentId: EnvironmentId,
  attachmentId: string,
): string | undefined {
  const key = cacheKey(environmentId, attachmentId);
  const cached = transcriptCache.get(key);
  if (cached !== undefined) {
    transcriptCache.delete(key);
    transcriptCache.set(key, cached);
  }
  return cached;
}

function setCachedVoiceAttachmentTranscript(key: string, text: string) {
  transcriptCache.delete(key);
  transcriptCache.set(key, text);
  if (transcriptCache.size > MAX_CACHED_TRANSCRIPTS) {
    const oldest = transcriptCache.keys().next().value;
    if (oldest !== undefined) transcriptCache.delete(oldest);
  }
}

export function loadVoiceAttachmentTranscript(
  environmentId: EnvironmentId,
  attachmentId: string,
  fetchTranscript: () => Promise<string>,
): Promise<string> {
  const key = cacheKey(environmentId, attachmentId);
  const cached = getCachedVoiceAttachmentTranscript(environmentId, attachmentId);
  if (cached !== undefined) return Promise.resolve(cached);
  const pending = inFlightRequests.get(key);
  if (pending !== undefined) return pending;
  const request = fetchTranscript()
    .then((text) => {
      setCachedVoiceAttachmentTranscript(key, text);
      return text;
    })
    .finally(() => {
      if (inFlightRequests.get(key) === request) inFlightRequests.delete(key);
    });
  inFlightRequests.set(key, request);
  return request;
}

export type VoiceAttachmentTranscriptionFailureKind =
  | "missing-model"
  | "unavailable"
  | "busy"
  | "invalid-audio"
  | "not-found"
  | "failed";

export interface VoiceAttachmentTranscriptionFailure {
  readonly kind: VoiceAttachmentTranscriptionFailureKind;
  readonly message: string | Msg;
}

function unwrapTransportCause(error: unknown): unknown {
  if (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "RemoteEnvironmentAuthFetchError" &&
    "cause" in error
  ) {
    return error.cause;
  }
  return error;
}

export function describeVoiceAttachmentTranscriptionError(
  error: unknown,
): VoiceAttachmentTranscriptionFailure {
  const candidate = unwrapTransportCause(error);
  if (isEnvironmentRequestInvalidError(candidate)) {
    switch (candidate.reason) {
      case "speech_model_missing":
        return {
          kind: "missing-model",
          message: msg("No transcription model is installed. Install one in Settings → Voice."),
        };
      case "speech_unavailable":
        return {
          kind: "unavailable",
          message: msg("Voice transcription is not available on this environment."),
        };
      case "speech_busy":
        return {
          kind: "busy",
          message: msg("Voice transcription is busy. Try again in a moment."),
        };
      case "invalid_audio":
        return {
          kind: "invalid-audio",
          message: msg("This audio recording couldn’t be decoded."),
        };
      default:
        break;
    }
  }
  if (
    isEnvironmentResourceNotFoundError(candidate) &&
    candidate.reason === "attachment_not_found"
  ) {
    return {
      kind: "not-found",
      message: msg("This audio recording is no longer available."),
    };
  }
  return {
    kind: "failed",
    message: msg("Couldn’t transcribe this recording. Try again."),
  };
}

export function prepareDraftVoiceSpeechUpload(input: {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly capabilities?: object | undefined;
}): SpeechUpload | null {
  const isM4a = input.name.toLowerCase().endsWith(".m4a") || input.mimeType === "audio/mp4";
  if (isM4a) {
    return voiceM4aMode(input.capabilities) === "decode" ? { m4a: input.bytes } : null;
  }
  const s16le = decodeSpeechWavPcm16(input.bytes);
  return s16le === null ? null : { s16le };
}

export function canTranscribeDraftVoice(
  capabilities:
    | {
        readonly voiceTranscription?: boolean | undefined;
        readonly voiceAttachmentTranscription?: boolean | undefined;
        readonly voiceM4a?: unknown;
      }
    | undefined,
  source: {
    readonly name: string;
    readonly mimeType?: string | undefined;
    readonly hasLocalBytes: boolean;
    readonly hasUploadedAttachment: boolean;
  },
): boolean {
  if (!capabilities) return false;
  if (source.hasLocalBytes && capabilities.voiceTranscription === true) {
    const isM4a = source.name.toLowerCase().endsWith(".m4a") || source.mimeType === "audio/mp4";
    if (!isM4a || voiceM4aMode(capabilities) === "decode") return true;
  }
  return source.hasUploadedAttachment && capabilities.voiceAttachmentTranscription === true;
}

export function appendDraftVoiceTranscript(existingText: string, transcript: string): string {
  const trimmed = transcript.trim();
  if (trimmed.length === 0) return existingText;
  if (existingText.length === 0) return trimmed;
  return /\s$/u.test(existingText) ? `${existingText}${trimmed}` : `${existingText} ${trimmed}`;
}

export function formatInlineVoiceReplacement(
  beforeChar: string | undefined,
  afterChar: string | undefined,
  transcript: string,
): string {
  const trimmed = transcript.trim();
  if (trimmed.length === 0) return "";
  const needsLeadingSpace =
    beforeChar !== undefined && beforeChar.length > 0 && !/[\s([{'"`“‘]/u.test(beforeChar);
  const needsTrailingSpace =
    afterChar !== undefined && afterChar.length > 0 && !/[\s.,!?;:)\]}'"`”’]/u.test(afterChar);
  return `${needsLeadingSpace ? " " : ""}${trimmed}${needsTrailingSpace ? " " : ""}`;
}
