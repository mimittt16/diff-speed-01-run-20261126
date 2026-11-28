// A fast line diff: the same patch makefun-diff 1.0.0 writes, in less CPU time.
//
// run({ old, new }) returns makefun-diff/1's patch of the two texts, a string.
// The result is byte for byte what the reference returns: lines are cut after
// every "\n" (a "\r" is part of its line), the common prefix is kept, then the
// common suffix of what is left, and between them Myers's greedy search picks
// the path furthest into the old text on each diagonal, the deletion winning
// ties, with no pruning and every equal run followed as far as it goes.
//
// Speed comes from doing the expensive work on small integers instead of
// strings and objects: each distinct line is interned once into an id, the
// two texts become Int32Arrays of ids, and the search keeps its V arrays as
// Int32Arrays with no allocation inside the hot loop. The search itself is
// the reference's search, step for step, so the edit script it finds — and
// the patch built from it — is the reference's script, not merely a shortest
// one. Nothing here reads the network, the environment, or any file.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** No path reaches this diagonal: x is a last-consumed index, never below -1. */
const NONE = -2;

/** Intern one line, giving equal lines the same id. */
function intern(line, ids, strings) {
  let id = ids.get(line);
  if (id === undefined) {
    id = strings.length;
    ids.set(line, id);
    strings.push(line);
  }
  return id;
}

/**
 * A text's lines (each with its "\n", the last one without when the text does
 * not end in one) as ids into the shared table, with the line strings beside
 * them for the patch. The empty text has no lines.
 */
function tokenize(text, ids, strings) {
  const lineIds = [];
  const lines = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      if (start < text.length) {
        const line = text.slice(start);
        lines.push(line);
        lineIds.push(intern(line, ids, strings));
      }
      break;
    }
    const line = text.slice(start, nl + 1);
    lines.push(line);
    lineIds.push(intern(line, ids, strings));
    start = nl + 1;
  }
  return { ids: Int32Array.from(lineIds), lines };
}

/** A line as the patch writes it: op, the line, a newline, "%" when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: run takes { old, new }, two strings');
  }

  // Tokenize once, sharing one intern table so a line equal in both texts
  // (or repeated inside one) carries one id everywhere.
  const ids = new Map();
  const strings = [];
  const oldTok = tokenize(input.old, ids, strings);
  const newTok = tokenize(input.new, ids, strings);
  const a = oldTok.ids;
  const b = newTok.ids;
  const aLines = oldTok.lines;
  const bLines = newTok.lines;
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left, on ids.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const midA = a.subarray(prefix, n - suffix);
  const midB = b.subarray(prefix, m - suffix);
  const N = midA.length;
  const M = midB.length;

  // The middle's edit script as runs of [kind, count], in order.
  const midRuns = [];
  if (N === 0) {
    if (M > 0) midRuns.push([INSERT, M]);
  } else if (M === 0) {
    midRuns.push([DELETE, N]);
  } else {
    // Myers's greedy search. layers[d] is the V array after d edits: for
    // diagonal k (index k + d) it holds x, the last old line consumed on the
    // furthest-reaching path of d edits on k, or NONE where no path reaches.
    // Every layer is kept: backtracking replays the same choices from them.
    const layers = [];
    let foundD = -1;
    let foundK = 0;

    // d = 0: the opening run of equal lines, from before both texts' starts.
    const first = new Int32Array(1);
    first[0] = NONE;
    let x = -1;
    let y = -1;
    while (x + 1 < N && y + 1 < M && midA[x + 1] === midB[y + 1]) {
      x++;
      y++;
    }
    first[0] = x;
    layers.push(first);
    if (x + 1 >= N && y + 1 >= M) {
      foundD = 0;
    } else {
      outer: for (let d = 1; d <= N + M; d++) {
        const layer = new Int32Array(2 * d + 1).fill(NONE);
        const prev = layers[d - 1];
        const prevLen = prev.length;
        for (let k = -d; k <= d; k += 2) {
          // The two parents at d - 1: diagonal k - 1 (a deletion's path) and
          // diagonal k + 1 (an insertion's path), as last-consumed old lines.
          const ri = k + d - 2;
          const ai = k + d;
          const xR = ri >= 0 && ri < prevLen ? prev[ri] : NONE;
          const xA = ai >= 0 && ai < prevLen ? prev[ai] : NONE;
          // A move past the end of either text is no candidate.
          const canRemove = xR !== NONE && xR + 1 < N;
          const canAdd = xA !== NONE && xA - k < M;
          if (!canRemove && !canAdd) continue;
          // The candidate further into the old text, the deletion on a tie.
          const byDeletion = canRemove ? xR + 1 : NONE;
          const byInsertion = canAdd ? xA : NONE;
          let xx;
          if (byDeletion >= byInsertion) xx = xR + 1;
          else xx = xA;
          let yy = xx - k;
          // Follow every run of lines equal in both as far as it goes.
          while (xx + 1 < N && yy + 1 < M && midA[xx + 1] === midB[yy + 1]) {
            xx++;
            yy++;
          }
          layer[k + d] = xx;
          if (xx + 1 >= N && yy + 1 >= M) {
            foundD = d;
            foundK = k;
            layers.push(layer);
            break outer;
          }
        }
        layers.push(layer);
      }
    }
    if (foundD === -1) throw new Error('diff-speed: the search ended without reaching both ends');

    // Backtrack from (foundD, foundK): at each level the choice rule is
    // replayed from the stored layers, giving the edit and the equal run
    // that level added, in reverse order.
    const segs = [];
    let k = foundK;
    for (let d = foundD; d >= 1; d--) {
      const layer = layers[d];
      const xEnd = layer[k + d];
      const prev = layers[d - 1];
      const prevLen = prev.length;
      const ri = k + d - 2;
      const ai = k + d;
      const xR = ri >= 0 && ri < prevLen ? prev[ri] : NONE;
      const xA = ai >= 0 && ai < prevLen ? prev[ai] : NONE;
      const canRemove = xR !== NONE && xR + 1 < N;
      const canAdd = xA !== NONE && xA - k < M;
      const byDeletion = canRemove ? xR + 1 : NONE;
      const byInsertion = canAdd ? xA : NONE;
      let xPre;
      let kind;
      if (byDeletion >= byInsertion) {
        xPre = xR + 1;
        kind = DELETE;
        k = k - 1;
      } else {
        xPre = xA;
        kind = INSERT;
        k = k + 1;
      }
      const kept = xEnd - xPre;
      if (kept > 0) segs.push([KEEP, kept]);
      segs.push([kind, 1]);
    }
    const kept0 = layers[0][0] + 1;
    if (kept0 > 0) segs.push([KEEP, kept0]);
    segs.reverse();
    // Adjacent runs of one kind are one run (a zero-length equal run between
    // two edits of the same kind leaves nothing between them).
    for (const [kind, count] of segs) {
      const last = midRuns[midRuns.length - 1];
      if (last !== undefined && last[0] === kind) last[1] += count;
      else midRuns.push([kind, count]);
    }
  }

  // The full script: the prefix, the middle's runs, the suffix.
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of midRuns) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}
