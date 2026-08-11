# duplication-guard

A portable Agent Skill that stops AI coding agents from silently duplicating
code (and hardcoded values) instead of reusing what already exists.

## Why this exists

AI agents write code one session at a time, with no persistent memory of what
already lives in the repo. In practice this means: the same `Select`
component gets reimplemented five times with slightly different props, the
same date-formatting helper appears in three files, and the same status
string gets hardcoded in every component that needs it — because to the
agent, each session looks like a blank page. Over time this rots a codebase
exactly the way copy-paste-driven development always has, except faster.

`duplication-guard` gives an agent a standing rule: **search for an existing
equivalent before writing something new, and if nothing exists but the new
code is reusable, put it in one place and reference it from everywhere else.**
It also adds a retroactive `/audit` for cleaning up duplication that already
exists in a project, with control toggles for how aggressive it should be.

## What it does

- **Proactively**, before writing a new UI component, utility function,
  config value, or (if enabled) hardcoded text: searches for a functional
  equivalent by purpose, not just literal text; reuses it if found; creates a
  central file for it if not found but reusable; and if it detects that new
  code duplicates something **pre-existing**, it proposes centralizing both
  instead of applying the change directly.
- **Retroactively**, via `/audit`: runs a deterministic structural scan
  (`scripts/scan.js`) over the whole project to find likely-duplicate code
  blocks and repeated string literals, filters that raw list with semantic
  judgment, and presents a plan — always asking for confirmation before
  touching anything, since audited code is pre-existing and potentially in
  production.
- **Configurable** via `/toggle` and inspectable via `/status`.

## Compatibility matrix

| Tool | Native support | How it's wired up |
|---|---|---|
| Claude Code | Full — native Agent Skill + slash commands | Drop `duplication-guard/` in `.claude/skills/` (or wherever your Claude Code skill path points); `/audit`, `/toggle`, `/status` work out of the box via `.claude/commands/` |
| Cursor | Partial — via project rules | Copy `adapters/AGENTS.md.snippet.md` into `.cursor/rules/duplication-guard.mdc`; no native slash commands, use natural language instead (see `adapters/cursor.md`) |
| Codex / other `AGENTS.md`-driven tools | Partial — via `AGENTS.md` | Paste `adapters/AGENTS.md.snippet.md` into the project's `AGENTS.md`; no native slash commands, use natural language (see `adapters/codex.md`) |
| Any other agent that reads a repo-level instructions file | Partial | Same approach as Codex — paste the snippet into whatever instructions file that tool reads |

