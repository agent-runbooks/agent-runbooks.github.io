#!/usr/bin/env python3
"""Builds the data of the site's demo and gallery runs from the pinned engine and viewer.

    python3 demo/build.py [--skills DIR] [--gallery DIR]
    python3 demo/build.py --import-run DIR

The first form writes public/demo/base.json, the recorded run 20261031-slugify-max-length and the engine's wording
that src/demo/engine.ts replays it from, public/runs/*.json and public/viewer/. It also replays the recording through
the commands of gallery's runbook-review-loop/flow.py once per action script and writes what the real engine and
viewer gave into demo/reference/, for scripts/check-demo-engine.ts to compare the simulator against. The second form
copies a local run into demo/runs/, with its paths scrubbed, for the first form to pick up. See demo/README.md.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import random
import re
import runpy
import shlex
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Optional, Tuple

SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO = os.path.join(SITE, 'demo')
PUBLIC = os.path.join(SITE, 'public')
REFERENCE = os.path.join(DEMO, 'reference')
# A fixed name, so the paths the engine prints, and so the scrubbed output, are the same on every build.
BUILD = '/tmp/agent-runbooks-site-build'
REPO = os.path.join(BUILD, 'slugger')
RUN_ID = '20261031-slugify-max-length'
RUN_DIR = os.path.join(REPO, '.agent-runbooks', 'runs', RUN_ID)
SKILL = 'skills/runbook-review-loop'
VIEWER = 'skills/runbook-viewer'
FIXTURE = 'tests/fixtures/' + RUN_ID

PUBLIC_REPO = '/src/slugger'
PUBLIC_SKILL = '~/.claude/skills/runbook-review-loop'
# Where the recording was made: make.py's directory, kept by the real run too.
RECORDED_REPO = '/tmp/rb-demo'
TIME_FORMAT = '%Y-%m-%dT%H:%M:%SZ'
RANDOM_SEED = 20261031
RANDOM_SCRIPTS = 20

FORBIDDEN = ('/Users/', '/home/', '/private/', '/tmp/', '/opt/', '/var/', 'nodge')
# Example paths in the texts of 20261107-link-path-encoding, from the public issue and tests it worked on.
EXAMPLES = ('/tmp/checkout', '/home/u/a:b/repo', '/home/u/a%3Ab/repo', '/Users/max/')
# The two places 20261107-link-path-encoding lived: the clone of skills, and the worktree of the session that ran it.
IMPORT_SCRUB = [
    (re.compile(r'/private/tmp/claude-\d+/[^/\s"`]+/[0-9a-f-]+/scratchpad/wt-\d+'), '/src/skills'),
    (re.compile(r'/(?:Users|home)/[^/\s"`]+/(?:[^/\s"`]+/)*agent-runbooks/skills(?![\w.-])'), '/src/skills'),
]

LAUNCH = re.compile(r'^launch step `([^`]+)` as a new subagent, executor `([^`]+)`: ', re.M)
ASK = re.compile(r'^ask the human \(`([^`]+)`\): (.*)$\n^  choices: (.*)\. Map the answer', re.M)
END = re.compile(r'^end: (\S+) \(', re.M)
TABLE = 'Then show the human this table as it is, as markdown and not in a code block:'
NAME = re.compile(r'(?<![\w-])\d{2}-[\w.-]+?\.(?:md|json)(?![\w])')
FLOW_END = re.compile(r"\bend\('([\w-]+)', '([^'\\]*)'\)")
# Finder's metadata of a folder: not text, and no part of a run.
FINDER = '.DS_Store'

# What to do at a launch, given its label and seconds, or at the question, given 'question' and None: None lets
# the attempt finish, ('kill', s) kills the session s seconds in, ('answer', choice) answers the question.
Decision = Optional[Tuple[str, Any]]
Decide = Callable[[str, Optional[int]], Decision]


def fail(message: str) -> None:
    raise SystemExit(f'build.py: {message}')


def parse_time(value: str) -> datetime:
    return datetime.strptime(value, TIME_FORMAT).replace(tzinfo=timezone.utc)


def iso(t: datetime) -> str:
    return t.strftime(TIME_FORMAT)


def git(clone: str, *args: str) -> str:
    return subprocess.run(['git', '-C', clone, *args], check=True, capture_output=True, text=True).stdout


def materialize(clone: str, sha: str, dest: str) -> None:
    """The pinned commit of a clone, extracted to dest with git archive. The clone's working tree is not read."""
    if subprocess.run(['git', '-C', clone, 'cat-file', '-e', sha + '^{commit}'], capture_output=True).returncode:
        fail(f'{clone}: no commit {sha}, fetch it first')
    if not git(clone, 'branch', '-r', '--contains', sha).strip():
        fail(f'{clone}: {sha} is on no remote branch, pin a commit that is pushed')
    os.makedirs(dest)
    archive = subprocess.Popen(['git', '-C', clone, 'archive', sha], stdout=subprocess.PIPE)
    subprocess.run(['tar', '-x', '-C', dest], stdin=archive.stdout, check=True)
    assert archive.stdout is not None
    archive.stdout.close()
    if archive.wait():
        fail(f'{clone}: git archive {sha} failed')


