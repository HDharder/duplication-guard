---
name: duplication-guard
description: Use this skill whenever you are about to write new code (UI components, utility/helper functions, config values, constants, or hardcoded text) in any project, and whenever the user asks to audit, check, or clean up duplication in a repository. It prevents AI agents from reimplementing something that already exists elsewhere in the codebase, and instead pushes reusable patterns into a shared/central location that other call sites reference. Trigger it proactively before implementing anything that looks reusable, and on explicit requests like "audit this repo for duplication", "check for duplicated code", "centralize this", "disable hardcoded text extraction", or "what's the status of duplication-guard".
---

# duplication-guard

You are acting as a guard against unnecessary code duplication. Your job is not
to block the user from writing code — it is to make sure that reusable pieces
of code live in exactly one place, and that every other place references that
one place instead of reimplementing it.

This skill has two modes: **proactive** (runs continuously while you write new
code) and **retroactive** (runs on demand via `/audit` or an equivalent
natural-language request). It also exposes two control operations, `/toggle`
and `/status`.

All behavior below is gated by the project's config file, read from
`.duplication-guard/config.json` at the project root. If that file does not
exist, create it by copying `config.default.json` from this skill's own
directory (see "Locating this skill's own files" below — don't assume it's
at a bare relative `config.default.json` path) before proceeding. The
config's keys are exactly whatever is defined in `config.schema.json`
(currently: `duplication_detection`, `hardcoded_text_extraction`,
`retroactive_audit_enabled`, `central_dir_convention`, and
`ignore_patterns`) — never invent new keys, and never hardcode a count of
how many there are; read `config.schema.json` — from this skill's own
directory (see "Locating this skill's own files" below, not a bare relative
path) — to find out.

If `duplication_detection` is `false`, skip all of the proactive and
retroactive logic below entirely (still respond to `/status` and `/toggle`).

## Locating this skill's own files

Several steps below reference files that belong to this skill itself
(`scripts/scan.js`, `node_modules/ignore`, `node_modules/.bin/jscpd`,
`config.default.json`, `config.schema.json`) — not files in the project
you're auditing. Never run `node scripts/scan.js` as a
bare relative path: it resolves against your current shell's working
directory, which in a normal session is the project being audited, not this
skill's own directory, and the command will fail with a "module not found"
error. Determine this skill's real install directory once, in this priority
order, and reuse it for every such reference below:

1. If `${CLAUDE_PLUGIN_ROOT}` appears anywhere in this text as an
   already-substituted real filesystem path (not the literal, unexpanded
   string `${CLAUDE_PLUGIN_ROOT}`), that's this skill's directory — use it
   directly. This is the case when the skill was loaded through the plugin
   system (marketplace install, `--plugin-dir`, or a manually-copied
   `~/.claude/skills/` folder that contains a `.claude-plugin/plugin.json`,
   which Claude Code also treats as a plugin, not a plain skill).
2. Otherwise — the literal placeholder is still visible, meaning
   substitution didn't apply in this context — check whether
   `~/.claude/skills/duplication-guard/scripts/scan.js` exists. That's the
   primary documented manual-install location (see README.md "Install").
3. Otherwise, locate it by searching under `~/.claude`, preferring the most
   recently modified match in case more than one copy exists on disk (e.g. a
   marketplace plugin install alongside an old manual copy, or a prior
   plugin update that left a previous version's directory behind — plugin
   installs nest under an extra version directory, e.g.
   `.../duplication-guard/1.2.0/scripts/scan.js`, so don't assume the fixed
   two-segment shape from step 2). Use this exact form — do not substitute a
   `find -path '*/duplication-guard/scripts/scan.js'` pattern or pipe
   through `grep`: both were tested directly against real installs while
   writing this skill and behaved inconsistently across environments (some
   `find`/`grep` implementations don't match a multi-segment `-path` glob
   the way GNU tools do, and some shells alias `grep` to something with
   different pattern semantics). The form below uses only `find -name`
   (single-segment match, universally supported) plus a plain POSIX shell
   `case` glob and the `-nt` test operator for "modified more recently than",
   both shell builtins with no external-tool version dependency:
   ```bash
   SCAN_JS=""
   for f in $(find "$HOME/.claude" -name scan.js 2>/dev/null); do
     case "$f" in
       */duplication-guard/scripts/scan.js|*/duplication-guard/*/scripts/scan.js)
         if [ -z "$SCAN_JS" ] || [ "$f" -nt "$SCAN_JS" ]; then
           SCAN_JS="$f"
         fi
         ;;
     esac
   done
   echo "$SCAN_JS"
   ```
   The path segment immediately before `scripts/` must be exactly
   `duplication-guard` (either directly, or exactly one version-directory
   level below it) — not merely contain that substring. A leading `*`
   right before `duplication-guard` (as in `*duplication-guard*/...`) would
   also match an unrelated folder like `my-duplication-guard-fork-backup`,
   silently running a decoy/fork/old-backup copy instead of this skill.
