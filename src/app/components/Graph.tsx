// The commit graph: every branch's history, newest first, one virtual row per commit (only what's
// on screen is drawn). Each row draws its own slice of the lanes; the branches that point at a
// commit sit on it as chips (dragging is the sidebar's alone). The top row is the uncommitted work,
// while there is any.

import { useVirtualizer } from '@tanstack/react-virtual';
import { Bot, Cloud, FolderGit2, GitBranch, Tag } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AGENT_EMAIL } from '../../shared/agent.ts';
import type { Branch, GraphRow, RepoSnapshot } from '../../shared/types.ts';
import { Pending, Skeleton } from '../../ui/Skeleton.tsx';
import { tipAttrs } from '../../ui/Tip.tsx';
import { PANE_WIDTHS } from '../../shared/contract.ts';
import { clickSelect, loadMore, openBranchMenu, select, setPanes, switchTo } from '../actions.ts';
import { ago, plural, short } from '../format.ts';
import { columnWidth, dotX, laneX, naturalWidth } from '../graphColumn.ts';
import { update, useFront, useStore, type Selection } from '../store.ts';
import { PrMark } from './Sidebar.tsx';

const ROW = 34;
/** A commit's avatar, ring included */
const DOT_R = 13;
/** The column's right edge: a solid bar in the commit's lane colour, ending its band */
const EDGE = 3;
const laneClass = (lane: number) => `lane${lane % 8}`;

interface Chip {
  name: string;
  remote: boolean;
  /** A tag: not a branch, so no menu */
  tag: boolean;
  head: boolean;
  /** ahead/behind its upstream */
  counts: string;
  /** The local branch behind it: its worktree and PR */
  branch: Branch | null;
}

/** The branches at each commit: local ones, and origin's where no local branch of that name sits too. */
function chipsBySha(snapshot: RepoSnapshot): Map<string, Chip[]> {
  const chips = new Map<string, Chip[]>();
  const add = (sha: string, chip: Chip) => {
    const list = chips.get(sha) ?? [];
    list.push(chip);
    chips.set(sha, list);
  };
  const localAt = new Set<string>();
  for (const branch of snapshot.branches) {
    localAt.add(branch.name + '@' + branch.sha);
    const counts = branch.upstream
      ? [branch.ahead && `↑${branch.ahead}`, branch.behind && `↓${branch.behind}`].filter(Boolean).join(' ')
      : '';
    add(branch.sha, { name: branch.name, remote: false, tag: false, head: branch.head, counts, branch });
  }
  for (const remote of snapshot.remotes) {
    if (remote.name.endsWith('/HEAD') || localAt.has(remote.short + '@' + remote.sha)) continue;
    add(remote.sha, { name: remote.name, remote: true, tag: false, head: false, counts: '', branch: null });
  }
  for (const tag of snapshot.tags)
    add(tag.sha, { name: tag.name, remote: false, tag: true, head: false, counts: '', branch: null });
  if (!snapshot.head)
    add(snapshot.headSha, { name: 'HEAD', remote: false, tag: false, head: true, counts: 'detached', branch: null });
  return chips;
}

/** Widths for the skeleton's messages: ragged, as a log's subjects are */
const SKELETON_WIDTHS = ['62%', '48%', '71%', '39%', '55%', '66%', '44%', '58%', '35%', '68%', '51%', '42%'];

/** The graph's rows before its first page comes: a lane of dots, and a message, date and sha each. */
function GraphRowsSkeleton() {
  return (
    <Pending label='Reading the history' className='flex flex-col'>
      {SKELETON_WIDTHS.map((width, index) => (
        <div key={index} className='grow-row skel'>
          {/* where the first lane's dots are */}
          <span className='flex pl-[5px]'>
            <Skeleton size='icon' round className='size-[26px]' />
          </span>
          <Skeleton width={width} />
          <Skeleton width='44px' />
          <Skeleton width='52px' />
        </div>
      ))}
    </Pending>
  );
}

/** The graph pane before the repository's first snapshot: its header, then the rows' skeleton. */
export function GraphSkeleton() {
  return (
    <div className='graph' style={{ '--lanes-w': '60px' } as React.CSSProperties}>
      <div className='ghead'>
        <span>Graph</span>
        <span>Message</span>
        <span>Date</span>
        <span>Commit</span>
      </div>
      <div className='scroll'>
        <GraphRowsSkeleton />
      </div>
    </div>
  );
}

