import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts/speech";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { expect, vi } from "vite-plus/test";

import { extractedTextPath } from "../attachmentPaths.ts";
import { createAttachmentId, resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as AttachmentTranscription from "./AttachmentTranscription.ts";
import * as SpeechService from "./SpeechService.ts";

const makeSpeechLayer = (transcribe: SpeechService.SpeechService["Service"]["transcribe"]) =>
  Layer.succeed(
    SpeechService.SpeechService,
    SpeechService.SpeechService.of({
      status: Effect.succeed({ supported: false as const, reason: "test" }),
      prepareModel: Effect.void,
      unloadModel: () => Effect.void,
      models: () => Effect.succeed({ models: [] }),
      downloadModel: () => Effect.succeed({ models: [], cancelled: false }),
      linkModels: () => Effect.succeed({ models: [] }),
      selectModel: () => Effect.succeed({ models: [] }),
      cancelDownload: () => Effect.succeed({ models: [] }),
      updateAcceleration: () => Effect.succeed({ supported: false as const, reason: "test" }),
      updateModelUnloadTimeout: () => Effect.succeed({ supported: false as const, reason: "test" }),
      transcribe,
      startStream: () => Effect.die("not used"),
      removeModel: () => Effect.succeed({ models: [] }),
    }),
  );

const makeTestLayer = (transcribe: SpeechService.SpeechService["Service"]["transcribe"]) => {
  const configLayer = ServerConfig.layerTest(process.cwd(), {
    prefix: "t3-attachment-transcription-",
  });
  return AttachmentTranscription.layer.pipe(
    Layer.provideMerge(configLayer),
    Layer.provide(makeSpeechLayer(transcribe)),
    Layer.provideMerge(NodeServices.layer),
  );
};

it.effect("transcribes a stored WAV voice attachment and caches the transcript on disk", () =>
  Effect.gen(function* () {
    const transcribe = vi.fn<SpeechService.SpeechService["Service"]["transcribe"]>(() =>
      Effect.succeed("ship the feature tonight"),
    );
    yield* Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const service = yield* AttachmentTranscription.AttachmentTranscription;

      const attachmentId = createAttachmentId("thread-voice", ".wav")!;
      const wav = encodeSpeechWav(new Float32Array([0.25, -0.25, 0.5, -0.5]));
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      const filePath = `${config.attachmentsDir}/${attachmentId}.wav`;
      yield* fs.writeFile(filePath, wav);

      const first = yield* service.transcribe({ attachmentId });
      expect(first).toEqual({ text: "ship the feature tonight" });
      expect(transcribe).toHaveBeenCalledTimes(1);
      expect(new Uint8Array(transcribe.mock.calls[0]![0])).toEqual(wav.subarray(44));
      expect(transcribe.mock.calls[0]![1]).toEqual(DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
      expect(transcribe.mock.calls[0]![2]).toBe("pcm16");

      const resolved = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId,
      })!;
      expect(yield* fs.readFileString(extractedTextPath(resolved))).toBe(
        "ship the feature tonight",
      );

      const second = yield* service.transcribe({ attachmentId });
      expect(second).toEqual({ text: "ship the feature tonight" });
      expect(transcribe).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(makeTestLayer(transcribe)));
  }),
);

it.effect("deduplicates concurrent in-flight transcriptions for the same attachment", () =>
  Effect.gen(function* () {
    const gate = Deferred.makeUnsafe<string>();
    const transcribe = vi.fn<SpeechService.SpeechService["Service"]["transcribe"]>(() =>
      Deferred.await(gate),
    );
    yield* Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const service = yield* AttachmentTranscription.AttachmentTranscription;

      const attachmentId = createAttachmentId("thread-concurrent", ".wav")!;
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fs.writeFile(
        `${config.attachmentsDir}/${attachmentId}.wav`,
        encodeSpeechWav(new Float32Array([0.1, -0.1])),
      );

      const first = yield* Effect.forkChild(service.transcribe({ attachmentId }));
      const second = yield* Effect.forkChild(service.transcribe({ attachmentId }));
      yield* Effect.yieldNow;
      yield* Deferred.succeed(gate, "deduplicated transcript");

      expect(yield* Fiber.join(first)).toEqual({ text: "deduplicated transcript" });
      expect(yield* Fiber.join(second)).toEqual({ text: "deduplicated transcript" });
      expect(transcribe).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(makeTestLayer(transcribe)));
  }),
);

it.effect("transcribes stored M4A recordings and does not cache missing-model failures", () =>
  Effect.gen(function* () {
    let modelInstalled = false;
    const transcribe = vi.fn<SpeechService.SpeechService["Service"]["transcribe"]>(() =>
      modelInstalled
        ? Effect.succeed("m4a voice note")
        : Effect.fail(new SpeechService.SpeechModelNotFoundError({ modelId: "default" })),
    );
    yield* Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const service = yield* AttachmentTranscription.AttachmentTranscription;

      const attachmentId = createAttachmentId("thread-m4a", ".m4a")!;
      const m4aBytes = new TextEncoder().encode("....ftypM4A ........");
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fs.writeFile(`${config.attachmentsDir}/${attachmentId}.m4a`, m4aBytes);

      const missingExit = yield* Effect.exit(service.transcribe({ attachmentId }));
      expect(Exit.isFailure(missingExit)).toBe(true);
      expect(transcribe).toHaveBeenCalledTimes(1);

      modelInstalled = true;
      const recovered = yield* service.transcribe({ attachmentId });
      expect(recovered).toEqual({ text: "m4a voice note" });
      expect(transcribe).toHaveBeenCalledTimes(2);
      expect(new Uint8Array(transcribe.mock.calls[1]![0])).toEqual(m4aBytes);
      expect(transcribe.mock.calls[1]![1]).toEqual(DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
      expect(transcribe.mock.calls[1]![2]).toBe("m4a");
    }).pipe(Effect.provide(makeTestLayer(transcribe)));
  }),
);

it.effect("rejects missing and corrupt audio attachments with typed errors", () =>
  Effect.gen(function* () {
    const transcribe = vi.fn<SpeechService.SpeechService["Service"]["transcribe"]>(() =>
      Effect.succeed("unreachable"),
    );
    yield* Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const service = yield* AttachmentTranscription.AttachmentTranscription;

      const missingId = createAttachmentId("thread-missing", ".wav")!;
      const missingResult = yield* Effect.result(service.transcribe({ attachmentId: missingId }));
      expect(missingResult._tag).toBe("Failure");
      if (missingResult._tag === "Failure") {
        expect(missingResult.failure._tag).toBe("AttachmentTranscriptionNotFoundError");
      }

      const corruptId = createAttachmentId("thread-corrupt", ".wav")!;
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fs.writeFile(
        `${config.attachmentsDir}/${corruptId}.wav`,
        new TextEncoder().encode("not a wav"),
      );
      const corruptResult = yield* Effect.result(service.transcribe({ attachmentId: corruptId }));
      expect(corruptResult._tag).toBe("Failure");
      if (corruptResult._tag === "Failure") {
        expect(corruptResult.failure._tag).toBe("AttachmentTranscriptionInvalidAudioError");
      }
      expect(transcribe).not.toHaveBeenCalled();
    }).pipe(Effect.provide(makeTestLayer(transcribe)));
  }),
);
