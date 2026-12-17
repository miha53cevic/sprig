// Settings, opened from the gear (⌘,): the app's (General, Integrations, Updates) and the front
// tab's repository (its folder, what branches are compared with, what counts as merged, protected
// branches, its own fetch interval, Forget). Each row: its name and hint on the left, its control
// on the right. Every change saves at once. The theme is the toolbar's swatch.

import { Check, ChevronDown, FolderOpen, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { AppState } from '../../shared/contract.ts';
import { EDITOR_IDS, EDITOR_NAMES, FETCH_CHOICES } from '../../shared/settings.ts';
import { Button } from '../../ui/Button.tsx';
import { ChipSelect } from '../../ui/ChipSelect.tsx';
import { CopyCommand } from '../../ui/CopyCommand.tsx';
import { MenuItem, MenuPanel, placeUnder } from '../../ui/Menu.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { SwitchTrack } from '../../ui/Switch.tsx';
import { confirm } from '../actions.ts';
import { call } from '../bridge.ts';
import { tilde } from '../format.ts';
import { useFront, useStore } from '../store.ts';

type Page = 'general' | 'integrations' | 'updates' | 'repo';

const fetchLabel = (minutes: number) => (minutes ? `${minutes} min` : 'Off');

export function Settings() {
  const app = useStore((state) => state.app);
  const { snapshot } = useFront();
  const [page, setPage] = useState<Page>(snapshot ? 'repo' : 'general');
  if (!app) return null;
  const nav = (value: Page, label: string) => (
    <button className={page === value ? 'on' : undefined} onClick={() => setPage(value)}>
      {label}
    </button>
  );
  return (
    <div className='settings' data-part='settings'>
      <nav>
        <div className='eyebrow-row'>App</div>
        {nav('general', 'General')}
        {nav('integrations', 'Integrations')}
        {nav('updates', 'Updates')}
        {snapshot && (
          <>
            <div className='eyebrow-row'>This repository</div>
            {nav('repo', snapshot.name)}
          </>
        )}
      </nav>
      <div className='page'>
        {page === 'general' && <General app={app} />}
        {page === 'integrations' && <Integrations app={app} />}
        {page === 'updates' && <Updates app={app} />}
        {page === 'repo' && snapshot && <RepoPage app={app} />}
      </div>
    </div>
  );
}

const set = (key: string, value: unknown) => void call('app:setSetting', key, value);

function Row({ label, hint, children }: { label: string; hint?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className='setting'>
      <div className='label'>
        {label}
        {hint && <div className='hint'>{hint}</div>}
      </div>
      {children && <div className='controls'>{children}</div>}
    </div>
  );
}

/** A switch; `label` shows beside it unless the row's name already says it (`quiet`). */
function Toggle({
  checked,
  onChange,
  label,
  quiet = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  quiet?: boolean;
}) {
  return (
    <button
      type='button'
      role='switch'
      aria-checked={checked}
      aria-label={label}
      className='tick'
      onClick={() => onChange(!checked)}
    >
      {!quiet && label}
      <SwitchTrack checked={checked} />
    </button>
  );
}

/** This repository's local branches, for the chip fields' suggestions; none on Start. */
function useLocals(): string[] {
  const { snapshot } = useFront();
  return snapshot?.branches.filter((branch) => !branch.remote).map((branch) => branch.name) ?? [];
}

function General({ app }: { app: AppState }) {
  const { settings } = app;
  const locals = useLocals();
  return (
    <>
      <h2>General</h2>
      <Row label='Editor' hint='Where Open in editor opens a file or a worktree.'>
        <Segmented
          label='Editor'
          options={EDITOR_IDS.map((id) => ({ value: id, label: EDITOR_NAMES[id] }))}
          value={settings.editor}
          onChange={(value) => set('editor', value)}
        />
      </Row>
      <Row
        label='Auto-fetch'
        hint='How often the front tab fetches. Background tabs never do; a repository can set its own.'
      >
        <Segmented
          label='Auto-fetch'
          options={FETCH_CHOICES.map((minutes) => ({ value: minutes, label: fetchLabel(minutes) }))}
          value={settings.fetchMinutes}
          onChange={(value) => set('fetchMinutes', value)}
        />
      </Row>
      <Row
        label='Protected branches'
        hint='Never offered by the cleanups, in any repository. A repository can add its own.'
      >
        <ChipSelect
          label='Protected branches'
          values={settings.protectedBranches}
          onChange={(names) => set('protectedBranches', names)}
          options={locals}
          placeholder='add a branch'
        />
      </Row>
    </>
  );
}

function Integrations({ app }: { app: AppState }) {
  const { gh, git, settings } = app;
  const where = [gh.path, gh.version].filter(Boolean).join(' · ');
  const ghLine =
    gh.kind === 'ok'
      ? `Signed in as ${gh.login ?? '?'}${where ? ` · ${where}` : ''}`
      : gh.kind === 'off'
        ? 'Off'
        : gh.kind === 'logged-out'
          ? `Installed, not signed in${where ? ` · ${where}` : ''}`
          : gh.kind === 'not-github'
            ? `This repository isn't on GitHub${where ? ` · ${where}` : ''}`
            : 'Not found';
  const command = !settings.useGh
    ? null
    : gh.kind === 'missing'
      ? 'brew install gh'
      : gh.kind === 'logged-out'
        ? 'gh auth login'
        : null;
  return (
    <>
      <h2>Integrations</h2>
      <Row
        label='git'
        hint={
          git.path ? (
            [git.path, git.version].filter(Boolean).join(' · ')
          ) : (
            <>
              sprig needs git: <CopyCommand command='xcode-select --install' />
            </>
          )
        }
      >
        {git.path ? (
          <span className='found'>
            <Check size={13} className='text-add' /> Found
          </span>
        ) : (
          <span className='found'>
            <X size={13} className='text-danger' /> Not found
          </span>
        )}
      </Row>
      <Row
        label='GitHub CLI (gh)'
        hint={
          <>
            <span className='block'>
              {gh.kind === 'ok' && <Check size={12} className='mr-1 inline text-add' />}
              {ghLine}
            </span>
            {command && (
              <span className='mt-1 flex flex-wrap items-center gap-2'>
                <CopyCommand command={command} />
                <Button size='xs' onClick={() => void call('app:recheckGh')}>
                  Check again
                </Button>
              </span>
            )}
            <span className='mt-1 block'>
              Read-only: PR marks, PR bases for comparing, avatars. Off: none of those, and squash merges show as gone?.
            </span>
          </>
        }
      >
        <Toggle checked={settings.useGh} onChange={(value) => set('useGh', value)} label='Use gh' />
      </Row>
    </>
  );
}

function Updates({ app }: { app: AppState }) {
  const { update, settings } = app;
  let line: React.ReactNode;
  switch (update.kind) {
    case 'source':
      line = 'Running from source: git pull updates it.';
      break;
    case 'unsupported':
      line = "This build can't update itself.";
      break;
    case 'checking':
      line = 'Checking…';
      break;
    case 'current':
      line = 'The latest.';
      break;
    case 'available':
      line = update.canApply
        ? `${update.version} is out.`
        : `${update.version} is out. sprig can't replace ${update.folder}: move it to a folder you can write to.`;
      break;
    case 'applying':
      line = `Installing ${update.version}${update.progress !== null ? ` · ${Math.round(update.progress * 100)}%` : ''}…`;
      break;
    case 'failed':
      line = `${update.label}: ${update.detail}`;
      break;
    default:
      line = undefined;
  }
  // a build that can't update gets no button at all; Check now only while a check can run
  const canCheck = update.kind === 'idle' || update.kind === 'current' || update.kind === 'failed';
  return (
    <>
      <h2>Updates</h2>
      <Row label={`sprig ${app.version}`} hint={line}>
        {update.kind === 'available' && update.canApply ? (
          <Button size='sm' variant='primary' onClick={() => void call('app:applyUpdate')}>
            Update and restart
          </Button>
        ) : update.kind === 'checking' ? (
          <Button size='sm' disabled>
            Checking…
          </Button>
        ) : canCheck ? (
          <Button size='sm' onClick={() => void call('app:checkUpdate')}>
            Check now
          </Button>
        ) : null}
      </Row>
      <Row label='Check daily' hint='Once a day, from GitHub releases. Nothing else is sent.'>
        <Toggle
          checked={settings.dailyUpdateCheck}
          onChange={(value) => set('dailyUpdateCheck', value)}
          label='Check daily'
          quiet
        />
      </Row>
      <Row label="What's new" hint='The release notes on GitHub.'>
        <Button size='sm' onClick={() => void call('app:openReleaseNotes')}>
          Open
        </Button>
      </Row>
    </>
  );
}

function RepoPage({ app }: { app: AppState }) {
  const { active, snapshot } = useFront();
  const locals = useLocals();
  const repo = app.repoSettings;
  if (!snapshot || !repo || active === null) return null;
  const setRepo = (key: string, value: unknown) => void call('app:setRepoSetting', active, key, value);
  const def = snapshot.defaultBranch ?? 'main';
  const appProtected = app.settings.protectedBranches.join(', ') || 'none';
  return (
    <>
      <h2>{snapshot.name}</h2>
      <Row label='Folder'>
        <button className='folder' onClick={() => void call('repo:reveal', active, null)}>
          <FolderOpen size={13} />
          <span className='ellipsis'>{tilde(snapshot.root, homeOf(snapshot.root))}</span>
        </button>
      </Row>
      <Row label='Compare with' hint="Branches are compared with this, or with their PR's target.">
        <BranchPicker
          label='Compare with'
          value={repo.compareWith}
          fallback={`origin/${def}`}
          choices={locals.filter((name) => name !== def)}
          onPick={(name) => setRepo('compareWith', name)}
        />
      </Row>
      <Row
        label='Merged into'
        hint="A branch counts as merged when it's in one of these. origin's default branch is always first."
      >
        <ChipSelect
          label='Merged into'
          values={repo.mergedInto.filter((name) => name !== def)}
          onChange={(names) => setRepo('mergedInto', names)}
          options={locals}
          fixed={{ name: def, note: 'default' }}
          placeholder='add a branch'
        />
      </Row>
      <Row label='Also protected here' hint={`Added to the app's list (${appProtected}) for this repository only.`}>
        <ChipSelect
          label='Also protected here'
          values={repo.protectedBranches}
          onChange={(names) => setRepo('protectedBranches', names)}
          options={locals}
          placeholder='add a branch'
        />
      </Row>
      <Row
        label='Auto-fetch'
        hint={`Overrides the app's ${fetchLabel(app.settings.fetchMinutes)} for this repository.`}
      >
        <Segmented
          label='Auto-fetch for this repository'
          options={[
            { value: -1, label: "App's" },
            ...FETCH_CHOICES.map((minutes) => ({ value: minutes as number, label: fetchLabel(minutes) })),
          ]}
          value={repo.fetchMinutes ?? -1}
          onChange={(value) => setRepo('fetchMinutes', value === -1 ? null : value)}
        />
      </Row>
      <Row label='Forget' hint="Drops these settings and closes the tab. The repository itself isn't touched.">
        <Button
          size='sm'
          variant='danger'
          onClick={() =>
            confirm({
              title: `Forget ${snapshot.name}?`,
              body: `sprig drops its settings for ${snapshot.root}, takes it off Recent and closes its tab. Nothing in the repository changes.`,
              list: [],
              warning: null,
              go: 'Forget',
              tick: null,
              option: null,
              run: async () => {
                await call('app:forgetRepo', active);
              },
            })
          }
        >
          Forget this repository…
        </Button>
      </Row>
    </>
  );
}

/** A plain button showing the pick, and sprig's menu under it: origin's default (null) first, then the local branches. */
function BranchPicker({
  label,
  value,
  fallback,
  choices,
  onPick,
}: {
  label: string;
  value: string | null;
  /** What null stands for */
  fallback: string;
  choices: string[];
  onPick: (name: string | null) => void;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const item = (name: string | null) => (
    <MenuItem
      key={name ?? ''}
      icon={<Check size={14} className={value === name ? undefined : 'invisible'} />}
      onSelect={() => onPick(name)}
    >
      <span className='font-mono text-sm'>{name ?? fallback}</span>
      {name === null && <span className='text-xs text-muted'> origin's default</span>}
    </MenuItem>
  );
  return (
    <>
      <Button
        size='sm'
        aria-label={label}
        popoverTarget={id}
        onClick={(event) => placeUnder(menu.current, event.currentTarget, 'end')}
      >
        <span className='font-mono'>{value ?? fallback}</span>
        <ChevronDown size={13} className='text-muted' />
      </Button>
      <MenuPanel id={id} panelRef={menu}>
        {item(null)}
        {choices.map(item)}
      </MenuPanel>
    </>
  );
}

/** The home folder a path is under, read from the path itself (the page has no Node to ask) */
const homeOf = (path: string) => /^\/(?:Users|home)\/[^/]+/.exec(path)?.[0] ?? null;