export function Graph() {
  const { active, snapshot, selection } = useFront();
  const graph = useStore((state) => (active === null ? null : state.graphs[active]));
  const avatars = useStore((state) => state.app?.avatars ?? {});
  const dragged = useStore((state) => state.panes.graph);
  const scroller = useRef<HTMLDivElement>(null);
  const rows = graph?.rows ?? [];
  const wip = snapshot?.uncommitted ?? 0;
  const offset = wip > 0 ? 1 : 0;
  const count = rows.length + offset + (graph?.more ? 1 : 0);
  const virtual = useVirtualizer({
    count,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 12,
  });
  const chips = useMemo(() => (snapshot ? chipsBySha(snapshot) : new Map<string, Chip[]>()), [snapshot]);
  const headLane = useMemo(
    () => rows.find((row) => row.commit.sha === snapshot?.headSha)?.lane ?? 0,
    [rows, snapshot?.headSha],
  );
  // every loaded row counts, so a wide stretch further down is never wider than the column says
  const lanes = useMemo(() => rows.reduce((most, row) => Math.max(most, row.width), 1), [rows]);
  const natural = naturalWidth(lanes);
  const width = columnWidth(lanes, dragged);

  const items = virtual.getVirtualItems();
  const last = items.at(-1)?.index ?? 0;
  useEffect(() => {
    if (active !== null && graph?.more && last >= count - 2) loadMore(active);
  }, [last, count, graph?.more, active]);

  // a commit picked elsewhere (a branch's list) scrolls into view
  const selectedSha = selection?.kind === 'commit' ? selection.sha : null;
  useEffect(() => {
    if (!selectedSha) return;
    const index = rows.findIndex((row) => row.commit.sha === selectedSha);
    if (index >= 0) virtual.scrollToIndex(index + offset, { align: 'auto' });
  }, [selectedSha]);

  if (!snapshot) return null;
  return (
    <div className='graph' style={{ '--lanes-w': `${width}px` } as React.CSSProperties} data-part='graph'>
      <ColumnEdge width={width} max={natural} />
      <div className='ghead'>
        <span>Graph</span>
        <span>Message</span>
        <span>Date</span>
        <span>Commit</span>
      </div>
      <div
        ref={scroller}
        className='scroll relative'
        tabIndex={-1}
        onKeyDown={(event) => arrowKeys(event, rows, selection, offset)}
      >
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {items.map((item) => {
            const style = { top: item.start };
            if (offset && item.index === 0)
              return (
                <div
                  key='wip'
                  className={selection?.kind === 'wip' ? 'grow-row wip sel' : 'grow-row wip'}
                  style={style}
                  onClick={(event) => clickSelect({ kind: 'wip' }, event)}
                >
                  <svg className='lanes' width={width} height={ROW}>
                    <line
                      x1={dotX(headLane, width)}
                      y1={ROW / 2}
                      x2={dotX(headLane, width)}
                      y2={ROW}
                      className={laneClass(headLane)}
                      stroke='var(--tone)'
                      strokeWidth={3}
                      strokeDasharray='3 3'
                    />
                    <circle
                      cx={dotX(headLane, width)}
                      cy={ROW / 2}
                      r={9}
                      className={laneClass(headLane)}
                      fill='var(--bg)'
                      stroke='var(--tone)'
                      strokeWidth={2}
                      strokeDasharray='2 2'
                    />
                  </svg>
                  <span className='msg'>
                    <span className='t'>Uncommitted changes · {plural(snapshot.uncommitted, 'file')}</span>
                  </span>
                  <span className='dt'>now</span>
                  <span />
                </div>
              );
            const row = rows[item.index - offset];
            if (!row)
              return (
                <div key='more' className='more' style={style} aria-label='Loading older commits'>
                  <Skeleton width='30%' />
                </div>
              );
            const { commit } = row;
            const login = avatars[commit.email.toLowerCase()];
            return (
              <div
                key={commit.sha}
                className={selection?.kind === 'commit' && selection.sha === commit.sha ? 'grow-row sel' : 'grow-row'}
                style={style}
                onClick={(event) => clickSelect({ kind: 'commit', sha: commit.sha }, event)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  update({ menu: { x: event.clientX, y: event.clientY, target: { kind: 'commit', sha: commit.sha } } });
                }}
              >
                <Lanes
                  login={login}
                  row={row}
                  width={width}
                  head={commit.sha === snapshot.headSha}
                  wipAbove={offset === 1 && commit.sha === snapshot.headSha}
                />
                <span className='msg'>
                  {(chips.get(commit.sha) ?? []).map((chip) => (
                    <RefChip key={chip.name} chip={chip} lane={row.lane} />
                  ))}
                  <span className='t' {...tipAttrs(commit.subject, { cut: true })}>
                    {commit.subject}
                  </span>
                </span>
                <span className='dt'>{ago(commit.date)}</span>
                <span className='sha'>{short(commit.sha)}</span>
              </div>
            );
          })}
        </div>
        {!graph && <GraphRowsSkeleton />}
      </div>
    </div>
  );
}

