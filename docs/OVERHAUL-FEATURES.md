# Power-User Overhaul

This unofficial source fork is based on T3 Code. T3 Tools, Inc. does not sponsor, endorse or maintain it. The [MIT license](../LICENSE) covers the code. The [trademark policy](../TRADEMARK.md) applies separately. Replace upstream branding before distributing any build.

| Pick a feature                                      | Where to look                                                            | What changes                                                                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| **Needs You OLED liquid-glass dock**                | Web and desktop sidebar, above the footer. Top of the mobile thread list | See decisions by project, play their videos in place, open a destination or snooze a card for two hours.                     |
| **Thread group folders**                            | Sidebar on web, desktop and mobile → a group's menu                      | File groups under folders and sort both by recent activity, name or hand.                                                    |
| **ShuffleSnap Intent Atlas**                        | Web and desktop sidebar → Intent Atlas                                   | Find a request by its wording, inspect the original message and jump back to the thread.                                     |
| **Mobile project filter icons**                     | Android → Home or thread sidebar → Project                               | Recognize a workspace by the same icon used in the thread list.                                                              |
| **Inline voice `Show text` toggle**                 | Beneath sent voice messages on web, desktop and mobile                   | Reveal durable cached transcripts on click via local Parakeet GGUF (5 ms cached re-reads).                                   |
| **Draft `Hover to transcribe` + `Convert to text`** | Composer drafted voice chips (desktop/web + mobile `Convert to text`)    | 500 ms spring-eased dwell wheel opens a scrollable `240px` transcript popover; 1-click converts straight into composer text. |

## Recommended local speech setup (Parakeet replacing Whisper)

For English voice messages, `Show text`, and `Hover to transcribe`, this fork recommends **NVIDIA Parakeet Unified EN 0.6B (`parakeet-unified-en-0.6b-Q8_0.gguf`, `~697 MB`) + Silero VAD v6.2 (`silero-vad-v6.2-F32.gguf`, `~1.2 MB`)** over legacy local Whisper models:

- **Built-in engine:** Uses T3 Code's local `transcribe.cpp v0.6.0` runtime (zero cloud API spend, completely offline, lower latency than Whisper).
- **Model location:** `~/.t3/userdata/speech/models/` (`parakeet-unified-en-0.6b-Q8_0.gguf` + `silero-vad-v6.2-F32.gguf`, listed first under `RECOMMENDED` in `apps/server/scripts/speech-catalog.ts`).
- **Setup:** Open **Settings → Voice / Speech → Local model** and pick **Parakeet Unified EN 0.6B** (replacing Whisper). Sent and drafted voice transcripts cache locally so repeat hovers and `Show text` opens happen instantaneously.

## Start with a clean checkout

Use [Vite+ and the upstream prerequisites](operations/00_development.md). This builds a development checkout. The upstream app downloads do not include these features.

```sh
git clone -c core.longpaths=true --branch main https://github.com/bilbop1/t3code.git power-user-overhaul
cd power-user-overhaul
vp i
vp run dev --no-seed
```

## Keep your own fork

Each feature is one commit on the same upstream base, `d56b975a1`. The two sidebar features include their own server and contract changes. Keep each pick intact. Use the matching client and server together.

Start from your existing branch with a clean working tree. If a remote named `overhaul` already exists, verify its URL before reusing it. Leave your usual remotes alone.

```sh
git status --short
git remote -v
git remote add overhaul https://github.com/bilbop1/t3code.git
git fetch overhaul
git show --stat overhaul/feat/needs-you-oled-dock
git show --stat overhaul/feat/shufflesnap-intent-atlas
git show --stat overhaul/feat/mobile-project-filter-icons
```

After approval, create a review branch. Run **only the lines for the features you selected**. No merge of the fork's main branch is needed.

```sh
git switch -c review/power-user-overhaul
git cherry-pick -x overhaul/feat/needs-you-oled-dock
git cherry-pick -x overhaul/feat/shufflesnap-intent-atlas
git cherry-pick -x overhaul/feat/mobile-project-filter-icons
```

Stop on a conflict. Use `git cherry-pick --abort` to abandon the current pick while retaining earlier successful picks. Return to your original branch with `git switch -` after resolving or aborting. A substantially older fork may need changes to the HTTP router, configuration schema or mobile menu adapter.

### Agent adoption checklist

