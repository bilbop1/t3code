import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  EnvironmentRequestInvalidError,
  EnvironmentResourceNotFoundError,
} from "@t3tools/contracts/environmentHttp";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  DRAFT_VOICE_HOVER_DWELL_MS,
  appendDraftVoiceTranscript,
  canTranscribeDraftVoice,
  describeVoiceAttachmentTranscriptionError,
  formatInlineVoiceReplacement,
  getCachedVoiceAttachmentTranscript,
  loadVoiceAttachmentTranscript,
  prepareDraftVoiceSpeechUpload,
} from "./attachmentTranscript.ts";

const ENV_ID = EnvironmentId.make("env-voice-transcript-test");

describe("voice attachment transcript cache and error mapping", () => {
  it("caches successful transcripts, deduplicates in-flight requests, and does not cache failures", async () => {
    const attachmentId = "thread-cache-dedupe-1-wav";
    expect(getCachedVoiceAttachmentTranscript(ENV_ID, attachmentId)).toBeUndefined();

    const failFetch = vi.fn(() => Promise.reject(new Error("transient")));
    await expect(loadVoiceAttachmentTranscript(ENV_ID, attachmentId, failFetch)).rejects.toThrow(
      "transient",
    );
    expect(getCachedVoiceAttachmentTranscript(ENV_ID, attachmentId)).toBeUndefined();

    let resolveFetch!: (text: string) => void;
    const pendingFetch = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const first = loadVoiceAttachmentTranscript(ENV_ID, attachmentId, pendingFetch);
    const second = loadVoiceAttachmentTranscript(ENV_ID, attachmentId, pendingFetch);
    expect(pendingFetch).toHaveBeenCalledTimes(1);
    resolveFetch("hello world");
    expect(await first).toBe("hello world");
    expect(await second).toBe("hello world");
    expect(getCachedVoiceAttachmentTranscript(ENV_ID, attachmentId)).toBe("hello world");

    const thirdFetch = vi.fn(() => Promise.resolve("should not run"));
    expect(await loadVoiceAttachmentTranscript(ENV_ID, attachmentId, thirdFetch)).toBe(
      "hello world",
    );
    expect(thirdFetch).not.toHaveBeenCalled();
  });

  it("maps server transcription errors into structured UI failures", () => {
    const wrappedMissingModel = {
      _tag: "RemoteEnvironmentAuthFetchError",
      cause: new EnvironmentRequestInvalidError({
        code: "invalid_request",
        reason: "speech_model_missing",
        traceId: "trace-1",
      }),
    };
    expect(describeVoiceAttachmentTranscriptionError(wrappedMissingModel).kind).toBe(
      "missing-model",
    );

    expect(
      describeVoiceAttachmentTranscriptionError(
        new EnvironmentRequestInvalidError({
          code: "invalid_request",
          reason: "speech_busy",
          traceId: "trace-2",
        }),
      ).kind,
    ).toBe("busy");

    expect(
      describeVoiceAttachmentTranscriptionError(
        new EnvironmentRequestInvalidError({
          code: "invalid_request",
          reason: "speech_unavailable",
          traceId: "trace-3",
        }),
      ).kind,
    ).toBe("unavailable");

    expect(
      describeVoiceAttachmentTranscriptionError(
        new EnvironmentResourceNotFoundError({
          code: "not_found",
          reason: "attachment_not_found",
          traceId: "trace-4",
        }),
      ).kind,
    ).toBe("not-found");

    expect(describeVoiceAttachmentTranscriptionError(new Error("offline")).kind).toBe("failed");
  });

  it("prepares WAV and M4A draft voice uploads and gates capabilities cleanly", () => {
    expect(DRAFT_VOICE_HOVER_DWELL_MS).toBe(500);

    const wav = encodeSpeechWav(new Float32Array([0, 0.25, -0.25, 0]));
    const wavUpload = prepareDraftVoiceSpeechUpload({
      bytes: wav,
      name: "recording-1798248891925.wav",
      mimeType: "audio/wav",
    });
    expect(wavUpload).not.toBeNull();
    expect(wavUpload && "s16le" in wavUpload).toBe(true);

    expect(
      prepareDraftVoiceSpeechUpload({
        bytes: new Uint8Array([1, 2, 3]),
        name: "recording-1798248891925.wav",
        mimeType: "audio/wav",
      }),
    ).toBeNull();

    const m4aBytes = new Uint8Array([0, 0, 0, 24]);
    expect(
      prepareDraftVoiceSpeechUpload({
        bytes: m4aBytes,
        name: "recording-1798248891925-1200ms.m4a",
        mimeType: "audio/mp4",
        capabilities: { voiceM4a: "passthrough" },
      }),
    ).toBeNull();
    expect(
      prepareDraftVoiceSpeechUpload({
        bytes: m4aBytes,
        name: "recording-1798248891925-1200ms.m4a",
        mimeType: "audio/mp4",
        capabilities: { voiceM4a: "decode" },
      }),
    ).toEqual({ m4a: m4aBytes });

    expect(
      canTranscribeDraftVoice(
        { voiceTranscription: true },
        {
          name: "recording-1798248891925.wav",
          mimeType: "audio/wav",
          hasLocalBytes: true,
          hasUploadedAttachment: false,
        },
      ),
    ).toBe(true);
    expect(
      canTranscribeDraftVoice(
        { voiceTranscription: false, voiceAttachmentTranscription: true },
        {
          name: "recording-1798248891925.wav",
          mimeType: "audio/wav",
          hasLocalBytes: false,
          hasUploadedAttachment: true,
        },
      ),
    ).toBe(true);
    expect(
      canTranscribeDraftVoice(
        { voiceTranscription: false, voiceAttachmentTranscription: false },
        {
          name: "recording-1798248891925.wav",
          mimeType: "audio/wav",
          hasLocalBytes: true,
          hasUploadedAttachment: true,
        },
      ),
    ).toBe(false);
  });

  it("formats appended and inline-replaced draft voice transcripts with clean spacing", () => {
    expect(appendDraftVoiceTranscript("", "  ship it  ")).toBe("ship it");
    expect(appendDraftVoiceTranscript("Hey", "ship it")).toBe("Hey ship it");
    expect(appendDraftVoiceTranscript("Hey ", "ship it")).toBe("Hey ship it");
    expect(appendDraftVoiceTranscript("Line 1\n", "ship it")).toBe("Line 1\nship it");
    expect(appendDraftVoiceTranscript("Keep me", "   ")).toBe("Keep me");

    expect(formatInlineVoiceReplacement(undefined, undefined, "ship it")).toBe("ship it");
    expect(formatInlineVoiceReplacement("x", "y", "ship it")).toBe(" ship it ");
    expect(formatInlineVoiceReplacement(" ", ".", "ship it")).toBe("ship it");
    expect(formatInlineVoiceReplacement("(", ")", "ship it")).toBe("ship it");
    expect(formatInlineVoiceReplacement("x", undefined, "   ")).toBe("");
  });
});