def read(path: str) -> str:
    with open(path, encoding='utf-8') as f:
        return f.read()


def write(path: str, text: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='') as f:
        f.write(text)


def replacer(pairs: list[tuple[str, str]]) -> Callable[[str], str]:
    """A function replacing each literal of pairs, longest first, in one pass."""
    table = dict(pairs)
    pattern = re.compile('|'.join(re.escape(k) for k in sorted(table, key=len, reverse=True)))
    return lambda text: pattern.sub(lambda m: table[m.group(0)], text)


def deep(value: Any, fn: Callable[[str], str]) -> Any:
    """value with fn applied to every string in it, keys included."""
    if isinstance(value, str):
        return fn(value)
    if isinstance(value, list):
        return [deep(v, fn) for v in value]
    if isinstance(value, dict):
        return {fn(k): deep(v, fn) for k, v in value.items()}
    return value


def digest(text: str) -> str:
    return hashlib.sha256(text.encode('utf-8')).hexdigest()[:16]


def dump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n'


def load_module(name: str, path: str) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    # dataclasses looks the defining module up in sys.modules while the module body runs (Python before 3.14).
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def short(label: str) -> str:
    return label[len('main/') :] if label.startswith('main/') else label


# ---------- the recording ----------


class Recording:
    """The recorded run: inputs, and for each call its duration, reply, answer and the texts it wrote."""

    def __init__(self, fixture: str) -> None:
        self.dir = fixture
        self.state = json.loads(read(os.path.join(fixture, 'state.json')))
        self.progress = read(os.path.join(fixture, 'progress.md'))
        self.calls = {c['id']: c for c in self.state['calls']}
        if any(c['attempt'] != 1 for c in self.state['calls']):
            fail('the recording has a call launched twice, and the replay expects one attempt each')
        self.replies: dict[str, dict[str, Any]] = {}
        for line in self.progress.splitlines():
            for label in self.calls:
                prefix = f'- {label}: {{'
                if line.startswith(prefix):
                    self.replies[label] = json.loads(line[len(prefix) - 1 :])
        self.start = parse_time(self.state['calls'][0]['started_at'])

    def seconds(self, call: str) -> int:
        c = self.calls[call]
        return int((parse_time(c['ended_at']) - parse_time(c['started_at'])).total_seconds())

    def names(self, call: str) -> dict[str, str]:
        """The files the call wrote: name in flow.py to the basename in the recording."""
        return {name: os.path.basename(path) for name, path in self.calls[call]['writes'].items()}

    def text(self, basename: str) -> str:
        return read(os.path.join(self.dir, basename))


# ---------- the engine ----------


