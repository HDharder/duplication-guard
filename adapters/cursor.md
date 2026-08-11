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

`scripts/scan.js` depends on the `ignore` npm package (see this skill's own
`README.md` → "Install") to correctly apply `.gitignore` rules. That package
lives in **this skill's own `node_modules/`**, resolved automatically by
Node because `scan.js` sits next to it. If you copy only `scan.js` into the
target project without also bringing `node_modules/`, the script still runs
(it degrades gracefully — see the "Warning" note at the bottom of this file)
but `.gitignore` filtering silently stops working, since the copy can't find
the dependency anymore.

The reliable fix is to **not copy the file at all** — tell Cursor's agent to
invoke the script from wherever this skill is actually installed, passing
the target project's path as the argument:

```bash
node /absolute/path/to/duplication-guard/scripts/scan.js /absolute/path/to/target-project
```

Replace `/absolute/path/to/duplication-guard` with wherever you placed this
skill (e.g. `~/.claude/skills/duplication-guard`, or wherever you cloned
this repo). Include that path in the Cursor rule so the agent always knows
where to find it. This way `node_modules/ignore` is always right next to
`scan.js`, regardless of which project you're auditing, and there's nothing
to keep in sync if the skill is updated later.

If you'd genuinely rather have a self-contained copy inside the target
project instead (e.g. to commit it alongside the project's own tooling),
copy the whole skill directory — `scripts/scan.js`, `package.json`, and
`node_modules/` together, or run `npm install` in the destination after
copying — not `scan.js` on its own.

**Warning if the dependency really is missing**: `scan.js` still runs and
still returns valid JSON on stdout in that case, but it prints a warning to
stderr and scans without `.gitignore` filtering. Don't rely on that as your
setup strategy — it's a safety net, not a substitute for pointing at a copy
of `scan.js` that actually has `node_modules/ignore` next to it.
