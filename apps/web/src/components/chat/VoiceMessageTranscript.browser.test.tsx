import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { AudioPreview } from "../files/AudioPreview";
import { DraftVoicePreviewControl } from "./DraftVoicePreview";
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

function DraftVoiceComposerHarness(props: {
  readonly cacheId: string;
  readonly loadTranscript: () => Promise<string>;
  readonly hoverDwellMs?: number;
  readonly initialText?: string;
}) {
  const [text, setText] = useState(props.initialText ?? "");
  const [attached, setAttached] = useState(true);

  return (
    <div className="flex flex-col gap-10 pt-80 pb-8 pl-6">
      {attached ? (
        <DraftVoicePreviewControl
          environmentId={ENV_ID}
          cacheId={props.cacheId}
          loadTranscript={props.loadTranscript}
          hoverDwellMs={props.hoverDwellMs ?? 120}
          onConvertToText={(transcript) => {
            setText((prev) => (prev ? `${prev} ${transcript}` : transcript));
            setAttached(false);
          }}
        >
          <AudioPreview
            compact
            name="recording-1798248891925.wav"
            src=""
            voice={{
              duration: 14,
              peaks: [0.2, 0.5, 0.8, 0.4, 0.6],
              remove: () => setAttached(false),
            }}
          />
        </DraftVoicePreviewControl>
      ) : null}
      <div data-testid="draft-text-output" className="min-h-8 w-64">
        {text}
      </div>
      <button type="button" data-testid="outside-hover-target" className="w-fit px-2 py-1 text-xs">
        Outside
      </button>
    </div>
  );
}

describe("DraftVoicePreviewControl", () => {
  it("aborts cleanly on mouse leave before dwell threshold with zero transcription calls", async () => {
    const loadTranscript = vi.fn(() => Promise.resolve("should never run"));

    await using screen = await render(
      <DraftVoiceComposerHarness
        cacheId="draft-abort-before-dwell-1"
        loadTranscript={loadTranscript}
        hoverDwellMs={250}
      />,
    );

    const anchor = screen.getByTestId("draft-voice-preview-anchor");
    await userEvent.hover(anchor);

    await expect.element(page.getByTestId("draft-voice-dwell-popover")).toBeVisible();
    await expect.element(page.getByText("Hover to transcribe")).toBeVisible();
    await expect.element(page.getByTestId("draft-voice-dwell-wheel")).toBeVisible();

    // Leave before 250ms dwell completes: dwell popover closes immediately and never fires transcription.
    await userEvent.hover(screen.getByTestId("outside-hover-target"));
    await expect
      .poll(() => document.querySelector('[data-testid="draft-voice-dwell-popover"]'))
      .toBeNull();

    expect(loadTranscript).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="draft-voice-transcript-popover"]')).toBeNull();
  });

  it("transcribes after dwell, stays open on hover into popover, caches instant re-hover, and scrolls long text", async () => {
    const longTranscript = Array.from(
      { length: 24 },
      (_, idx) =>
        `Paragraph ${idx + 1}: Checking the full two-minute voice yap inside the scrollable transcript popover so nothing clips off-screen.`,
    ).join("\n\n");
    const pending = Promise.withResolvers<string>();
    const loadTranscript = vi.fn(() => pending.promise);

    await using screen = await render(
      <DraftVoiceComposerHarness
        cacheId="draft-dwell-scroll-cache-1"
        loadTranscript={loadTranscript}
        hoverDwellMs={100}
      />,
    );

    const anchor = screen.getByTestId("draft-voice-preview-anchor");
    await userEvent.hover(anchor);

    await expect.element(page.getByTestId("draft-voice-loading-wheel")).toBeVisible();
    await expect.element(page.getByText("Transcribing…")).toBeVisible();
    expect(loadTranscript).toHaveBeenCalledTimes(1);

    pending.resolve(longTranscript);
    await expect.element(page.getByText(/Paragraph 1:/)).toBeVisible();

    // Pointer leaves chip and enters popover: stays open and scrolls smoothly.
    const popoverContent = page.getByTestId("draft-voice-transcript-popover");
    await userEvent.hover(popoverContent);
    await expect.element(popoverContent).toBeVisible();

    const scrollBox = page.getByTestId("draft-voice-transcript-scroll").element() as HTMLElement;
    expect(scrollBox.scrollHeight).toBeGreaterThan(scrollBox.clientHeight);
    scrollBox.scrollTop = 180;
    expect(scrollBox.scrollTop).toBeGreaterThan(0);

    // Leave popover -> closes cleanly.
    await userEvent.hover(screen.getByTestId("outside-hover-target"));
    await expect
      .poll(() => document.querySelector('[data-testid="draft-voice-transcript-popover"]'))
      .toBeNull();

    // Re-hover opens immediately from cache with zero additional network calls.
    await userEvent.hover(anchor);
    await expect.element(page.getByTestId("draft-voice-transcript-popover")).toBeVisible();
    expect(loadTranscript).toHaveBeenCalledTimes(1);
  });

  it("converts drafted voice chip into composer text via popover button and 1-click chip button", async () => {
    const loadFromPopover = vi.fn(() => Promise.resolve("Ship the scrollable popover now."));

    await using screen1 = await render(
      <DraftVoiceComposerHarness
        cacheId="draft-convert-popover-1"
        loadTranscript={loadFromPopover}
        hoverDwellMs={60}
        initialText="Note:"
      />,
    );

    await userEvent.hover(screen1.getByTestId("draft-voice-preview-anchor"));

    await expect.element(page.getByText("Ship the scrollable popover now.")).toBeVisible();
    await page.getByRole("button", { name: "Convert to text" }).last().click();

    await expect
      .element(screen1.getByTestId("draft-text-output"))
      .toHaveTextContent("Note: Ship the scrollable popover now.");
    expect(document.querySelector('[data-testid="draft-voice-preview-anchor"]')).toBeNull();

    // 1-click chip button (touch / quick convert without hovering first).
    const pendingDirect = Promise.withResolvers<string>();
    const loadDirect = vi.fn(() => pendingDirect.promise);

    await using screen2 = await render(
      <DraftVoiceComposerHarness
        cacheId="draft-convert-chip-1"
        loadTranscript={loadDirect}
        hoverDwellMs={500}
      />,
    );

    await screen2.getByRole("button", { name: "Convert to text" }).click();
    expect(loadDirect).toHaveBeenCalledTimes(1);
    await expect.element(page.getByText("Transcribing…")).toBeVisible();

    pendingDirect.resolve("Converted directly from chip.");
    await expect
      .element(screen2.getByTestId("draft-text-output"))
      .toHaveTextContent("Converted directly from chip.");
    expect(document.querySelector('[data-testid="draft-voice-preview-anchor"]')).toBeNull();
  });
});
