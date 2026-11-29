// The demo's own simulator of one recorded run of runbook-review-loop: what flow.py and view.py would print and
// show for any sequence of killed sessions and either answer. A port of the parts of agent_runbooks.py and view.py
// this linear flow reaches, checked against the real ones by scripts/check-demo-engine.ts.

import type {
  BaseHumanStep,
  BaseStep,
  CallEntry,
  CallRow,
  DemoBase,
  DemoEvent,
  FileEntry,
  HumanRecord,
  RunState,
  StepRecord,
  ViewerState,
} from './types.ts';

type Rec = StepRecord | HumanRecord;
type Reply = Record<string, unknown>;

const STATE = 'state.json';
const PROGRESS = 'progress.md';
const OPEN = ['running', 'waiting'];
const MARKS: Record<string, string> = {
  done: '✓',
  running: '●',
  waiting: '?',
  failed: '✗',
  interrupted: '✗',
  cancelled: '✗',
  blocked: '!',
  not_started: '·',
};
const WAITING = 'waiting for the human';

// ---------- what Python does the engine's way ----------

/** str.format for the engine's TEXT: `{name}` and the `{{`, `}}` escapes. */
function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{\{|\}\}|\{(\w+)\}/g, (all, name: string | undefined) => {
    if (!name) return all[0]!;
    const value = values[name];
    if (value === undefined) throw new Error(`no value for {${name}} in ${template}`);
    return String(value);
  });
}

/** shlex.quote. */
function quote(s: string): string {
  if (!s) return "''";
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'"'"'`)}'`;
}

/** json.dumps with its default separators; ascii as ensure_ascii. */
function pyJson(value: unknown, ascii: boolean): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') {
    const s = JSON.stringify(value);
    return ascii ? s.replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) : s;
  }
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return '[' + value.map((v) => pyJson(v, ascii)).join(', ') + ']';
  return '{' + Object.entries(value).map(([k, v]) => `${pyJson(k, ascii)}: ${pyJson(v, ascii)}`).join(', ') + '}';
}

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
}

function parseTime(value: unknown): number | null {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) ? Date.parse(value) / 1000 : null;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function width(s: string): number {
  return [...s].length;
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// ---------- the status, the final table and the viewer: what both engine and view.py derive from state.json ----------

function label(call: Rec): string {
  return call.id + (call.attempt !== 1 ? `@${call.attempt}` : '');
}

function shortLabel(call: Rec): string {
  return label(call).replace(/^main\//, '');
}

function replyText(reply: unknown): string {
  if (reply && typeof reply === 'object' && !Array.isArray(reply)) {
    return Object.entries(reply)
      .map(([k, v]) => `${k}: ${typeof v === 'string' ? replyText(v) : pyJson(v, false)}`)
      .join(', ');
  }
  if (reply === null || reply === undefined) return '';
  return typeof reply === 'string' ? reply : pyJson(reply, false);
}

/** The reply fields of a done step, the human's choice and fields, the reason of a failed or blocked one. */
function summary(call: Rec): string {
  const reply: Reply = { ...(call.reply ?? {}) };
  if (call.status === 'waiting') return WAITING;
  if (call.status === 'interrupted' || call.status === 'cancelled') return call.status;
  if (call.status === 'failed' || call.status === 'blocked') return String(reply.reason ?? '');
  if (call.status !== 'done') return '';
  const choice: string[] = [];
  if (call.kind === 'human' && 'choice' in reply) {
    choice.push(String(reply.choice));
    delete reply.choice;
  }
  return (Object.keys(reply).length ? [...choice, replyText(reply)] : choice).join(', ');
}

/** view.py's layout() for a flow of calls of main only: one row per address, showing its latest attempt. */
function layout(calls: Rec[]): CallRow[] {
  const byAddress = new Map<string, Rec[]>();
  for (const call of calls) {
    const attempts = byAddress.get(call.id) ?? [];
    attempts.push(call);
    byAddress.set(call.id, attempts);
  }
  return [...byAddress].map(([id, attempts]) => {
    const latest = attempts[attempts.length - 1]!;
    return {
      type: 'call',
      id,
      depth: 0,
      within: [],
      group: null,
      label: shortLabel(latest),
      step: '',
      status: latest.status,
      mark: MARKS[latest.status] ?? ' ',
      executor: latest.executor,
      started_at: latest.started_at,
      ended_at: latest.ended_at,
      open: OPEN.includes(latest.status),
      note: summary(latest),
      attempts: attempts.map(label),
    };
  });
}

function duration(row: CallRow, now: number): string {
  const start = parseTime(row.started_at);
  const stop = row.open ? now : parseTime(row.ended_at);
  if (start === null || stop === null) return '';
  const seconds = Math.max(0, Math.floor(stop - start));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** The engine's _aligned(): rows of [mark, label, executor, duration, note], empty columns dropped. */
function aligned(rows: string[][]): string[] {
  if (!rows.length) return [];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => width(row[i]!))));
  const last = widths.length - 2;
  if (widths[last]) widths[last] = Math.max(widths[last]!, 5);
  return rows.map((row) => {
    const cells: string[] = [];
    for (let i = 1; i <= last; i++) {
      if (!widths[i]) continue;
      const pad = ' '.repeat(widths[i]! - width(row[i]!));
      cells.push(i === last ? pad + row[i] : row[i] + pad);
    }
    return `${row[0]} ${cells.join('  ')}  ${row[row.length - 1]}`.trimEnd();
  });
}

