# sprig — notes for Claude

- Don't use Claude's memory feature for this project. Durable guidance goes in this file.
- [README.md](README.md) is for users and stays short: what sprig does, install, use, keys, settings. Update it in the same change as a key, a setting or a new area of the app. It doesn't describe each feature or interaction (resizing a column, what a chip shows); the app shows those.
- Conventional commit prefixes (`feat:`, `fix:`, `refactor:`, `chore:`); the release notes list commit subjects. No Claude attribution in commits. Never push: the user does that.
- Releases are `bun run release <patch|minor|major>` (`scripts/release.ts`), run by the user on their Mac; never by Claude, and never a version bumped by hand.

## Running and testing

- `bun run app` runs the app from the checkout (Forge's hooks bundle with Bun.build: `forge.config.ts`).
- `bun run test`: both typechecks (`tsconfig.json`: main process, git, tests; `tsconfig.app.json`: the page), Prettier's check, then `bun test test/`. Run it before calling a change done.
- `bun run app:smoke` (`scripts/smoke.ts`, `src/main/smoke.ts`) opens a fixture repository (`test/fixtures/smokeRepo.ts`) in the real app, visits each screen and saves a picture of each in `dist/smoke/`. A new screen or dialog gets a step there. Look at the pictures before saying a UI change is done.
- Git tests run against real temp repositories with a bare origin (`test/helpers.ts`), never mocks.
- Prettier: 2 spaces, single quotes, 120 columns (`bun run format`).

## Layout

```
src/git/     git, run as a binary with argument lists (run.ts): reads, writes, parsers. No Electron.
src/gh/      the GitHub CLI: PRs, avatars. Read-only.
src/repo/    RepoSession: one repository's snapshot, watcher, fetch timer and write queue.
src/main/    Electron: core.ts (tabs and every call's handler, testable without Electron), window, security, menu.
src/shared/  types, the IPC contract (contract.ts: one parser per call), settings, themes.
src/app/     the React page (Zustand store, components).
src/ui/      the design system, shared with floorplan and lens.
```

`src/app` and `src/ui` import only from `src/shared` (no Node). Every call the page can make is in `contract.ts` with a parser; the main process checks the sender and the arguments before Core runs it.

## Code rules

- **Comments** say what the code can't: why, an invariant, what `null` means. Never what the next line says.
- **TypeScript**: `erasableSyntaxOnly` (no enums or parameter properties), imports carry `.ts`, `import type` for types.
- **Git safety**: every destructive action asks first in the bar's confirm (`src/app/components/Bar.tsx`; Cancel focused, the red button names the action), or a cleanup dialog, and, where git allows, returns an Undo. Writes and fetches run one at a time through RepoSession's queue. Reads use `GIT_OPTIONAL_LOCKS=0`; nothing prompts (`GIT_TERMINAL_PROMPT=0`; network calls run ssh in `BatchMode`, except over the user's own `core.sshCommand` or `GIT_SSH`).
- **Words in the UI**: a question's title asks ("Delete feat/tabs?") and its button says the verb ("Delete"). At most one short muted line, and only what changes the answer: what else goes, what would be lost. Say a thing once: a warning and its required tick don't repeat each other, and Undo isn't announced (its button shows after). No git flags, no paths: worktrees by `worktreeName`. Same for dialog descriptions, row hints and Settings' hints.
- **Keys**: letters, digits, ⏎ or `,` with ⌘ (and ⇧). Never punctuation that another layout reaches only with Option (`\`, `[`, `]`, `/`, `;`, `'`, `` ` ``).