In every case, `SKILL.md` in this repo is the single source of truth for the
rules. The `.claude/commands/*.md` wrappers and the adapter snippets exist
only to point back at it (or restate it in condensed prose for tools that
can't read `SKILL.md` directly) — they don't contain independent logic.

## Install

**Claude Code:**

```bash
cp -r duplication-guard ~/.claude/skills/duplication-guard
cd ~/.claude/skills/duplication-guard && npm install
```

(or place it in your project's own `.claude/skills/` if you want it scoped
to one repo rather than available globally). The `/audit`, `/toggle`, and
`/status` commands become available once the skill is on Claude Code's skill
path.

The `npm install` step is a **one-time step for the skill itself**, not
something you repeat per project. `scripts/scan.js` depends on the
[`ignore`](https://www.npmjs.com/package/ignore) package to correctly
interpret real `.gitignore` syntax (globs like `*.generated.js`, negation
like `!keepme.jsx`, anchoring, etc.) — reimplementing that by hand turned out
to be a real bug source (an earlier version only matched literal path
prefixes and silently failed on any wildcard or negation pattern, which
describes most real-world `.gitignore` files). Because `scan.js` already
resolves its own `config.default.json` via `__dirname` relative to the
skill's own directory, its `node_modules` also lives there — installed once
when you set up or update the skill, used against however many target
projects you point `/audit` at afterward. If you update the skill (e.g. `git
pull` a newer version into the skill directory), re-run `npm install` there
in case dependencies changed.

You don't have to remember this yourself: `/audit` also checks for the
dependency and offers to run `npm install` in the skill's own directory
automatically (with your explicit confirmation first) if it's missing — see
`SKILL.md`. Running it manually here is just an alternative for anyone who'd
rather set it up ahead of time.

**Cursor / Codex / other tools:** see `adapters/cursor.md` or
`adapters/codex.md` respectively — these tools don't discover `SKILL.md`
automatically, so you paste a condensed snippet (`adapters/AGENTS.md.snippet.md`)
into whatever instructions file they do read.

## Configuration

The skill reads/writes `.duplication-guard/config.json` in the **target
project's** root (not in this skill's own directory). It's created from
`config.default.json` the first time the skill runs in a project.

| Key | Default | Meaning |
|---|---|---|
| `duplication_detection` | `true` | Master switch for the whole skill (proactive + retroactive) |
| `hardcoded_text_extraction` | `false` | Opt-in: also apply the centralization logic to hardcoded strings/literals, not just code structures |
| `retroactive_audit_enabled` | `true` | Whether `/audit` is allowed to run in this project |
| `central_dir_convention` | `"src/shared"` | Where to put new central files if the project has no existing shared-code convention |
| `ignore_patterns` | `[]` (empty; see below) | Regex strings tested against candidate hardcoded-text values in `scripts/scan.js`, as a **secondary, manual** filter; anything matching is dropped from the report |

Toggle from Claude Code:

```
/toggle hardcoded_text_extraction on
/toggle central_dir_convention packages/shared
/toggle ignore_patterns ^TODO:
```

Or in natural language, in any tool: "turn on hardcoded text extraction for
this project", "use packages/shared as the central directory", "ignore
strings that look like TODO comments".

**CSS-class noise is filtered by context, not by regex.** `scripts/scan.js`
detects any string value used as a `className`/`class` attribute anywhere in
the project and excludes it from `repeatedStrings` automatically and
unconditionally — this is the primary defense against Tailwind/utility-class
strings being reported as hardcoded-text candidates, and it's listed in the
scanner's output under `classAttributeValuesExcluded`. This replaced an
earlier shape-based approach (a regex requiring a hyphen or colon somewhere
in the string) that turned out to be structurally unfixable: a real utility
class string and ordinary UI copy that happens to contain a hyphenated word
(`"check-in is available now"`, `"your sign-up is complete"`) can be
character-for-character indistinguishable out of context. No amount of regex
tuning solves that; only knowing *where the value came from* does.

Because of that, `ignore_patterns` now defaults to an **empty array** — it is
a manual, opt-in filter for the narrower set of cases the context detector
cannot see, e.g. class strings assembled dynamically via
`clsx()`/`classnames()` calls (where the literal never appears inside a
`className="..."` attribute) or used inside `style={{...}}`. `/toggle
ignore_patterns <regex>` **appends** a new pattern; it doesn't replace the
list. To remove a pattern or replace the whole array, edit
`.duplication-guard/config.json` directly — each entry is a regex source
string compiled with `new RegExp(pattern)` (no flags), so escape backslashes
as needed for valid JSON.

Check current state:

```
/status
```

## Important caveats

- **This is heuristic, AI-assisted detection — not a deterministic linter.**
  It relies on the agent's semantic judgment on top of a cheap structural
  pre-pass (`scripts/scan.js`). It will miss some duplication and will
  occasionally flag near-misses that aren't real duplicates. Treat its output
  as a proposal, not a verdict.
- **Pre-existing code is never changed without explicit confirmation.**
  Whether found proactively (rule 4 in `SKILL.md`) or via `/audit`, anything
  that isn't brand-new-in-this-session code requires you to approve the
  change before it's applied.
- `scripts/scan.js` never modifies files — it only reads and reports.
- **`scripts/scan.js` always produces valid JSON on stdout, regardless of the
  `ignore` dependency's health.** Missing, corrupted (e.g. an interrupted
  `npm install` leaving an empty index file), or incompatible installs are
  all treated the same way: a warning on stderr, and the scan proceeds
  without `.gitignore` filtering rather than crashing. This is checked both
  at `require()` time and around every actual use of the package's API, so
  a dependency that loads but misbehaves can't bring down the process
  either.