/** The files the attempt was told to write and wrote, by name, that are among names. */
function callFiles(call: Rec, names: Set<string>): string[] {
  const found = new Set([...Object.values(call.writes), ...Object.values(call.files)].map(basename));
  return [...found].filter((name) => names.has(name));
}

/** view.py's call_logs(): the progress.md lines that name each attempt, after the `## Log` header. */
function callLogs(progress: string[], labels: string[], inputs: Record<string, unknown>): Record<string, string[]> {
  const logs: Record<string, string[]> = Object.fromEntries(labels.map((l) => [l, []]));
  const values = Object.entries(inputs)
    .map(([k, v]) => `- ${k}: ${typeof v === 'string' ? v : pyJson(v, false)}\n`)
    .join('');
  const at = 5 + values.split('\n').length - 1;
  const known = at < progress.length && progress[at] === '## Log' ? at : -1;
  let header = false;
  progress.forEach((line, i) => {
    if (!header && (known !== -1 ? i === known : line === '## Log')) {
      header = true;
      for (const lines of Object.values(logs)) lines.length = 0;
      return;
    }
    let end = line.startsWith('- ') ? line.indexOf(': ', 2) : -1;
    while (end !== -1) {
      const name = line.slice(2, end);
      const match = /^(.*)@([0-9]+)$/.exec(name);
      const canonical = match ? match[1]! + (Number(match[2]) !== 1 ? `@${Number(match[2])}` : '') : name;
      (logs[name] ?? logs[canonical])?.push(line);
      end = line.indexOf(': ', end + 2);
    }
  });
  return logs;
}

// ---------- the run ----------

interface Frame {
  files: Record<string, string>;
  counts: Record<string, number>;
  last: string | null;
}

/** Where a replay of the flow stops: a call to open, one that is open, or the end of the run. */
type Plan =
  | { kind: 'propose'; address: string; attempt: number; step: string; frame: Frame }
  | { kind: 'open'; record: Rec }
  | { kind: 'end'; status: string; why: string; report: string };

/** What a command leaves for the orchestrator to do. */
type Outcome =
  | { kind: 'launch'; record: StepRecord }
  | { kind: 'ask'; record: HumanRecord; question: string }
  | { kind: 'end'; status: string; table: string }
  | { kind: 'open' };

/** flow.py's main(): the same yields, ends and arithmetic. */
function* flow(inputs: Record<string, unknown>, ends: Record<string, string>): Generator<string, [string, string], Reply> {
  yield 'implement';
  let budget = Number(inputs.maxFixRounds);
  let used = 0;
  for (;;) {
    const r = yield 'review';
    if (r.findings === 0) return ['ready', ends.ready!];
    if (used >= budget) {
      const a = yield 'ask-rounds';
      if (a.choice === 'stop') return ['needs_attention', ends.needs_attention!];
      budget += Number(a.rounds);
    }
    yield 'fix';
    used += 1;
  }
}

