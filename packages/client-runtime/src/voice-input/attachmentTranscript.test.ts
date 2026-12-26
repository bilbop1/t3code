import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  EnvironmentRequestInvalidError,
  EnvironmentResourceNotFoundError,
} from "@t3tools/contracts/environmentHttp";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  describeVoiceAttachmentTranscriptionError,
  getCachedVoiceAttachmentTranscript,
  loadVoiceAttachmentTranscript,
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
});
