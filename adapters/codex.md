# Using duplication-guard with Codex (and similar AGENTS.md-driven tools)

Codex CLI/IDE reads `AGENTS.md` from the project root (and nested `AGENTS.md`
files closer to the code being edited) as its instructions source. There is
no native slash command mechanism, so this integration is prose-only.

1. Open (or create) `AGENTS.md` at the root of the target project.
2. Paste the full contents of `adapters/AGENTS.md.snippet.md` from this skill
   into it, under its own `## Duplication guard` heading (already included in
   the snippet).
3. If the project has sub-packages with their own `AGENTS.md`, you only need
   the snippet at the root unless a sub-package has a distinct shared-code
   convention worth calling out explicitly (e.g. a monorepo package that uses
   `packages/ui` instead of `src/shared`).

Since Codex has no `/audit`, `/toggle`, `/status` commands, use the
natural-language equivalents listed in the snippet directly in the Codex
chat/session:

- "Audit this repository for duplication"
- "Disable hardcoded text extraction for this project"
- "Show duplication-guard status"

## Running the scanner: reference it in place — do not copy `scan.js` alone

`scripts/scan.js` depends on two npm packages, both of which need to sit
right next to `scan.js` on disk:

- **`ignore`** — to correctly apply `.gitignore` rules.
- **`jscpd`** (as of v2.0.0) — the actual structural-duplicate-detection
  engine, not an optional extra. Without it, `scan.js` silently falls back
  to a narrower, JS/TS-only detector rather than the engine this project is
  built around as of v2.0.0.

Both dependencies live in **this skill's own `node_modules/`**, found
automatically by Node because `scan.js` sits right next to it. Copying just
`scan.js` by itself into the target project (the old advice this file used
to give, before `jscpd` existed) breaks that resolution: the script still
runs and still prints valid JSON — it degrades gracefully rather than
crashing — but both dependencies silently stop working, with only a stderr
warning to notice it by.

Instead, add a line to `AGENTS.md` telling Codex to invoke the script from
wherever this skill is actually installed, passing the target project's path
as the argument — nothing needs to be copied into the project at all:

```bash
node /absolute/path/to/duplication-guard/scripts/scan.js .
```

Replace `/absolute/path/to/duplication-guard` with wherever you placed this
skill on disk, and run the command from the project root (or pass its
absolute path instead of `.`). This keeps `node_modules/ignore` and
`node_modules/.bin/jscpd` correctly resolved next to `scan.js` regardless of
which project is being audited, and means there's nothing to re-copy or
fall out of sync if the skill itself is later updated.

If you'd rather Codex have a fully self-contained copy inside the target
project's own repo, copy the whole skill directory over —
`scripts/scan.js`, `package.json`, and `node_modules/` together, or run `npm
install` in the destination after copying — never `scan.js` by itself.

**If a dependency is missing**: `.gitignore` filtering stops working if
`ignore` is missing; structural duplicate detection silently falls back to
the narrower "legacy-js" engine if `jscpd` is missing or fails to run
(check `report.structuralDuplicatesEngine` — `"legacy-js"` means the
fallback ran). Have Codex check for a stderr warning after running the
scan — these instructions won't surface it automatically the way `/audit`'s
own step 0 does in Claude Code.

Config file location is unchanged: `.duplication-guard/config.json` at the
project root, seeded from `config.default.json`.

## Locating `config.schema.json` — needed for "toggle" and "status" requests

`adapters/AGENTS.md.snippet.md` (what you pasted into `AGENTS.md`) tells
Codex to check "this skill's `config.schema.json`" for the authoritative
list of config keys whenever it needs to validate a key (a "turn on/off X"
request) or report the current config (a "what's the status" request).
That instruction has no location baked into it — in Claude Code,
`SKILL.md`'s "Locating this skill's own files" section resolves it
automatically via `${CLAUDE_PLUGIN_ROOT}`; Codex has no equivalent
mechanism, so without an explicit path Codex's only options are guessing
from training data (the exact anti-pattern this project has already fixed
more than once for Claude Code) or silently failing.

No separate registration is needed: `config.schema.json` and
`config.default.json` live in **this skill's root directory**, right next
to `scripts/scan.js`. The absolute path already in `AGENTS.md` for the
scanner command is the same base path — just swap the filename:

```
/absolute/path/to/duplication-guard/config.schema.json
/absolute/path/to/duplication-guard/config.default.json
```

Add a line to `AGENTS.md` making this explicit, e.g. "This skill is
installed at `/absolute/path/to/duplication-guard` — `scripts/scan.js`,
`config.schema.json`, and `config.default.json` all live directly inside
that directory." One registered path covers all three files.

If no path is ever registered, `AGENTS.md.snippet.md` still lists every
current key inline (with descriptions) as a fallback, so simple
`/toggle`/`/status`-equivalent requests keep working without a file read.
That inline copy is manually kept in sync with `config.schema.json` and
can go stale if the schema grows — treat it as a convenience default, not
the authoritative list, and prefer reading the real file whenever the path
is known.