/** The run directory as the engine keeps it, its commands, and the orchestrator's session that drives them. */
export class DemoRun {
  private readonly base: DemoBase;
  private readonly text: Record<string, string>;
  private clock: number;
  private status = 'running';
  private calls: Rec[] = [];
  /** Regular files of the run directory but state.json, by name. */
  private files = new Map<string, string>();
  /** Per file, its text when the last event was committed and the run clock it changed at. */
  private seen = new Map<string, { text: string; mtime: number }>();
  private queue: (() => DemoEvent)[] = [];
  private last: DemoEvent | null = null;
  /** The attempt launched last, while it runs. */
  private running: StepRecord | null = null;
  private asked: { record: HumanRecord; question: string } | null = null;
  /** What the last command left to do. */
  private outcome: Outcome = { kind: 'open' };

  constructor(base: DemoBase) {
    this.base = base;
    this.text = base.text;
    this.clock = parseTime(base.start)!;
    this.queue.push(() => this.request());
  }

  /** Commits and returns the next event when no visitor input is needed. null while a question waits for an answer or after the run ended. */
  next(): DemoEvent | null {
    if (this.waiting) return null;
    const make = this.queue.shift();
    return make ? this.commit(make()) : null;
  }

  /** The session dies elapsedSeconds into the running attempt or the wait for the answer. Commits and returns the `kill` event. */
  kill(elapsedSeconds: number): DemoEvent {
    const last = this.last;
    if (!this.canKill || !last) throw new Error('kill: no subagent at work and no question waiting');
    const seconds = Math.floor(elapsedSeconds);
    if (!(seconds >= 0) || (last.type === 'launch' && seconds >= last.seconds)) {
      throw new RangeError(`kill: ${elapsedSeconds} s is outside the attempt`);
    }
    this.clock += seconds;
    this.queue = [() => this.event({ type: 'resume' }), () => this.resumed(last.type === 'launch')];
    return this.commit(this.event({ type: 'kill' }));
  }

  /** Answers the pending question with one of its choices. Commits and returns the `answer` event. */
  answer(choice: string): DemoEvent {
    const asked = this.asked;
    const step = asked && (this.base.steps[asked.record.step] as BaseHumanStep);
    if (this.waiting !== 'answer' || !asked || !step?.choices.includes(choice)) {
      throw new Error(`answer: ${choice} is not a choice of a waiting question`);
    }
    const recorded = this.base.calls[asked.record.id]!;
    this.clock += recorded.seconds;
    const same = choice === recorded.reply.choice;
    const words = same ? (recorded.words ?? '') : '';
    const args = same
      ? ['answer', label(asked.record), pyJson(recorded.reply, true), words]
      : ['answer', label(asked.record), pyJson({ choice }, true)];
    this.queue = [() => this.command(args, () => this.answerCommand(asked.record, args[2]!, args[3]))];
    return this.commit(this.event({ type: 'answer', call: label(asked.record), choice, words }));
  }

