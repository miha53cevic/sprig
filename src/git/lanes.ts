// The graph's lanes, from commits in topological order. Each lane waits for one commit (the parent
// of the commit above it in that lane). A row's commit takes the first lane waiting for it, the
// other lanes waiting for it end in it (they were branches off it), and its parents take its lane
// (the first parent) and free ones (the others). A lane keeps its column while it lives, so lines
// run straight down; a freed column is reused by the next new lane. Pure: no git, no DOM.

import type { Commit, GraphRow } from '../shared/types.ts';

export function layoutLanes(commits: Commit[]): GraphRow[] {
  /** Which commit each column waits for; null: free */
  const lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  const free = () => {
    const index = lanes.indexOf(null);
    return index === -1 ? lanes.length : index;
  };

  for (const commit of commits) {
    const before = [...lanes];
    let lane = lanes.indexOf(commit.sha);
    if (lane === -1) lane = free();
    lanes[lane] = commit.sha;

    const top: [number, number][] = [];
    for (let column = 0; column < before.length; column++) {
      const waiting = before[column];
      if (waiting === null || waiting === undefined) continue;
      if (waiting === commit.sha) {
        top.push([column, lane]);
        // a lane that ended here frees its column
        if (column !== lane) lanes[column] = null;
      } else top.push([column, column]);
    }

    // the first parent continues in the commit's lane; others join a lane waiting for them or start one
    const bottom: [number, number][] = [];
    const [first, ...others] = commit.parents;
    if (first === undefined) lanes[lane] = null;
    else {
      // the parent already awaited further left: this lane joins that one. Further right, this lane
      // keeps it, and that one bends in where the parent is drawn: the leftmost line runs straight.
      const elsewhere = lanes.findIndex((waiting, column) => waiting === first && column < lane);
      if (elsewhere !== -1) {
        lanes[lane] = null;
        bottom.push([lane, elsewhere]);
      } else {
        lanes[lane] = first;
        bottom.push([lane, lane]);
      }
    }
    for (const parent of others) {
      let column = lanes.indexOf(parent);
      if (column === -1) {
        column = free();
        lanes[column] = parent;
      }
      bottom.push([lane, column]);
    }
    for (let column = 0; column < lanes.length; column++) {
      const waiting = lanes[column];
      if (waiting !== null && waiting !== undefined && column !== lane && before[column] === waiting) {
        bottom.push([column, column]);
      }
    }
    while (lanes.length && lanes.at(-1) === null) lanes.pop();
    const width = Math.max(lane + 1, ...top.flat().map((x) => x + 1), ...bottom.flat().map((x) => x + 1));
    rows.push({ commit, lane, top, bottom, width });
  }
  return rows;
}
