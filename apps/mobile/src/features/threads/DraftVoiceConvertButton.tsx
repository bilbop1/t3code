import { useAtomValue } from "@effect/atom-react";
import {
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
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts/speech";
import * as Option from "effect/Option";
import { File } from "expo-file-system";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession, useEnvironmentScope } from "../../state/session";
import { runSpeech } from "../voice-input/voiceDestination";

export function DraftVoiceConvertButton(props: {
  readonly environmentId: EnvironmentId;
  readonly cacheId: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly localFileUri?: string | undefined;
  readonly uploadedAttachmentId?: string | undefined;
  readonly onConvertToText: (transcript: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const capabilities = useAtomValue(
    environmentPresentations.presentationAtom(props.environmentId),
    (presentation) => presentation?.serverConfig?.environment.capabilities,
  );
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const prepared = Option.getOrNull(
    useAtomValue(environmentSession.preparedConnectionValueAtom(props.environmentId)),
  );
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<VoiceAttachmentTranscriptionFailure | null>(null);
  const [emptySpeech, setEmptySpeech] = useState(false);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prevents in-flight transcription updates after unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  const supported =
    canOperate &&
    canTranscribeDraftVoice(capabilities, {
      name: props.name,
      mimeType: props.mimeType,
      hasLocalBytes: Boolean(props.localFileUri),
      hasUploadedAttachment: Boolean(props.uploadedAttachmentId),
    });
  if (!supported) return null;

  const handlePress = () => {
    if (loading) return;
    const cached = getCachedVoiceAttachmentTranscript(props.environmentId, props.cacheId);
    if (cached !== undefined) {
      if (cached.trim().length > 0) {
        props.onConvertToText(cached);
      } else {
        setEmptySpeech(true);
      }
      return;
    }
    if (!prepared) {
      setFailure(describeVoiceAttachmentTranscriptionError(new Error("Environment disconnected")));
      return;
    }
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setFailure(null);
    setEmptySpeech(false);
    void loadVoiceAttachmentTranscript(props.environmentId, props.cacheId, async () => {
      if (props.localFileUri) {
        const bytes = await new File(props.localFileUri).bytes();
        const upload = prepareDraftVoiceSpeechUpload({
          bytes,
          name: props.name,
          mimeType: props.mimeType,
          capabilities,
        });
        if (upload !== null) {
          const result = await runSpeech(
            transcribeEnvironmentPcm(
              prepared,
              upload,
              DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
              () => true,
            ),
          );
          return result.text;
        }
      }
      if (props.uploadedAttachmentId) {
        const result = await runSpeech(
          transcribeVoiceAttachment(prepared, props.uploadedAttachmentId),
        );
        return result.text;
      }
      throw new EnvironmentRequestInvalidError({
        code: "invalid_request",
        reason: "invalid_audio",
        traceId: "mobile-draft-voice-invalid-audio",
      });
    }).then(
      (text) => {
        if (!mountedRef.current || requestIdRef.current !== requestId) return;
        setLoading(false);
        if (text.trim().length > 0) {
          props.onConvertToText(text);
        } else {
          setEmptySpeech(true);
        }
      },
      (error: unknown) => {
        if (!mountedRef.current || requestIdRef.current !== requestId) return;
        setLoading(false);
        setFailure(describeVoiceAttachmentTranscriptionError(error));
      },
    );
  };

  return (
    <View className="mt-1 items-start gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={loading ? gt`Transcribing…` : gt`Convert to text`}
        disabled={loading}
        onPress={handlePress}
        hitSlop={6}
        className="flex-row items-center gap-1 rounded-full bg-subtle px-2 py-0.5 active:opacity-70"
      >
        {loading ? (
          <AppActivityIndicator size="small" />
        ) : (
          <SymbolView
            name="doc.text"
            size={11}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        )}
        <Text className="text-xs font-t3-medium text-foreground-muted">
          {loading ? <T>Transcribing…</T> : <T>Convert to text</T>}
        </Text>
      </Pressable>
      {failure !== null ? (
        <Text className="max-w-[200px] text-2xs text-foreground-muted" numberOfLines={2}>
          {m(failure.message)}
        </Text>
      ) : emptySpeech ? (
        <Text className="text-2xs text-foreground-muted">
          <T>No speech detected.</T>
        </Text>
      ) : null}
    </View>
  );
}
