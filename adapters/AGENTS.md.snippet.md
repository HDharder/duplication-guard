<!--
  Paste this section into the AGENTS.md (or equivalent instructions file) of
  any project where you want duplication-guard's rules to apply, for any
  agent/tool that reads AGENTS.md (Codex, Cursor, Aider, etc.).

  This is a condensed restatement of duplication-guard/SKILL.md. If the two
  ever disagree, SKILL.md is the source of truth — update this snippet to
  match it, not the other way around.
-->

## Duplication guard

Before writing any new UI component, utility/helper function, or config
value, search the codebase for a functional equivalent first (search by
purpose, not just literal text). Check existing shared/common directories
(e.g. `src/shared`, `src/common`, `src/lib`) before writing anything new.

- If an equivalent already exists, import/reference it — do not reimplement it.
- If nothing exists but the new code is genuinely reusable (reasonable to use
  in more than one place, or a value/config pattern that tends to change
  consistently across call sites), create it in the project's shared-code
  convention (or `src/shared/<category>/` if there is no existing convention)
  and have the call site reference it instead of inlining it.
- If you notice that something you just wrote duplicates **pre-existing**
  code elsewhere in the repo, do not merge it yourself — propose the
  centralization to the user (what would move where) and wait for explicit
  confirmation before applying it.
- If the duplicate you just created only duplicates code you *also* wrote
  earlier in the same session (nothing pre-existing involved), you may
  centralize it directly without asking, since nothing already-shipped is at
  risk.
- Hardcoded text/string literals follow the same rules, but only if hardcoded
  text extraction is enabled for this project (see toggles below — default
  is off, since it's a more invasive, opt-in behavior).

Retroactive audits and toggles are also available in natural language for
tools without native slash commands:

- "Audit this repository for duplication" → run the retroactive scan
  (structural pre-pass + your own semantic judgment), then present a plan of
  what could be centralized and wait for confirmation before changing
  anything. Never batch-apply changes to existing code without approval.
- "Disable hardcoded text extraction" / "enable hardcoded text extraction" →
  toggle the `hardcoded_text_extraction` flag.
- "What's the status of the duplication-guard skill?" → report the current
  config flags and a short summary of what's been centralized in this
  project so far.

Config lives in `.duplication-guard/config.json` at the project root
(created from `config.default.json` on first use). The authoritative key
list is this skill's own `config.schema.json` — if a base path for this
skill was registered elsewhere in this file (e.g. alongside the
`scripts/scan.js` invocation), `config.schema.json` lives in that same
directory; read it before validating a key or reporting status, since it
can grow over time and the list below can go stale. If no path was
registered, the list below is a fallback snapshot — current as of when
this snippet was last copied, but not guaranteed to match the real schema
if it changed since:
- `duplication_detection` — master on/off switch for the whole skill.
- `hardcoded_text_extraction` — opt-in; extends the same rules to hardcoded
  text/string literals, not just code structure. Off by default.
- `retroactive_audit_enabled` — whether a retroactive audit is allowed to
  run at all in this project.
- `central_dir_convention` — where to put new shared files if the project
  has no existing convention (default `src/shared`).
- `ignore_patterns` — a secondary, manual regex filter for hardcoded-text
  noise the automatic context-based CSS-class detection can't see on its
  own (e.g. a class string assembled dynamically via `clsx()`/`classnames()`
  rather than written directly as `className="..."`). Empty by default.

Note: this is heuristic/AI-assisted detection, not a deterministic linter.
When in doubt, ask rather than merge — and never touch pre-existing code
without explicit confirmation.