class Engine:
    """flow.py of the pinned gallery, driven command by command in this process, its clock set by the build."""

    def __init__(self, flow: str, engine: Any, clock: Callable[[], datetime]) -> None:
        argv0 = sys.argv[0]
        sys.argv[0] = flow  # the Runbook takes its directory, and the command it prints, from it
        try:
            self.rb = runpy.run_path(flow)['rb']
        finally:
            sys.argv[0] = argv0
        self.flow = flow

        class Clock(datetime):
            @classmethod
            def now(cls, tz: Any = None) -> Any:
                return clock()

        engine.utc_now = lambda: iso(clock())
        engine.datetime = Clock

    def run(self, *args: str) -> str:
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = self.rb.main([self.flow, RUN_DIR, *args])
        if code != 0:
            fail(f'flow.py {" ".join(args)} exited {code}:\n{out.getvalue()}')
        return out.getvalue()


def take(
    view: Any, run_dir: str, now: datetime, scrub: Callable[[str], str], mtimes: dict[str, tuple[str, int]]
) -> dict[str, Any]:
    """The scrubbed /api/state of run_dir at now, and its files by name. A file's mtime is the run clock at which
    its text last changed, kept in mtimes, so the page's cache of a file is right and the output is stable."""
    state = deep(view.snapshot(run_dir, now), scrub)
    texts: dict[str, str] = {}
    for entry in state['files']:
        text = scrub(read(os.path.join(run_dir, entry['name'])))
        h = digest(text)
        if mtimes.get(entry['name'], ('',))[0] != h:
            mtimes[entry['name']] = (h, int(now.timestamp()))
        entry['size'] = len(text.encode('utf-8'))
        entry['mtime'] = mtimes[entry['name']][1]
        if entry['name'] != 'state.json':
            texts[entry['name']] = text
    return {'state': state, 'files': texts}


# ---------- sessions: the oracle ----------


