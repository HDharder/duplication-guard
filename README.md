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
  blocks (via [jscpd](https://github.com/kucherenko/jscpd), as of v2.0.0 —
  see "Architecture" below) and repeated string literals (this project's own
  logic, unrelated to jscpd), filters that raw list with semantic judgment,
  and presents a plan — always asking for confirmation before touching
  anything, since audited code is pre-existing and potentially in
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
something you repeat per project. `scripts/scan.js` depends on two npm
packages:
- [`ignore`](https://www.npmjs.com/package/ignore), to correctly interpret
  real `.gitignore` syntax (globs like `*.generated.js`, negation like
  `!keepme.jsx`, anchoring, etc.) — reimplementing that by hand turned out
  to be a real bug source (an earlier version only matched literal path
  prefixes and silently failed on any wildcard or negation pattern, which
  describes most real-world `.gitignore` files).
- [`jscpd`](https://www.npmjs.com/package/jscpd) (as of v2.0.0), the
  structural-duplicate-detection engine itself, run as a subprocess — see
  "Architecture" below.

Because `scan.js` already resolves its own `config.default.json` via
`__dirname` relative to the skill's own directory, its `node_modules` also
lives there — installed once when you set up or update the skill, used
against however many target projects you point `/audit` at afterward. If
you update the skill (e.g. `git pull` a newer version into the skill
directory), re-run `npm install` there in case dependencies changed.

You don't have to remember this yourself: `/audit` also checks for both
dependencies and offers to run `npm install` in the skill's own directory
automatically (with your explicit confirmation first) if either is missing —
see `SKILL.md`. Running it manually here is just an alternative for anyone
who'd rather set it up ahead of time.

## Architecture

As of v2.0.0, structural duplicate detection is delegated to
[jscpd](https://github.com/kucherenko/jscpd) — a dedicated, actively
maintained copy/paste-detection engine — rather than this project's own
regex/hash-based detector. `scripts/scan.js` shells out to jscpd
(`node_modules/.bin/jscpd`) as a subprocess against the audited project
root, requesting the `json` reporter into a temp directory, with jscpd's own
defaults overridden to match this project's config:
- `--min-lines` is set to a fixed `4` (`JSCPD_MIN_LINES`) — **deliberately
  not** the same value as `MIN_BLOCK_LINES` (5, the legacy-js fallback
  engine's own threshold). See "Known limitations" below: this is an
  empirically-tuned value, not a clean translation, and reusing
  `MIN_BLOCK_LINES` directly for jscpd was tested and found to miss
  realistic short duplicates with a renamed function/parameter name.
- `--min-tokens` is set to a fixed `5` (`JSCPD_MIN_TOKENS`) — see "Known
  limitations" below for why, since jscpd has no line-only mode and this
  required empirical tuning rather than a clean 1:1 config translation.
- `--format` is restricted to `javascript,jsx,typescript,tsx,vue,svelte` —
  the same language family this project already extracts hardcoded text
  for, not jscpd's full 223+-language catalog (see "Known limitations").
- `--ignore` is built from the same directory-name exclusion list
  (`node_modules`, `.git`, `dist`, `build`, etc.) the rest of `scan.js`
  already used; jscpd's own default `.gitignore` respect is left enabled
  rather than disabled, consistent with the `ignore`-package-based
  `.gitignore` handling used for the rest of the scan.

jscpd's pairwise clone output is reformatted into this project's existing
`structuralDuplicates` shape (`{ structuralHash, occurrences: [...] }`, plus
a new additive `language` field) so every existing consumer — `SKILL.md`,
the `example/` regression fixtures — sees the same field names as before.
`repeatedStrings`, `classAttributeValuesExcluded`, and every other part of
the report are entirely unaffected: jscpd has no equivalent capability for
hardcoded-text extraction, so that logic remains this project's own,
unchanged by the migration.

If jscpd is missing, corrupted, or its subprocess fails for any reason
(timeout, crash, unparseable output), `scan.js` automatically falls back to
the pre-v2.0.0 in-house JS/TS-only detector rather than reporting no
structural duplicates at all — a silent capability loss seemed worse than a
narrower-but-working fallback that had already been exercised through 17
rounds of adversarial testing. `report.structuralDuplicatesEngine` states
which engine ("jscpd" or "legacy-js") actually produced a given run's
`structuralDuplicates`.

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
- **Cursor and Codex have no equivalent of `SKILL.md`'s automatic
  `config.schema.json` location — they rely on one-time manual
  registration instead, deliberately.** `AGENTS.md.snippet.md` (the
  behavioral content Cursor/Codex actually follow) tells the agent to
  check `config.schema.json` for the authoritative config-key list before
  validating a key or reporting status, but that instruction has no
  location baked in — Cursor/Codex have neither `${CLAUDE_PLUGIN_ROOT}`
  nor any plugin-install convention for `SKILL.md`'s multi-step resolution
  to fall back through. Building an equivalent auto-discovery mechanism
  for those tools was considered and rejected: `adapters/cursor.md` and
  `adapters/codex.md` already ask the user to register one absolute path
  for `scripts/scan.js` at setup time (there's no way around this — the
  scanner has to be invoked from *somewhere*), and `config.schema.json` /
  `config.default.json` live in that same directory, so the existing
  registered path already covers all three files without asking the user
  to configure anything twice. The decided fallback for the case where no
  path was ever registered: `AGENTS.md.snippet.md` inlines the current key
  list directly (with descriptions), explicitly labeled as a
  possibly-stale snapshot rather than the authoritative source — good
  enough for simple toggle/status requests, with a clear pointer back to
  the real file once a path exists. This is the same class of bug as an
  earlier round's fix for `SKILL.md` itself (an instruction that
  presupposes a file location the agent isn't actually given), just
  propagated to the two adapters that never got it.

## Known limitations

These are intentional scope decisions, not bugs — documented here so they
aren't re-reported as regressions:

- **Structural detection is scoped to
  javascript/jsx/typescript/tsx/vue/svelte in both engines** — not jscpd's
  full multi-language catalog — to stay consistent with the language scope
  of hardcoded-text extraction (`repeatedStrings`/`classAttributeValuesExcluded`),
  which remains JS/TS-family only. Widening structural detection alone would
  produce `structuralDuplicates` entries in languages this project has no
  corresponding text-extraction coverage for. This is a deliberate scope
  boundary for v2.0.0, not a jscpd limitation — jscpd itself supports far
  more languages, and widening this later (with matching text-extraction
  support) is a reasonable future enhancement.
- **The "legacy-js" fallback engine** (used only when jscpd is
  missing/corrupted/fails — check `report.structuralDuplicatesEngine`) is
  further limited to specific JS/TS-family declaration syntax: `function
  ...`, `const x = (...) => ...` (including a TS generic parameter list like
  `const identity = <T,>(value: T): T => {...}`, and a bare single
  parameter with no parens, `const double = x => {...}`), `class ...`, and
  anonymous `export default (...) => {...}` (no `const`/name at all —
  common for single-component page files). It correctly handles
  destructured-parameter arrow components (e.g.
  `const Foo = ({ a, b }) => (...)`), block bodies, and parenthesized-JSX
  arrow bodies. It does **not** understand indentation-based languages —
  `.py` and `.rb` files are deliberately excluded from `CODE_EXTENSIONS` in
  `scripts/scan.js` rather than silently producing wrong block boundaries.
  **jscpd (the primary engine) does not have this limitation** — it
  correctly detects duplicates in TypeScript decorator-annotated classes and
  Vue single-file components, neither of which the legacy engine was ever
  built to handle; see the v1→v2 baseline diff below for confirmed test
  results.
- **v1.0.0 → v2.0.0 baseline change.** The final v2.0.0 `example/` numbers
  are `scannedFiles: 46`, `structuralDuplicates: 16` array entries,
  `classAttributeValuesExcluded: 9`, `repeatedStrings: 13`
  (`hardcoded_text_extraction: true`), up from v1.0.0's `40` / `9` / `7` /
  `12`. Three different things are bundled in that delta and shouldn't be
  conflated:
  1. **Three new fixture pairs were deliberately added** as permanent
     regression tests for jscpd-specific capability or gaps confirmed by
     direct testing — a TypeScript decorator-annotated class pair
     (`src/services/ServiceA.ts`/`ServiceB.ts`), a Vue single-file component
     pair (`src/vue/Widget1.vue`/`Widget2.vue`), and a renamed-signature
     function pair (`src/utils/calculateTotal.ts`/`calculateSum.ts`, see the
     `JSCPD_MIN_LINES` item below). These account for +6 `scannedFiles`, +4
     `structuralDuplicates` entries, +2 `classAttributeValuesExcluded` (the
     shared Vue `class="widget"`), and +1 `repeatedStrings` (the shared
     `console.log('added', ...)` string in the two services) — all
     incidental to having added new files with class attributes and
     repeated strings, not because jscpd changed how
     `classAttributeValuesExcluded`/`repeatedStrings` are computed (it has
     no equivalent capability to either; that logic is untouched by the
     migration).
  2. **Lowering `JSCPD_MIN_LINES` to 4 (see its own item below) surfaced 3
     more genuine pairs in the pre-existing fixture set that were never in
     the v1.0.0 baseline at all**: `DynamicClass1.jsx`/`DynamicClass2.jsx`,
     `StatusLabel1.jsx`/`StatusLabel2.jsx`, and
     `buildEmail.js`/`buildEmail2.js`. None of these were noise — each is a
     genuine structural duplicate the legacy engine's `MIN_BLOCK_LINES: 5`
     threshold (which the same fixtures were also short enough to fall
     under) had always silently excluded too; jscpd at `--min-lines 4`
     simply has a lower floor for what "obviously short but genuinely
     duplicated" looks like.
  3. **The remaining pre-existing-fixture delta (9 → 11 array entries)
     reflects jscpd vs. the legacy detector directly** — every difference
     was individually investigated, not just accepted:
  - **Gained**: a coincidental cross-file match between
    `CommentBraceFile1.jsx` and `CartPage.jsx` (jscpd's tokenizer finds a
    short JSX-returning tail shared between two otherwise-unrelated
    components) — this is ordinary "over-report, let semantic judgment
    filter it" noise, the same category the legacy engine also always
    produced for coincidental matches, not a new class of problem.
  - **Lost**: `CartPage.jsx`/`MiniCartPage.jsx`, a **genuine** duplicate
    pair present in the v1.0.0 baseline, is no longer reported at the
    `--min-tokens 5` value this project uses. Root cause, confirmed by
    direct testing rather than assumed: jscpd's clone matching is greedy
    over token ranges shared across the *entire* scanned set, not purely
    pairwise — the coincidental `CommentBraceFile1`↔`CartPage` match above
    "claims" `CartPage.jsx`'s relevant token range first, which prevents
    the genuine `CartPage`↔`MiniCartPage` match from also being reported at
    the same threshold. This was reproduced directly: no single
    `--min-tokens` value from 1 through 20 recovers every known-good pair
    with zero coincidental noise simultaneously — which pair goes missing
    shifts non-monotonically as the threshold changes, because it depends
    on jscpd's internal token-range-consumption order, not just the
    threshold value. `5` was chosen as the value that recovers the most
    genuine pairs with the least noise across everything tested, not
    because it's provably optimal. **This is a confirmed regression from
    the v2.0.0 migration** — a real duplicate that v1.0.0 caught and
    v2.0.0, at this config, does not. If this specific pattern matters for
    your project, treat `/audit`'s output as a starting point, not
    exhaustive — this was already true before v2.0.0 (detection here has
    always been heuristic, not a linter), but the *specific* gap changed
    shape with the engine.
  - **Format quirk, not a count change**: for Vue single-file components,
    jscpd names occurrences like `Widget1.vue:javascript` (appending the
    matched block type) rather than a bare file path — confirmed by direct
    testing against a synthetic Vue fixture pair, which jscpd correctly
    flagged as a structural duplicate (a genuine new capability; the legacy
    engine never understood `.vue` files at all despite `.vue` being listed
    in its extension set). Consumers that cross-reference
    `structuralDuplicates[].occurrences[].file` against `scannedFiles` or
    `repeatedStrings` paths for non-Vue files are unaffected; a Vue-aware
    consumer should be prepared for this suffixed form.
- **`JSCPD_MIN_LINES` (4) is deliberately a different value from
  `MIN_BLOCK_LINES` (5, the legacy-js engine's threshold) — not a straight
  translation of the same config concept, and this is the second confirmed
  regression found after the initial v2.0.0 migration, discovered the same
  way as the others: a purpose-built minimal-realistic-size fixture, not
  assumption.** jscpd measures "duplicated lines" as the span of the
  actually-matched token region, which **excludes** a differing signature
  line — a realistic 6-line function pair differing only in the function
  name and one parameter name (e.g. `calculateTotal(items)` vs.
  `calculateSum(products)`, otherwise-identical bodies — see
  `example/src/utils/calculateTotal.ts`/`calculateSum.ts`) has a matched
  region of only 4 lines once the signature is excluded, silently dropped
  at `--min-lines 5` despite being an obvious 6-line duplicate to a human
  reader. This is systematic, not incidental like the `CartPage` case
  above: it doesn't need a coincidental competing match to trigger, any
  short renamed-signature function pair near the threshold is at risk.
  Investigated by testing `--min-lines` values 2 through 5 against the full
  `example/` fixture set, plus dedicated boundary fixtures at 4/5/7 total
  lines with only a function name renamed, or a function name **and**
  parameter renamed:
  - `--min-lines 4` recovers the reported bug and the 3 additional genuine
    pairs listed above, at the cost of exactly zero additional coincidental
    noise pairs beyond the one already documented — a strict improvement in
    every test performed.
  - `--min-lines 3` and below reopen the same class of noise
    `JSCPD_MIN_TOKENS` already fights: dozens of coincidental cross-file
    matches between unrelated files sharing trivial JSX boilerplate (37
    distinct pairs at `--min-lines 2` vs. 15 at `--min-lines 4`, same
    fixture set) — not usable.
  - **This is not a complete fix, and the gap is wider than "name renamed,
    parameter unchanged" alone.** A 4-5 total-line function differing only
    in its name (parameter name unchanged) still produces a matched region
    too short to clear `--min-lines 4` — but so does the more common
    real-world case of the function name **and** every parameter renamed
    (e.g. `calc(a, b)` -> `compute(x, y)`, logically identical 6-line body),
    confirmed directly the same way: `--min-tokens 1` catches it,
    `--min-tokens 5` (this project's real value) does not. Both are the
    same underlying failure mode — the matched token region shrinks to
    exclude whatever differs in the signature, and a fully-renamed
    signature just excludes more of it — so don't read the narrower
    single-parameter phrasing above as the boundary of the problem; treat
    any short renamed-signature function pair near the threshold as at
    risk, regardless of how much of the signature was renamed. There is no
    single `--min-lines` value that catches every minimal-realistic-size
    renamed duplicate without reopening the noise above; this is the same
    honest conclusion already reached for `JSCPD_MIN_TOKENS`, for the same
    underlying reason (jscpd's matched-region size depends on how much of
    the code differs, not just how long the code is).
  - **A declaration-boundary-aware post-filter was considered and
    deliberately not implemented**: measuring `MIN_BLOCK_LINES` against the
    whole enclosing function/class (found via declaration-boundary parsing)
    rather than jscpd's raw matched span. Rejected because (a) it would
    reintroduce JS/TS-specific declaration parsing — the exact fragility
    class this migration moved away from — as a mandatory step even for
    languages jscpd understands natively that this project's own parser
    never has (Vue, TS decorators), and (b) it wouldn't actually help: a
    post-filter can only narrow jscpd's own candidate list, never recover a
    pair jscpd's tokenizer didn't already find similar enough to register
    as a clone candidate in the first place.
  - **This value is NOT shared with `MIN_BLOCK_LINES`, and lowering
    `MIN_BLOCK_LINES` itself to 4 was directly tested and confirmed to
    reopen a previously-fixed regression**: the legacy-js engine hashes the
    *whole* block with every identifier (including field-access names)
    blinded, so two structurally-identical-but-unrelated 4-line accessors
    (`function getUserName(user) { const value = user.name; return value; }`
    vs. `function getProductPrice(item) { const value = item.price; return
    value; }`) collide again at `MIN_BLOCK_LINES: 4` — this is the exact
    noise case a much earlier round already fixed by raising this threshold
    to 5 for a curried-HOC fixture, and it reappears if the two engines'
    thresholds are naively merged into one shared constant. jscpd does not
    have this specific failure mode (it never hashes the whole block; only
    the matched region matters), which is why its own threshold could
    safely move independently.
- **jscpd is run with `--cross-formats javascript,jsx,typescript,tsx`,
  because without it jscpd NEVER compares code across different formats,
  even byte-for-byte-identical logic.** Confirmed directly: a `.js` file
  and a `.ts` file with an otherwise-identical function landed in
  completely separate format buckets (`javascript`: 1 file analyzed, 0%
  duplication / `typescript`: 1 file analyzed, 0% duplication — never
  compared against each other) even at `--min-tokens 1`. In practice this
  made a gradual `.js` -> `.ts` migration (or `.jsx` -> `.tsx`) — an
  extremely common refactor — structurally invisible for however long the
  same logic lived in both files, no matter how low the thresholds were,
  because format is jscpd's outermost partition, checked before any token
  comparison runs. `--cross-formats` is a real, documented jscpd flag, not
  an undocumented workaround: formats named in the same group are compared
  against each other, with TS type annotations stripped before comparison.
  Confirmed fixed with a dedicated `formatDate`(`.js`)/`formatDay`(`.ts`)
  regression fixture — see `example/src/utils/formatDateJs.js`/
  `formatDateTs.ts` — 0 matches without the flag, 1 clean 72-token match
  with it; also confirmed working the same way for a `.jsx`/`.tsx`
  component pair.
  - **Accepted cost, also directly tested**: enabling this on the
    `example/` fixture set surfaces three new low-token boilerplate false
    positives alongside the genuine catch (`CartPage.jsx`/`buildEmail.js`,
    `ErrorPage.jsx`/`buildEmail.js`, and `SingleParamArrow1.jsx`/
    `identity1.ts` — all matched only on a trivial shared wrapper shape,
    8-12 tokens each, not real logic). This is not a new category of noise:
    it is the same low-token-near-threshold false-positive class this
    project already accepts and documents elsewhere (e.g. the
    `UrlDiffer1`/`UrlDiffer2` raw candidate, 25 tokens) — the calling agent
    is already expected to filter `structuralDuplicates` before proposing
    anything, per every note in this report.
  - **Only the javascript/jsx/typescript/tsx family is grouped this way —
    vue and svelte are deliberately excluded.** jscpd already extracts
    their embedded `<script>` blocks into a same-named format bucket (e.g.
    a `.vue` file's script contents get compared as `"javascript"`) on its
    own, a different, already-existing mechanism this flag does not need
    to touch.
- **`normalizeForHash` (the legacy-js engine only) no longer blinds numeric
  literals to a generic token.** This was a real bug, found by direct
  testing at a realistic scale (180 files templated from the same source,
  differing only in one numeric constant each): `* 1` through `* 5` all
  normalized to the same `NUM` token, collapsing all 180 files into a
  single `structuralDuplicates` group — expensive to report and useless to
  review, since the group's actual content was 5 genuinely different
  multipliers, not one duplicate. This is architecturally different from
  identifier-blinding (kept as-is, and deliberately — see the `ID`-blinding
  comment above): a renamed identifier doesn't change behavior, so blinding
  it is correct; a different numeric constant usually *does* change
  behavior (a 5% rate is not a 50% rate, even with identical surrounding
  code), so treating them as interchangeable was never actually decided on
  its own merits — it rode along with string-literal blinding without
  separate scrutiny until this was tested. Two options were tested before
  deciding:
  - **Stop blinding numbers (chosen)**: precise, and directly confirmed to
    fix the 180-file collapse (splits cleanly into 5 groups of 36, one per
    genuine multiplier). Accepted cost, also directly confirmed: two blocks
    differing only in numeric-literal *formatting* with the same value
    (`100` vs `100.0`) no longer match. Judged narrower in practice than the
    collapse-into-one-giant-group failure mode, and this only affects
    legacy-js — jscpd compares literal tokens directly and was never
    affected by the original bug either way.
  - **Keep blinding, add an oversized-group warning (rejected)**: doesn't
    fix the underlying correctness problem (180 semantically-different files
    are still hashed as "identical"), it only makes the resulting report
    size visible after the fact via an arbitrary occurrence-count threshold.
    Managing the symptom, not the cause — rejected once the first option was
    confirmed to work with an acceptable, narrower tradeoff.
  String-literal blinding (`STR`) is intentionally left as-is and was not
  revisited here: it already went through this same scrutiny in an earlier
  round (see the `UrlDiffer1`/`UrlDiffer2` fixture, a deliberately accepted
  raw candidate) and was kept for the same "catch by shape, let the agent's
  judgment filter differing literal content" philosophy.
- **`normalizeForHash` (the legacy-js engine only) now strips `export`/
  `export default` and TypeScript type annotations from a block's
  signature before hashing.** This closes the legacy-js fallback's own
  version of the JS->TS migration gap fixed above for jscpd — a different
  root cause, same practical consequence. Confirmed directly: a plain JS
  function and a byte-for-byte-identical TS function (the same
  `formatDate`/`formatDay` pair used for the jscpd fixture) normalized to
  literally different text — `function ID(ID) { ... }` vs. `export
  function ID(ID: ID): ID { ... }` — purely because of the extra `export`
  and `: Type` tokens the old normalization included verbatim, breaking
  the match even though the logic is identical and neither `export` nor a
  type annotation changes runtime behavior. The stripping is scoped to the
  signature only — everything from the start of the block up to its first
  `{` or `=>` — found the same way `extractBlocks` finds a block in the
  first place; a colon inside the function *body* (an object literal like
  `{ role: name }`) is confirmed untouched, tested directly against a
  dedicated fixture with an object-literal body.
  - **Accepted, tested risk, not hypothetical**: two blocks whose ONLY
    difference is a parameter's TS type (e.g. `x: number` vs. `x: string`,
    identical body `return x + x`, which behaves very differently at
    runtime — arithmetic vs. string concatenation) now collide, confirmed
    directly. This is real, but not a *new* risk category: call targets are
    already blinded to a generic `ID` regardless of type (see the
    identifier-blinding item below), so this detector already collapses
    pairs whose real-world behavior differs despite identical shape, by
    design, on the understanding that the agent applies semantic judgment
    and gets human confirmation before centralizing anything. Stripping
    types doesn't create a new failure mode, only a new path into the one
    already accepted.
  - Kept as a permanent regression fixture alongside the jscpd
    `--cross-formats` fixture above — see
    `example/src/utils/formatDateJs.js`/`formatDateTs.ts`; this pair must
    appear in `structuralDuplicates` under both engines.

### More legacy-js-only implementation limitations

The four items below, like the two migration-gap fixes just above, are all
specific to `normalizeForHash`/`extractBlocks`/`resolveArrowBody` — legacy-js's
own implementation, never called by jscpd (the primary engine as of v2.0.0).
Grouped together here, rather than scattered through the general limitations
below, so the scope is unambiguous at a glance: none of the four apply when
`report.structuralDuplicatesEngine` is `"jscpd"`.

- **Comment stripping is string-aware (the legacy-js engine only), via a
  single shared character-scan function (`stripCommentsAwareOfStrings`),
  used both for brace-depth counting in `extractBlocks` and for hash
  normalization in `normalizeForHash` — both legacy-js-only functions;
  jscpd does its own tokenizing and never calls either.** A naive
  regex-based stripper gets two things wrong:
  a `//` inside a string (e.g. a URL like `'https://api.example.com/x'`)
  isn't a real comment and must not truncate the rest of the line; and a
  stray `{`/`}` a human left inside a `//` comment isn't real code and must
  not affect brace-depth counting for the rest of the file (previously, one
  could "leak" a function's extracted block past its real closing brace,
  swallowing whatever function came after it). The shared function tracks
  string state (single/double/template-literal, with backslash-escape
  awareness) character by character rather than trying to fix this with two
  separate regexes.
- **`normalizeForHash` (the legacy-js engine only) blinds every non-keyword
  identifier to a generic `ID` token, with no exceptions — including
  identifiers used as a call target** (`fetchUsers(...)` and
  `deleteAllOrders(...)` both normalize to `ID(...)`).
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
- **Curried arrow functions (HOC pattern) are resolved generically (the
  legacy-js engine only), but only explicitly tested up to 2 levels of
  currying** — e.g. `const withLogging = (Component) => (props) => { ...
  };`. The scanner distinguishes a real parenthesized-expression body from
  another curried parameter list by checking what follows the
  parenthesized group's closing `)`: another `=>` means it was a parameter
  list, not the body, and resolution continues from there
  (`resolveArrowBody` in `scripts/scan.js` — legacy-js only; jscpd handles
  arrow-chain parsing itself).
  This mechanism loops rather than handling only one level, so chains longer
  than 2 (`(a) => (b) => (c) => { ... }`) are handled by the same code path,
  but are not covered by the test fixtures — treat deeper currying as
  unverified rather than guaranteed to work.
- **`MIN_BLOCK_LINES` is 5 (the legacy-js engine only — jscpd has its own,
  separate `JSCPD_MIN_LINES`; see above for why the two are not the same
  constant).** Blocks shorter than that are never considered for structural
  duplication, even if two of them are byte-for-byte identical after
  normalization. This is deliberate: below ~5 lines, the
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

### General limitations (apply regardless of which structural-detection engine ran)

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
