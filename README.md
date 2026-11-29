# agent-runbooks.github.io

The site of [agent-runbooks](https://github.com/agent-runbooks): what a runbook is, a replay of a recorded run, a guide to a first runbook, example runbooks and a comparison with workflow engines. It is published at <https://agent-runbooks.github.io/>.

## Develop

You need Node 24 or newer and pnpm.

```bash
pnpm install
pnpm dev      # http://127.0.0.1:4321/
pnpm build    # type check, build into dist/, then check dist/ for development bundles and local paths
```

A push to `main` builds the site and deploys it to GitHub Pages.

## The demo

The home page replays run `20261031-slugify-max-length` of [runbook-review-loop](https://github.com/agent-runbooks/gallery/tree/main/skills/runbook-review-loop). The page on its right is the unmodified [runbook-viewer](https://github.com/agent-runbooks/skills/tree/main/skills/runbook-viewer), fed from recorded data instead of its server.

The log up to an interruption is what the engine printed. What follows a kill is computed in the browser by `src/demo/engine.ts`, a port of the part of the engine and the viewer this one run needs. The build compares it with the real engine on 46 scripts of interruptions and answers, event by event, and fails on any difference.

```bash
pnpm demo:build   # needs Python 3.12 or newer and clones of skills and gallery next to this repository
```

[`demo/README.md`](demo/README.md) describes the data, the pinned commits of skills and gallery, and how to bump them. The generated data in `public/demo`, `public/runs` and `public/viewer` is committed, and CI fails when it is stale.

## Text taken from other repositories

`src/content/comparison.md` is `docs/comparison.md` of the skills repository at the pinned commit. `python3 scripts/sync-docs.py` copies it again after a bump.

## License

[MIT](LICENSE). The fonts in `public/fonts` are Figtree, Merriweather Sans and JetBrains Mono, each under the SIL Open Font License 1.1. `public/viewer/marked.umd.js` is [marked](https://github.com/markedjs/marked), MIT, with its license next to it.