class Session:
    """One replay of the recording to its end through the real engine, its kills and answer chosen by decide.

    A killed attempt dies the given seconds in, and the new session runs `flow.py <run>`, then for a step
    `flow.py <run> interrupted <call>`, whose new attempt returns the recorded result. A killed question is asked
    again. File names that recorded texts mention are renumbered the way the engine numbered them in this replay.
    """

    def __init__(self, ctx: Context, decide: Decide) -> None:
        self.ctx, self.rec, self.decide = ctx, ctx.recording, decide
        self.clock = self.rec.start
        self.events: list[dict[str, Any]] = []
        self.viewers: list[dict[str, Any]] = []
        self.mtimes: dict[str, tuple[str, int]] = {}
        shutil.rmtree(RUN_DIR, ignore_errors=True)
        os.makedirs(os.path.dirname(RUN_DIR), exist_ok=True)
        self.engine = Engine(ctx.flow, ctx.engine, lambda: self.clock)

    def emit(self, kind: str, **fields: Any) -> None:
        self.events.append({'type': kind, 'at': iso(self.clock), **fields})
        self.viewers.append(take(self.ctx.view, RUN_DIR, self.clock, self.ctx.scrub, self.mtimes))

    def typed(self, *args: str) -> str:
        return ' '.join([self.ctx.command, self.ctx.scrub(RUN_DIR), *(shlex.quote(self.ctx.scrub(a)) for a in args)])

    def command(self, *args: str) -> str:
        out = self.engine.run(*args)
        self.emit('command', command=self.typed(*args), output=self.ctx.scrub(out))
        return out

    def state(self) -> dict[str, Any]:
        return json.loads(read(os.path.join(RUN_DIR, 'state.json')))

    def renamed(self, text: str) -> str:
        """A recorded text with the run's file names it mentions changed to the names this replay gave those files."""
        latest = {c['id']: c for c in self.state()['calls']}
        table = {}
        for call, record in latest.items():
            for name, recorded in self.rec.names(call).items():
                if name in record['writes']:
                    table[recorded] = os.path.basename(record['writes'][name])
        return NAME.sub(lambda m: table.get(m.group(0), m.group(0)), text)

    def kill(self, seconds: int) -> str:
        self.clock += timedelta(seconds=seconds)
        self.emit('kill')
        self.emit('resume')
        return self.command()

    def play(self) -> None:
        given = self.ctx.given
        out = self.engine.run('start', json.dumps(given))
        if list(self.state()['inputs'].items()) != list(given.items()):
            fail('start resolved the inputs to something else than the recorded ones')
        # No run directory, and so no viewer state, before start: the request shows the state start left.
        self.emit('request', text=self.ctx.request)
        self.emit('command', command=self.typed('start', json.dumps(given)), output=self.ctx.scrub(out))
        write(os.path.join(RUN_DIR, 'brief.md'), self.rec.text('brief.md'))
        while True:
            ended = END.search(out)
            launches = LAUNCH.findall(out)
            ask = ASK.search(out)
            if ended:
                table = out.split(TABLE, 1)[1].strip('\n') if TABLE in out else ''
                self.emit('end', status=ended.group(1), table=self.ctx.scrub(table))
                return
            if len(launches) > 1 or (launches and ask):
                fail(f'more than one thing to do at once, which the replay does not drive:\n{out}')
            if launches:
                label, executor = launches[0]
                call = label.partition('@')[0]
                seconds = self.rec.seconds(call)
                self.emit('launch', call=label, label=short(label), executor=executor, seconds=seconds)
                decision = self.decide(short(label), seconds)
                if decision is not None:
                    if decision[0] != 'kill' or not 0 <= decision[1] < seconds:
                        fail(f'at the launch of {label}: {decision}')
                    out = self.kill(decision[1])
                    if f'still running: `{label}`' not in out:
                        fail(f'resume after the kill printed:\n{out}')
                    out = self.command('interrupted', label)
                    continue
                self.clock += timedelta(seconds=seconds)
                record = next(c for c in self.state()['calls'] if c['status'] == 'running')
                for name, recorded in self.rec.names(call).items():
                    if os.path.exists(os.path.join(self.rec.dir, recorded)):
                        write(record['writes'][name], self.renamed(self.rec.text(recorded)))
                reply = self.rec.replies[call]
                self.emit('finish', call=label, label=short(label), seconds=seconds, reply=reply)
                out = self.command('reply', label, json.dumps(reply))
            elif ask:
                label, question, choices = ask.groups()
                question = self.ctx.scrub(question)
                self.command('status', '--tail', '10')
                while True:
                    self.emit('question', call=label, text=question, choices=choices.split(' | '))
                    decision = self.decide('question', None)
                    if decision is None or decision[0] != 'kill':
                        break
                    out = self.kill(decision[1])
                    if f'waiting for the human on `{label}`' not in out:
                        fail(f'resume after the kill printed:\n{out}')
                if decision is None or decision[1] not in choices.split(' | '):
                    fail(f'at the question: {decision}')
                self.clock += timedelta(seconds=self.rec.seconds(label))
                recorded = self.rec.calls[label]
                if decision[1] == recorded['reply']['choice']:
                    choice, words = recorded['reply']['choice'], recorded['answer']
                    if "'" in words:
                        fail('the recorded words hold a single quote: pass them through stdin')
                    self.emit('answer', call=label, choice=choice, words=words)
                    out = self.command('answer', label, json.dumps(recorded['reply']), words)
                else:
                    self.emit('answer', call=label, choice=decision[1], words='')
                    out = self.command('answer', label, json.dumps({'choice': decision[1]}))
            else:
                fail(f'flow.py printed nothing the replay knows how to follow:\n{out}')


def scripted(script: list[str]) -> tuple[Decide, list[str]]:
    """A decide that follows an action script, and the list of the actions it has not used yet."""
    left = list(script)

    def decide(label: str, seconds: int | None) -> Decision:
        words = left[0].split(' ') if left else []
        if label != 'question':
            if words[:2] == ['kill', label]:
                left.pop(0)
                return ('kill', int(words[2]))
            return None
        if not words:
            fail(f'{script}: no action left at the question')
        left.pop(0)
        if words[:2] == ['kill', 'question']:
            return ('kill', int(words[2]))
        if words[0] == 'answer':
            return ('answer', ' '.join(words[1:]))
        fail(f'{script}: {" ".join(words)!r} at the question')
        return None

    return decide, left


