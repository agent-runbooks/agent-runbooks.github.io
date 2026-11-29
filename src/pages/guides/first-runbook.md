---
layout: ../../layouts/Page.astro
title: Your first runbook
description: When a procedure is worth a runbook, how to ask your agent session for one with agent-runbook-authoring, what the skill writes, and how to check the result before the first real run.
lede: You describe a procedure you repeat, and the authoring skill writes the runbook with you.
---

## Pick the procedure

A runbook pays off when three things hold: the procedure has three or more steps, it will be repeated, and it involves several executors. A one-off task or a single subagent call is a prompt, not a runbook.

Procedures that fit: a code change with a review loop, a dependency upgrade with checks and a changelog line, a release with its checklist, a migration that goes module by module.

## Install the skill

The skills CLI copies the skill into your project or home directory, for Claude Code, Codex, opencode, Cursor and others:

```bash
npx skills add agent-runbooks/skills
```

In Claude Code the same skills install as a plugin:

```bash
claude plugin marketplace add agent-runbooks/skills
claude plugin install agent-runbooks@agent-runbooks
```

Pick one way, otherwise each skill shows up twice. You need Python 3.9 or newer and a harness whose session can launch subagents and learn when they finish.

## Ask for the runbook

Say what the procedure does, in the order you do it by hand:

> Write a runbook for our dependency upgrades: bump the package, run the checks, fix what broke, add the changelog line.

The session loads `agent-runbook-authoring` and writes the runbook with you: `flow.py` first, then one prompt file per step. Before it hands the runbook over, it has a fresh subagent that has not seen the skill read the result cold.

<details>
<summary>What the session does, step by step</summary>

1. It settles the inputs of the runbook, its name and a smoke input: a small request with a predictable path through the steps.
2. It writes `flow.py` before any prompt. The flow shows every branch and every loop, so this is the place to argue about the procedure.
3. It declares the executors, what each step reads and writes, and the fields of each reply.
4. It writes one prompt file per step, and `prompts/common.md` for what all executors share.
5. It adds the human steps: the questions the procedure cannot answer by itself.
6. It copies the execution rules and the engine into the runbook, runs `flow.py --check` and walks every branch with a scratch run.
7. It hands the runbook to a fresh subagent that has not loaded the skill. Any hesitation of that reader is a defect in the runbook.
8. It reviews the result against a checklist.

</details>

The runbook that comes out is self-contained: it runs where the authoring skill is not installed.

## Read what you got

Before the first run, read two things. `flow.py` is a few dozen lines: check that every loop has a budget and a way out, and that the run asks you where you would want to be asked. Then read the prompt files of the steps you care most about.

A complete sample to compare with is [runbook-review-loop](https://github.com/agent-runbooks/gallery/tree/main/skills/runbook-review-loop): a coder and a reviewer in a loop with one human step. [How a runbook works](/how-it-works/) explains every part of it.

## Run the smoke input

Start a session and ask it to run the runbook on the smoke input. When the run ends, `flow.py` prints the final state as a table, and the session shows it in the chat.

Then read `progress.md` in the run directory. It lists every launch and every reply in order. A line that starts with `orchestrator:` is a place where the session departed from the rules, and usually a place where a prompt or a rule of the runbook needs a clearer sentence.

## Change it later

To change a step, edit its prompt. To change the order, edit `flow.py` and run `flow.py --check`. To move a step to another model, edit the description of its executor.
