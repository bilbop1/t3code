import { useAtomValue } from "@effect/atom-react";
import {
  describeVoiceAttachmentTranscriptionError,
  getCachedVoiceAttachmentTranscript,
  loadVoiceAttachmentTranscript,
  transcribeVoiceAttachment,
  type VoiceAttachmentTranscriptionFailure,
} from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { msg } from "gt-i18n";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { copyText } from "../../platform/native.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { environmentSession, sessionHasScope } from "../../state/server.ts";
import { runSpeech } from "../../state/voice.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

export function VoiceAttachmentTranscript(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly maxWidth: number;
}) {
  const theme = useTheme();
  const m = useMessages();
  const supported = useAtomValue(
    environmentPresentations.presentationAtom(props.environmentId),
    (presentation) =>
      presentation?.serverConfig?.environment.capabilities.voiceAttachmentTranscription === true,
  );
  const canOperate = useAtomValue(
    environmentSession.sessionStateAtom(props.environmentId),
    (result) => sessionHasScope(result, AuthOrchestrationOperateScope),
  );
  const prepared = Option.getOrNull(
    useAtomValue(environmentSession.preparedConnectionValueAtom(props.environmentId)),
  );
  const [expanded, setExpanded] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(
    () => getCachedVoiceAttachmentTranscript(props.environmentId, props.attachmentId) ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<VoiceAttachmentTranscriptionFailure | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  if (!supported || !canOperate) return null;

  const requestTranscription = () => {
    const cached = getCachedVoiceAttachmentTranscript(props.environmentId, props.attachmentId);
    if (cached !== undefined) {
      setTranscript(cached);
      setFailure(null);
      setLoading(false);
      return;
    }
    if (!prepared) {
      setLoading(false);
      setFailure(describeVoiceAttachmentTranscriptionError(new Error("Environment disconnected")));
      return;
    }
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setFailure(null);
    void loadVoiceAttachmentTranscript(props.environmentId, props.attachmentId, async () => {
      const result = await runSpeech(transcribeVoiceAttachment(prepared, props.attachmentId));
      return result.text;
    }).then(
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

  return (
    <View layout={{ alignItems: "flex-end", gap: 6, marginTop: 4 }}>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pressable
          onPress={toggle}
          layout={{ paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 }}
        >
          <Text fontSize={12} fontWeight="medium" color={theme.muted}>
            {expanded ? m(msg("Hide text")) : m(msg("Show text"))}
          </Text>
        </Pressable>
        {expanded && hasText ? (
          <Pressable
            onPress={() => copyText(transcript)}
            accessibilityTitle={m(msg("Copy transcript"))}
            layout={{ padding: 4 }}
          >
            <Icon name="doc.on.doc" size={12} color={theme.muted} />
          </Pressable>
        ) : null}
      </View>
      {expanded ? (
        <View
          layout={{
            maxWidth: Math.min(280, props.maxWidth),
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 8,
            paddingBottom: 8,
            borderWidth: 1,
          }}
          style={{ background: theme.card, borderColor: theme.border, cornerRadius: 14 }}
        >
          {loading ? (
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <ActivityIndicator />
              <Text fontSize={12} color={theme.muted}>
                {m(msg("Transcribing…"))}
              </Text>
            </View>
          ) : failure !== null ? (
            <View layout={{ gap: 6 }}>
              <Text fontSize={12} color={theme.muted} numberOfLines={0}>
                {m(failure.message)}
              </Text>
              {failure.kind === "busy" || failure.kind === "failed" ? (
                <Pressable onPress={requestTranscription} layout={{ alignSelf: "flex-start" }}>
                  <Text fontSize={12} fontWeight="medium" color={theme.foreground}>
                    {m(msg("Try again"))}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : transcript !== null ? (
            hasText ? (
              <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
                {transcript}
              </Text>
            ) : (
              <Text fontSize={12} color={theme.muted}>
                {m(msg("No speech detected."))}
              </Text>
            )
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