def randomized(rng: random.Random, choices: list[str]) -> tuple[Decide, list[str]]:
    """A decide that kills at random points, up to 1 to 8 times, and answers at random, and the script it takes."""
    budget = rng.randint(1, 8)
    script: list[str] = []

    def decide(label: str, seconds: int | None) -> Decision:
        kills = sum(1 for a in script if a.startswith('kill '))
        if kills < budget and rng.random() < 0.5:
            at = rng.randrange(seconds if seconds is not None else 120)
            script.append(f'kill {label} {at}')
            return ('kill', at)
        if label == 'question':
            choice = rng.choice(choices)
            script.append(f'answer {choice}')
            return ('answer', choice)
        return None

    return decide, script


def scripts(rec: Recording) -> list[tuple[str, list[str]]]:
    """The fixed action scripts, by name."""
    steps = ['implement', 'review', 'fix', 'review#2', 'fix#2', 'review#3']
    before = steps[:4]
    seconds = {s: rec.seconds('main/' + s) for s in steps}
    more, stop = 'answer more rounds', 'answer stop'

    def around(kills: list[str], answer: str) -> list[str]:
        """Kills of steps before the question, the answer, then, after «more rounds», kills of the steps after it."""
        pre = [k for k in kills if k.split(' ')[1].split('@')[0] in before]
        post = [k for k in kills if k not in pre] if answer == more else []
        return [*pre, answer, *post]

    out: list[tuple[str, list[str]]] = [('none-more', [more]), ('none-stop', [stop])]
    for s in steps:
        for answer in (more, stop) if s in before else (more,):
            out.append((f'kill-{s}-{answer.split(" ")[1]}', around([f'kill {s} {seconds[s] // 2}'], answer)))
    for s in ('fix', 'review#2', 'fix#2'):
        thrice = [f'kill {s} {seconds[s] // 2}', f'kill {s}@2 3', f'kill {s}@3 {seconds[s] - 1}']
        out.append((f'kill-{s}-thrice', around(thrice, more)))
    out.append(('kill-every-step', around([f'kill {s} {i + 1}' for i, s in enumerate(steps)], more)))
    for answer in (more, stop):
        name = answer.split(' ')[1]
        out.append((f'kill-every-step-at-0-{name}', around([f'kill {s} 0' for s in steps], answer)))
        out.append((f'kill-every-step-at-end-{name}', around([f'kill {s} {seconds[s] - 1}' for s in steps], answer)))
        out.append((f'kill-question-once-{name}', ['kill question 10', answer]))
        out.append((f'kill-question-twice-{name}', ['kill question 0', 'kill question 31', answer]))
    out.append(('kill-after-more', [more, 'kill fix#2 20', 'kill fix#2@2 47', 'kill review#3 0']))
    out.append(('kill-step-question-step', ['kill review 5', 'kill question 5', more, 'kill fix#2 1']))
    return out


def reference(name: str, script: list[str], session: Session) -> dict[str, Any]:
    """A reference trace: the script, the events, and the viewer data after each, file texts by hash."""
    texts: dict[str, str] = {}
    viewers = []
    for viewer in session.viewers:
        files = {}
        for file, text in viewer['files'].items():
            h = digest(text)
            if texts.setdefault(h, text) != text:
                fail(f'hash collision on {file}')
            files[file] = h
        viewers.append({'state': viewer['state'], 'files': files})
    return {'name': name, 'script': script, 'events': session.events, 'viewers': viewers, 'texts': texts}


class Context:
    """What every session shares: the pinned sources, the recording and the scrubbing."""

    def __init__(self, skills: str, gallery: str) -> None:
        skill_dir = os.path.join(gallery, SKILL)
        self.flow = os.path.join(skill_dir, 'flow.py')
        sys.path.insert(0, skill_dir)
        self.engine = load_module('agent_runbooks', os.path.join(skill_dir, 'agent_runbooks.py'))
        sys.modules['agent_runbooks'] = self.engine
        self.view = load_module('runbook_view', os.path.join(skills, VIEWER, 'view.py'))
        self.recording = Recording(os.path.join(skills, FIXTURE))
        self.scrub = replacer([(REPO, PUBLIC_REPO), (skill_dir, PUBLIC_SKILL), (sys.executable, 'python3')])
        self.scrub_recorded = replacer([(RECORDED_REPO, PUBLIC_REPO)])
        self.given = {**self.recording.state['inputs'], 'repo': REPO}
        self.rb = Engine(self.flow, self.engine, lambda: self.recording.start).rb
        self.command = self.scrub(self.rb.cmd)
        readme = read(os.path.join(skill_dir, 'README.md'))
        found = re.search(r'^> (Run runbook-review-loop: .*)$', readme, re.M)
        if not found:
            fail('no example request in the README of runbook-review-loop')
        self.request = found.group(1)


