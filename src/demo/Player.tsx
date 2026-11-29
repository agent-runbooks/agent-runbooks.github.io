import { useCallback, useEffect, useRef, useState } from 'react';
import { DemoRun } from './engine';
import type { DemoBase, DemoEvent, ViewerState } from './types';
import './player.css';

type Pane = 'session' | 'run';
type Launch = Extract<DemoEvent, { type: 'launch' }>;

interface ViewerWindow extends Window {
  __demo?: { set(data: { state: ViewerState; files: Record<string, string> }): void };
}

/** A recorded step of a minute or two replays in a few seconds. The timer on screen still counts the recorded time. */
function replayMs(seconds: number): number {
  return Math.min(5200, Math.max(2600, seconds * 55));
}

/** Pause after an event before the next one, for events that need no waiting of their own. */
const GAP_MS: Partial<Record<DemoEvent['type'] | 'start', number>> = {
  start: 500,
  request: 900,
  command: 450,
  finish: 900,
  answer: 900,
  kill: 1600,
  resume: 900,
};

/** The command as the docs write it, without the interpreter and the two long paths. The full text is one click away. */
function shortCommand(command: string): string {
  return command.replace(/^python3 \S+\/flow\.py \S+/, 'flow.py <run>');
}

/** Backticked spans of engine text as code. */
function inlineCode(text: string) {
  return text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Cells of the markdown table the engine prints when a run ends, links reduced to their text. */
function parseTable(markdown: string): string[][] {
  return markdown
    .split('\n')
    .filter((line) => line.trim().startsWith('|') && !/^\s*\|[\s:|-]+\|\s*$/.test(line))
    .map((line) =>
      line
        .trim()
        // The engine writes a pipe inside a cell as `\|`.
        .replace(/\\\|/g, '\0')
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim().replace(/\0/g, '|').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/`/g, '')),
    );
}

function replyNote(reply: unknown): string {
  if (!reply || typeof reply !== 'object') return '';
  return Object.entries(reply as Record<string, unknown>)
    .filter(([key]) => key !== 'status')
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(', ');
}

interface Props {
  src: string;
  viewer: string;
}

export default function Player({ src, viewer }: Props) {
  const [base, setBase] = useState<DemoBase | null>(null);
  const [failed, setFailed] = useState(false);
  const [events, setEvents] = useState<DemoEvent[]>([]);
  const [started, setStarted] = useState(false);
  /** The page clock at the start of the wait under way, moved forward by the pauses in it. */
  const [stepStart, setStepStart] = useState(0);
  /** The page clock at which the replay was paused, null while it plays. */
  const [pausedAt, setPausedAt] = useState<number | null>(0);
  const playing = pausedAt === null;
  const [tick, setTick] = useState(0);
  const [pane, setPane] = useState<Pane>('session');
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [viewerReady, setViewerReady] = useState(false);

  const run = useRef<DemoRun | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const lastTop = useRef(0);
  const replays = useRef(0);

  // The iframe is in the server-rendered page and may finish loading before this component hydrates,
  // so its load event cannot be relied on.
  useEffect(() => {
    const timer = setInterval(() => {
      if ((frame.current?.contentWindow as ViewerWindow | null | undefined)?.__demo) {
        setViewerReady(true);
        clearInterval(timer);
      }
    }, 100);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    fetch(src)
      .then((r) => (r.ok ? (r.json() as Promise<DemoBase>) : Promise.reject(new Error(String(r.status)))))
      .then((data) => {
        run.current = new DemoRun(data);
        setBase(data);
      })
      .catch(() => setFailed(true));
  }, [src]);

  const last = events[events.length - 1];
  const running: Launch | undefined = last?.type === 'launch' ? last : undefined;
  const waiting = last?.type === 'question';
  const ended = last?.type === 'end';
  const canKill = !!running || waiting;

  /** Recorded seconds the running step has spent so far, at the replay's pace. A pause holds it. */
  const elapsed = useCallback(() => {
    if (!running) return 0;
    const spent = (pausedAt ?? performance.now()) - stepStart;
    return Math.min(1, Math.max(0, spent / replayMs(running.seconds))) * running.seconds;
  }, [running, stepStart, pausedAt]);

  const advance = useCallback(() => {
    const event = run.current?.next();
    if (!event) return;
    // A launch and a question both start a wait the visitor can cut short by killing the session. The start of the
    // wait goes into the same update as the event: a render of the event with the start of an earlier wait would
    // end the step at once.
    if (event.type === 'launch' || event.type === 'question') {
      const now = performance.now();
      setStepStart(now);
      setPausedAt((at) => (at === null ? null : now));
    }
    setEvents((list) => [...list, event]);
  }, []);

  // Start once the window is on screen, unless the visitor asked for less motion.
  useEffect(() => {
    if (!base || started || !root.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setStarted(true);
          setPausedAt(null);
        }
      },
      { threshold: 0.45 },
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [base, started]);

  // Reveal the next event. A question waits for the visitor.
  useEffect(() => {
    if (!base || !playing || waiting || ended) return;
    const delay = running ? replayMs(running.seconds) - (performance.now() - stepStart) : (GAP_MS[last?.type ?? 'start'] ?? 500);
    const timer = setTimeout(advance, Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [base, playing, waiting, ended, running, last, stepStart, advance]);

  useEffect(() => {
    if (!running || !playing) return;
    const timer = setInterval(() => setTick((n) => n + 1), 250);
    return () => clearInterval(timer);
  }, [running, playing]);

  const runExists = events.some((e) => e.type === 'command');

  // Hand the viewer page the state after the last event and have it redraw at once.
  useEffect(() => {
    if (!run.current || !viewerReady || !runExists || !last) return;
    const win = frame.current?.contentWindow as ViewerWindow | null | undefined;
    if (!win?.__demo) return;
    const { state, files } = run.current.viewer();
    const now = running ? new Date(Date.parse(last.at) + elapsed() * 1000).toISOString().replace(/\.\d+Z$/, 'Z') : state.now;
    // The page keeps the HTML of a file by its size and mtime, and a replay with other kills can give the same
    // name, size and second to another text. The fraction of a second sets the replays apart.
    const entries = state.files.map((f) => ({ ...f, mtime: f.mtime + replays.current / 1000 }));
    win.__demo.set({ state: { ...state, now, files: entries }, files });
  }, [viewerReady, runExists, last, running, elapsed, tick]);

  // New lines push the log up smoothly. A visitor who scrolled back to read is left where they are. On a narrow
  // screen the log is not laid out while the other pane shows, so it catches up when its pane comes back.
  useEffect(() => {
    const el = log.current;
    if (!el || !follow.current) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    lastTop.current = el.scrollTop;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, [events, pane]);

  // The log stops following when the visitor scrolls up and follows again near its end. The scroll above only
  // goes down, so it is never taken for the visitor's.
  const onScroll = () => {
    const el = log.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) follow.current = true;
    else if (el.scrollTop < lastTop.current) follow.current = false;
    lastTop.current = el.scrollTop;
  };

  if (failed) {
    return (
      <div className="player player-message">
        The replay did not load. The recorded run is in{' '}
        <a href="https://github.com/agent-runbooks/skills/tree/main/tests/fixtures/20261031-slugify-max-length">
          the skills repository
        </a>
        .
      </div>
    );
  }

  /** Plays on, with the wait under way taken up where the pause held it. */
  const play = () => {
    if (pausedAt === null) return;
    const held = performance.now() - pausedAt;
    setStepStart((start) => start + held);
    setPausedAt(null);
  };

  const restart = () => {
    if (!base) return;
    run.current = new DemoRun(base);
    replays.current += 1;
    follow.current = true;
    setEvents([]);
    setOpen({});
    setStarted(true);
    setPausedAt(null);
  };

  const toggle = () => {
    if (ended) return restart();
    setStarted(true);
    if (playing) setPausedAt(performance.now());
    else play();
  };

  const step = () => {
    if (waiting || ended) return;
    setStarted(true);
    advance();
  };

  const answer = (label: string) => {
    if (!run.current) return;
    const event = run.current.answer(label);
    setEvents((list) => [...list, event]);
    play();
  };

  // The run clock keeps whole seconds. A waiting question is not sped up, so its wait is the real one.
  const kill = () => {
    if (!run.current || !canKill) return;
    const spent = running
      ? Math.min(running.seconds - 1, Math.floor(elapsed()))
      : Math.floor((performance.now() - stepStart) / 1000);
    const event = run.current.kill(Math.max(0, spent));
    setEvents((list) => [...list, event]);
    play();
  };

  let status = 'Press play to replay the run.';
  if (!base) status = 'Loading the recorded run.';
  else if (ended) status = `The run ended: ${last.status.replace('_', ' ')}.`;
  else if (waiting) status = 'The run waits for your answer.';
  else if (started && !playing) status = 'Paused.';
  else if (running) status = `${running.label} is running. Waits are cut, the times are the recorded ones.`;
  else if (last?.type === 'kill') status = 'The session is gone. The run directory is still there.';
  else if (started) status = 'Replaying.';

  const shown = events.length;
  const demo = base;
  const finished = new Map<string, Extract<DemoEvent, { type: 'finish' }>>();
  for (const e of events) if (e.type === 'finish') finished.set(e.call, e);
  const killedAt = events.map((e) => e.type).lastIndexOf('kill');

  return (
    <div className="player" ref={root} data-pane={pane}>
      <div className="player-tabs" role="tablist" aria-label="Demo panes">
        <button type="button" role="tab" aria-selected={pane === 'session'} onClick={() => setPane('session')}>
          Agent session
        </button>
        <button type="button" role="tab" aria-selected={pane === 'run'} onClick={() => setPane('run')}>
          The run's page
        </button>
      </div>

      <div className="player-panes">
        <section className="session" aria-label="Agent session">
          <header>Agent session</header>
          <div className="log" ref={log} aria-live="polite" onScroll={onScroll}>
            {events.map((e, i) => {
              const stale = killedAt >= 0 && i < killedAt;
              const cls = stale ? 'item stale' : 'item';
              switch (e.type) {
                case 'request':
                  return (
                    <p key={i} className={`${cls} human`}>
                      {e.text}
                    </p>
                  );
                case 'command': {
                  const expanded = open[i] ?? false;
                  const output = e.output.replace(/\n+$/, '');
                  return (
                    <div key={i} className={`${cls} command`}>
                      <pre className="cmd">
                        <span aria-hidden="true">$ </span>
                        {expanded ? e.command : shortCommand(e.command)}
                      </pre>
                      {output && <pre className={expanded ? 'out' : 'out clamped'}>{output}</pre>}
                      <button
                        type="button"
                        className="more"
                        aria-expanded={expanded}
                        onClick={() => setOpen((o) => ({ ...o, [i]: !expanded }))}
                      >
                        {expanded ? 'Show less' : 'Show the full command and output'}
                      </button>
                    </div>
                  );
                }
                case 'launch': {
                  const done = finished.get(e.call);
                  const isRunning = !done && i === shown - 1;
                  const lost = !done && !isRunning;
                  return (
                    <p key={i} className={`${cls} agent ${done ? 'done' : lost ? 'lost' : 'running'}`}>
                      <span className="mark" aria-hidden="true">
                        {done ? '✓' : lost ? '×' : '▶'}
                      </span>
                      <span className="name">{e.label}</span>
                      <span className="who">{e.executor}</span>
                      <span className="time">{done ? clock(done.seconds) : lost ? '' : clock(elapsed())}</span>
                      <span className="note">{done ? replyNote(done.reply) : lost ? 'the session died' : 'subagent at work'}</span>
                    </p>
                  );
                }
                case 'finish':
                  return null;
                case 'question': {
                  const answered = i !== shown - 1;
                  return (
                    <div key={i} className={`${cls} question`}>
                      <p>{inlineCode(e.text)}</p>
                      {!answered && (
                        <div className="choices">
                          {e.choices.map((label) => (
                            <button key={label} type="button" onClick={() => answer(label)}>
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }
                case 'answer':
                  return (
                    <p key={i} className={`${cls} human`}>
                      {e.words || e.choice}
                    </p>
                  );
                case 'end': {
                  const rows = parseTable(e.table);
                  return (
                    <div key={i} className={`${cls} report`}>
                      <p className={`verdict ${e.status}`}>end: {e.status}</p>
                      {rows.length > 1 && (
                        <table>
                          <thead>
                            <tr>
                              {rows[0]!.map((cell, c) => (
                                <th key={c}>{cell}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {rows.slice(1).map((row, r) => (
                              <tr key={r}>
                                {row.map((cell, c) => (
                                  <td key={c}>{cell}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  );
                }
                case 'kill':
                  return (
                    <p key={i} className="item divider killed">
                      Session killed
                    </p>
                  );
                case 'resume':
                  return (
                    <p key={i} className="item divider">
                      A new session, same run directory
                    </p>
                  );
              }
            })}
            {shown === 0 && demo && !playing && (
              <button type="button" className="start" onClick={toggle}>
                Play the run
              </button>
            )}
          </div>
        </section>

        <section className="run" aria-label="runbook-viewer, the page of the run">
          <header>runbook-viewer</header>
          <div className="run-body">
            <iframe ref={frame} src={viewer} title="runbook-viewer showing the replayed run" />
            {!runExists && <p className="no-run">The page of the run opens once the run directory exists.</p>}
          </div>
        </section>
      </div>

      <footer className="controls">
        <button type="button" onClick={toggle} disabled={!demo || waiting}>
          {ended ? 'Replay' : playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" onClick={step} disabled={!demo || waiting || ended}>
          Next event
        </button>
        <p className="status" role="status">
          {status}
        </p>
        <button
          type="button"
          className="kill"
          onClick={kill}
          disabled={!canKill}
          title={canKill ? undefined : 'Available while a subagent is at work or a question waits'}
        >
          Kill the session
        </button>
      </footer>
    </div>
  );
}
