// Token Radar — the entry point.
//
// This program is the whole pipeline in one run: read the sealed snapshot,
// score it with lib/model.ts, and lay out the submission bundle — board.json,
// data.js, the dashboard and the screenshots copied through, and finally the
// dossier the judge reads, built with make.fun's vendored library.
//
// It runs anywhere Node 22+ runs, with the standard library only. Inside the
// grader's container the snapshot lives at /input and the bundle goes to
// /output; outside it, pass --input for the snapshot and set
// MAKEFUN_OUTPUT_DIR (or --output) for the bundle:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
//
// Failure modes, in the order they are checked: a missing snapshot exits 2;
// a board the gate refuses exits 1; fewer than three screenshots exits 1;
// a screenshot name outside the allowed shape exits 1. Anything else is a
// crash, and the run writes nothing partial worth keeping.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {
  join,
} from 'node:path';
import {
  fileURLToPath,
} from 'node:url';
import {
  boardIssue,
  buildRadar,
  dataScript,
  parseSnapshot,
} from './lib/model.ts';
import {
  buildDossier,
} from './vendor/makefun-board.ts';

/** Where this file lives: dashboard/ and screenshots/ are copied from here. */
const root = fileURLToPath(new URL('.', import.meta.url));

/** The dossier's text cap and the caps the dossier enforces on the rest. */
const DOSSIER_TEXT_CAP = 65_536;
const SHOT_LIMITS = { max: 4, max_bytes: 524_288 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The value of --flag, either as `--flag value` or `--flag=value`, else the fallback. */
function flagValue(flag: string, fallback: string): string {
  const argv = process.argv;
  for (let i = 0; i < argv.length; i++) {
    const item = argv[i]!;
    if (item === '--' + flag && i + 1 < argv.length) return argv[i + 1]!;
    if (item.startsWith('--' + flag + '=')) return item.slice(flag.length + 3);
  }
  return fallback;
} // flagValue

const inputPath = flagValue('input', '/input');
const snapshotPath = inputPath.endsWith('.json') ? inputPath : join(inputPath, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write('token radar: no snapshot at ' + snapshotPath + ': pass --input <snapshot.json|directory> or mount the sealed /input\n');
  process.exit(2); // no snapshot to score
}
const outDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write('token radar: the model wrote a board the gate refuses: ' + issue + '\n');
  process.exit(1); // the board fails the gate
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), JSON.stringify({ rows: board }) + '\n');
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

/** Copy a directory's regular files into `to`, skipping dot-names, and return the names copied. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const entry of readdirSync(from)) {
    if (entry.startsWith('.')) continue;
    const src = join(from, entry);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, entry));
    names.push(entry);
  }
  return names;
} // copyDir

const dashboardFiles = copyDir(join(root, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyDir(join(root, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write('token radar: screenshots/ holds ' + shots.length + ' image' + (shots.length === 1 ? '' : 's') + ': hand in 3, the board, a detail view and a filtered view\n');
  process.exit(1); // fewer than the three required screenshots
}
for (const name of shots) {
  if (!SHOT_NAME.test(name)) {
    process.stderr.write('token radar: screenshots/' + name + ': a name is letters, digits and . _ -, 1 to 128 characters\n');
    process.exit(1); // a screenshot name outside the allowed shape
  }
}

// The dossier goes last: the scorer rebuilds it from this output and compares bytes.
const dossierCaps = {
  text_max_bytes: DOSSIER_TEXT_CAP, // the dossier's text cap
  screenshots: SHOT_LIMITS, // at most four images, each under the byte cap
  dashboard: { max_files: 400, max_bytes: 4_194_304 }, // the page's files, capped
};
writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, dossierCaps));

process.stdout.write(
  'token radar: ' + snapshot.protocols.length + ' protocols, ' + snapshot.watchlist.length + ' on the watchlist, ' + board.length + ' rows scored (' + radar.early_size + ' early, ' + radar.live_size + ' live set aside)\n' +
  'token radar: wrote ' + join(outDir, 'board.json') + ', ' + join(outDir, 'data.js') + ', ' + join(outDir, 'dashboard') + ' (' + dashboardFiles.length + ' files), ' + join(outDir, 'screenshots') + ' (' + shots.length + ' images) and ' + join(outDir, 'dossier.json') + '\n',
);