- **`ignorePatternsApplied` in the report reflects only patterns that
  actually compiled and ran — never the raw config.** If an
  `ignore_patterns` entry has invalid regex syntax (e.g. an unclosed
  bracket) **or isn't a string at all** (the schema requires `string`, but
  `new RegExp(...)` silently coerces numbers/`null`/objects/booleans into a
  regex instead of throwing — `new RegExp(123)` becomes `/123/`, not an
  error), it's dropped both from filtering and from this field either way,
  through the same rejection path and stderr warning. Only the *type* is
  checked, not content — an empty string (`""`) is still a valid `string`
  and is applied normally, whatever you think of it as a regex. This field
  is a documented contract (see `SKILL.md`): treat it as ground truth for
  what was applied, not as an echo of `.duplication-guard/config.json`.
- **`SKILL.md` never tells the agent to run `node scripts/scan.js` as a bare
  relative path.** A normal `/audit` session runs with the *audited
  project* as the working directory, not this skill's own directory, so a
  bare relative path reliably fails with a "module not found" error. This
  skill is installed two different ways — a real plugin (marketplace
  install, or a manually-copied `~/.claude/skills/` folder, which Claude
  Code also auto-detects as a plugin because it bundles
  `.claude-plugin/plugin.json`) — and `SKILL.md`'s "Locating this skill's
  own files" section resolves the real path for either case: `${CLAUDE_PLUGIN_ROOT}`
  when that substitutes to a real path, the documented manual-install
  location otherwise, and a portable `find`-plus-`case`-glob search as a
  last resort. That fallback command was deliberately written to avoid
  `find -path` glob patterns and `grep`: both were tested directly against
  real installs while building this fix and matched inconsistently across
  environments (some `find` implementations don't expand a multi-segment
  `-path` pattern the way GNU find does; some shells alias `grep` to
  something with different pattern semantics). The fallback also accounts
  for marketplace-installed plugins nesting under an extra version
  directory (`.../duplication-guard/1.2.0/scripts/scan.js`), which a naive
  fixed-depth path assumption would miss.

## Known limitations

These are intentional scope decisions, not bugs — documented here so they
aren't re-reported as regressions:

- **Structural duplicate detection only understands JS/TS-family declaration
  syntax**: `function ...`, `const x = (...) => ...` (including a TS generic
  parameter list like `const identity = <T,>(value: T): T => {...}`, and a
  bare single parameter with no parens, `const double = x => {...}`),
  `class ...`, and anonymous `export default (...) => {...}` (no
  `const`/name at all — common for single-component page files). It
  correctly handles destructured-parameter arrow components (e.g.
  `const Foo = ({ a, b }) => (...)`), block bodies, and parenthesized-JSX
  arrow bodies. It does **not** understand indentation-based languages —
  `.py` and `.rb` files are deliberately excluded from
  `CODE_EXTENSIONS` in `scripts/scan.js` rather than silently producing wrong
  block boundaries. Adding real support would mean implementing a separate,
  indentation-aware block extractor for those languages; until that exists,
  the extension list should not claim support it doesn't have.
- **Repeated-string detection only counts repetition across different
  files.** A string hardcoded three times within the *same* file is not
  reported by `scripts/scan.js` (`findRepeatedStrings` counts distinct files
  a value appears in, not total occurrences). This is a deliberate scope
  choice: cross-file duplication is the failure mode this skill exists to
  prevent (the same value drifting independently in multiple places);
  same-file repetition is a single-file readability concern better caught by
  a linter or by the agent's own judgment while editing that file directly.
  If you need same-file repetition flagged too, that would be a deliberate
  scope expansion, not a bug fix — raise it explicitly.
- Hardcoded-text candidates in `repeatedStrings` come from two sources:
  quoted string literals (`"string-literal"`) and JSX text children
  (`"jsx-text"`, e.g. `<p>Some text</p>`). Interpolated JSX expressions
  (`{name}`) are excluded from the JSX-text source by construction. Both
  sources are merged into one `repeatedStrings` list, tagged via a `sources`
  array per entry. A third category, `"css-class-attribute"`, is detected
  separately (see below) and never appears inside `repeatedStrings` itself —
  it's reported under its own top-level `classAttributeValuesExcluded` field
  instead, since those values are excluded from consideration entirely
  rather than being repeated-string candidates.
