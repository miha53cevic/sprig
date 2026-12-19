// The right pane: what's selected, in full. Uncommitted work (staged and not), a commit, a branch
// (its commits not on its base, the files it changes against it), a worktree, a stash. Every file
// list opens a file's diff under it; a diff over 2000 lines, or a binary file, shows a button
// instead. Read-only: nothing here is edited.

import { getFiletypeFromFileName, preloadHighlighter, type SupportedLanguages } from '@pierre/diffs';
import { PatchDiff } from '@pierre/diffs/react';
import { ChevronRight, Code, Copy, FolderOpen, PanelTop, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type {
  BranchDetail,
  Commit,
  CommitDetail,
  DiffResult,
  DiffSpec,
  FileChange,
  Stash,
  StashDetail,
  StatusDetail,
} from '../../shared/types.ts';
import { isLightColor } from '../../shared/theme.ts';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { cn } from '../../ui/cn.ts';
import { Pending, Skeleton } from '../../ui/Skeleton.tsx';
import { tipAttrs } from '../../ui/Tip.tsx';
import { askDelete, askDropStash, askRemoveWorktree, openInEditor, select, toggleDetail } from '../actions.ts';
import { call } from '../bridge.ts';
import { ago, plural, short, splitPath, toggled, worktreeName } from '../format.ts';
import { useFront, useStore } from '../store.ts';
import { PrMark } from './Sidebar.tsx';

export function Detail() {
  const { selection, snapshot } = useFront();
  if (!snapshot) return null;
  if (!selection) return <div className='empty'>Pick a commit, a branch, a worktree or a stash to see it here.</div>;
  switch (selection.kind) {
    case 'wip':
      return <WipPanel key='wip' />;
    case 'commit':
      return <CommitPanel sha={selection.sha} />;
    case 'branch':
      return <BranchPanel name={selection.name} />;
    case 'worktree':
      return <WorktreePanel key={selection.path} path={selection.path} />;
    case 'stash':
      return <StashPanel sha={selection.sha} />;
  }
}

/** How long a load may take before the panel it replaces dims: most are done before then */
const SLOW_AFTER = 150;
/** The longest the panel before waits for the next one's diff to be drawn (useHold) */
const HOLD_LIMIT = 1000;

interface Loaded<T> {
  /** The last value loaded, kept while the next one loads; undefined: nothing loaded yet; null: it failed */
  value: T | null | undefined;
  /** Whether `value` is for the deps given now, not for the ones before */
  current: boolean;
  /** The deps changed and their value has taken longer than SLOW_AFTER */
  slow: boolean;
}

/**
 * Loads something for the front tab, again whenever the snapshot changes (an agent moved things). The panel
 * keeps showing what it has while the next one loads (dimmed once it's slow), so clicking from commit to commit
 * never flashes a skeleton.
 */
function useLoad<T>(load: (tab: number) => Promise<T>, deps: unknown[]): Loaded<T> {
  const { active, snapshot } = useFront();
  const key = JSON.stringify(deps);
  const [loaded, setLoaded] = useState<{ key: string; value: T | null } | null>(null);
  const [slowKey, setSlowKey] = useState<string | null>(null);
  useEffect(() => {
    if (active === null) return;
    let live = true;
    const timer = setTimeout(() => live && setSlowKey(key), SLOW_AFTER);
    load(active).then(
      (value) => live && setLoaded({ key, value }),
      () => live && setLoaded({ key, value: null }),
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [active, snapshot, key]);
  const current = loaded?.key === key;
  return { value: loaded?.value, current, slow: !current && slowKey === key };
}

/**
 * A commit or stash with one file opens its diff on its own. When the next one comes, the one before stays
 * on screen while the next is drawn out of sight (`held`), and they swap once its diff is drawn (`onDrawn`),
 * so the diff doesn't collapse to its file row and grow back on every step. Never longer than HOLD_LIMIT.
 */
function useHold<T>(value: T | null | undefined, id: (value: T) => string, single: (value: T) => boolean) {
  const last = useRef<T | null>(null);
  const [drawn, setDrawn] = useState<string | null>(null);
  const before = last.current;
  const held = value && before && id(before) !== id(value) && single(value) && drawn !== id(value) ? value : null;
  const visible = held ? before : value;
  if (visible) last.current = visible;
  const heldId = held ? id(held) : null;
  useEffect(() => {
    if (!heldId) return;
    const timer = setTimeout(() => setDrawn(heldId), HOLD_LIMIT);
    return () => clearTimeout(timer);
  }, [heldId]);
  return { visible, held, onDrawn: () => heldId && setDrawn(heldId) };
}

/** A panel's content: `stale` dims it (the next one is slow to come), `held` keeps it out of sight while it's drawn */
function Panel({ stale, held, children }: { stale?: boolean; held?: boolean; children: ReactNode }) {
  return (
    <div className={cn('panel', stale && 'stale', held && 'held')} aria-hidden={held || undefined}>
      {children}
    </div>
  );
}

function Head({ title, children, actions }: { title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className='dhead'>
      <div className='top'>
        <span className='title'>{title}</span>
        {actions}
        <IconButton
          label='Close'
          tip={false}
          shortcut='⌘I'
          size='sm'
          tipSide='end'
          onClick={() => (select(null), toggleDetail())}
        >
          <X size={14} />
        </IconButton>
      </div>
      {children}
    </div>
  );
}

/** Widths for the skeleton's file names */
const FILE_WIDTHS = ['52%', '68%', '41%', '60%', '47%'];

/** A file list on its way: a row per file, its status letter and its name. */
const FileRowsSkeleton = () =>
  FILE_WIDTHS.map((width, index) => (
    <div key={index} className='flex h-[26px] items-center gap-2 px-3'>
      <Skeleton size='icon' className='size-3' />
      <Skeleton width={width} />
      <Skeleton width='36px' className='ml-auto' />
    </div>
  ));

const FilesSkeleton = () => (
  <Pending label='Reading the files' className='pt-2'>
    <FileRowsSkeleton />
  </Pending>
);

/** A whole panel on its way, when nothing about it is known yet (a commit not in the graph's loaded rows) */
const Loading = () => (
  <Pending label='Reading' className='panel'>
    <div className='dhead'>
      <Skeleton width='70%' className='h-[0.9em]' />
      <Skeleton width='45%' />
    </div>
    <div className='pt-2'>
      <FileRowsSkeleton />
    </div>
  </Pending>
);
const Gone = ({ what }: { what: string }) => <div className='empty'>That {what} isn't there any more.</div>;

// ---- panels ----

function WipPanel() {
  const { value: status } = useLoad<StatusDetail>((tab) => call('repo:status', tab, null), []);
  return (
    <>
      <Head
        title='Uncommitted changes'
        actions={
          <IconButton label='Open in editor' size='sm' onClick={() => void openInEditor(null, null)}>
            <Code size={14} />
          </IconButton>
        }
      >
        {status && (
          <div className='facts'>
            <span>
              <b>{status.staged.length}</b> staged
            </span>
            <span>
              <b>{status.unstaged.length}</b> not staged
            </span>
          </div>
        )}
      </Head>
      <div className='scroll'>
        {status === undefined ? <FilesSkeleton /> : status && <StatusLists status={status} cwd={undefined} />}
      </div>
    </>
  );
}

function StatusLists({ status, cwd }: { status: StatusDetail; cwd: string | undefined }) {
  if (!status.staged.length && !status.unstaged.length) return <div className='empty'>Nothing uncommitted: clean.</div>;
  return (
    <>
      {status.staged.length > 0 && (
        <FileList
          title='Staged'
          files={status.staged}
          folder={cwd ?? null}
          spec={(file) => ({ kind: 'staged', path: file.path, cwd })}
        />
      )}
      {status.unstaged.length > 0 && (
        <FileList
          title='Not staged'
          files={status.unstaged}
          folder={cwd ?? null}
          spec={(file) => ({ kind: 'unstaged', path: file.path, untracked: file.status === '?', cwd })}
        />
      )}
    </>
  );
}

/** A commit as the graph's rows have it, for its panel before its detail is read; null: not in the rows loaded */
function useGraphCommit(sha: string): Commit | null {
  return useStore((state) => {
    const active = state.app?.active;
    const rows = active === undefined ? undefined : state.graphs[active]?.rows;
    return rows?.find((row) => row.commit.sha === sha)?.commit ?? null;
  });
}

function CommitPanel({ sha }: { sha: string }) {
  const { value: detail, slow } = useLoad<CommitDetail | null>((tab) => call('repo:commit', tab, sha), [sha]);
  const known = useGraphCommit(sha);
  const { visible, held, onDrawn } = useHold(
    detail,
    (value) => value.commit.sha,
    (value) => value.files.length === 1,
  );
  // nothing read yet: the header from the graph's row, so only the files wait
  if (visible === undefined) return known ? <CommitView commit={known} detail={null} /> : <Loading />;
  if (!visible) return <Gone what='commit' />;
  return (
    <>
      <CommitView commit={visible.commit} detail={visible} stale={slow} />
      {held && <CommitView commit={held.commit} detail={held} held onDrawn={onDrawn} />}
    </>
  );
}

interface ViewProps<T> {
  /** null: not read yet */
  detail: T | null;
  stale?: boolean;
  held?: boolean;
  onDrawn?: () => void;
}

function CommitView({ commit, detail, stale, held, onDrawn }: ViewProps<CommitDetail> & { commit: Commit }) {
  const avatars = useStore((state) => state.app?.avatars ?? {});
  const body = detail ? detail.message.slice(commit.subject.length).trim() : '';
  const login = avatars[commit.email.toLowerCase()];
  return (
    <Panel stale={stale} held={held}>
      <Head
        title={commit.subject}
        actions={
          <IconButton label='Copy sha' tip={false} size='sm' onClick={() => void call('app:copy', commit.sha)}>
            <Copy size={14} />
          </IconButton>
        }
      >
        <div className='facts'>
          <span className='mono'>{short(commit.sha)}</span>
          <span>
            <b>{commit.author}</b>
            {/* the login only when it says more than the name */}
            {login && login.toLowerCase() !== commit.author.toLowerCase() && <> · @{login}</>}
          </span>
          <span>{ago(commit.date)}</span>
          {commit.parents.length > 1 && <span>merge of {commit.parents.map(short).join(' + ')}</span>}
        </div>
      </Head>
      <div className='scroll'>
        {body && (
          <div className='section px-3'>
            <p className='message'>{body}</p>
          </div>
        )}
        {detail ? (
          <FileList
            key={commit.sha}
            title={plural(detail.files.length, 'file')}
            files={detail.files}
            folder={null}
            spec={(file) => ({ kind: 'commit', sha: commit.sha, path: file.path })}
            onDrawn={onDrawn}
          />
        ) : (
          <FilesSkeleton />
        )}
      </div>
    </Panel>
  );
}

function BranchPanel({ name }: { name: string }) {
  const { snapshot } = useFront();
  const {
    value: detail,
    current,
    slow,
  } = useLoad<BranchDetail | null>((tab) => call('repo:branch', tab, name), [name]);
  // the branch before stays on screen, whole, until this one's detail is read
  const shown = !current && detail ? detail.name : name;
  const branch = snapshot?.branches.find((entry) => entry.name === shown);
  if (!branch) return <Gone what='branch' />;
  // the row already says the rest (upstream, PR, worktree, gone?): the panel adds only how far it is from its base
  const base = detail ? detail.base.replace(/^origin\//, '') : '';
  // why this base: an open PR's target wins over Compare with, which the panel would otherwise leave unsaid
  const pr = branch.pr;
  const fromPr = !!pr && (pr.state === 'open' || pr.state === 'draft') && !!detail && pr.base === detail.base;
  const baseName = <span {...tipAttrs(fromPr ? `PR ${pr!.number}'s target` : 'Compare with')}>{base}</span>;
  return (
    <Panel stale={slow}>
      <Head
        title={branch.name}
        actions={
          <>
            {branch.pr && <PrMark pr={branch.pr} stacked={branch.state === 'stacked'} />}
            <IconButton
              label='Delete branch…'
              tip={false}
              size='sm'
              disabled={branch.head}
              onClick={() => void askDelete(branch.name)}
            >
              <Trash2 size={14} className='text-danger' />
            </IconButton>
          </>
        }
      />
      <div className='scroll'>
        {detail === undefined ? (
          <FilesSkeleton />
        ) : !detail ? (
          <Gone what='branch' />
        ) : (
          <>
            <Section
              title={<>Commits not on {baseName}</>}
              meta={
                <>
                  <span className='text-text'>{detail.commits.length}</span>
                  {detail.behindBase > 0 && (
                    <>
                      {' · '}
                      <span className='text-text'>{detail.behindBase}</span> behind
                    </>
                  )}
                </>
              }
            >
              {detail.commits.length === 0 && <div className='empty py-2'>None: every commit is on {base}.</div>}
              {detail.commits.map((commit) => (
                <div
                  key={commit.sha}
                  className='commit-row'
                  onClick={() => select({ kind: 'commit', sha: commit.sha })}
                >
                  <span className='sha'>{short(commit.sha)}</span>
                  <span className='t' {...tipAttrs(commit.subject, { cut: true })}>
                    {commit.subject}
                  </span>
                  {commit.onBaseAs !== null && (
                    <span
                      className='tag ok'
                      {...tipAttrs(`The same change is on ${detail.base} as ${short(commit.onBaseAs)}`)}
                    >
                      on {base} as {short(commit.onBaseAs)}
                    </span>
                  )}
                  {commit.pickedFrom && (
                    <span className='tag' {...tipAttrs(`Cherry-picked from ${commit.pickedFrom}`)}>
                      from {short(commit.pickedFrom)}
                    </span>
                  )}
                </div>
              ))}
            </Section>
            <FileList
              key={detail.name}
              title={<>Changes vs {baseName}</>}
              meta={
                <>
                  <span className='text-text'>{plural(detail.files.length, 'file')}</span>
                  {' · '}
                  <span className='text-add'>+{detail.add}</span> <span className='text-del'>−{detail.del}</span>
                </>
              }
              files={detail.files}
              folder={null}
              spec={(file) => ({ kind: 'branch', base: detail.base, branch: detail.name, path: file.path })}
            />
          </>
        )}
      </div>
    </Panel>
  );
}

function WorktreePanel({ path }: { path: string }) {
  const { snapshot, active } = useFront();
  const tree = snapshot?.worktrees.find((entry) => entry.path === path);
  const { value: status } = useLoad<StatusDetail | null>(
    (tab) => (tree && !tree.prunable ? call('repo:status', tab, path) : Promise.resolve(null)),
    [path],
  );
  if (!tree || !snapshot || active === null) return <Gone what='worktree' />;
  const name = tree.main ? snapshot.name : worktreeName(snapshot.root, tree.path);
  return (
    <>
      <Head
        title={name}
        actions={
          <>
            <IconButton
              label='Reveal in Finder'
              size='sm'
              disabled={tree.prunable}
              onClick={() => void call('repo:reveal', active, tree.path)}
            >
              <FolderOpen size={14} />
            </IconButton>
            <IconButton
              label='Open as tab'
              size='sm'
              disabled={tree.current || tree.prunable}
              onClick={() => void call('repo:openWorktree', active, tree.path)}
            >
              <PanelTop size={14} />
            </IconButton>
            <IconButton
              label='Open in editor'
              size='sm'
              disabled={tree.prunable}
              onClick={() => void openInEditor(tree.path, null)}
            >
              <Code size={14} />
            </IconButton>
            <IconButton
              label='Remove worktree…'
              tip={false}
              size='sm'
              disabled={tree.main || tree.current}
              onClick={() => void askRemoveWorktree(tree.path)}
            >
              <Trash2 size={14} className='text-danger' />
            </IconButton>
          </>
        }
      >
        <div className='facts'>
          <span>
            <b>{tree.branch ?? 'detached'}</b> at <span className='mono'>{short(tree.sha)}</span>
          </span>
          {tree.prunable ? (
            <span className='text-risk'>folder gone</span>
          ) : (
            <span>{tree.dirty ? plural(tree.dirty, 'changed file') : 'clean'}</span>
          )}
          {tree.merged && !tree.main && <span className='text-ren'>merged</span>}
          {tree.locked && <span>locked</span>}
          {tree.current && <span>open in this tab</span>}
        </div>
      </Head>
      <div className='scroll'>
        {tree.prunable ? (
          <div className='empty'>Its folder is gone; only git's record of it is left. Worktree cleanup prunes it.</div>
        ) : status === undefined ? (
          <FilesSkeleton />
        ) : (
          status && <StatusLists status={status} cwd={tree.path} />
        )}
      </div>
    </>
  );
}

function StashPanel({ sha }: { sha: string }) {
  const { value: detail, slow } = useLoad<StashDetail | null>((tab) => call('repo:stash', tab, sha), [sha]);
  const { snapshot } = useFront();
  const known = snapshot?.stashes.find((stash) => stash.sha === sha) ?? null;
  const { visible, held, onDrawn } = useHold(
    detail,
    (value) => value.stash.sha,
    (value) => value.files.length === 1,
  );
  // nothing read yet: the header from the snapshot's stashes, so only the files wait
  if (visible === undefined) return known ? <StashView stash={known} detail={null} /> : <Loading />;
  if (!visible) return <Gone what='stash' />;
  return (
    <>
      <StashView stash={visible.stash} detail={visible} stale={slow} />
      {held && <StashView stash={held.stash} detail={held} held onDrawn={onDrawn} />}
    </>
  );
}

function StashView({ stash, detail, stale, held, onDrawn }: ViewProps<StashDetail> & { stash: Stash }) {
  return (
    <Panel stale={stale} held={held}>
      <Head
        title={stash.message}
        actions={
          <IconButton label='Drop stash…' tip={false} size='sm' onClick={() => askDropStash(stash.sha)}>
            <Trash2 size={14} className='text-danger' />
          </IconButton>
        }
      >
        <div className='facts'>
          <span className='mono'>stash@{`{${stash.index}}`}</span>
          {stash.branch && (
            <span>
              on <b>{stash.branch}</b>
            </span>
          )}
          <span>{ago(stash.date)}</span>
        </div>
      </Head>
      <div className='scroll'>
        {detail ? (
          <FileList
            key={stash.sha}
            title={plural(detail.files.length, 'file')}
            files={detail.files}
            folder={null}
            spec={(file) => ({ kind: 'stash', index: stash.index, path: file.path })}
            onDrawn={onDrawn}
          />
        ) : (
          <FilesSkeleton />
        )}
      </div>
    </Panel>
  );
}

// ---- files and diffs ----

function Section({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className='section'>
      <div className='eyebrow-row' onClick={() => setOpen(!open)}>
        <ChevronRight size={12} className={open ? 'caret open' : 'caret'} />
        <span>{title}</span>
        <span className='grow' />
        {meta && <span className='normal-case tracking-normal'>{meta}</span>}
      </div>
      {open && children}
    </div>
  );
}

interface FileListProps {
  title: ReactNode;
  meta?: ReactNode;
  files: FileChange[];
  /** The worktree these files are in, for Open in editor; null: this tab's folder */
  folder: string | null;
  spec: (file: FileChange) => DiffSpec;
  /** The one file's diff, opened on its own, is drawn or says why there's none (useHold) */
  onDrawn?: () => void;
}

/** The grammars asked for in this window: each loads once */
const preloaded = new Set<SupportedLanguages>(['text']);

/**
 * Loads the grammars of a list's files while the window is idle. Without its grammar loaded, a diff draws
 * nothing until it is, so the first diff of each language would wait for it after the click.
 */
function preloadGrammars(paths: string[]): void {
  const langs = [...new Set(paths.map(getFiletypeFromFileName))].filter((lang) => !preloaded.has(lang));
  if (!langs.length) return;
  for (const lang of langs) preloaded.add(lang);
  requestIdleCallback(() => void preloadHighlighter({ themes: ['github-light', 'github-dark'], langs }));
}

function FileList({ title, meta, files, folder, spec, onDrawn }: FileListProps) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(files.length === 1 ? [files[0]!.path] : []));
  useEffect(() => preloadGrammars(files.map((file) => file.path)), [files]);
  const toggle = (path: string) => setOpen((now) => toggled(now, path));
  return (
    <Section title={title} meta={meta}>
      {files.map((file) => {
        const { name, folder: dir } = splitPath(file.path);
        const shown = open.has(file.path);
        return (
          <div key={file.path}>
            <div className={shown ? 'file sel' : 'file'} onClick={() => toggle(file.path)}>
              <ChevronRight size={12} className={shown ? 'caret open muted' : 'caret muted'} />
              <span className={`st ${file.status === '?' ? 'U' : file.status}`}>
                {file.status === '?' ? 'U' : file.status}
              </span>
              <span
                className='p'
                {...(file.oldPath ? tipAttrs(`${file.oldPath} → ${file.path}`) : tipAttrs(file.path, { cut: true }))}
              >
                {name} {dir && <i>{dir}</i>}
              </span>
              {/* before the counts, so they keep the right edge in line with the section's total */}
              <IconButton
                className='act'
                size='sm'
                label='Open in editor'
                onClick={(event) => {
                  event.stopPropagation();
                  void openInEditor(folder, file.status === 'D' ? null : file.path);
                }}
              >
                <Code size={13} />
              </IconButton>
              {(file.add !== null || file.del !== null) && (
                <span className='n'>
                  {file.add !== null && <span className='a'>+{file.add}</span>}{' '}
                  {file.del !== null && <span className='d'>−{file.del}</span>}
                </span>
              )}
            </div>
            {shown && (
              <FileDiff
                spec={spec(file)}
                folder={folder}
                path={file.path}
                lines={(file.add ?? 0) + (file.del ?? 0)}
                onDrawn={files.length === 1 ? onDrawn : undefined}
              />
            )}
          </div>
        );
      })}
    </Section>
  );
}

interface FileDiffProps {
  spec: DiffSpec;
  folder: string | null;
  path: string;
  /** Lines added and removed, for the skeleton's size (0: unknown) */
  lines: number;
  onDrawn?: () => void;
}

function FileDiff({ spec, folder, path, lines, onDrawn }: FileDiffProps) {
  const { active, snapshot } = useFront();
  const light = useStore((state) => (state.app ? isLightColor(state.app.theme.bg) : false));
  const [whole, setWhole] = useState(false);
  const [diff, setDiff] = useState<DiffResult | null>(null);
  // the highlighter draws the diff a moment after it's read (the first in a window: once it has loaded)
  const [drawn, setDrawn] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const key = JSON.stringify(spec);
  useEffect(() => {
    if (active === null) return;
    let live = true;
    call('repo:diff', active, spec, whole).then(
      (result) => live && setDiff(result),
      (error: Error) => live && setDiff({ patch: '', reason: 'empty', lines: 0, error: error.message } as DiffResult),
    );
    return () => {
      live = false;
    };
  }, [active, key, whole, spec.kind === 'unstaged' || spec.kind === 'staged' ? snapshot : null]);
  // a layout effect, and flushSync below: the skeleton goes and the diff shows in the same frame
  useLayoutEffect(() => {
    const element = wrap.current;
    if (!element || drawn) return;
    // more than the wrapper's own top border: the diff's rows are there
    const ready = () => element.offsetHeight > 2;
    if (ready()) return setDrawn(true);
    const observer = new ResizeObserver(() => ready() && flushSync(() => setDrawn(true)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [diff, drawn]);
  // a note in place of the diff: binary, too large to show at once, or nothing changed in the text
  const note =
    !!diff &&
    (diff.reason === 'binary' || (diff.reason === 'large' && !whole) || diff.reason === 'empty' || !diff.patch);
  useEffect(() => {
    if (drawn || note) onDrawn?.();
  }, [drawn, note]);
  if (diff?.reason === 'binary')
    return (
      <div className='diff-note diff-wrap'>
        Binary file: no text diff.
        <Button size='xs' onClick={() => void openInEditor(folder, path)}>
          Open in editor
        </Button>
      </div>
    );
  if (diff?.reason === 'large' && !whole)
    return (
      <div className='diff-note diff-wrap'>
        A large diff ({diff.lines.toLocaleString()} lines).
        <Button size='xs' onClick={() => setWhole(true)}>
          Show it
        </Button>
      </div>
    );
  if (note) return <div className='diff-note diff-wrap'>No changes in the text (mode or whitespace only).</div>;
  return (
    // until it's drawn, the diff is measured out of the flow, so it never shows beside the skeleton. The
    // skeleton keeps its place from the read to the drawing: mounting it again would start its wait over
    <div className={drawn ? undefined : 'diff-hold'}>
      {!drawn && (
        <Pending label='Reading the diff'>
          <DiffSkeleton lines={lines} />
        </Pending>
      )}
      {diff?.patch && (
        <div className={drawn ? 'diff-wrap' : 'diff-wrap diff-drawing'} ref={wrap}>
          <PatchDiff
            patch={diff.patch}
            disableWorkerPool
            options={{
              theme: { light: 'github-light', dark: 'github-dark' },
              themeType: light ? 'light' : 'dark',
              diffStyle: 'unified',
              overflow: 'wrap',
              disableFileHeader: true,
            }}
          />
        </div>
      )}
    </div>
  );
}

const SKELETON_LINES = ['72%', '55%', '84%', '38%', '66%', '47%'];

/** A diff on its way: a hunk's header, then about as many lines of code as it has, beside their numbers */
function DiffSkeleton({ lines }: { lines: number }) {
  const count = lines > 0 ? Math.min(lines, SKELETON_LINES.length) : SKELETON_LINES.length;
  return (
    <div className='diff-skeleton' aria-hidden='true'>
      <Skeleton width='45%' />
      {SKELETON_LINES.slice(0, count).map((width, index) => (
        <span key={index} className='line'>
          <Skeleton width='18px' />
          <Skeleton width={width} />
        </span>
      ))}
    </div>
  );
}
