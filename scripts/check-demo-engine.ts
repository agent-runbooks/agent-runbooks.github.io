// Replays every reference script of demo/reference/ through src/demo/engine.ts and compares each event and each
// viewer() result with what the real engine and view.py gave. Exits 1 on the first difference of a script.
//
//     node scripts/check-demo-engine.ts

import { DemoRun } from '../src/demo/engine.ts';
import type { DemoBase, DemoEvent, ViewerState } from '../src/demo/types.ts';

interface Trace {
  name: string;
  /** `kill <label> <seconds>`, `kill question <seconds>`, `answer <choice>`. */
  script: string[];
  events: DemoEvent[];
  viewers: { state: ViewerState; files: Record<string, string> }[];
  /** Hash to text, for `viewers[].files`. */
  texts: Record<string, string>;
}

// The site has no @types/node, and astro check reads this file: the two calls it needs, typed here.
interface Process {
  getBuiltinModule(id: 'node:fs'): { readFileSync(path: URL, encoding: 'utf8'): string; readdirSync(path: URL): string[] };
  exit(code: number): never;
}
const process = (globalThis as unknown as { process: Process }).process;
const { readFileSync, readdirSync } = process.getBuiltinModule('node:fs');

const base = JSON.parse(readFileSync(new URL('../public/demo/base.json', import.meta.url), 'utf8')) as DemoBase;
const dir = new URL('../demo/reference/', import.meta.url);

/** The path and both values where a and b first differ, key order included, or null when they are equal. */
function difference(a: unknown, b: unknown, path: string): string | null {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) {
    return `${path}\n    simulator: ${show(a)}\n    reference: ${show(b)}`;
  }
  if (a && typeof a === 'object') {
    const x = a as Record<string, unknown>;
    const y = b as Record<string, unknown>;
    const keys = Object.keys(x);
    const other = Object.keys(y);
    if (keys.join('\0') !== other.join('\0')) {
      return `${path}: keys\n    simulator: ${keys.join(', ')}\n    reference: ${other.join(', ')}`;
    }
    for (const key of keys) {
      const found = difference(x[key], y[key], Array.isArray(a) ? `${path}[${key}]` : `${path}.${key}`);
      if (found) return found;
    }
    return null;
  }
  return a === b ? null : `${path}\n    simulator: ${show(a)}\n    reference: ${show(b)}`;
}

function show(value: unknown): string {
  if (typeof value !== 'string' || !value.includes('\n')) return JSON.stringify(value);
  return '\n      ' + value.split('\n').join('\n      ');
}

/** The script's trace through the simulator, compared step by step with the reference: null, or the first difference. */
function check(trace: Trace): string | null {
  const run = new DemoRun(base);
  const left = [...trace.script];
  for (let i = 0; i < trace.events.length; i++) {
    const previous = trace.events[i - 1];
    const [verb, target, at] = left[0]?.split(' ') ?? [];
    let event: DemoEvent | null;
    if (previous?.type === 'launch' && verb === 'kill' && target === previous.label) {
      left.shift();
      event = run.kill(Number(at));
    } else if (previous?.type === 'question' && verb === 'kill' && target === 'question') {
      left.shift();
      event = run.kill(Number(at));
    } else if (previous?.type === 'question' && verb === 'answer') {
      event = run.answer(left.shift()!.slice('answer '.length));
    } else {
      event = run.next();
    }
    const where = `event ${i} (${trace.events[i]!.type})`;
    const found = difference(event, trace.events[i], `${where}: event`);
    if (found) return found;
    const files = Object.fromEntries(Object.entries(trace.viewers[i]!.files).map(([n, h]) => [n, trace.texts[h]]));
    const viewer = run.viewer();
    const off = difference(viewer, { state: trace.viewers[i]!.state, files }, `${where}: viewer`);
    if (off) return off;
  }
  if (left.length) return `actions not reached: ${left.join(', ')}`;
  if (run.next() !== null || run.waiting !== 'ended') return 'the simulator goes on after the reference ended';
  return null;
}

const names = readdirSync(dir)
  .filter((n) => n.endsWith('.json'))
  .sort();
let events = 0;
let failed = 0;
for (const name of names) {
  const trace = JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as Trace;
  events += trace.events.length;
  let found: string | null;
  try {
    found = check(trace);
  } catch (e) {
    found = `threw: ${(e as Error).stack}`;
  }
  if (found) {
    failed++;
    console.log(`✗ ${name} [${trace.script.join(', ')}]\n  ${found}`);
  }
}
if (!names.length) {
  console.log('no reference scripts in demo/reference/: run python3 demo/build.py');
  process.exit(1);
}
console.log(`${names.length - failed} of ${names.length} reference scripts match, ${events} events compared`);
process.exit(failed ? 1 : 0);
