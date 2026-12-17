// The right pane: what's selected, in full. Uncommitted work (staged and not), a commit, a branch
// (its commits not on its base, the files it changes against it), a worktree, a stash. Every file
// list opens a file's diff under it; a diff over 2000 lines, or a binary file, shows a button
// instead. Read-only: nothing here is edited.

import { PatchDiff } from '@pierre/diffs/react';
import { ChevronRight, Code, Copy, FolderOpen, PanelTop, Trash2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type {
  BranchDetail,
  CommitDetail,
  DiffResult,
  DiffSpec,
  FileChange,
  StashDetail,
  StatusDetail,
} from '../../shared/types.ts';
import { isLightColor } from '../../shared/theme.ts';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Skeleton } from '../../ui/Skeleton.tsx';
import { tipAttrs } from '../../ui/Tip.tsx';
import { askDelete, askDropStash, askRemoveWorktree, openInEditor, select, toggleDetail } from '../actions.ts';
import { call } from '../bridge.ts';
import { ago, plural, short, splitPath, worktreeName } from '../format.ts';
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
      return <CommitPanel key={selection.sha} sha={selection.sha} />;
    case 'branch':
      return <BranchPanel key={selection.name} name={selection.name} />;
    case 'worktree':
      return <WorktreePanel key={selection.path} path={selection.path} />;
    case 'stash':
      return <StashPanel key={selection.sha} sha={selection.sha} />;
  }
}

/** Loads something for the front tab, again whenever the snapshot changes (an agent moved things). */
function useLoad<T>(load: (tab: number) => Promise<T>, deps: unknown[]): T | null | undefined {
  const { active, snapshot } = useFront();
  const [value, setValue] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    if (active === null) return;
    let live = true;
    load(active).then(
      (result) => live && setValue(result),
      () => live && setValue(null),
    );
    return () => {
      live = false;
    };
  }, [active, snapshot, ...deps]);
  return value;
}