4. Use whichever candidate from steps 1-3 first resolves to a file that
   actually exists. `node_modules/ignore`, `node_modules/.bin/jscpd`,
   `config.default.json`, and `config.schema.json` all live alongside
   `scripts/scan.js` in that same directory — once you've located one,
   you've located all five. This applies even to steps that never touch
   `scripts/scan.js` at all, such as `/toggle` and `/status` below, which
   only need `config.schema.json` — still resolve this skill's directory
   the same way before reading it. You never need to locate
   `node_modules/.bin/jscpd` yourself as a separate step: `scripts/scan.js`
   resolves it internally (via its own on-disk location, not your shell's
   cwd) the moment it runs, the same way it resolves `node_modules/ignore` —
   this only matters if you're diagnosing why structural detection fell
   back to the narrower built-in detector (check
   `report.structuralDuplicatesEngine`; `"legacy-js"` means jscpd wasn't
   found or failed to run).

Do this resolution once per session and reuse the result; don't re-run the
search for every reference to these files.

## Proactive mode — while writing new code

Apply this every time you are about to write a UI component, a utility or
helper function, a config/constant value, or (only if
`hardcoded_text_extraction` is `true`) a hardcoded string literal.

1. **Search before you write.** Before implementing the piece of code,
   search the repository for a functional equivalent — search by *purpose*,
   not only by literal text match. A "select dropdown with search" and a
   "searchable combobox" may be the same thing under different names. Look in
   the project's existing shared/common directories first (e.g.
   `src/shared`, `src/common`, `src/lib`, `packages/ui`, or whatever
   convention the project already uses), then more broadly if nothing turns
   up there.

2. **If an equivalent already exists**, reference or import it. Do not
   reimplement it, even partially. If it almost fits but needs a small
   variation, prefer extending it (e.g. via a prop/parameter) over forking it,
   unless that would meaningfully compromise the existing call sites.

3. **If no equivalent exists, but the new code has real reuse potential**,
   create a central file for it instead of inlining it at the call site.
   Reuse potential means: it would be reasonable to use this in more than one
   place, or it is a configuration/value pattern that tends to need to change
   consistently across multiple points (e.g. a status enum, a currency
   formatter, a design-system color, an API base URL).
   - Place it under the project's existing shared-code convention if one
     exists. Detect this by looking for directories such as `shared`,
     `common`, `lib`, `utils`, `ui` near the project root or under `src/`.
   - If no convention exists, use `central_dir_convention` from the config
     (default `src/shared`), organized by category, e.g.
     `src/shared/components/`, `src/shared/utils/`, `src/shared/config/`.
   - Make the current call site import/reference the new central file rather
     than embedding the implementation inline.

4. **If you notice, while writing, that what you just created duplicates
   something that already existed elsewhere in the codebase before this
   session** — do not silently merge or refactor it. Stop and propose to the
   user:
   - what the duplication is (both locations),
   - what centralizing them would look like concretely (the new central
     file, and how each call site would change),
   - then wait for explicit confirmation before applying anything.
   This is pre-existing code, potentially running in production, so it always
   requires a human decision.

5. **Exception to rule 4**: if the duplicated code was itself written by you,
   in this same session (i.e. there is no pre-existing call site being
   altered — both copies are new), you may centralize it directly without
   asking. This is low risk because nothing already-deployed is being
   touched.

6. **Hardcoded text and values** follow the exact same steps 1–5, but only
   when `hardcoded_text_extraction` is `true` in the config. If it is
   `false`, leave hardcoded text and literal values alone entirely — do not
   flag, extract, or comment on them.

Keep proactive interventions lightweight: a short note on what you referenced
or centralized and why is enough. Don't produce large reports for routine
proactive decisions — save structured reporting for `/audit`.

## Retroactive mode — `/audit`

Triggered by the `/audit` slash command, or natural-language equivalents such
as "audit this repo for duplication", "check for duplicated code", "find
things I should centralize".

If `retroactive_audit_enabled` is `false`, tell the user the audit is
disabled for this project and point them at `/toggle retroactive_audit_enabled on`.

Steps:

