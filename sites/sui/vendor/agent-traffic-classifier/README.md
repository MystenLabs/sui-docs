# agent-traffic-classifier (vendored)

`classify.js`, `signals.js` and the rule tables they import, copied unchanged from
[agent-traffic-classifier](https://github.com/agent-ecosystem/agent-traffic-classifier)
0.10.0 (npm, MIT, `LICENSE` in this folder). Source maps removed, and
`defaults/bots.json` is `defaults/bots.js` (the same data as a module, imported
by `classify.js` without a JSON import attribute).

Only these files: the package's main entry also loads Node-only log-file
adapters, which the edge middleware can't import, and the package exposes no
narrower entry point. Copied rather than installed so a 0.x release can't
change how the docs site counts agents without a review.

Used by `../../middleware.js` to log a second opinion beside each `agent-hit`
line (`agent-shadow`), so the two classifiers can be compared before either
replaces the other. To update: copy the same files from a newer release and
rerun `pnpm test:agent-traffic`.