- **CSS-class exclusion is context-based, not shape-based, and scoped per
  (value, file) occurrence — not global, and only covers literal
  `className`/`class` attributes (directly quoted, or a static string inside
  a JSX expression container).** `scripts/scan.js` extracts every value used
  as `className="..."`, `class="..."`, `className={"..."}`, or
  `className={'...'}`, and excludes that value from `repeatedStrings`
  **only for the specific file** where it was seen used that way
  (`classAttributeValuesExcluded` in the report, each entry naming its
  file). The same text found in a different, unrelated file where it was
  *not* used as a class attribute is unaffected and can still repeat
  normally — e.g. `className="active"` in one button component doesn't stop
  `"active"` from being flagged as repeated plain UI copy across two
  unrelated status-label components. It does **not** trace values through
  indirection: a class string built by `clsx(...)`, `classnames(...)`,
  `cva(...)`, assigned to an intermediate variable before being used, a
  ternary (`className={cond ? "a" : "b"}`), a template literal with
  interpolation, or applied via `style={{...}}` instead of `className`, is
  invisible to this mechanism and falls back to whatever `ignore_patterns`
  (empty by default) is configured to catch. This is a known gap, not a bug:
  reliably tracing arbitrary indirection would require real static analysis,
  not a regex-based scanner.
- **JSX-text extraction only runs on `.jsx`/`.tsx`/`.vue`/`.svelte` files**
  (`JSX_TEXT_EXTENSIONS` in `scripts/scan.js`), not on every extension in
  `STRING_LITERAL_EXTENSIONS`. Plain `.js`/`.ts`/`.mjs`/`.cjs` files
  essentially never contain real JSX, but commonly contain numeric
  comparisons (`x > 5 && y < 10`) or HTML embedded in an ordinary string
  (`"<div>...</div>"`) — running the `>text<` JSX-text regex against those
  produced garbage matches (a fragment like `"5 && y"` reported as if it
  were UI copy, or a redundant partial match alongside the correct
  whole-string `"string-literal"` entry for embedded HTML). Narrowing the
  extension list fixes both cases, but the residual risk is not zero: a real
  `.tsx` file can still have a numeric comparison sitting near genuine JSX,
  which would still be misread. This is accepted as a known limitation
  rather than solved with a full JSX parser.
- **Template literals containing interpolation (`` `...${expr}...` ``) are
  never reported.** `extractStringLiterals` discards the entire backtick
  literal if its content contains `${`, rather than reporting the raw
  `${...}` syntax as if it were fixed text. A dynamically-composed value
  (e.g. `` className={`border rounded ${active ? 'bg-blue' : 'bg-gray'}`} ``)
  is not static text and is not a valid "extract this into a constant"
  candidate as-is, so it's excluded rather than reported misleadingly.
- **Comment stripping is string-aware, via a single shared character-scan
  function (`stripCommentsAwareOfStrings`), used both for brace-depth
  counting in `extractBlocks` and for hash normalization in
  `normalizeForHash`.** A naive regex-based stripper gets two things wrong:
  a `//` inside a string (e.g. a URL like `'https://api.example.com/x'`)
  isn't a real comment and must not truncate the rest of the line; and a
  stray `{`/`}` a human left inside a `//` comment isn't real code and must
  not affect brace-depth counting for the rest of the file (previously, one
  could "leak" a function's extracted block past its real closing brace,
  swallowing whatever function came after it). The shared function tracks
  string state (single/double/template-literal, with backslash-escape
  awareness) character by character rather than trying to fix this with two
  separate regexes.