  /** What the runbook-viewer page shows after the last committed event: exactly the viewer's /api/state plus file name → text. */
  viewer(): { state: ViewerState; files: Record<string, string> } {
    const stateText = this.stateText();
    const all = new Map([...this.files, [STATE, stateText]]);
    const entries: FileEntry[] = [...all.keys()].sort().map((name) => ({
      name,
      size: utf8Length(all.get(name)!),
      mtime: this.seen.get(name)?.mtime ?? this.clock,
    }));
    const state = JSON.parse(stateText) as RunState;
    const calls = state.calls as Rec[];
    const names = new Set(all.keys());
    const logs = callLogs((this.files.get(PROGRESS) ?? '').split('\n').slice(0, -1), calls.map(label), state.inputs);
    const claimed = new Set<string>();
    const callEntries: CallEntry[] = calls.map((c) => {
      const outputs = callFiles(c, names);
      outputs.forEach((n) => claimed.add(n));
      return {
        label: label(c),
        name: shortLabel(c),
        status: c.status,
        mark: MARKS[c.status] ?? ' ',
        executor: c.executor,
        session: null,
        started_at: c.started_at,
        ended_at: c.ended_at,
        note: summary(c),
        files: outputs,
        log: logs[label(c)]!,
      };
    });
    return {
      state: {
        name: this.base.run,
        now: iso(this.clock),
        state,
        files: entries,
        rows: layout(calls),
        calls: callEntries,
        run_files: entries.map((f) => f.name).filter((n) => n !== STATE && !claimed.has(n)),
      },
      files: Object.fromEntries([...this.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    };
  }

  /** 'answer' while a question waits, 'ended' after the end event, otherwise null. */
  get waiting(): 'answer' | 'ended' | null {
    return this.last?.type === 'question' ? 'answer' : this.last?.type === 'end' ? 'ended' : null;
  }

  /** True when kill() is allowed now. */
  get canKill(): boolean {
    return this.last?.type === 'launch' || this.last?.type === 'question';
  }

  // ---------- the orchestrator's session ----------

  private event(fields: { type: DemoEvent['type'] } & Record<string, unknown>): DemoEvent {
    const { type, ...rest } = fields;
    return { type, at: iso(this.clock), ...rest } as DemoEvent;
  }

  /** Records the event as the last one and the run clock as the mtime of each file whose text it changed. */
  private commit(event: DemoEvent): DemoEvent {
    this.last = event;
    for (const [name, text] of [...this.files, [STATE, this.stateText()] as const]) {
      if (this.seen.get(name)?.text !== text) this.seen.set(name, { text, mtime: this.clock });
    }
    return event;
  }

  /** A command event, typed as the orchestrator types it. run executes it and returns its stdout. With follow, what
   * the command left to do is queued after it. */
  private command(args: string[], run: () => string, follow = true): DemoEvent {
    const output = run();
    if (follow) this.follow();
    const command = [this.base.command, this.base.runDir, ...args.map(quote)].join(' ');
    return this.event({ type: 'command', command, output });
  }

  /** The request, with `start` already run: no run directory exists before it. The start command follows. */
  private request(): DemoEvent {
    const args = ['start', pyJson(this.base.inputs, true)];
    const output = this.start();
    this.queue.push(() => this.command(args, () => output));
    return this.event({ type: 'request', text: this.base.request });
  }

  /** Queues what the orchestrator does after a command, by what the command left to do. */
  private follow(): void {
    const outcome = this.outcome;
    if (outcome.kind === 'launch') {
      const record = outcome.record;
      this.queue.push(() => {
        // The orchestrator writes the brief once start has made the run directory, before the first launch.
        if (!this.files.has('brief.md')) this.files.set('brief.md', this.base.brief);
        this.running = record;
        this.queue.push(() => this.finish(record));
        const seconds = this.base.calls[record.id]!.seconds;
        return this.event({ type: 'launch', call: label(record), label: shortLabel(record), executor: record.executor!, seconds });
      });
    } else if (outcome.kind === 'ask') {
      this.asked = { record: outcome.record, question: outcome.question };
      this.queue.push(
        () => this.command(['status', '--tail', '10'], () => this.statusText(10) + '\n', false),
        () => this.question(),
      );
    } else if (outcome.kind === 'end') {
      this.queue.push(() => this.event({ type: 'end', status: outcome.status, table: outcome.table }));
    }
  }

  private question(): DemoEvent {
    const { record, question } = this.asked!;
    const step = this.base.steps[record.step] as BaseHumanStep;
    return this.event({ type: 'question', call: label(record), text: question, choices: [...step.choices] });
  }

  /** The attempt returns the recorded result: its files, renamed to this run's numbers, then its reply. */
  private finish(record: StepRecord): DemoEvent {
    const recorded = this.base.calls[record.id]!;
    this.clock += recorded.seconds;
    for (const [name, segments] of Object.entries(recorded.files)) {
      const text = segments
        .map((s) => {
          if (typeof s === 'string') return s;
          const latest = this.calls.filter((c) => c.id === s.call).pop();
          return latest && s.name in latest.writes ? basename(latest.writes[s.name]!) : s.text;
        })
        .join('');
      this.files.set(basename(record.writes[name]!), text);
    }
    this.running = null;
    const reply = clone(recorded.reply);
    const args = ['reply', label(record), pyJson(reply, true)];
    this.queue.push(() => this.command(args, () => this.replyCommand(record, reply)));
    return this.event({ type: 'finish', call: label(record), label: shortLabel(record), seconds: recorded.seconds, reply });
  }

  /** The new session: `flow.py <run>`, then for a killed step `interrupted` and the new attempt, or the question again. */
  private resumed(step: boolean): DemoEvent {
    const record = this.running;
    const event = this.command([], () => this.run(() => {}), false);
    if (step && record) {
      const args = ['interrupted', label(record)];
      this.queue.push(() => this.command(args, () => this.run(() => this.interrupted(record))));
    } else {
      this.queue.push(() => this.question());
    }
    return event;
  }

  // ---------- the engine's commands ----------

  private log(line: string): void {
    this.files.set(PROGRESS, (this.files.get(PROGRESS) ?? '') + `- ${line}\n`);
  }

  private start(): string {
    const values = Object.entries(this.base.inputs)
      .map(([k, v]) => `- ${k}: ${typeof v === 'string' ? v : pyJson(v, false)}\n`)
      .join('');
    this.files.set(
      PROGRESS,
      `# Run ${this.base.run}\n\nRunbook \`${this.base.runbook}\`. State in \`state.json\`. Inputs:\n\n${values}\n## Log\n\n`,
    );
    return this.run(() => {});
  }

  private replyCommand(record: StepRecord, raw: Reply): string {
    return this.run(() => {
      const { status, ...reply } = raw;
      record.reply = reply;
      this.close(record, String(status) as Rec['status']);
      if (status === 'done') {
        record.files = Object.fromEntries(Object.entries(record.writes).filter(([, p]) => this.files.has(basename(p))));
      }
      const missing = Object.keys(record.writes).filter((name) => !(name in record.files));
      this.log(this.replyLine(record) + (status === 'done' && missing.length ? ` (did not write ${missing.join(', ')})` : ''));
    });
  }

  private answerCommand(record: HumanRecord, raw: string, given: string | undefined): string {
    return this.run(() => {
      const step = this.base.steps[record.step] as BaseHumanStep;
      const data = JSON.parse(raw) as Reply;
      const picked = String(data.choice);
      const fields: Reply = {};
      for (const [name, fallback] of Object.entries(step.defaults)) fields[name] = name in data ? data[name] : fallback;
      const words = given ?? picked;
      const choice = step.choices.find((c) => c.toLowerCase() === picked.trim().toLowerCase())!;
      record.reply = { choice, ...fields };
      record.answer = words;
      record.files = { ...record.writes };
      this.close(record, 'done');
      for (const path of Object.values(record.files)) this.files.set(basename(path), words.replace(/\n+$/, '') + '\n');
      this.log(`${label(record)}: answered: ${choice}` + (Object.keys(fields).length ? ` ${pyJson(fields, false)}` : ''));
      if (words !== choice) this.log(`${label(record)}: said: ${words}`);
    });
  }

  private interrupted(record: StepRecord): void {
    this.close(record, 'interrupted');
    this.log(`${label(record)}: interrupted`);
  }

  private close(record: Rec, status: Rec['status']): void {
    if (OPEN.includes(record.status) && !OPEN.includes(status)) record.ended_at = iso(this.clock);
    record.status = status;
  }

  private replyLine(record: Rec): string {
    return `${label(record)}: ${pyJson({ status: record.status, ...(record.reply ?? {}) }, false)}`;
  }

  /** A command: its handler, then the engine's advance; returns its stdout and sets the outcome. */
  private run(handler: () => void): string {
    handler();
    const opened: { record: Rec; question: string }[] = [];
    let plan: Plan;
    for (;;) {
      plan = this.replay();
      if (plan.kind !== 'propose') break;
      opened.push(this.open(plan));
    }
    const lines: string[] = [];
    if (plan.kind === 'end') {
      if (this.status !== plan.status) this.log(`end: ${plan.status} (${plan.why})`);
      this.status = plan.status;
      const report = plan.report ? format(this.text.report!, { report: plan.report }) : '';
      lines.push(format(this.text.ended!, { status: plan.status, why: plan.why, run: this.base.runDir, report }));
      const table = this.finalTable();
      lines.push('', this.text.final_table!, '', ...table);
      this.outcome = { kind: 'end', status: plan.status, table: table.join('\n') };
    } else {
      const blocks: string[][] = [];
      const isNew = opened.some((o) => o.record === plan.record);
      blocks.push(plan.record.kind === 'human' && !isNew ? [this.waitingLine(plan.record)] : []);
      for (const { record, question } of opened) {
        blocks.push(record.kind === 'human' ? this.askLines(record, question) : this.launchLines(record));
      }
      blocks.push(plan.record.kind === 'step' && !isNew ? [format(this.text.still_running!, { labels: `\`${label(plan.record)}\`` })] : []);
      for (const block of blocks.filter((b) => b.length)) lines.push(...(lines.length ? [''] : []), ...block);
      this.status = plan.record.kind === 'human' ? 'waiting_for_human' : 'running';
      const top = opened[opened.length - 1];
      this.outcome = !top
        ? { kind: 'open' }
        : top.record.kind === 'human'
          ? { kind: 'ask', record: top.record, question: top.question }
          : { kind: 'launch', record: top.record };
    }
    return lines.join('\n') + '\n';
  }

  /** Runs the flow from the top against the recorded calls, up to the first call that is not done. */
  private replay(): Plan {
    const latest = new Map(this.calls.map((c) => [c.id, c]));
    const frame: Frame = { files: {}, counts: {}, last: null };
    const generator = flow(this.base.inputs, this.base.ends);
    let sent: Reply = {};
    for (;;) {
      const step = generator.next(sent);
      if (step.done) {
        const [status, report] = step.value;
        const why = frame.last ? `after \`${frame.last}\`` : 'before any call';
        return { kind: 'end', status, why, report: this.substitute(report, frame) };
      }
      const name = step.value;
      const n = (frame.counts[name] = (frame.counts[name] ?? 0) + 1);
      const address = `main/${name}` + (n > 1 ? `#${n}` : '');
      frame.last = address;
      const record = latest.get(address);
      if (!record) return { kind: 'propose', address, attempt: 1, step: name, frame };
      if (OPEN.includes(record.status)) return { kind: 'open', record };
      if (record.status === 'interrupted') return { kind: 'propose', address, attempt: record.attempt + 1, step: name, frame };
      if (record.status !== 'done') throw new Error(`${label(record)} is ${record.status}, which the demo never records`);
      Object.assign(frame.files, record.files);
      sent = clone(record.reply ?? {});
    }
  }

  /** <run>/<name> becomes the file of that name the frame resolves, any other <run> the run directory. */
  private substitute(text: string, frame: Frame): string {
    for (const name of Object.keys(frame.files).sort((a, b) => b.length - a.length)) {
      text = text.split(`<run>/${name}`).join(frame.files[name]!);
    }
    return text.split('<run>').join(this.base.runDir);
  }

  /** Commits a proposed call as the next record of state.json, with its files numbered by its place. */
  private open(plan: Extract<Plan, { kind: 'propose' }>): { record: Rec; question: string } {
    const position = String(this.calls.length).padStart(2, '0');
    const declared = this.base.steps[plan.step]!;
    const writes = Object.fromEntries(declared.writes.map((name) => [name, `${this.base.runDir}/${position}-${name}`]));
    const now = iso(this.clock);
    if (declared.kind === 'human') {
      const record: HumanRecord = {
        id: plan.address,
        attempt: plan.attempt,
        kind: 'human',
        step: plan.step,
        status: 'waiting',
        executor: null,
        reply: null,
        note: null,
        answer: null,
        inputs: {},
        files_in: {},
        files: {},
        schema: null,
        writes,
        started_at: now,
        ended_at: null,
      };
      this.calls.push(record);
      const question = this.substitute(declared.question, plan.frame);
      this.log(`${label(record)}: asked: ${question}`);
      return { record, question };
    }
    const filesIn: Record<string, string | null> = {};
    for (const read of declared.reads) {
      filesIn[read.name] = read.output ? (plan.frame.files[read.name] ?? null) : `${this.base.runDir}/${read.name}`;
    }
    const record: StepRecord = {
      id: plan.address,
      attempt: plan.attempt,
      kind: 'step',
      step: plan.step,
      status: 'running',
      executor: declared.executor,
      reply: null,
      note: null,
      answer: null,
      inputs: {},
      files_in: filesIn,
      files: {},
      schema: clone(declared.schema),
      writes,
      started_at: now,
      ended_at: null,
      invalid_replies: [],
    };
    this.calls.push(record);
    this.log(`${label(record)}: launched`);
    return { record, question: '' };
  }

  private stateText(): string {
    const state = { format: 2, runbook: this.base.runbook, status: this.status, inputs: this.base.inputs, calls: this.calls };
    return JSON.stringify(state, null, 2);
  }

  // ---------- what the engine prints ----------

  private commandLine(args: string[], placeholder: string): string {
    return [this.base.command, quote(this.base.runDir), ...args.map(quote)].join(' ') + (placeholder ? ' ' + placeholder : '');
  }

  private launchLines(record: StepRecord): string[] {
    const t = this.text;
    const step = this.base.steps[record.step] as BaseStep;
    const inputs = this.base.inputs;
    const lineValue = (v: unknown) => (typeof v === 'string' && !/[\n\r]/.test(v) ? v : pyJson(v, false));
    const message = [
      format(t.message_read!, { common: `${this.base.skill}/prompts/common.md`, prompt: `${this.base.skill}/${step.prompt}` }),
      format(t.message_repo!, { repo: String(inputs.repo ?? t.missing_repo) }),
      format(t.message_run!, { run: this.base.runDir }),
      ...step.inputs.map((key) => format(t.message_input!, { key, value: lineValue(key in inputs ? inputs[key] : t.missing_input) })),
      ...Object.entries(record.writes).map(([name, path]) => format(t.message_write!, { name, path })),
      ...Object.entries(record.files_in).map(([name, path]) => format(t.message_file!, { name, path: path || t.absent! })),
      format(t.message_schema!, { path: `${this.base.runDir}/schemas/${String(this.calls.indexOf(record)).padStart(2, '0')}-${record.step}.json` }),
      ...(record.attempt > 1 ? [t.message_partial!] : []),
    ];
    const headline = format(t.launch!, { label: label(record), executor: record.executor!, spec: this.base.executors[record.executor!] ?? t.missing_executor! });
    return [
      headline,
      t.message_open!,
      ...message,
      t.message_close!,
      format(t.when_finishes!, { command: this.commandLine(['reply', label(record)], t.reply_arg!) }),
    ];
  }

  private answerCommandLine(record: HumanRecord): string {
    const t = this.text;
    const step = this.base.steps[record.step] as BaseHumanStep;
    let arg = step.choices.length ? t.answer_arg! : t.answer_free_arg!;
    const fields = Object.keys(step.defaults);
    if (fields.length) {
      const keys = [...(step.choices.length ? [t.answer_json_choice!] : []), ...fields.map((name) => format(t.answer_json_field!, { name }))];
      arg = format(t.answer_json_arg!, { keys: keys.join(', ') });
    }
    return this.commandLine(['answer', label(record)], arg);
  }

  private askLines(record: HumanRecord, question: string): string[] {
    const t = this.text;
    const step = this.base.steps[record.step] as BaseHumanStep;
    return [
      format(t.ask!, { label: label(record), question }),
      step.choices.length ? format(t.ask_choices!, { choices: step.choices.join(' | ') }) : t.ask_free!,
      ...(step.fields ? [format(t.ask_fields!, { fields: step.fields })] : []),
      format(t.ask_then!, { command: this.answerCommandLine(record) }),
    ];
  }

  private waitingLine(record: HumanRecord): string {
    const t = this.text;
    const step = this.base.steps[record.step] as BaseHumanStep;
    let choices = step.choices.length ? format(t.choices!, { choices: step.choices.join(' | ') }) : t.free_text!;
    if (step.fields) choices += format(t.fields!, { fields: step.fields });
    return format(t.waiting_for_human!, { label: label(record), choices, command: this.answerCommandLine(record) });
  }

  /** `status --tail N`. */
  private statusText(tail: number): string {
    const rows = layout(this.calls);
    let texts = aligned(rows.map((r) => [r.mark, r.label, r.executor ?? '', duration(r, this.clock), r.note]));
    const out = [`${this.base.run} · ${this.base.runbook} · ${this.status}`];
    if (tail > 0 && tail < rows.length) {
      const above = rows.length - tail;
      out.push(`… ${above} ${above === 1 ? 'row' : 'rows'} above`);
      texts = texts.slice(above);
    }
    return [...out, ...texts].join('\n');
  }

  /** The table `end` prints: a row per call, with links to its files in the run directory. */
  private finalTable(): string[] {
    const names = new Set([...this.files.keys(), STATE]);
    const lines = ['| | step | executor | time | result | files |', '|---|---|---|---|---|---|'];
    for (const row of layout(this.calls)) {
      const latest = this.calls.filter((c) => c.id === row.id).pop()!;
      const links = callFiles(latest, names)
        .map((name) => `[${name}](${this.base.runDir}/${name})`)
        .join(', ');
      const cells = [row.mark, row.label, row.executor ?? '', duration(row, this.clock), row.note, links];
      lines.push('|' + cells.map((c) => (c ? ` ${c.replace(/\r\n|[\r\n]/g, ' ').replace(/\|/g, '\\|')} ` : ' ')).join('|') + '|');
    }
    return lines;
  }
}
