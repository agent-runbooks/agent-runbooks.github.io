# Demo data

`build.py` makes the data behind the demo player and the gallery's finished runs. It needs Python 3.12 or newer and nothing beyond the standard library.

```bash
python3 demo/build.py                                   # clones of skills and gallery next to this repository
python3 demo/build.py --skills ../skills --gallery ../gallery
pnpm demo:build                                         # the build, then the simulator's check
```

## What it does

1. Extracts the commits in `pins.json` from the local clones of skills and gallery with `git archive`, into `/tmp/agent-runbooks-site-build`. The working trees are not read. A pinned commit must be on a remote branch of its clone.
2. Writes `public/demo/base.json` (type `DemoBase` in `src/demo/types.ts`). It holds the recorded run `20261031-slugify-max-length` (`skills/tests/fixtures/`): its inputs, each call's duration, reply and recorded texts, the question and the human's words. It also holds what the simulator needs from the pinned engine: its `TEXT` table, the declarations of `flow.py`, the reply schemas and the reports `flow.py` ends the run with. File names that a recorded text mentions are stored as references to the call that wrote them, so the simulator can number them anew.
3. Replays the recording through the commands of gallery's `runbook-review-loop/flow.py` and its copy of the engine, once per action script, and writes each trace to `demo/reference/`. The recorded step files and replies stand in for the agents, and the engine's clock follows the recorded times. After every event the trace keeps the viewer's `/api/state` from the pinned `view.py` and the file texts. The directory is ignored by git and rebuilt on every run.
4. Writes one `public/runs/<id>.json` per finished run, and `public/viewer/`: the pinned `page.js` and `marked.umd.js` as they are, `index.html` made from `page.html` with a `<meta>` Content-Security-Policy and `shim.js` added.
5. Replaces the build paths: the repository with `/src/slugger`, the skill with `~/.claude/skills/runbook-review-loop`, the interpreter with `python3`. Then it fails if any output, `base.json` and the reference traces included, still holds `/Users/`, `/home/`, `/private/`, `/tmp/`, `/opt/`, `/var/` or `nodge`. The example paths of the public issue in `20261107-link-path-encoding` are the only allowed exceptions.

The output is the same byte for byte on every build from the same pins.

## The simulator and its check

The player on the home page does not run the engine. `src/demo/engine.ts` is the demo's own simulator: a `DemoRun` made from `base.json` gives the events of the orchestrator's session one by one, and `viewer()` gives what the viewer page shows after the last one. The visitor can kill the session any number of times, while a subagent works or while the question waits, and can answer either choice. The simulator ports the parts of `agent_runbooks.py` and `view.py` that this linear flow reaches. It is not a general engine.

`scripts/check-demo-engine.ts` replays every trace in `demo/reference/` through `DemoRun` and compares each event and each `viewer()` result with the reference, key order included. It prints the first difference of each failing script and exits 1. `pnpm demo:build` runs the build and then this check, and fails when the check fails. A failure after a pin bump means the pinned engine or viewer does something the simulator does not: port that change to `engine.ts`.

An action script is a list of actions in run order. `kill fix 28` kills the session 28 seconds into the attempt `fix`, `kill fix@2 3` the next attempt of it, `kill question 10` kills it after the question has waited 10 seconds, and `answer more rounds` or `answer stop` answers the question. A step that is not named at its launch finishes with its recorded result. `build.py` holds the fixed scripts and draws 20 more from a fixed seed.

A killed step dies at the given second. The new session runs `flow.py <run>`, which prints that the step is still running, then `flow.py <run> interrupted <call>`. The engine closes the attempt as interrupted and opens the next one as a new record with the next file number, so every file written after it shifts by one. A killed question is not interrupted: the new session runs `flow.py <run>`, the engine prints that it is waiting for the human, and the question is asked again. Its record keeps its start time, so the wait counts the time before the kill.

## The viewer outside view.py

`public/viewer/shim.js` answers the page's `/api/state` and `/api/file` requests. A parent page calls `iframe.contentWindow.__demo.set({state, files})`, with `files` mapping a file name to its text, and the page redraws at once. The shim drops the page's own 2-second polling loop: the state changes only in `set`. A finished run shows in a plain iframe: `viewer/index.html?src=../runs/<id>.json`.

The `<meta>` policy is the one `view.py` sends without `frame-ancestors`: a `<meta>` cannot carry that directive, and the site embeds the page in an iframe.

## Runs for the gallery

`demo/runs/` holds copies of local runs, with their paths scrubbed, because CI cannot reach the originals. To add or refresh one:

```bash
python3 demo/build.py --import-run ../skills/.agent-runbooks/runs/20261107-link-path-encoding
```

Read the copy before you commit it. The scrubbing knows two paths: the clone of skills and a session worktree under `/private/tmp/claude-*/…/scratchpad/wt-N`. Both become `/src/skills`.

## Bumping the pins

Put the new commits in `pins.json`, push them first, and run `pnpm demo:build`. Read the diff of `public/` before you commit it.

## When the equality check fails

The trace with no kill and «more rounds» must leave a `state.json` equal to the recorded one, with `/tmp/rb-demo` read as `/src/slugger`. `progress.md` may differ by one line only, the one the orchestrator wrote with `log`. A failure means the pinned engine writes a run differently from the engine that recorded it. The demo then no longer shows that recording. Either keep the old gallery pin, or record the run again with the new engine and update the fixture in skills.
