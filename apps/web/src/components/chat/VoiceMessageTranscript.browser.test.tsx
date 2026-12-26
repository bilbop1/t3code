import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { VoiceMessageTranscriptControl } from "./VoiceMessageTranscript";

const ENV_ID = EnvironmentId.make("env-voice-ui");

describe("VoiceMessageTranscriptControl", () => {
  it("expands with loading state, renders transcript, caches across toggles, and collapses", async () => {
    const attachmentId = "thread-ui-toggle-cache-1-wav";
    const pending = Promise.withResolvers<string>();
    const loadTranscript = vi.fn(() => pending.promise);

    await using screen = await render(
      <VoiceMessageTranscriptControl
        environmentId={ENV_ID}
        attachmentId={attachmentId}
        standalone
        loadTranscript={loadTranscript}
      />,
    );

    const showButton = screen.getByRole("button", { name: "Show text" });
    await expect.element(showButton).toHaveAttribute("aria-expanded", "false");
    await showButton.click();

    await expect.element(screen.getByRole("button", { name: "Hide text" })).toBeVisible();
    await expect.element(screen.getByText("Transcribing…")).toBeVisible();
    expect(loadTranscript).toHaveBeenCalledTimes(1);

    pending.resolve("Check the logs before deploying.");

    await expect.element(screen.getByText("Check the logs before deploying.")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy transcript" })).toBeVisible();

    await screen.getByRole("button", { name: "Hide text" }).click();
    await expect.element(screen.getByRole("button", { name: "Show text" })).toBeVisible();
    expect(screen.container.textContent).not.toContain("Check the logs before deploying.");

    // Second expand reads from cache with zero additional backend calls.
    await screen.getByRole("button", { name: "Show text" }).click();
    await expect.element(screen.getByText("Check the logs before deploying.")).toBeVisible();
    expect(loadTranscript).toHaveBeenCalledTimes(1);
  });

  it("shows a clear inline message with Voice settings link when no model is installed", async () => {
    const attachmentId = "thread-ui-missing-model-1-wav";
    const loadTranscript = vi.fn(() =>
      Promise.reject(
        new EnvironmentRequestInvalidError({
          code: "invalid_request",
          reason: "speech_model_missing",
          traceId: "trace-missing",
        }),
      ),
    );

    await using screen = await render(
      <VoiceMessageTranscriptControl
        environmentId={ENV_ID}
        attachmentId={attachmentId}
        standalone
        loadTranscript={loadTranscript}
      />,
    );

    await screen.getByRole("button", { name: "Show text" }).click();
    await expect
      .element(
        screen.getByText("No transcription model is installed. Install one in Settings → Voice."),
      )
      .toBeVisible();
    await expect.element(screen.getByRole("link", { name: "Open Voice settings" })).toBeVisible();
  });
});