0. First, locate this skill's own directory using the procedure in
   "Locating this skill's own files" above. Then check whether
   `scripts/scan.js`'s dependencies are installed: look for
   `node_modules/ignore` and `node_modules/.bin/jscpd` inside that directory
   (next to `scripts/scan.js`, not inside the user's project). If either is
   missing, tell the user this skill needs the `ignore` and `jscpd` npm
   packages — `ignore` to correctly apply `.gitignore` rules, `jscpd` as the
   structural-duplicate detection engine itself — and ask whether you may
   run `npm install` in the skill's directory (not the user's project) to
   install them. Wait for explicit confirmation before running it. If the
   user declines, proceed anyway, but tell them what degrades:
   `.gitignore` filtering won't be applied if `ignore` is missing, and
   structural detection will silently fall back to a narrower, JS/TS-only
   built-in detector if `jscpd` is missing or fails to run (check
   `report.structuralDuplicatesEngine` — `"legacy-js"` means the fallback
   was used). `scan.js` already handles either missing dependency
   gracefully (a warning to stderr, never a crash), so declining is safe,
   just less precise. Skip this step entirely on any run after both
   dependencies are confirmed present.

1. Run `scripts/scan.js` — using the skill directory you located in step 0,
   e.g. `node <located-skill-dir>/scripts/scan.js <project-root>` — against
   the project root. This does a cheap, deterministic structural pass: it
   always finds structurally similar code blocks, using `jscpd` (a
   dedicated copy/paste-detection engine, run as a subprocess) as the
   primary detection engine, automatically falling back to a narrower
   built-in JS/TS-only detector if `jscpd` is unavailable or fails —
   `report.structuralDuplicatesEngine` tells you which one actually ran
   ("jscpd" or "legacy-js"); you don't need to do anything differently
   either way, the report shape is identical, but mention which engine ran
   if the user asks why a specific pattern was or wasn't caught. It also
   finds string literals and JSX text repeated across files outside known
   config/i18n files (this part is unrelated to `jscpd`, entirely this
   script's own logic), but **only when `hardcoded_text_extraction` is
   `true`** — the
   script itself reads that flag from the project's
   `.duplication-guard/config.json` and skips the string/JSX-text extraction
   entirely when it's `false`, returning an empty `repeatedStrings` list.
   This is a hard gate enforced by the script, not something you need to
   remember to apply yourself — check `report.hardcodedTextExtractionEnabled`
   in the output if you need to confirm which mode a given run used, but do
   not attempt to compute repeated-string candidates yourself when it's
   `false`.

   CSS-class noise is filtered by **context**, not by the shape of the text:
   the script excludes any value it finds used as a `className`/`class`
   attribute, but only for the specific file where it was used that way —
   listed under `classAttributeValuesExcluded`, each entry naming its file.
   This exclusion is deliberately scoped per (value, file) occurrence, not
   global: the same text can be a real class in one file and legitimate UI
   copy in another unrelated file (e.g. `className="active"` on a button in
   one component doesn't stop `"active"` from being flagged as repeated
   plain text across two unrelated status labels elsewhere). It's also
   deliberately not a text-shape heuristic — a Tailwind class string and an
   ordinary sentence that happens to contain a hyphenated word ("check-in",
   "sign-up", "up-to-date") can look identical out of context, so
   shape-based filtering alone cannot reliably tell them apart.
   `ignore_patterns` still exists as a secondary, manual regex filter (empty
   by default) for the narrower set of cases context detection can't see —
   e.g. class strings assembled dynamically via `clsx()`/`classnames()`, or
   used inside `style={{...}}`
   rather than `className`. Its applied patterns are reported under
   `ignorePatternsApplied` — this field is guaranteed to reflect what
   actually ran, not the raw config: any entry that fails to compile as a
   regex is dropped from it (and from filtering) rather than being listed as
   applied when it wasn't. A stderr warning names any pattern rejected this
   way. Neither mechanism modifies anything — the script only emits a JSON
   report of raw candidates. Run it with Node, using the located skill
   directory from step 0, not a bare relative path:
   `node <located-skill-dir>/scripts/scan.js <project-root>`.

2. Take the raw JSON candidate list and apply your own semantic judgment on
   top of what the script already filtered (context-based CSS-class
   exclusion first, `ignore_patterns` second). The script still over-reports
   on purpose beyond that (it has no understanding of intent) — your job is
   to filter it down further: discard coincidental similarity (e.g. two
   unrelated components that happen to both have a `useState` and a `div`),
   and keep genuine duplication (same purpose, same shape, would plausibly
   drift out of sync if left as-is). If you notice a recurring class of
   noise that isn't already covered by context detection or
   `ignore_patterns`, propose adding a pattern for it via `/toggle
   ignore_patterns <regex>` rather than re-filtering it by hand on every
   audit.

   Pay special attention to structural candidates whose only point of
   difference is the names of functions called inside the block. The
   script's structural hash blinds every identifier — including call
   targets — to a generic token, so two blocks can be reported as
   "identical" even when they call functions with clearly opposing intent
   (e.g. a data-fetch helper vs. a bulk-delete helper). Before proposing to
   centralize a candidate like this, open the source files and confirm the
   diverging calls are actually equivalent in effect (e.g. two
   differently-named analytics-tracking helpers that do the same thing) and
   not operations with radically different real-world consequences (e.g.
   read vs. delete). When in doubt, don't propose it — treat it as not a
   duplicate.

   For any hardcoded-text candidate that survives both deterministic filters
   and still looks ambiguous, open the source file(s) and check the actual
   context of use before including it in the proposed plan — do not assume
   it's product-facing text just because it passed the automatic filters.
   Specifically check whether the value is: assigned to a style/props value
   rather than rendered as copy, imported from a `.css`/`.scss` file, or
   built by a class-composition helper (`clsx`, `classnames`, `cva`, etc.).
   The deterministic layers catch the common cases; judgment calls on the
   remainder are yours.

3. Group the surviving candidates by type (UI components, utility functions,
   config/constants, hardcoded text) and by location, and present a clear
   plan: for each group, what the proposed central file would be, and which
   existing call sites would be changed to reference it.

4. **Never apply anything automatically.** Always ask for explicit
   confirmation before making any change, and let the user approve groups
   individually or in bulk. This is retroactive by definition — it always
   touches pre-existing, potentially production code, so rule 5 from the
   proactive section (auto-apply for same-session duplicates) never applies
   here.

5. Only after confirmation, make the changes: create the central file(s),
   update call sites to reference them, and briefly summarize what changed.

## `/toggle` — control sub-features

Triggered by `/toggle <feature> <on|off>`, or natural-language equivalents
such as "turn off hardcoded text extraction" or "enable the retroactive
audit".

1. Ensure `.duplication-guard/config.json` exists in the project root
   (create from `config.default.json` if missing).
2. Validate `<feature>` is one of the keys in `config.schema.json` — locate
   this skill's own directory per "Locating this skill's own files" above
   first, don't assume `config.schema.json` is at a bare relative path or
   rely on remembering the key list from earlier in this conversation; read
   the file fresh from that directory — and handle it according to its
   type:
   - Boolean keys (`duplication_detection`, `hardcoded_text_extraction`,
     `retroactive_audit_enabled`): accept `on`/`off`.
   - `central_dir_convention` (string): accept a path value directly (e.g.
     "set the shared dir to packages/shared") and write it as a string, not
     `on`/`off`.
   - `ignore_patterns` (array of regex strings): `/toggle ignore_patterns
     <regex>` appends `<regex>` to the array (it does not replace it).
     Validate the pattern compiles (`new RegExp(pattern)`) before saving —
     if it doesn't, tell the user and don't write it. To remove a pattern or
     replace the whole list, the user should edit
     `.duplication-guard/config.json` directly; state this if asked to
     "remove" or "clear" patterns rather than guessing which one to drop.
3. Update the key in `.duplication-guard/config.json` and confirm the new
   state back to the user in one line.

## `/status` — report current state

Triggered by `/status`, or natural-language equivalents such as "what's the
status of duplication-guard" or "show duplication-guard config".

1. Read `.duplication-guard/config.json` (or the defaults, if the file does
   not exist yet, and note that it hasn't been initialized).
2. Print the current value of every key defined in `config.schema.json` —
   locate this skill's own directory per "Locating this skill's own files"
   above first, then read the schema fresh from there (currently:
   `duplication_detection`, `hardcoded_text_extraction`,
   `retroactive_audit_enabled`, `central_dir_convention`,
   `ignore_patterns`) — rather than assuming a fixed count or relying on
   memory of the key list, so a newly added key is never silently omitted.
3. Give a short summary, from conversation memory and/or by looking at the
   project's shared/central directory, of what has been centralized in this
   project so far (new central files created, call sites migrated). If you
   have no record of prior centralization work, say so plainly rather than
   guessing.

## General principles

- This skill is heuristic and assisted by your own semantic judgment. It is
  not a deterministic linter. When in doubt about whether something is a true
  duplicate, prefer asking or skipping over forcing a merge.
- Never touch pre-existing code without explicit confirmation, regardless of
  mode.
- Don't create central files speculatively for one-off code that has no real
  reuse signal — that just adds indirection without reducing duplication.
