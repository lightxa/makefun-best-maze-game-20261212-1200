// The Cartographer's Lantern (Node 22, standard library only).
//
// The game is this directory's game/ folder: plain static files a desktop
// browser loads offline (game/index.html plus its ES module, no library, no
// network request). You explore three dusk hedge mazes with keyboard or
// mouse, gather 3 sun seeds in each to unlock the golden gate, chart a map
// that fills as you walk, dodge patrol moths, and escape on a timed,
// step-counted run. This program hands the entry in: it copies game/ and
// screenshots/ beside this file to /output and writes /output/dossier.json,
// the summary the judge reads, using the vendored make.fun library.
//
// Serve locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's own caps: at most 4 screenshots of 256 KiB each, at most 993
// entries and 48 MiB under game/, and no game/ path over 1000 bytes.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  const parsed = JSON.parse(new TextDecoder().decode(dossier)) as Record<string, unknown>;
  const images = Array.isArray(parsed.images) ? parsed.images.length : 'unknown';
  console.log(
    "The Cartographer's Lantern: game/, screenshots/ (" + images +
    ' images) and dossier.json written to ' + out,
  );
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // The grader keeps a run's output from you, so a local run is where a
  // refusal is read before submitting: name it plainly and exit nonzero.
  console.error('main.ts: no dossier.json written: ' + err.message);
  console.error(
    'Check: game/index.html exists, screenshots/ holds 3 or 4 PNG/JPEG ' +
    'files of at most 262144 bytes each, and game/ stays within its caps.',
  );
  process.exitCode = 1;
}
