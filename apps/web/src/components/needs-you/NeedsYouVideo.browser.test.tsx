import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render, stubGlobal } from "../../../test/render";
import { NeedsYouVideo } from "./NeedsYouVideo";

// The test server holds this address open, so the player keeps loading and never fails.
class HiddenIntersectionObserver {
  observe() {}
  disconnect() {}
}

it("expands a muted poster into a player and folds it when the full-size viewer opens", async () => {
  using _observer = stubGlobal("IntersectionObserver", HiddenIntersectionObserver);
  const onVisit = vi.fn();
  const url = new URL("/__test-pending/video.mp4", window.location.href).href;
  function Card() {
    const [expanded, setExpanded] = useState(false);
    return (
      <NeedsYouVideo
        environmentId={EnvironmentId.make("local")}
        video={{ title: "Final cut", url, durationSeconds: 65 }}
        onHost
        expanded={expanded}
        onExpandedChange={setExpanded}
        onVisit={onVisit}
      />
    );
  }
  await using screen = await render(<Card />);
  const video = () => document.querySelector("video")!;

  expect([video().muted, video().controls, video().autoplay]).toEqual([true, false, false]);
  await expect.element(screen.getByText("1:05")).toBeVisible();

  await screen.getByRole("button", { name: "Play Final cut" }).click();
  expect([video().muted, video().controls]).toEqual([false, true]);
  await screen.getByRole("button", { name: "Loop video" }).click();
  expect(video().loop).toBe(true);
  await screen.getByRole("button", { name: "Open video link" }).click();
  expect(onVisit).toHaveBeenCalledExactlyOnceWith(url);

  // Two players at once would play the sound twice.
  await screen.getByRole("button", { name: "Open full size" }).click();
  await expect.element(screen.getByRole("dialog")).toBeVisible();
  expect(
    [...document.querySelectorAll("video")].filter((element) => element.controls),
  ).toHaveLength(1);
});
