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
import * as Clipboard from "expo-clipboard";
import * as Option from "effect/Option";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession, useEnvironmentScope } from "../../state/session";
import { runSpeech } from "../voice-input/voiceDestination";

export function VoiceAttachmentTranscript(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const supported = useAtomValue(
    environmentPresentations.presentationAtom(props.environmentId),
    (presentation) =>
      presentation?.serverConfig?.environment.capabilities.voiceAttachmentTranscription === true,
  );
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const prepared = Option.getOrNull(
    useAtomValue(environmentSession.preparedConnectionValueAtom(props.environmentId)),
  );
  const [expanded, setExpanded] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(
    () => getCachedVoiceAttachmentTranscript(props.environmentId, props.attachmentId) ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<VoiceAttachmentTranscriptionFailure | null>(null);
  const [copied, setCopied] = useState(false);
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
  const copy = () => {
    if (!hasText) return;
    void Clipboard.setStringAsync(transcript)
      .then(() => {
        if (!mountedRef.current) return;
        setCopied(true);
        setTimeout(() => {
          if (mountedRef.current) setCopied(false);
        }, 1500);
      })
      .catch(() => undefined);
  };

  return (
    <View className="mt-1 items-end gap-1.5">
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={toggle}
          hitSlop={8}
          className="px-1 py-0.5 active:opacity-70"
        >
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {expanded ? gt`Hide text` : gt`Show text`}
          </Text>
        </Pressable>
        {expanded && hasText ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copied ? gt`Copied` : gt`Copy transcript`}
            onPress={copy}
            hitSlop={8}
            className="p-1 active:opacity-70"
          >
            <SymbolView
              name={copied ? "checkmark" : "doc.on.doc"}
              size={12}
              tintColorClassName="accent-foreground-muted"
            />
          </Pressable>
        ) : null}
      </View>
      {expanded ? (
        <View
          className="rounded-2xl border border-border bg-card px-3 py-2"
          style={{ maxWidth: 280 }}
        >
          {loading ? (
            <View className="flex-row items-center gap-2">
              <AppActivityIndicator size="small" />
              <Text className="text-xs text-foreground-muted">
                <T>Transcribing…</T>
              </Text>
            </View>
          ) : failure !== null ? (
            <View className="gap-1.5">
              <Text className="text-xs text-foreground-muted">{m(failure.message)}</Text>
              {failure.kind === "busy" || failure.kind === "failed" ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={requestTranscription}
                  hitSlop={8}
                  className="self-start active:opacity-70"
                >
                  <Text className="text-xs font-t3-medium text-foreground">
                    <T>Try again</T>
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : transcript !== null ? (
            hasText ? (
              <Text selectable className="text-sm leading-5 text-foreground">
                {transcript}
              </Text>
            ) : (
              <Text className="text-xs text-foreground-muted">
                <T>No speech detected.</T>
              </Text>
            )
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
