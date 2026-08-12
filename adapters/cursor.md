# Using duplication-guard with Cursor

Cursor doesn't load `SKILL.md` or `.claude/commands/` natively. Wire it up as
a project rule instead:

1. Create `.cursor/rules/duplication-guard.mdc` in the target project.
2. Set it to `alwaysApply: true` (or scope it with `globs:` to the source
   directories where you want the guard active, e.g. `src/**/*`).
3. Paste the contents of `adapters/AGENTS.md.snippet.md` from this skill as
   the rule body. Keep `SKILL.md` in this repo as the canonical source — if
   you change the rules there, re-copy the snippet into the `.mdc` file.

Example `.cursor/rules/duplication-guard.mdc` frontmatter:

```yaml
---
description: Prevents duplicating UI components/utils/config; centralizes reusable code.
alwaysApply: true
---
```

Cursor has no native slash commands equivalent to `/audit`, `/toggle`,
`/status`. Trigger the same behavior with plain chat requests, exactly as
described in the "natural language" section of `AGENTS.md.snippet.md`:

- "Audit this repo for duplication"
- "Turn off hardcoded text extraction" / "turn on hardcoded text extraction"
- "What's the status of duplication-guard in this project?"

## Running the scanner: reference it in place — do not copy `scan.js` alone

`scripts/scan.js` depends on two npm packages, both of which need to be
right next to `scan.js` on disk, not just present somewhere on the machine:

- **`ignore`** — to correctly apply `.gitignore` rules during the scan.
- **`jscpd`** (as of v2.0.0) — the actual structural-duplicate-detection
  engine. This is the primary engine, not an optional extra: without it,
  `scan.js` silently falls back to a narrower, JS/TS-only detector (see
  "Warning if a dependency is missing" below) rather than the one this
  project is built around as of v2.0.0.

Both packages live in **this skill's own `node_modules/`**, resolved
automatically by Node because `scan.js` sits next to it. If you copy only
`scan.js` into the target project without also bringing `node_modules/`,
the script still runs (it degrades gracefully — see below) but both
dependencies silently stop working, since the copy can't find either of
them anymore.

The reliable fix is to **not copy the file at all** — tell Cursor's agent to
invoke the script from wherever this skill is actually installed, passing
the target project's path as the argument:

```bash
node /absolute/path/to/duplication-guard/scripts/scan.js /absolute/path/to/target-project
```

Replace `/absolute/path/to/duplication-guard` with wherever you placed this
skill (e.g. `~/.claude/skills/duplication-guard`, or wherever you cloned
this repo). Include that path in the Cursor rule so the agent always knows
where to find it. This way `node_modules/ignore` and `node_modules/.bin/jscpd`
are always right next to `scan.js`, regardless of which project you're
auditing, and there's nothing to keep in sync if the skill is updated later.

If you'd genuinely rather have a self-contained copy inside the target
project instead (e.g. to commit it alongside the project's own tooling),
copy the whole skill directory — `scripts/scan.js`, `package.json`, and
`node_modules/` together, or run `npm install` in the destination after
copying — not `scan.js` on its own.

**Warning if a dependency is missing**: `scan.js` still runs and still
returns valid JSON on stdout either way, but it prints a warning to stderr
and degrades: `.gitignore` filtering stops working if `ignore` is missing,
and structural duplicate detection silently falls back to the narrower
JS/TS-only "legacy-js" engine if `jscpd` is missing or fails to run (check
`report.structuralDuplicatesEngine` in the output — `"legacy-js"` means the
fallback ran). Have Cursor's agent check for a stderr warning after running
the scan; these instructions won't surface it for you automatically the way
`/audit`'s own step 0 does in Claude Code. Don't rely on the fallback as
your setup strategy — it's a safety net, not a substitute for pointing at a
copy of `scan.js` that actually has both dependencies next to it.

## Locating `config.schema.json` — needed for "toggle" and "status" requests

`AGENTS.md.snippet.md` (the rule body you pasted above) tells the agent to
check "this skill's `config.schema.json`" for the authoritative list of
config keys whenever it needs to validate a key (a "turn on/off X" request)
or report the current config (a "what's the status" request). That
sentence has no location baked into it on its own — in Claude Code,
`SKILL.md`'s "Locating this skill's own files" section resolves it
automatically via `${CLAUDE_PLUGIN_ROOT}`; Cursor has no equivalent
mechanism, so without an explicit path the agent's only options are
guessing from training data (the exact anti-pattern this project has
already fixed more than once for Claude Code) or silently failing.

The fix is the same pattern already used above for `scripts/scan.js`, and
no separate registration step is needed: `config.schema.json` and
`config.default.json` live in **this skill's root directory**, right next
to `scripts/scan.js` itself. The absolute path you already put in the
Cursor rule for the scanner command is the same base path — just swap the
filename:

```
/absolute/path/to/duplication-guard/config.schema.json
/absolute/path/to/duplication-guard/config.default.json
```

Add one line to the rule making this explicit, e.g. "This skill is
installed at `/absolute/path/to/duplication-guard` — `scripts/scan.js`,
`config.schema.json`, and `config.default.json` all live directly inside
that directory." One registered path covers all three files; there's
nothing further to configure.

If you never register a path at all, `AGENTS.md.snippet.md` still lists
every current key inline (with descriptions) as a fallback, so simple
`/toggle`/`/status`-equivalent requests keep working without a file read.
That inline copy is manually kept in sync with `config.schema.json` and
can go stale if the schema grows — treat it as a convenience default, not
the authoritative list, and prefer reading the real file whenever the path
is known.
