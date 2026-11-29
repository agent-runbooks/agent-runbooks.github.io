// Types of public/demo/base.json and public/runs/*.json, written by demo/build.py, and of the events of src/demo/engine.ts.

/** A state.json timestamp: UTC, to the second, `2026-10-31T20:17:03Z`. */
export type Time = string;

/** What the demo's simulator replays: the recorded run, and the engine's wording it prints the run with. */
export interface DemoBase {
  /** Run id, the name of its run directory. */
  run: string;
  /** The run directory as the engine prints it, scrubbed. */
  runDir: string;
  /** How the engine names itself in the commands it prints: `python3 ~/.claude/skills/runbook-review-loop/flow.py`. */
  command: string;
  /** The skill's directory, which prompt paths are relative to. */
  skill: string;
  runbook: string;
  /** The human's request that starts the run. */
  request: string;
  /** Run clock at `start`. */
  start: Time;
  /** The inputs `start` is given and records, in this order. */
  inputs: Record<string, unknown>;
  /** Executor name to its description. */
  executors: Record<string, string>;
  /** The declarations of flow.py by step name. */
  steps: Record<string, BaseStep | BaseHumanStep>;
  /** End status to the report flow.py ends the run with, `<run>` still in it. */
  ends: Record<string, string>;
  /** brief.md as the orchestrator writes it after `start`. */
  brief: string;
  /** The recorded calls by address: `main/review#2`. */
  calls: Record<string, RecordedCall>;
  /** The engine's TEXT table: Python format strings by key. */
  text: Record<string, string>;
}

export interface BaseStep {
  kind: 'step';
  executor: string;
  /** Relative to `DemoBase.skill`. */
  prompt: string;
  /** Run inputs the launch message passes. */
  inputs: string[];
  /** Files it reads, `working tree` left out. `output`: written by a step, so resolved to the latest such file. */
  reads: { name: string; output: boolean }[];
  writes: string[];
  /** The reply schema the engine records. */
  schema: Record<string, unknown>;
}

export interface BaseHumanStep {
  kind: 'human';
  /** As declared, `<run>` still in it. */
  question: string;
  choices: string[];
  /** The reply fields as the engine describes them to the orchestrator. */
  fields: string;
  /** Reply field to the value an answer that leaves it out gets. */
  defaults: Record<string, unknown>;
  writes: string[];
}

/** A piece of a recorded text: literal, or a file name of the run that the engine numbers anew in each replay. */
export type Segment = string | { call: string; name: string; text: string };

export interface RecordedCall {
  /** Recorded duration: of the step, or of the wait for the answer. */
  seconds: number;
  /** File name in flow.py to its recorded text. */
  files: Record<string, Segment[]>;
  /** A step's reply as the orchestrator passed it, status included, or a human step's recorded choice and fields. */
  reply: Record<string, unknown>;
  /** A human step's recorded words. */
  words?: string;
}

/** A finished run for a plain iframe: `viewer/index.html?src=<url of this JSON>`. */
export interface FinishedRun {
  state: ViewerState;
  /** File name to text. */
  files: Record<string, string>;
}

/** What the shim takes in `window.__demo.set`, and what `DemoRun.viewer()` returns. */
export type ShimData = FinishedRun;

// ---------- events ----------

interface EventBase {
  /** Run clock, also the `now` of the viewer state after the event. */
  at: Time;
}

/** The human's request. No run directory exists before `start`, so the viewer shows the state `start` left. */
export interface RequestEvent extends EventBase {
  type: 'request';
  text: string;
}

/** A flow.py command the orchestrator ran. */
export interface CommandEvent extends EventBase {
  type: 'command';
  /** As typed, scrubbed. */
  command: string;
  /** Its stdout, verbatim apart from the scrubbed paths. */
  output: string;
}

export interface LaunchEvent extends EventBase {
  type: 'launch';
  /** The attempt's address as commands take it: `main/review#2`, `main/fix@2`. */
  call: string;
  /** As the viewer shows it: `review#2`, `fix@2`. */
  label: string;
  executor: string;
  /** Recorded duration of the step: how long the attempt runs unless the session is killed. */
  seconds: number;
}

export interface FinishEvent extends EventBase {
  type: 'finish';
  call: string;
  label: string;
  /** Recorded duration of the step. */
  seconds: number;
  /** The JSON reply the orchestrator passed to `reply`. */
  reply: Record<string, unknown>;
}

/** The engine asks the human, again after a session killed while it waited. The player stops here. */
export interface QuestionEvent extends EventBase {
  type: 'question';
  call: string;
  text: string;
  choices: string[];
}

export interface AnswerEvent extends EventBase {
  type: 'answer';
  call: string;
  /** `more rounds` or `stop`. */
  choice: string;
  /** The human's words: the recorded ones for the recorded choice, empty for the other. */
  words: string;
}

export interface EndEvent extends EventBase {
  type: 'end';
  status: RunStatus;
  /** The markdown table the engine printed with `end`. */
  table: string;
}

/** The orchestrator's session dies while the step launched last runs or while the question waits. */
export interface KillEvent extends EventBase {
  type: 'kill';
}

/** A new session opens on the run. */
export interface ResumeEvent extends EventBase {
  type: 'resume';
}

export type DemoEvent =
  | RequestEvent
  | CommandEvent
  | LaunchEvent
  | FinishEvent
  | QuestionEvent
  | AnswerEvent
  | EndEvent
  | KillEvent
  | ResumeEvent;

