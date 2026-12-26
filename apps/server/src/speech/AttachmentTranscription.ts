import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type EnvironmentSpeechAttachmentTranscriptionRequest,
} from "@t3tools/contracts/speech";
import { hasM4aHeader } from "@t3tools/shared/m4a";
import { decodeSpeechWavPcm16 } from "@t3tools/shared/speech";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { extractedTextPath } from "../attachmentPaths.ts";
import { parseAttachmentFileExtension, resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as SpeechService from "./SpeechService.ts";

const MAX_ATTACHMENT_AUDIO_BYTES = 128 * 1024 * 1024;

export class AttachmentTranscriptionNotFoundError extends Schema.TaggedError<AttachmentTranscriptionNotFoundError>()(
  "AttachmentTranscriptionNotFoundError",
  { attachmentId: Schema.String },
) {
  override get message(): string {
    return "Audio attachment not found.";
  }
}

export class AttachmentTranscriptionInvalidAudioError extends Schema.TaggedError<AttachmentTranscriptionInvalidAudioError>()(
  "AttachmentTranscriptionInvalidAudioError",
  { attachmentId: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `Audio attachment cannot be transcribed (${this.reason}).`;
  }
}

export type AttachmentTranscriptionError =
  | AttachmentTranscriptionNotFoundError
  | AttachmentTranscriptionInvalidAudioError
  | SpeechService.SpeechError;

export class AttachmentTranscription extends Context.Service<
  AttachmentTranscription,
  {
    readonly transcribe: (
      input: EnvironmentSpeechAttachmentTranscriptionRequest,
    ) => Effect.Effect<{ readonly text: string }, AttachmentTranscriptionError>;
  }
>()("t3/speech/AttachmentTranscription") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const speech = yield* SpeechService.SpeechService;
  const inFlight = new Map<
    string,
    Deferred.Deferred<{ readonly text: string }, AttachmentTranscriptionError>
  >();
  let writeAttempt = 0;

  const readCachedTranscript = (cachePath: string) =>
    fileSystem.readFileString(cachePath).pipe(
      Effect.map((text): string | undefined => text),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
      Effect.catch((cause) =>
        Effect.logWarning("Failed to read cached voice attachment transcript.", {
          cause,
        }).pipe(Effect.as(undefined)),
      ),
    );

  const writeCachedTranscript = (cachePath: string, text: string) => {
    const pending = `${cachePath}.${writeAttempt++}.part`;
    return fileSystem.writeFileString(pending, text).pipe(
      Effect.andThen(fileSystem.rename(pending, cachePath)),
      Effect.ensuring(fileSystem.remove(pending, { force: true }).pipe(Effect.ignore)),
      Effect.uninterruptible,
      Effect.catch((cause) =>
        Effect.logWarning("Failed to cache voice attachment transcript.", { cause }),
      ),
    );
  };

  const transcribeUncached = Effect.fn("AttachmentTranscription.transcribeUncached")(function* (
    attachmentId: string,
    attachmentPath: string,
    cachePath: string,
    options: EnvironmentSpeechAttachmentTranscriptionRequest["options"],
  ) {
    const info = yield* fileSystem.stat(attachmentPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.fail(new AttachmentTranscriptionNotFoundError({ attachmentId })),
      ),
      Effect.mapError((cause) =>
        cause._tag === "AttachmentTranscriptionNotFoundError"
          ? cause
          : new SpeechService.SpeechOperationError({
              operation: "attachment transcription",
              cause,
            }),
      ),
    );
    if (info.type !== "File" || Number(info.size) <= 0) {
      return yield* new AttachmentTranscriptionInvalidAudioError({
        attachmentId,
        reason: "empty_audio",
      });
    }
    if (Number(info.size) > MAX_ATTACHMENT_AUDIO_BYTES) {
      return yield* new AttachmentTranscriptionInvalidAudioError({
        attachmentId,
        reason: "audio_too_large",
      });
    }
    const bytes = yield* fileSystem.readFile(attachmentPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.fail(new AttachmentTranscriptionNotFoundError({ attachmentId })),
      ),
      Effect.mapError((cause) =>
        cause._tag === "AttachmentTranscriptionNotFoundError"
          ? cause
          : new SpeechService.SpeechOperationError({
              operation: "attachment transcription",
              cause,
            }),
      ),
    );
    const extension = parseAttachmentFileExtension(attachmentId);
    const transcriptionOptions = options ?? DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS;
    let text: string;
    if (extension === "wav") {
      const pcm16 = decodeSpeechWavPcm16(bytes);
      if (pcm16 === null) {
        return yield* new AttachmentTranscriptionInvalidAudioError({
          attachmentId,
          reason: "invalid_wav",
        });
      }
      text = yield* speech.transcribe(pcm16, transcriptionOptions, "pcm16");
    } else if (extension === "m4a" || hasM4aHeader(bytes)) {
      if (!hasM4aHeader(bytes)) {
        return yield* new AttachmentTranscriptionInvalidAudioError({
          attachmentId,
          reason: "invalid_m4a",
        });
      }
      text = yield* speech.transcribe(bytes, transcriptionOptions, "m4a");
    } else {
      return yield* new AttachmentTranscriptionInvalidAudioError({
        attachmentId,
        reason: "unsupported_format",
      });
    }
    yield* writeCachedTranscript(cachePath, text);
    return { text };
  });

  const transcribe = Effect.fn("AttachmentTranscription.transcribe")(function* (
    input: EnvironmentSpeechAttachmentTranscriptionRequest,
  ) {
    const attachmentPath = resolveAttachmentPathById({
      attachmentsDir: config.attachmentsDir,
      attachmentId: input.attachmentId,
    });
    if (!attachmentPath) {
      return yield* new AttachmentTranscriptionNotFoundError({
        attachmentId: input.attachmentId,
      });
    }
    const cachePath = extractedTextPath(attachmentPath);
    const cached = yield* readCachedTranscript(cachePath);
    if (cached !== undefined) {
      return { text: cached };
    }
    const existing = inFlight.get(attachmentPath);
    if (existing !== undefined) {
      return yield* Deferred.await(existing);
    }
    const pending = Deferred.makeUnsafe<{ readonly text: string }, AttachmentTranscriptionError>();
    inFlight.set(attachmentPath, pending);
    return yield* Effect.uninterruptibleMask((restore) =>
      restore(
        transcribeUncached(input.attachmentId, attachmentPath, cachePath, input.options),
      ).pipe(
        Effect.exit,
        Effect.flatMap((exit) =>
          Effect.sync(() => {
            if (inFlight.get(attachmentPath) === pending) inFlight.delete(attachmentPath);
          }).pipe(
            Effect.andThen(Deferred.done(pending, exit)),
            Effect.andThen(
              Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.failCause(exit.cause),
            ),
          ),
        ),
      ),
    );
  });

  return AttachmentTranscription.of({ transcribe });
});

export const layer = Layer.effect(AttachmentTranscription, make);
