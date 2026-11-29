---
layout: ../layouts/Page.astro
title: How a runbook works
description: The files of a runbook, the three kinds of steps, the flow in Python, what the orchestrating session does, the run directory, resume after an interruption, and the limits.
lede: The steps of a runbook are prompt files, and their order is one Python function. The session that runs it launches subagents and passes their replies back. It never decides what comes next.
---

## The files of a runbook

A runbook is a folder in your skills directory. Nothing in it is generated at run time, so you can read all of it before the first run.

| File | What it holds |
|---|---|
| `SKILL.md` | the procedure for the orchestrating session: the inputs, the execution rules, how a run ends |
| `flow.py` | the inputs, the executors, the steps and the flow, usually a few dozen lines. It is also the command the session runs |
| `agent_runbooks.py` | the engine behind `flow.py`. It needs Python 3.9 or newer and has no dependencies |
| `prompts/common.md` | the project preamble and the constraints every executor works under |
| `prompts/<nn>-<step>.md` | one file per step: the task, the deliverable, what the fields of the reply mean |

The engine is a copy that sits next to `flow.py`, so a runbook runs where nothing else from the project is installed. An author with several runbooks can take the engine from PyPI instead, as the package `agent-runbooks`, and run `flow.py` through `uv`.

## Steps

A step is declared in `flow.py`. This is the review step of runbook-review-loop:

```python
review = rb.step(
    'review',
    executor=reviewer,
    prompt='prompts/02-review.md',
    inputs=['checks'],
    reads=['brief.md', 'implement.md', 'fix.md', 'review.md', 'working tree'],
    writes=['review.md'],
    reply={'findings': {'type': 'integer', 'description': 'findings still open, 0 when none'}},
)
```

`reads` and `writes` name the files the step takes from earlier steps and leaves for later ones. `reply` lists the fields of the JSON the executor answers with, and the engine checks their types. A reply that fails the check goes back to the executor once, with a request for the JSON only. A second miss is recorded as a failed step.

There are three kinds of steps:

- `rb.step` is done by a subagent.
- `rb.human` is a question to the human in the session, with a list of choices or a free answer. The answer can go to a file the next steps read.
- `rb.code` is a Python function in `flow.py` that the engine runs itself, a test run for example. Its log stays in the run directory and does not reach the session.

An executor is described by what the step needs, such as "a model from another vendor than the orchestrator". The session maps the description onto what it can launch: its own subagents, or Claude Code, Codex and OpenCode through [throng-mcp](https://github.com/agent-runbooks/throng-mcp), so one run can mix vendors. The session does not ask the human to pick a model.

## The flow

The flow is one Python generator. It calls the steps with `yield` and branches on their replies:

```python
@rb.flow
def main(ctx):
    yield implement()
    # The fix rounds of a run: the input, and what the human granted since.
    budget, used = ctx.inputs.maxFixRounds, 0
    while True:
        r = yield review()
        if r.findings == 0:
            return end('ready', 'read <run>/review.md')
        if used >= budget:
            a = yield ask_rounds()
            if a.choice == 'stop':
                return end('needs_attention', 'read <run>/review.md')
            budget += a.rounds
        yield fix()
        used += 1
```

A loop is a `while` and a branch is an `if`. Two more constructs cover steps that run together and a step that repeats over a list:

```python
reviews = yield parallel('reviews', a=review(), b=review(executor=other))
yield foreach('fixes', over='fixes.json', body=fix(), max_concurrent=1, on_item_failure='skip')
```

`foreach` takes up to 50 items unless the author raises `max_items`, and runs 4 of them at a time by default. Every loop has a budget and a way out. In the flow above the budget is `maxFixRounds`, and when it is spent the human decides. A run ends with `end(status, ...)`, and `SKILL.md` says what each status means.

## What the session does

The session that runs a runbook is the orchestrator. Its rules are a section of `SKILL.md`, copied into every runbook word for word:

1. It runs `flow.py <run> start` with the inputs.
2. It does everything the command prints, then waits. For an agent step that is a launch of a subagent with exactly the message printed.
3. When the subagent finishes, it takes the last JSON object of its message and runs the printed `reply` command.
4. For a human step it asks the question in the chat, maps the answer onto one of the choices and runs `answer` with that choice and the words of the human verbatim.
5. It repeats from step 2 until `flow.py` prints the end of the run.

The session runs no other command. It does not read `flow.py`, `state.json`, `progress.md` or the prompt files, and it edits nothing in the run directory. Steps hand work to each other through files, so the context of the session stays small.

| Command | What it does |
|---|---|
| `flow.py <run> start <inputs>` | creates the run directory and records the inputs |
| `flow.py <run> reply <call> <json>` | records the reply of an executor |
| `flow.py <run> answer <call> <choice> <words>` | records the answer of the human |
| `flow.py <run>` | resumes the run |
| `flow.py <run> interrupted <call>` | records that the executor of a running step is gone |
| `flow.py <run> relaunch <call>` | runs a step with side effects again, after the human agrees |
| `flow.py <run> log <line>` | records a departure from the rules |
| `flow.py <run> status` | prints the tree of steps and changes nothing |
| `flow.py --check` | checks the declarations, for the author |

## The run directory

A run lives in `.agent-runbooks/runs/<date>-<slug>/` under the directory the session started in.

| File | Written by |
|---|---|
| `state.json` | the engine only. One record per attempt of a step |
| `progress.md` | the engine, append-only, for people. A departure the session logged is a line that starts with `orchestrator:` |
| `brief.md` and other inputs | the session, at the start |
| `<NN>-<name>` | the executor of a step. `NN` is the place of the record in `state.json`, and nothing is overwritten |
| `schemas/<NN>-<step>.json` | the engine: the schema a reply is checked against |
| `<NN>-<name>.code.log` | a code step |

The launch message of a step lists the files to read and the file to write with their full paths. The reviewer reads `implement.md` of the coder from the directory, not from the chat.

[runbook-viewer](https://github.com/agent-runbooks/skills/tree/main/skills/runbook-viewer) is a page on localhost that reads this directory and follows a run live. The [gallery](/gallery/) shows two finished runs on it.

## Resume and interruption

The whole state of a run is in `state.json`. Every command runs the flow again from the top against the recorded replies, and nothing is held in memory between commands. A run therefore resumes in any session:

```bash
python3 <skill>/flow.py <run>
```

In a new session the executor of a step that was running is gone. The session records that with `interrupted`, and the engine launches a new attempt of the step. A step declared with `side_effects` is never relaunched by the engine alone: the human is asked first.

A code step runs at most once per attempt. The engine does not promise that a repeat after a kill is safe.

## Limits

- A runbook needs Python 3.9 or newer and a harness whose session can launch subagents and learn when they finish.
- The engine computes the transitions. Whether the session follows the execution rules is still up to the model. `progress.md` and the review checklist make a deviation visible, not impossible.
- The engine checks the type of a reply and nothing else. What a report says is taken on the word of the executor.
- A runbook has no spending limit, and a mass job with hundreds of agents is outside what the flow language is for. [The comparison](/compare/) says where a script fits better.
- The skills make no network requests and send no telemetry. A run stays in its directory until you delete it.
