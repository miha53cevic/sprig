// The graph's Graph column: where lanes and commits sit across it, and how wide it is. Lanes keep their spacing and
// are cut off at the column's edge; a commit whose lane is past it sits pinned just inside the edge, so narrowing the
// column gathers commits there, lane by lane, until all of them are in one column. Pure: no DOM.

import { PANE_WIDTHS } from '../shared/contract.ts';

/** Lanes far enough apart that neighbouring commits' avatars don't touch */
export const LANE = 26;
export const PAD = 18;
/** Where the column stops when nobody has dragged it */
const AUTO_MAX = 260;

export const laneX = (lane: number) => PAD + lane * LANE;

/** Where a commit's dot sits: on its lane, or pinned just inside the column's edge when its lane is past it */
export const dotX = (lane: number, width: number) => Math.max(PAD, Math.min(laneX(lane), width - PAD));

/** What `lanes` lanes need side by side */
export const naturalWidth = (lanes: number) => Math.max(72, PAD * 2 + (Math.max(1, lanes) - 1) * LANE);

/** The column's width: as dragged (null: up to AUTO_MAX), never wider than the lanes need */
export const columnWidth = (lanes: number, dragged: number | null) =>
  Math.max(PANE_WIDTHS.graph.min, Math.min(naturalWidth(lanes), dragged ?? AUTO_MAX));
