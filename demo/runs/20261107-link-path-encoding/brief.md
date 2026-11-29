Fix GitHub issue #13 of this repository, quoted below.

# Run paths in Markdown links are not URL-encoded

`_links` puts `os.path.join(run_dir, name)` into a Markdown link as is (`agent_runbooks.py:1669`, v2.2.0). A target with whitespace goes in `<...>`, so spaces work. Other characters still break the link (checked with markdown-it 14.3):

- `#`: `/tmp/checkout#2/run/01-a.md` resolves to `/tmp/checkout`, the rest becomes a fragment
- an unbalanced `)`: the link ends early, the tail of the path stays as text
- `<` together with a space: no link at all
- a literal `%20` in a directory name gets decoded and points to another file

These rarely show up in a session directory, so the worst case is a dead link in the `end` table. `urllib.parse.quote(target)` fixes all four, and the `<...>` branch is no longer needed.


Add regression tests for the four cases in `test_runbook.py`.

The fix is an engine release, as AGENTS.md describes: bump `__version__` to 2.2.2 (2.2.1 is taken by a separate fix that lands first), add a `## 2.2.2` entry to `skills/agent-runbook-authoring/CHANGELOG.md` above 2.2.0, and copy the engine to `references/runbook-review-loop/agent_runbooks.py`.