# ---------- base.json: what the simulator replays ----------


def segments(ctx: Context, text: str) -> list[Any]:
    """A recorded text split at the run's file names it mentions: literal text, and {call, name, text} for a name
    the engine numbers anew in each replay, text being the name in the recording."""
    owners = {
        recorded: (call, name) for call in ctx.recording.calls for name, recorded in ctx.recording.names(call).items()
    }
    out: list[Any] = []
    at = 0
    for m in NAME.finditer(text):
        if m.group(0) not in owners:
            continue
        if m.start() > at:
            out.append(text[at : m.start()])
        call, name = owners[m.group(0)]
        out.append({'call': call, 'name': name, 'text': m.group(0)})
        at = m.end()
    if at < len(text):
        out.append(text[at:])
    return out


def base(ctx: Context) -> dict[str, Any]:
    """The recording and the engine's wording, typed as DemoBase in src/demo/types.ts."""
    rec, rb, engine = ctx.recording, ctx.rb, ctx.engine
    steps: dict[str, Any] = {}
    for name, step in rb.steps.items():
        if isinstance(step, engine.HumanStep):
            steps[name] = {
                'kind': 'human',
                'question': step.question,
                'choices': step.choices,
                'fields': engine.Renderer._fields(step) if step.reply else '',
                'defaults': {f: engine._field_schema(d).get('default') for f, d in step.reply.items()},
                'writes': engine._writes(step),
            }
        elif isinstance(step, engine.Step) and not step.side_effects:
            if any(not isinstance(i, str) for i in step.inputs):
                fail(f'step {name} passes an input by value, which the simulator does not')
            steps[name] = {
                'kind': 'step',
                'executor': step.executor.name,
                'prompt': step.prompt,
                'inputs': step.inputs,
                'reads': [{'name': r, 'output': rb.is_output(r)} for r in step.reads if r != engine.WORKING_TREE],
                'writes': engine._writes(step),
                'schema': engine.reply_schema(step.reply),
            }
        else:
            fail(f'step {name} is of a kind the simulator does not replay')
    calls: dict[str, Any] = {}
    for call, record in rec.calls.items():
        files = {}
        for name, recorded in rec.names(call).items():
            if record['kind'] == 'step' and os.path.exists(os.path.join(rec.dir, recorded)):
                text = rec.text(recorded)
                if ctx.scrub(text) != text:
                    fail(f'{recorded} holds a path of the build')
                files[name] = segments(ctx, text)
        entry: dict[str, Any] = {'seconds': rec.seconds(call), 'files': files}
        if record['kind'] == 'human':
            entry['reply'] = record['reply']
            entry['words'] = record['answer']
        else:
            entry['reply'] = rec.replies[call]
        calls[call] = entry
    ends = dict(FLOW_END.findall(read(ctx.flow)))
    if sorted(ends) != ['needs_attention', 'ready']:
        fail(f'flow.py ends with {sorted(ends)}, and the flow engine.ts ports ends ready or needs_attention')
    return {
        'run': RUN_ID,
        'runDir': ctx.scrub(RUN_DIR),
        'command': ctx.command,
        'skill': ctx.scrub(rb.here),
        'runbook': os.path.basename(rb.here),
        'request': ctx.request,
        'start': iso(rec.start),
        'inputs': deep(ctx.given, ctx.scrub),
        'executors': {name: e.description for name, e in rb.executors.items()},
        'steps': steps,
        'ends': ends,
        'brief': rec.text('brief.md'),
        'calls': calls,
        'text': engine.TEXT,
    }


# ---------- checks and the other outputs ----------