- **`normalizeForHash` blinds every non-keyword identifier to a generic `ID`
  token, with no exceptions — including identifiers used as a call target**
  (`fetchUsers(...)` and `deleteAllOrders(...)` both normalize to `ID(...)`).
  This is deliberate, not an oversight: `SKILL.md` promises to catch
  duplication by *purpose*, not just literal text, which requires seeing
  past a renamed helper (`trackEvent(...)` vs. `logEvent(...)`, identical
  body) — and that requires blinding call targets along with every other
  identifier, since there's no reliable way to tell "renamed but equivalent"
  apart from "same shape, opposite effect" by regex alone. The known
  consequence: two structurally identical blocks that call functions with
  clearly opposing real-world effects (e.g. a data-fetch helper vs. a
  bulk-delete helper) can be reported as the same structural candidate. This
  is treated the same way as any other coincidental structural match this
  scanner over-reports by design (e.g. two unrelated components that happen
  to both use `useState` and a `div`) — it relies on the agent's semantic
  judgment (`SKILL.md`'s `/audit` step 2 calls this out explicitly: open the
  source and check whether the diverging calls are actually equivalent
  before proposing anything) and mandatory human confirmation before
  anything is centralized, rather than on the script reducing what it
  reports. An earlier revision tried making the script preserve call-target
  names specifically to close this gap; it was reverted because it directly
  fought the "catch renamed duplicates" goal (it had to special-case
  `function name(` declarations to avoid breaking that), and the risk it was
  guarding against was already covered by the two layers above it.
- **Curried arrow functions (HOC pattern) are resolved generically, but only
  explicitly tested up to 2 levels of currying** — e.g.
  `const withLogging = (Component) => (props) => { ... };`. The scanner
  distinguishes a real parenthesized-expression body from another curried
  parameter list by checking what follows the parenthesized group's closing
  `)`: another `=>` means it was a parameter list, not the body, and
  resolution continues from there (`resolveArrowBody` in `scripts/scan.js`).
  This mechanism loops rather than handling only one level, so chains longer
  than 2 (`(a) => (b) => (c) => { ... }`) are handled by the same code path,
  but are not covered by the test fixtures — treat deeper currying as
  unverified rather than guaranteed to work.
- **`MIN_BLOCK_LINES` is 5.** Blocks shorter than that are never considered
  for structural duplication, even if two of them are byte-for-byte
  identical after normalization. This is deliberate: below ~5 lines, the
  most common shape is a plain accessor/getter
  (`function getX(a) { const v = a.x; return v; }`), and two unrelated
  getters for unrelated fields are structurally identical under
  normalization but not a real duplication concern — flagging them would add
  noise to every `/audit` in exchange for catching a vanishingly rare
  genuine 4-line duplicate. Do not lower this threshold to accommodate a
  specific test fixture; make the fixture realistically sized instead (see
  `example/src/components/CurryHOC1.jsx` for the fixture that used to
  motivate a lower threshold, and why it was changed instead of the
  threshold).
- **Only the target directory's own `.gitignore` is honored — nested
  `.gitignore` files in subdirectories are not discovered or merged.** Real
  glob/negation syntax (`*.generated.js`, `!keepme.jsx`, anchored patterns,
  etc.) IS correctly handled as of the `ignore` npm dependency (see
  "Install" above) — this limitation is only about which `.gitignore` files
  get read, not how their syntax is interpreted. Most real-world exclusions
  live in the root `.gitignore` in practice; supporting nested ones would
  require replicating git's actual layered-resolution rules, which is a
  separate, larger piece of work than this scanner's scope.
- **Pointing the scanner at a single file instead of a directory scans just
  that one file** (`scanMode: "single-file"` in the report) rather than
  erroring or being rejected. This is useful for checking one component in
  isolation, but structural/repeated-string detection is inherently a
  cross-file comparison — a single file will never produce a
  `structuralDuplicates` or `repeatedStrings` match against itself, by
  design, not because detection failed. Config resolution in this mode
  searches **upward** from the file's directory for a `.duplication-guard/`
  folder (`findProjectRoot` in `scripts/scan.js`) — the same pattern
  ESLint/Prettier/etc. use — rather than only checking the file's immediate
  parent. This matters because real code files are almost always nested
  below the project root (`src/`, `src/components/`, ...), so checking only
  the immediate parent would essentially never find the real project config
  in practice. See `example-single-file-config/` for a regression fixture.

## Example / self-check

See [`example/`](example/) for a minimal project seeded with, among other
cases: two near-identical select components, a repeated hardcoded string (in
both quoted and JSX-text form), a pair of destructured-props arrow
components with no explicit body braces, and a Tailwind-class string meant
to be filtered out by the default `ignore_patterns` entry. Used to validate
that `/audit` correctly identifies the genuine duplicates, filters the
noise, and never applies anything without confirmation.
