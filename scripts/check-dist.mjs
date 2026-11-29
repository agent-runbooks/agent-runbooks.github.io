// Fails the build when dist/ carries a development bundle or a path of the machine that built it.
// The example paths of the public issue in the 20261107 run are the allowed exceptions, as in demo/build.py.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FORBIDDEN = [/jsxDEV/, /\/Users\/(?!max\/)/, /\/home\/(?!u\/)/, /\/private\/tmp/, /nodge/];
const TEXT = /\.(html|js|css|json|xml|svg|md|txt)$/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (TEXT.test(name)) yield path;
  }
}

const hits = [];
for (const path of files('dist')) {
  const text = readFileSync(path, 'utf8');
  for (const pattern of FORBIDDEN) if (pattern.test(text)) hits.push(`${path}: ${pattern}`);
}
if (hits.length) {
  console.error(hits.join('\n'));
  process.exit(1);
}