def check_against_recording(ctx: Context) -> None:
    """The replay without interruption and with the recorded answer left the run the recording holds."""
    rec = ctx.recording
    got = ctx.scrub(read(os.path.join(RUN_DIR, 'state.json')))
    want = ctx.scrub_recorded(read(os.path.join(rec.dir, 'state.json')))
    if got != want:
        diff = [f'  replay: {a}\n  record: {b}' for a, b in zip(got.splitlines(), want.splitlines()) if a != b]
        fail('state.json of none-more differs from the recording:\n' + '\n'.join(diff[:10]))
    got_log = ctx.scrub(read(os.path.join(RUN_DIR, 'progress.md'))).splitlines()
    want_log = ctx.scrub_recorded(rec.progress).splitlines()
    missing = [line for line in want_log if line not in got_log]
    if [line for line in got_log if line not in want_log] or len(missing) != 1 or not missing[0].startswith(
        '- orchestrator: '
    ):
        fail('progress.md of none-more differs from the recording beyond the orchestrator\'s log line')
    schemas = os.path.join(rec.dir, 'schemas')
    for name in sorted(os.listdir(schemas)):
        if read(os.path.join(RUN_DIR, 'schemas', name)) != read(os.path.join(schemas, name)):
            fail(f'schemas/{name} of none-more differs from the recording')


def finished(view: Any, run_dir: str, scrub: Callable[[str], str]) -> dict[str, Any]:
    """A finished run in the standalone format of shim.js: its last viewer state and its files by name."""
    state = json.loads(read(os.path.join(run_dir, 'state.json')))
    ends = [c['ended_at'] for c in state['calls'] if c.get('ended_at')]
    return take(view, run_dir, parse_time(max(ends)), scrub, {})


def build_viewer(view: Any, viewer: str) -> None:
    out = os.path.join(PUBLIC, 'viewer')
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    # Everything view.py serves next to the page, and the licenses of what it ships.
    served = {name for name, _ in view.STATIC.values()} - {'page.html'}
    licenses = {name for name in os.listdir(viewer) if 'LICENSE' in name}
    for name in sorted(served | licenses):
        shutil.copyfile(os.path.join(viewer, name), os.path.join(out, name))
    shutil.copyfile(os.path.join(DEMO, 'shim.js'), os.path.join(out, 'shim.js'))
    # A <meta> policy cannot carry frame-ancestors, and the site embeds the page in an iframe anyway.
    policy = '; '.join(d for d in view.CSP.split('; ') if not d.startswith('frame-ancestors'))
    page = read(os.path.join(viewer, 'page.html'))
    for anchor in ('<meta charset="utf-8">\n', '<script src="page.js"></script>'):
        if page.count(anchor) != 1:
            fail(f'page.html: {anchor.strip()!r} is not there exactly once')
    page = page.replace(
        '<meta charset="utf-8">\n',
        f'<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="{policy}">\n',
    )
    page = page.replace('<script src="page.js"></script>', '<script src="shim.js"></script>\n<script src="page.js"></script>')
    write(os.path.join(out, 'index.html'), page)


def scan(paths: list[str]) -> None:
    """No path of the machine that built the data is left in it."""
    for root in paths:
        for folder, _, names in os.walk(root):
            for name in names:
                if name == FINDER or name.endswith('.woff2'):
                    continue
                path = os.path.join(folder, name)
                text = read(path)
                for example in EXAMPLES:
                    text = text.replace(example, '')
                for word in FORBIDDEN:
                    if word in text:
                        at = text.index(word)
                        fail(f'{os.path.relpath(path, SITE)}: holds {word!r}: …{text[max(0, at - 60) : at + 60]}…')


def import_run(source: str) -> None:
    """Copies a local run to demo/runs/<its name>, its paths scrubbed, without the engine's lock."""
    target = os.path.join(DEMO, 'runs', os.path.basename(os.path.normpath(source)))
    shutil.rmtree(target, ignore_errors=True)
    for folder, _, names in os.walk(source):
        for name in sorted(names):
            if name in ('state.lock', FINDER):
                continue
            path = os.path.join(folder, name)
            text = read(path)
            for pattern, public in IMPORT_SCRUB:
                text = pattern.sub(public, text)
            write(os.path.join(target, os.path.relpath(path, source)), text)
    scan([target])
    print(f'imported {os.path.relpath(target, SITE)}')