/** ↑ and ↓ move the selection through the commits. */
function arrowKeys(event: React.KeyboardEvent, rows: GraphRow[], selection: Selection | null, offset: number) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const index =
    selection?.kind === 'commit'
      ? rows.findIndex((row) => row.commit.sha === selection.sha) + offset
      : selection?.kind === 'wip'
        ? 0
        : -1;
  const next = Math.max(0, Math.min(rows.length + offset - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
  if (offset && next === 0) return select({ kind: 'wip' });
  const row = rows[next - offset];
  if (row) select({ kind: 'commit', sha: row.commit.sha });
}

/** The Graph column's edge, the pane's full height: drag to resize (the main process keeps the width), double-click
 * to fit the lanes again. */
function ColumnEdge({ width, max }: { width: number; max: number }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className='gsplit'
      role='separator'
      aria-orientation='vertical'
      onDoubleClick={() => setPanes({ graph: null })}
      onPointerDown={(event) => {
        const start = event.clientX;
        const el = ref.current!;
        el.setPointerCapture(event.pointerId);
        el.classList.add('on');
        const move = (moved: PointerEvent) => {
          const next = Math.min(max, Math.max(PANE_WIDTHS.graph.min, width + moved.clientX - start));
          setPanes({ graph: Math.round(next) });
        };
        const up = () => {
          el.classList.remove('on');
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    />
  );
}

interface LanesProps {
  row: GraphRow;
  width: number;
  head: boolean;
  wipAbove: boolean;
  /** The author's GitHub login, for their picture */
  login: string | undefined;
}

/**
 * One row's slice of the lanes: the commit's band, lines from the row above to the middle and from the middle
 * to the row below, and the commit's dot: its author's avatar, or a small dot for a merge. Lanes keep their spacing
 * and are cut off at the column's edge; a commit whose lane is past it has its dot pinned inside the edge.
 */
function Lanes({ row, width, head, wipAbove, login }: LanesProps) {
  const mid = ROW / 2;
  const x = dotX(row.lane, width);
  const edge = (from: number, to: number, y1: number, y2: number, key: string) => {
    // a curve takes the outer lane's colour (main's side is the left), so a branch's colour starts
    // right where it leaves main and runs until it joins it again, for forks and merges alike
    const tone = Math.max(from, to);
    const x1 = laneX(from);
    const x2 = laneX(to);
    const d =
      x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
    return (
      <path
        key={key}
        d={d}
        className={laneClass(tone)}
        stroke='var(--tone)'
        strokeWidth={3}
        strokeLinecap='round'
        fill='none'
      />
    );
  };
  const merge = row.commit.parents.length > 1;
  return (
    <svg className='lanes' width={width} height={ROW} aria-hidden>
      {/* the commit's band: a soft strip in its lane's colour from its dot to the column's edge, which is the
          same colour at full strength */}
      <g className={laneClass(row.lane)}>
        <path className='band' d={`M${x} 3H${width}V${ROW - 3}H${x}Z`} />
        <rect className='band-edge' x={width - EDGE} y={3} width={EDGE} height={ROW - 6} />
      </g>
      {row.top.map(([from, to], i) => edge(from, to, 0, mid, 't' + i))}
      {wipAbove && (
        <line
          x1={x}
          y1={0}
          x2={x}
          y2={mid}
          className={laneClass(row.lane)}
          stroke='var(--tone)'
          strokeWidth={3}
          strokeDasharray='3 3'
        />
      )}
      {row.bottom.map(([from, to], i) => edge(from, to, mid, ROW, 'b' + i))}
      {merge ? (
        <circle
          cx={x}
          cy={mid}
          r={head ? 6.5 : 5}
          className={laneClass(row.lane)}
          fill={head ? 'var(--bg)' : 'var(--tone)'}
          stroke='var(--tone)'
          strokeWidth={head ? 3 : 0}
        />
      ) : (
        <AvatarDot x={x} y={mid} lane={row.lane} head={head} commit={row.commit} login={login} />
      )}
    </svg>
  );
}

interface AvatarDotProps {
  x: number;
  y: number;
  lane: number;
  head: boolean;
  commit: GraphRow['commit'];
  login: string | undefined;
}

/**
 * A commit's dot: its author's GitHub picture in a thick ring of its lane's colour, or their initials (or the
 * agent's mark) on that colour. The name is its tooltip, since the graph has no author column.
 */
function AvatarDot({ x, y, lane, head, commit, login }: AvatarDotProps) {
  const [failed, setFailed] = useState(false);
  const agent = AGENT_EMAIL.test(commit.email);
  const picture = !agent && login && !failed;
  const initials = commit.author
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  // the login only when it says more than the name
  const tip =
    login && login.toLowerCase() !== commit.author.toLowerCase() ? `${commit.author} · @${login}` : commit.author;
  const inner = DOT_R - 3;
  const clip = `dot-${commit.sha}`;
  return (
    <g className={laneClass(lane)} {...tipAttrs(tip)}>
      {head && <circle cx={x} cy={y} r={DOT_R + 3} fill='var(--bg)' stroke='var(--tone)' strokeWidth={1.5} />}
      <circle cx={x} cy={y} r={DOT_R} fill='var(--tone)' />
      {picture ? (
        <>
          <clipPath id={clip}>
            <circle cx={x} cy={y} r={inner} />
          </clipPath>
          <image
            href={`sprig-app://avatar/${encodeURIComponent(login)}`}
            x={x - inner}
            y={y - inner}
            width={inner * 2}
            height={inner * 2}
            clipPath={`url(#${clip})`}
            onError={() => setFailed(true)}
          />
        </>
      ) : agent ? (
        <Bot x={x - 7.5} y={y - 7.5} width={15} height={15} color='var(--bg)' strokeWidth={2.25} />
      ) : (
        <text x={x} y={y} dy='0.36em' textAnchor='middle' fontSize={10} fontWeight={700} fill='var(--bg)'>
          {initials}
        </text>
      )}
    </g>
  );
}

function RefChip({ chip, lane }: { chip: Chip; lane: number }) {
  const local = !chip.remote && !chip.tag && chip.name !== 'HEAD';
  return (
    <span
      className={['ref', laneClass(lane), chip.head && 'head', chip.remote && 'remote', chip.tag && 'tagref']
        .filter(Boolean)
        .join(' ')}
      onClick={(event) => {
        if (!local) return;
        event.stopPropagation();
        select({ kind: 'branch', name: chip.name });
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (!chip.head && !chip.tag && chip.name !== 'HEAD') void switchTo(chip.name);
      }}
      onContextMenu={(event) => {
        if (chip.name === 'HEAD' || chip.tag) return;
        event.preventDefault();
        event.stopPropagation();
        void openBranchMenu(event.clientX, event.clientY, chip.name, chip.remote);
      }}
    >
      {chip.tag ? <Tag size={11} /> : chip.remote ? <Cloud size={11} /> : <GitBranch size={11} />}
      <span {...tipAttrs(chip.name, { cut: true })}>{chip.name}</span>
      {chip.branch?.worktree && (
        <span className='wt' {...tipAttrs(`Checked out in ${chip.branch.worktree}`)}>
          <FolderGit2 size={11} />
        </span>
      )}
      {chip.counts && <span className='ab'>{chip.counts}</span>}
      {chip.branch?.pr && <PrMark pr={chip.branch.pr} stacked={chip.branch.state === 'stacked'} />}
    </span>
  );
}