function Head({ title, children, actions }: { title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className='dhead'>
      <div className='top'>
        <span className='title'>{title}</span>
        {actions}
        <IconButton label='Close' shortcut='⌘\' size='sm' tipSide='end' onClick={() => (select(null), toggleDetail())}>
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
const FilesSkeleton = () => (
  <div aria-label='Reading the files' className='pt-2'>
    {FILE_WIDTHS.map((width, index) => (
      <div key={index} className='flex h-[26px] items-center gap-2 px-3'>
        <Skeleton size='icon' className='size-3' />
        <Skeleton width={width} />
        <Skeleton width='36px' className='ml-auto' />
      </div>
    ))}
  </div>
);

/** A whole panel on its way (a commit, a stash): its title, its facts, then its files. */
const Loading = () => (
  <>
    <div className='dhead' aria-label='Reading'>
      <Skeleton width='70%' className='h-[0.9em]' />
      <Skeleton width='45%' />
    </div>
    <FilesSkeleton />
  </>
);
const Gone = ({ what }: { what: string }) => <div className='empty'>That {what} isn't there any more.</div>;

// ---- panels ----

function WipPanel() {
  const status = useLoad<StatusDetail>((tab) => call('repo:status', tab, null), []);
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

function CommitPanel({ sha }: { sha: string }) {
  const detail = useLoad<CommitDetail | null>((tab) => call('repo:commit', tab, sha), [sha]);
  const avatars = useStore((state) => state.app?.avatars ?? {});
  const active = useStore((state) => state.app?.active ?? -1);
  if (detail === undefined) return <Loading />;
  if (!detail) return <Gone what='commit' />;
  const { commit } = detail;
  const body = detail.message.slice(commit.subject.length).trim();
  const login = avatars[commit.email.toLowerCase()];
  return (
    <>
      <Head
        title={commit.subject}
        actions={
          <IconButton label='Copy sha' size='sm' onClick={() => void call('app:copy', commit.sha)}>
            <Copy size={14} />
          </IconButton>
        }
      >
        <div className='facts'>
          <span className='mono'>{short(commit.sha)}</span>
          <span>
            <b>{commit.author}</b>
            {login && <> · @{login}</>}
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
        <FileList
          title={plural(detail.files.length, 'file')}
          files={detail.files}
          folder={null}
          spec={(file) => ({ kind: 'commit', sha: commit.sha, path: file.path })}
          tab={active}
        />
      </div>
    </>
  );
}

function BranchPanel({ name }: { name: string }) {
  const { snapshot, active } = useFront();
  const detail = useLoad<BranchDetail | null>((tab) => call('repo:branch', tab, name), [name]);
  const branch = snapshot?.branches.find((entry) => entry.name === name && !entry.remote);
  if (!branch) return <Gone what='branch' />;
  // the row already says the rest (upstream, PR, worktree, gone?): the panel adds only how far it is from its base
  const base = detail ? detail.base.replace(/^origin\//, '') : '';
  return (
    <>
      <Head
        title={branch.name}
        actions={
          <>
            {branch.pr && <PrMark pr={branch.pr} stacked={branch.state === 'stacked'} />}
            <IconButton
              label='Delete branch…'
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
              title={`Commits not on ${base}`}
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
              title={`Changes vs ${base}`}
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
              tab={active ?? -1}
            />
          </>
        )}
      </div>
    </>
  );
}

function WorktreePanel({ path }: { path: string }) {
  const { snapshot, active } = useFront();
  const tree = snapshot?.worktrees.find((entry) => entry.path === path);
  const status = useLoad<StatusDetail | null>(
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
              label={`Reveal in Finder: ${tree.path}`}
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
  const detail = useLoad<StashDetail | null>((tab) => call('repo:stash', tab, sha), [sha]);
  if (detail === undefined) return <Loading />;
  if (!detail) return <Gone what='stash' />;
  const { stash } = detail;
  return (
    <>
      <Head
        title={stash.message}
        actions={
          <IconButton label='Drop stash…' size='sm' onClick={() => askDropStash(stash.sha)}>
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
        <FileList
          title={plural(detail.files.length, 'file')}
          files={detail.files}
          folder={null}
          spec={(file) => ({ kind: 'stash', index: stash.index, path: file.path })}
        />
      </div>
    </>
  );
}

// ---- files and diffs ----

function Section({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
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
  title: string;
  meta?: ReactNode;
  files: FileChange[];
  /** The worktree these files are in, for Open in editor; null: this tab's folder */
  folder: string | null;
  spec: (file: FileChange) => DiffSpec;
  tab?: number;
}

function FileList({ title, meta, files, folder, spec }: FileListProps) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(files.length === 1 ? [files[0]!.path] : []));
  const toggle = (path: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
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
                {...tipAttrs('Open in editor')}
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
            {shown && <FileDiff spec={spec(file)} folder={folder} path={file.path} />}
          </div>
        );
      })}
    </Section>
  );
}

function FileDiff({ spec, folder, path }: { spec: DiffSpec; folder: string | null; path: string }) {
  const { active, snapshot } = useFront();
  const light = useStore((state) => (state.app ? isLightColor(state.app.theme.bg) : false));
  const [whole, setWhole] = useState(false);
  const [diff, setDiff] = useState<DiffResult | null>(null);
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
  if (!diff) return <div className='diff-note'>Reading the diff…</div>;
  if (diff.reason === 'binary')
    return (
      <div className='diff-note diff-wrap'>
        Binary file: no text diff.
        <Button size='xs' onClick={() => void openInEditor(folder, path)}>
          Open in editor
        </Button>
      </div>
    );
  if (diff.reason === 'large' && !whole)
    return (
      <div className='diff-note diff-wrap'>
        A large diff ({diff.lines.toLocaleString()} lines).
        <Button size='xs' onClick={() => setWhole(true)}>
          Show it
        </Button>
      </div>
    );
  if (diff.reason === 'empty' || !diff.patch)
    return <div className='diff-note diff-wrap'>No changes in the text (mode or whitespace only).</div>;
  return (
    <div className='diff-wrap'>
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
  );
}
