// Diff-speed entry: the driver the harness runs (Node 22, standard library
// only). It reads every case from the input directory, answers each one with
// run() from solve.js beside it, and writes the answers, one per case in the
// cases' order, to the output directory.
//
// Outside a container the input and output directories are taken from the
// environment (MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR); inside one they
// are /input and /output. V8's incremental marking is switched off before
// solve.js is imported, so all of its work runs under that flag — the same
// tuning the house baseline runs with, which an entry may use too.
//
// Usage (from this directory):
//   MAKEFUN_INPUT_DIR=../kit/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// The flag must be set before the solver loads: its first import is when
// the flag takes effect for the module's work.
setFlagsFromString('--no-incremental-marking');

/** solve.js, imported by its URL (a .js module carries no types). */
const { run } = (await import(new URL('./solve.js', import.meta.url).href)) as {
  run: (input: unknown) => unknown;
};

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const cases = JSON.parse(readFileSync(join(inputDir, 'cases.json'), 'utf8')) as {
  id: string;
  input: unknown;
}[];

const answers: unknown[] = [];
for (const c of cases) answers.push(run(c.input));

// The output directory is the harness's to provide, but creating it when it
// is missing costs nothing and keeps a missing directory from failing the run.
mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'answers.json'), JSON.stringify(answers));
