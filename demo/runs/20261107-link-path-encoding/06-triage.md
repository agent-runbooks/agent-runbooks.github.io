# Triage

Reviewer a: one finding. Reviewer b: `No findings.`

## To fix

### a1: On Windows the encoded link points nowhere

file: skills/agent-runbook-authoring/references/agent_runbooks.py:1675

failure_scenario: On Windows a run in `C:\Users\max\run` ends with a table whose links read `[01-a.md](C%3A%5CUsers%5Cmax%5Crun%5C01-a.md)`, a relative URL no renderer resolves to the file, so every link in the end table is dead.

Verdict: CONFIRMED.

- The line is `links.append(f'[{name}]({urllib.parse.quote(os.path.join(run_dir, name))})')` (agent_runbooks.py:1675). `run_dir` comes from `os.path.abspath(argv[1])` (agent_runbooks.py:2567), so on Windows it holds a drive letter and backslashes.
- `urllib.parse.quote` with the default `safe='/'` encodes both: `python3 -c "import urllib.parse; print(urllib.parse.quote('C:\\\\Users\\\\max\\\\run\\\\01-a.md'))"` prints `C%3A%5CUsers%5Cmax%5Crun%5C01-a.md`. That string has no `/`, no drive, no scheme: it is a relative path `C%3A%5CUsers...` next to whatever document shows the table.
- Windows is a supported platform, not a hypothetical: the engine branches on `sys.platform == 'win32'` for `msvcrt` locking (agent_runbooks.py:57, 608, 624), `_alive` through `kernel32.OpenProcess` (640), and the ANSI code page of a pipe (2556, and the 2.2.0 changelog entry). The coder saw the problem and left it (01-implement.md, Decisions), citing the brief's literal `quote(target)`.

One correction to the reviewer's framing: "regression" overstates the before state. The old output `C:\repo\.agent-runbooks\runs\x\01-a.md` was already fragile under CommonMark, which reads `\.` in a destination as an escape and drops the backslash, so the default `.agent-runbooks` layout gave a dead link on Windows before the change too. That does not change the verdict: the new output is dead for every Windows path, and the fix below makes them work where they never reliably did.

Worth fixing: one line in `_links`, the engine copy, one test case, one changelog line. No risk to POSIX output. Against that: every link in the end table dead for every Windows user, in a release whose whole point is working links.

Fix: `urllib.parse.quote(target.replace(os.sep, '/'), safe='/:')`. On POSIX `os.sep` is `/`, so the replace is a no-op and only `:` changes, from `%3A` to `:`, both valid in a destination that starts with `/`. On Windows it gives `C:/Users/max/run/01-a.md`, which VS Code, browsers and Explorer all open. Still `urllib.parse.quote` on the joined target, which is what the brief asks for in substance. A test can call `_links` directly with `os.sep` and `os.path.join` patched to `ntpath` (`mock.patch.object(os, 'sep', '\\')`, `mock.patch.object(os.path, 'join', ntpath.join)`), asserting `[00-b.md](C:/Users/max/run/00-b.md)`. Add a clause to the 2.2.2 changelog entry: on Windows the link uses forward slashes. Do not go to `file:` URIs via `PurePath.as_uri()`: that changes POSIX output and the README test's contract.

## Rejected

None.