1. Inspect the current branch, local edits and existing equivalents. Compare each candidate patch with the fork's sidebar, server and Android menu changes. Use `git merge-tree --write-tree HEAD overhaul/feat/needs-you-oled-dock` and the other two refs to preview merge conflicts without touching the working tree.
2. Present the menu above, the exact commit IDs, expected conflicts and data access. Include the choice to skip all features.
3. **Wait for explicit owner approval** of the selected features before applying any patch.
4. Cherry-pick the approved commits on a review branch. Preserve the owner's modifications. Stop if conflict resolution would change their behavior.
5. Run the relevant checks below and the fork's existing tests. Review the diff and report any gaps before integration. Publishing, distributing builds and changing accounts require separate approval.

### Targeted verification

Install dependencies with `vp i` in a compatible checkout. Run the matching Vitest line for each selection.

```sh
vp test run apps/server/src/needs-you/ledger.test.ts packages/client-runtime/src/state/needsYou.test.ts --maxWorkers=1
vp test run apps/server/src/intent-atlas/query.test.ts apps/web/src/components/intent-atlas/model.test.ts --maxWorkers=1
vp test run apps/mobile/src/features/home/home-list-filter-menu.test.ts apps/mobile/src/features/home/homeThreadList.test.ts --maxWorkers=1
```

Run the repository's TypeScript checker for web and server after either sidebar pick, and for mobile after the Android pick.

```sh
vp exec effect-tsgo tsrs --noEmit -p apps/web/tsconfig.json
vp exec effect-tsgo tsrs --noEmit -p apps/server/tsconfig.json
vp exec effect-tsgo tsrs --noEmit -p apps/mobile/tsconfig.json
git diff --check HEAD~1 HEAD
```

## Configure Needs You

Set `T3_NEEDS_YOU_LEDGER` in the server's environment to the absolute path of a trusted JSON file outside the repository. Restart that development server. Leave the variable unset to disable the dock and its requests. The dock hides when the file is missing, unreadable or empty.

A minimal `HUMAN-BLOCKERS.json` looks like this.

```json
{
  "blockers": [
    {
      "id": "review",
      "project": "Studio",
      "title": "Review the release notes",
      "category": "release",
      "status": "open",
      "actions": [{ "label": "View notes", "url": "https://example.org/notes" }]
    },
    {
      "id": "follow-up",
      "project": "Studio",
      "title": "Choose a release date",
      "requires": ["review"]
    }
  ]
}
```

Alternatively use a `HUMAN-BLOCKERS-FRONTIER.json` with `ready_frontier` and `queued_behind` arrays. Keep IDs stable and unique. Cards fall under **Money & Deadlines**, **Ready to Ship** or **Quick Unlocks**. Waiting cards have no action buttons. Expand **Snoozed** to restore a card early.

### Videos on a card

A card shows a video for each entry in `videos`, for a `video_url`, and for any action link that ends in a video type such as `.mp4`.

```json
{
  "id": "cut",
  "title": "Approve the final cut",
  "videos": [
    {
      "title": "Final cut",
      "url": "file:///F:/out/final%20cut.mp4",
      "poster_url": "https://host.example/final.jpg",
      "duration_seconds": 61
    }
  ]
}
```

Only `url` is required. Use a `file:///` path for a file on the server's machine: the server signs a seekable address for each client, so it also plays on a phone. An `http` or `https` address must be reachable from the device that plays it. A `localhost` address plays only on the server's own machine.

Every client shows the cards of each connected machine that has a ledger, so one ledger on one machine is enough.

The server reads the file and serves display fields to authenticated clients with filesystem read access. Use ordinary navigation links without credentials or side effects. HTTP and HTTPS open in a browser. Local file URLs reveal the path in the host file manager when permitted. No ledger writes, approvals or submissions happen here.

## Explore your history

Select a project to recompute its map. Choose a tile for the original words and date, or switch to **List** for exact text and status filters. Drag the histogram slider through active days or press **Play**. Filtering keeps the layout fixed. **Load earlier messages** expands the working set in pages of up to 500 candidate messages and rebuilds the map.

The authenticated primary server reads its existing SQLite projections. Only user-authored web and mobile messages are eligible. The query skips deleted threads and projects, scheduled work, relays and workflow notices. Additional filters discard common instruction wrappers and one-word replies. History without reliable source metadata is omitted. Pasted machine text without recognizable markers may still look like user text.

A browser worker projects normalized TF-IDF vectors with a project feature into two dimensions, using up to 4,096 characters per message for layout. [ShuffleSnap](https://arxiv.org/abs/2612.06808) uses exact assignment in strided windows to approximate a global layout. The inspector keeps the full text. No embedding service or Python process is required. Pins, completion marks and snoozes live in local browser storage for this environment. A checkmark records a manual choice and does not certify agent results.
