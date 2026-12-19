![](docs/logo.svg)

# sprig

A small visual git for macOS, in the [lens](https://github.com/miha53cevic/lens) and floorplan family: floorplan plans, lens reviews, sprig shows what state the agents left the repository in, and tidies up after them.

- **See** every branch's state (open, merged, stacked, gone?), its PR, its counts against origin and its base, the commit graph with its tags, which of a branch's commits are already on main (cherry-picked), worktrees, stashes, and uncommitted work, with diffs.
- **Do** switch, pull, push, create, rename and delete branches; drag one branch onto another to rebase, merge or fast-forward; clean up merged branches and worktrees. Every destructive action asks first, and most can be undone for 30 s (Undo in the bar under the toolbar, or ⌘Z).
- Not here, on purpose: committing, opening PRs, cherry-pick actions, creating or deleting tags.

## Install

Apple silicon, macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/miha53cevic/sprig/main/install.sh | sh
```

The app is unsigned; the script installs it into `/Applications` (or `~/Applications`). sprig updates itself from Settings → Updates.

Needs `git`. With the [GitHub CLI](https://cli.github.com) (`gh auth login`) it also shows PR marks, compares a branch with its PR's base, and shows avatars.

## Use

Open a repository (⌘O); each one is a tab (⌘T, ⌘W, ⌘1–9). The front tab fetches every 5 minutes (Settings) while the window is on screen, and when it comes back after a minute away; the bar under the toolbar says when it last did (a click there fetches) and whether gh is on (✓ or ✕; its tooltip says why), whenever it isn't asking something, showing a write on its way, or its result.

| Key | |
| --- | --- |
| ⌘O | Open a repository |
| ⌘T / ⌘W | New tab / close tab |
| ⌘1–⌘9 | Go to a tab |
| ⌘F | Filter branches |
| ⌘⇧F | Fetch now |
| ⌘I | Show or hide the detail panel |
| ⌘Z | Undo the last change, while the bar offers it |
| ⌘⏎ / Esc | Answer / cancel the bar's question |
| ⌘, | Settings |

Double-click a branch to switch to it. Right-click it for pull, push, new branch, rename and delete. Drag it onto another in the sidebar to rebase, merge or fast-forward.

## Settings

Stored in `~/.sprig/`.

| | |
| --- | --- |
| Text size | 80–150%, the whole window; also in the View menu |
| Code size | the diffs: the same as the text, or 10–16px |
| Theme | andromeda-italic, github-dark, github-light, monokai; from the swatch in the toolbar |
| Editor | VS Code, Cursor or Zed, for Open in editor |
| Auto-fetch | 2, 5 or 15 minutes, or off; a repository can set its own |
| Protected branches | never offered by the cleanups |
| Use gh | PR marks, PR bases and avatars |
| Compare with *(per repository)* | what ahead and behind count against; a branch with an open PR uses the PR's base |
| Merged into *(per repository)* | the branches that make a branch "merged": origin's default, plus these. Merged anywhere else, it's "stacked" |

## Develop

```sh
bun install
bun run app        # run from the checkout
bun run test       # typechecks, formatting, tests
bun run app:smoke  # scripted tour of the real app; pictures in dist/smoke
bun run app:zip    # pack and zip, as a release attaches it
```

AGPL-3.0.
