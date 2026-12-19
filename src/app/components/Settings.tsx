// Settings, opened from the gear (⌘,): the app's (General, Integrations, Updates) and the front
// tab's repository (its folder, what branches are compared with, what counts as merged, protected
// branches, its own fetch interval, Forget). Each row: its name and hint on the left, its control
// on the right. Every change saves at once. The theme is the toolbar's swatch.

import { Check, ChevronDown, FolderOpen, Minus, Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { AppState } from '../../shared/contract.ts';
import {
  CODE_SIZES,
  CODE_SIZE_TEXT,
  DEFAULT_SETTINGS,
  EDITOR_IDS,
  EDITOR_NAMES,
  FETCH_CHOICES,
  UI_ZOOMS,
  stepped,
} from '../../shared/settings.ts';
import { Button } from '../../ui/Button.tsx';
import { ChipSelect } from '../../ui/ChipSelect.tsx';
import { CopyCommand } from '../../ui/CopyCommand.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { listRow } from '../../ui/ListRow.tsx';
import { MenuItem, MenuPanel, placeUnder } from '../../ui/Menu.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { Switch } from '../../ui/Switch.tsx';
import { confirm } from '../actions.ts';
import { call } from '../bridge.ts';
import { tilde } from '../format.ts';
import { getState, update, useFront, useStore, type SettingsPage } from '../store.ts';

const fetchLabel = (minutes: number) => (minutes ? `${minutes} min` : 'Off');

export function Settings() {
  const app = useStore((state) => state.app);
  const { snapshot } = useFront();
  const [page, setPage] = useState<SettingsPage>(() => getState().settingsPage ?? (snapshot ? 'repo' : 'general'));
  // taken: the next time Settings opens, it's on its usual first page
  useEffect(() => {
    if (getState().settingsPage) update({ settingsPage: null });
  }, []);
  if (!app) return null;
  const nav = (value: SettingsPage, label: string) => (
    <button {...listRow(page === value, 'px-4 py-1 text-sm')} onClick={() => setPage(value)}>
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

/** This repository's local branches, for the chip fields' suggestions; none on Start. */
function useLocals(): string[] {
  const { snapshot } = useFront();
  return snapshot?.branches.map((branch) => branch.name) ?? [];
}

/** floorplan's UI size control: smaller, the value (a click goes back to `home`), bigger. */
function Stepper({
  label,
  steps,
  value,
  home,
  homeLabel,
  show,
  onChange,
}: {
  label: string;
  steps: readonly number[];
  value: number;
  /** Where the middle button goes back to */
  home: number;
  homeLabel: string;
  show: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const step = (by: number) => onChange(stepped(steps, value, by, home));
  return (
    <div className='stepper' role='group' aria-label={label}>
      <IconButton size='sm' label='Smaller' disabled={value === steps[0]} onClick={() => step(-1)}>
        <Minus size={13} />
      </IconButton>
      <button type='button' aria-label={homeLabel} onClick={() => onChange(home)}>
        {show(value)}
      </button>
      <IconButton size='sm' label='Bigger' disabled={value === steps[steps.length - 1]} onClick={() => step(1)}>
        <Plus size={13} />
      </IconButton>
    </div>
  );
}

function General({ app }: { app: AppState }) {
  const { settings } = app;
  const locals = useLocals();
  return (
    <>
      <h2>General</h2>
      <Row label='Text size' hint='The whole window.'>
        <Stepper
          label='Text size'
          steps={UI_ZOOMS}
          value={settings.uiZoom}
          home={DEFAULT_SETTINGS.uiZoom}
          homeLabel='Back to 100%'
          show={(zoom) => `${zoom}%`}
          onChange={(zoom) => set('uiZoom', zoom)}
        />
      </Row>
      <Row label='Code size' hint='The diffs.'>
        <Stepper
          label='Code size'
          steps={CODE_SIZES}
          value={settings.codeSize ?? CODE_SIZE_TEXT}
          home={CODE_SIZE_TEXT}
          homeLabel='Same as the text'
          show={(size) => (size === CODE_SIZE_TEXT ? 'Same as text' : `${size}px`)}
          onChange={(size) => set('codeSize', size === CODE_SIZE_TEXT ? null : size)}
        />
      </Row>
      <Row label='Editor' hint='For Open in editor.'>
        <Segmented
          label='Editor'
          options={EDITOR_IDS.map((id) => ({ value: id, label: EDITOR_NAMES[id] }))}
          value={settings.editor}
          onChange={(value) => set('editor', value)}
        />
      </Row>
      <Row label='Auto-fetch' hint='The front tab only.'>
        <Segmented
          label='Auto-fetch'
          options={FETCH_CHOICES.map((minutes) => ({ value: minutes, label: fetchLabel(minutes) }))}
          value={settings.fetchMinutes}
          onChange={(value) => set('fetchMinutes', value)}
        />
      </Row>
      <Row label='Protected branches' hint='Never offered by the cleanups.'>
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
            <span className='mt-1 block'>PRs and avatars. Read-only.</span>
          </>
        }
      >
        <Switch checked={settings.useGh} onChange={(value) => set('useGh', value)} label='Use gh' />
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
          <Button size='sm' busy>
            Checking…
          </Button>
        ) : canCheck ? (
          <Button size='sm' onClick={() => void call('app:checkUpdate')}>
            Check now
          </Button>
        ) : null}
      </Row>
      <Row label='Check daily' hint='From GitHub releases.'>
        <Switch
          checked={settings.dailyUpdateCheck}
          onChange={(value) => set('dailyUpdateCheck', value)}
          label='Check daily'
          quiet
        />
      </Row>
      <Row label="What's new">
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
  const appProtected = app.settings.protectedBranches.join(', ');
  return (
    <>
      <h2>{snapshot.name}</h2>
      <Row label='Folder'>
        <button className='folder' onClick={() => void call('repo:reveal', active, null)}>
          <FolderOpen size={13} />
          <span className='ellipsis'>{tilde(snapshot.root, homeOf(snapshot.root))}</span>
        </button>
      </Row>
      <Row label='Compare with' hint="Or a PR's target.">
        <BranchPicker
          label='Compare with'
          value={repo.compareWith}
          fallback={`origin/${def}`}
          choices={locals.filter((name) => name !== def)}
          onPick={(name) => setRepo('compareWith', name)}
        />
      </Row>
      <Row label='Merged into' hint='What counts as merged.'>
        <ChipSelect
          label='Merged into'
          values={repo.mergedInto.filter((name) => name !== def)}
          onChange={(names) => setRepo('mergedInto', names)}
          options={locals}
          fixed={{ name: def, note: 'default' }}
          placeholder='add a branch'
        />
      </Row>
      <Row label='Also protected here' hint={appProtected ? `Besides ${appProtected}.` : undefined}>
        <ChipSelect
          label='Also protected here'
          values={repo.protectedBranches}
          onChange={(names) => setRepo('protectedBranches', names)}
          options={locals}
          placeholder='add a branch'
        />
      </Row>
      <Row label='Auto-fetch' hint={`Instead of the app's ${fetchLabel(app.settings.fetchMinutes)}.`}>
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
      <Row label='Forget' hint="The repository isn't touched.">
        <Button
          size='sm'
          variant='danger'
          onClick={() =>
            confirm({
              title: `Forget ${snapshot.name}?`,
              body: "The repository isn't touched.",
              go: 'Forget',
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