// ---------- the viewer's /api/state ----------

export type RunStatus = 'running' | 'waiting_for_human' | 'ready' | 'needs_attention' | 'failed' | (string & {});
export type CallStatus = 'running' | 'waiting' | 'done' | 'failed' | 'blocked' | 'cancelled' | 'interrupted';
/** A row's status: a call's, or `not_started` for a foreach item not reached. */
export type RowStatus = CallStatus | 'not_started';

/** What view.py's /api/state returns. */
export interface ViewerState {
  /** The run directory's name. */
  name: string;
  /** The clock open durations count against. */
  now: Time;
  state: RunState;
  /** Regular files in the run directory, state.json included. */
  files: FileEntry[];
  /** The lines of the step list, in the order things were opened. */
  rows: Row[];
  /** One entry per attempt of a step, human step or code step, in state.json order. */
  calls: CallEntry[];
  /** Files no attempt was told to write: brief.md, progress.md, foreach indexes. */
  run_files: string[];
}

export interface FileEntry {
  name: string;
  /** Bytes. */
  size: number;
  /** Seconds since the epoch; the page re-fetches a file when size or mtime changes. */
  mtime: number;
}

/** state.json, format 2. */
export interface RunState {
  format: 2;
  runbook: string;
  status: RunStatus;
  inputs: Record<string, unknown>;
  calls: CallRecord[];
}

interface RecordBase {
  /** The call's address: `main/review#2`, `main/reviews/a`, `main/modules[core]/port`. */
  id: string;
  attempt: number;
  step: string;
  status: CallStatus;
  started_at: Time | null;
  ended_at: Time | null;
}

/** The launch contract a step or human step was given. */
interface LaunchFields {
  executor: string | null;
  reply: Record<string, unknown> | null;
  note: string | null;
  /** A human step's verbatim words. */
  answer: string | null;
  inputs: Record<string, unknown>;
  /** Name to the path the executor was told to read, null when no earlier step wrote it. */
  files_in: Record<string, string | null>;
  /** Name to path of what the call wrote. */
  files: Record<string, string>;
  /** JSON schema of the reply. */
  schema: Record<string, unknown> | null;
  /** Name to the path the executor was told to write. */
  writes: Record<string, string>;
}

export interface StepRecord extends RecordBase, LaunchFields {
  kind: 'step';
  /** Replies that did not pass the check. */
  invalid_replies: { reply: string; problem: string }[];
  /** Engine 2.4: the call whose executor session this one continues or forks, and the session it got. */
  continue_session?: string;
  fork_session?: string;
  session?: string;
  new_session?: boolean;
}

export interface HumanRecord extends RecordBase, LaunchFields {
  kind: 'human';
}

export interface CodeRecord extends RecordBase {
  kind: 'code';
  reply: Record<string, unknown> | null;
  note: string | null;
  inputs: Record<string, unknown>;
  files_in: Record<string, string | null>;
  files: Record<string, string>;
  schema: Record<string, unknown> | null;
  writes: Record<string, string>;
  pid: number | null;
  /** Path of the code step's log. */
  log: string | null;
}

export interface ParallelRecord extends RecordBase {
  kind: 'parallel';
  /** Branch key to how it ended, once the parallel has ended. */
  branches: Record<string, string> | null;
}

export interface ForeachRecord extends RecordBase {
  kind: 'foreach';
  /** The file the items were read from. */
  over: string | null;
  items: ({ key: string } & Record<string, unknown>)[] | null;
  /** Path of the index file. */
  index: string | null;
  problem: string | null;
}

export interface ItemRecord extends RecordBase {
  kind: 'item';
  fields: Record<string, unknown> | null;
  /** The body's return value. */
  reply: unknown;
  reason: string | null;
  files: Record<string, string> | null;
}

export type CallRecord = StepRecord | HumanRecord | CodeRecord | ParallelRecord | ForeachRecord | ItemRecord;

interface RowPlace {
  /** An address. */
  id: string;
  depth: number;
  /** The groups around the row, outermost first. */
  within: string[];
}

/** A row of the list: a call of main, or a branch or item standing for every attempt in it. */
export interface CallRow extends RowPlace {
  type: 'call' | 'branch' | 'item';
  /** The group it belongs to, null for a call of main. */
  group: string | null;
  label: string;
  /** In a branch or item, the launch or group the row shows, relative to it. */
  step: string;
  status: RowStatus;
  mark: string;
  executor: string | null;
  started_at: Time | null;
  ended_at: Time | null;
  open: boolean;
  note: string;
  /** Labels of every launch in the row, in the order opened. */
  attempts: string[];
}

/** A group's header line. */
export interface GroupRow extends RowPlace {
  type: 'parallel' | 'foreach';
  /** `parallel reviews: 2 done`. */
  header: string;
  /** The header after the name, or the group's problem. */
  counts: string;
}

export type Row = CallRow | GroupRow;

/** One attempt, with what the detail column shows for it. */
export interface CallEntry {
  /** `main/fix@2`. */
  label: string;
  /** `fix@2`. */
  name: string;
  status: CallStatus;
  mark: string;
  /** `code` for a code step. */
  executor: string | null;
  /** How the attempt reached its executor when the flow asked for an earlier call's session, else null. */
  session: string | null;
  started_at: Time | null;
  ended_at: Time | null;
  note: string;
  /** Names of the files it wrote that are in the run directory. */
  files: string[];
  /** Its progress.md lines, `- ` included. */
  log: string[];
}
