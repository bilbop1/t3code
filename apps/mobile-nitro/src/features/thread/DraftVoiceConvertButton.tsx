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
import { msg } from "gt-i18n";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { t3Platform } from "../../platform/native.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { environmentSession, sessionHasScope } from "../../state/server.ts";
import { runSpeech } from "../../state/voice.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

export function DraftVoiceConvertButton(props: {
  readonly environmentId: EnvironmentId;
  readonly cacheId: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly localPath?: string | undefined;
  readonly uploadedAttachmentId?: string | undefined;
  readonly onConvertToText: (transcript: string) => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const capabilities = useAtomValue(
    environmentPresentations.presentationAtom(props.environmentId),
    (presentation) => presentation?.serverConfig?.environment.capabilities,
  );
  const canOperate = useAtomValue(
    environmentSession.sessionStateAtom(props.environmentId),
    (result) => sessionHasScope(result, AuthOrchestrationOperateScope),
  );
  const prepared = Option.getOrNull(
    useAtomValue(environmentSession.preparedConnectionValueAtom(props.environmentId)),
  );
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<VoiceAttachmentTranscriptionFailure | null>(null);
  const [emptySpeech, setEmptySpeech] = useState(false);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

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
      hasLocalBytes: Boolean(props.localPath),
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
      if (props.localPath) {
        const bytes = new Uint8Array(await t3Platform().readCacheFileBytes(props.localPath));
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
        traceId: "mobile-nitro-draft-voice-invalid-audio",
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
    <View layout={{ alignItems: "flex-start", gap: 4, marginTop: 4 }}>
      <Pressable
        onPress={handlePress}
        accessibilityTitle={loading ? m(msg("Transcribing…")) : m(msg("Convert to text"))}
        layout={{
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingLeft: 8,
          paddingRight: 8,
          paddingTop: 2,
          paddingBottom: 2,
        }}
        style={{ background: theme.subtle, cornerRadius: 999 }}
      >
        {loading ? <ActivityIndicator /> : <Icon name="doc.text" size={11} color={theme.muted} />}
        <Text fontSize={12} fontWeight="medium" color={theme.muted}>
          {loading ? m(msg("Transcribing…")) : m(msg("Convert to text"))}
        </Text>
      </Pressable>
      {failure !== null ? (
        <Text fontSize={11} color={theme.muted} numberOfLines={2}>
          {m(failure.message)}
        </Text>
      ) : emptySpeech ? (
        <Text fontSize={11} color={theme.muted}>
          {m(msg("No speech detected."))}
        </Text>
      ) : null}
    </View>
  );
}