def traces(ctx: Context) -> list[dict[str, Any]]:
    """The reference traces: the fixed scripts, then RANDOM_SCRIPTS random ones with at least one kill each."""
    out = []
    for name, script in scripts(ctx.recording):
        decide, left = scripted(script)
        session = Session(ctx, decide)
        session.play()
        if left:
            fail(f'{name}: actions not reached: {left}')
        if name == 'none-more':
            check_against_recording(ctx)
        out.append((name, script, session))
    rng = random.Random(RANDOM_SEED)
    choices = ctx.rb.steps['ask-rounds'].choices
    while len(out) < len(scripts(ctx.recording)) + RANDOM_SCRIPTS:
        decide, taken = randomized(rng, choices)
        session = Session(ctx, decide)
        session.play()
        if any(a.startswith('kill ') for a in taken):
            out.append((f'random-{len(out) - len(scripts(ctx.recording)) + 1:02d}', taken, session))
    for name, script, session in out:
        answers = [a for a in script if a.startswith('answer ')]
        want = 'ready' if answers == ['answer more rounds'] else 'needs_attention'
        if session.events[-1]['type'] != 'end' or session.events[-1]['status'] != want:
            fail(f'{name} does not end {want}')
    return [reference(name, script, session) for name, script, session in out]


def main() -> int:
    parser = argparse.ArgumentParser(prog='build.py', description=__doc__.split('\n\n')[0])
    parser.add_argument('--skills', default=os.path.join(os.path.dirname(SITE), 'skills'), help='a clone of skills')
    parser.add_argument('--gallery', default=os.path.join(os.path.dirname(SITE), 'gallery'), help='a clone of gallery')
    parser.add_argument('--import-run', metavar='DIR', help='copy this run directory into demo/runs/, scrubbed, and stop')
    args = parser.parse_args()
    if args.import_run:
        import_run(args.import_run)
        return 0

    pins = json.loads(read(os.path.join(DEMO, 'pins.json')))
    # Under `uv run` the engine prints `uv run` as its launcher, and the output must not depend on how the build ran.
    os.environ.pop('UV', None)
    shutil.rmtree(BUILD, ignore_errors=True)
    skills, gallery = os.path.join(BUILD, 'skills'), os.path.join(BUILD, 'gallery')
    materialize(os.path.abspath(args.skills), pins['skills'], skills)
    materialize(os.path.abspath(args.gallery), pins['gallery'], gallery)
    os.makedirs(REPO)
    ctx = Context(skills, gallery)

    found = traces(ctx)
    shutil.rmtree(os.path.join(PUBLIC, 'demo'), ignore_errors=True)
    write(os.path.join(PUBLIC, 'demo', 'base.json'), dump(base(ctx)))
    shutil.rmtree(REFERENCE, ignore_errors=True)
    for i, trace in enumerate(found):
        write(os.path.join(REFERENCE, f'{i + 1:02d}-{trace["name"].replace("#", "")}.json'), dump(trace))

    runs = os.path.join(PUBLIC, 'runs')
    shutil.rmtree(runs, ignore_errors=True)
    write(os.path.join(runs, RUN_ID + '.json'), dump(finished(ctx.view, os.path.join(skills, FIXTURE), ctx.scrub_recorded)))
    imported = os.path.join(DEMO, 'runs')
    for name in sorted(os.listdir(imported)) if os.path.isdir(imported) else []:
        if os.path.isdir(os.path.join(imported, name)):
            write(os.path.join(runs, name + '.json'), dump(finished(ctx.view, os.path.join(imported, name), lambda s: s)))

    build_viewer(ctx.view, os.path.join(skills, VIEWER))
    scan([os.path.join(PUBLIC, 'demo'), runs, os.path.join(PUBLIC, 'viewer'), imported, REFERENCE])
    shutil.rmtree(BUILD)
    print(f'{len(found)} reference scripts, {sum(len(t["events"]) for t in found)} events')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
