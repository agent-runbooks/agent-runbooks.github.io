#!/usr/bin/env python3
"""Copies docs/comparison.md from the pinned skills commit into src/content, with its two relative links rewritten."""

import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHA = json.loads((ROOT / 'demo/pins.json').read_text())['skills']
LINKS = {
    '](../skills/agent-runbook-authoring/references/review-checklist.md)': f'](https://github.com/agent-runbooks/skills/blob/{SHA}/skills/agent-runbook-authoring/references/review-checklist.md)',
    '](../README.md#compatibility-and-limits)': '](/how-it-works/#limits)',
}

text = subprocess.run(
    ['git', '-C', str(ROOT.parent / 'skills'), 'show', f'{SHA}:docs/comparison.md'],
    capture_output=True, text=True, check=True,
).stdout
# The page layout prints the title.
body = text.split('\n', 1)[1].lstrip('\n')
for old, new in LINKS.items():
    if old not in body:
        raise SystemExit(f'comparison.md no longer has the link {old}')
    body = body.replace(old, new)
if '](../' in body or '](./' in body:
    raise SystemExit('comparison.md has a relative link this script does not rewrite')
(ROOT / 'src/content/comparison.md').write_text(body)
