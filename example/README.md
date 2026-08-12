# duplication-guard self-check example

This is a minimal, intentionally broken project used to validate that
`duplication-guard`'s `/audit` flow works end to end. It ships with
`hardcoded_text_extraction: true` and an empty `ignore_patterns` array in
`.duplication-guard/config.json` (CSS-class noise is filtered by context
now, not by regex — see issues 7–9 below), so all of the seeded issues below
are in scope.

## Seeded issues

1. **Duplicated component (brace-bodied)**:
   [`src/components/CountrySelect.jsx`](src/components/CountrySelect.jsx) and
   [`src/components/LanguageSelect.jsx`](src/components/LanguageSelect.jsx)
   are near-identical `<select>` wrappers that differ only in the option list
   and label text. Should be centralized into a single generic
   `Select`/`OptionSelect` component under `src/shared/components/`.
2. **Duplicated component (destructured-props, parenthesized-JSX body, no
   explicit braces)**:
   [`src/components/AvatarNoBraces.jsx`](src/components/AvatarNoBraces.jsx)
   and
   [`src/components/UserBadgeNoBraces.jsx`](src/components/UserBadgeNoBraces.jsx)
   are the same shape (`const X = ({ a, b }) => (<div>...</div>);`) with
   different names/props. Kept here as a regression fixture.
3. **Duplicated component (curried HOC / arrow-returning-arrow, no explicit
   braces on the outer function)**:
   [`src/components/CurryHOC1.jsx`](src/components/CurryHOC1.jsx) and
   [`src/components/CurryHOC2.jsx`](src/components/CurryHOC2.jsx) are both
   `const withX = (Component) => (props) => { ... };` (5 real lines). Kept
   here as a regression fixture.
4. **Repeated hardcoded text (mixed quoted + JSX-text)**: the phrase
   `"Something went wrong. Please try again later."` appears as a quoted
   string in [`src/pages/SignupPage.jsx`](src/pages/SignupPage.jsx) and
   [`src/pages/ProfilePage.jsx`](src/pages/ProfilePage.jsx), and as plain JSX
   text (no quotes) in
   [`src/components/ErrorBanner.jsx`](src/components/ErrorBanner.jsx) and
   [`src/pages/ErrorPage.jsx`](src/pages/ErrorPage.jsx).
5. **Repeated hardcoded text, plain lowercase with no punctuation**: the
   phrases `"add to cart"` and `"no items found in your cart"` repeat as JSX
   text across [`src/pages/CartPage.jsx`](src/pages/CartPage.jsx) and
   [`src/pages/MiniCartPage.jsx`](src/pages/MiniCartPage.jsx) (which are also
   a structural duplicate of each other).
6. **Repeated hardcoded text containing a hyphenated English word**: the
   phrase `"check-in is available now"` repeats as JSX text across
   [`src/pages/CheckInBanner1.jsx`](src/pages/CheckInBanner1.jsx) and
   [`src/pages/CheckInBanner2.jsx`](src/pages/CheckInBanner2.jsx). A
   shape-based (regex) CSS-class filter cannot get this right: any regex
   loose enough to catch real Tailwind classes containing a single
   hyphenated token also catches this phrase. Resolved correctly because
   CSS-class filtering is context-based, not shape-based.
7. **Noise case, filtered by context, scoped per file**: the Tailwind class
   string `"border rounded px-2 py-1 text-sm"` repeats as a real
   `className="..."` value across `CountrySelect.jsx`, `LanguageSelect.jsx`,
   and [`src/components/StyledCard.jsx`](src/components/StyledCard.jsx); and
   `"avatar"` similarly repeats across `AvatarNoBraces.jsx` and
   `UserBadgeNoBraces.jsx`. All should appear in `classAttributeValuesExcluded`
   (each entry naming its own file) and never in `repeatedStrings`.
8. **Same text as both a class attribute AND legitimate copy, in different
   files — must NOT be excluded globally**:
   [`src/components/IconButton.jsx`](src/components/IconButton.jsx) has
   `className="active"`. Separately,
   [`src/components/StatusLabel1.jsx`](src/components/StatusLabel1.jsx) and
   [`src/components/StatusLabel2.jsx`](src/components/StatusLabel2.jsx) — files
   completely unrelated to `IconButton` — both render `<span>active</span>` as
   plain UI copy. `"active"` must appear in `classAttributeValuesExcluded`
   scoped to `IconButton.jsx` only, **and** in `repeatedStrings` for the two
   status labels. An earlier version of the CSS-class exclusion was global
   (any file using a value as a class removed that value from
   `repeatedStrings` project-wide), which silently dropped this exact case;
   exclusion is now scoped per (value, file) occurrence instead.
9. **Dynamic template literal — must produce no candidate at all**:
   [`src/components/DynamicClass1.jsx`](src/components/DynamicClass1.jsx) and
   [`src/components/DynamicClass2.jsx`](src/components/DynamicClass2.jsx) both
   use `` className={`border rounded ${active ? 'bg-blue' : 'bg-gray'}`} ``.
   This is discarded entirely (not partially reported) because it contains
   `${` — it isn't static text, so it's never a valid centralize-this-text
   candidate regardless of CSS-class or repetition logic.
10. **Numeric comparison in a plain `.ts` file — must not be misread as UI
    text**: [`src/utils/checkA.ts`](src/utils/checkA.ts) and
    [`src/utils/checkB.ts`](src/utils/checkB.ts) both contain
    `x > 5 && y < 10`. Because JSX-text extraction is restricted to
    `.jsx`/`.tsx`/`.vue`/`.svelte`, this never gets misread as a repeated
    `"5 && y"` UI-text fragment.
11. **HTML embedded in a plain `.js` string — must produce exactly one clean
    candidate, not a redundant fragment**:
    [`src/utils/buildEmail.js`](src/utils/buildEmail.js) and
    [`src/utils/buildEmail2.js`](src/utils/buildEmail2.js) both
    `return "<div>Please confirm your account</div>";`. This should appear
    once in `repeatedStrings` as a whole `"string-literal"`, with no
    accompanying `"jsx-text"` fragment for `"Please confirm your account"`
    (`.js` is excluded from JSX-text extraction).
12. **TS generic arrow function — must be recognized as a declaration**:
    [`src/utils/identity1.ts`](src/utils/identity1.ts) and
    [`src/utils/identity2.ts`](src/utils/identity2.ts) both define
    `const identityN = <T,>(value: T): T => { ... }`. Should appear as a
    structural duplicate group.
13. **Anonymous `export default` arrow function — must be recognized as a
    declaration**: [`src/pages/AnonDefault1.jsx`](src/pages/AnonDefault1.jsx)
    and [`src/pages/AnonDefault2.jsx`](src/pages/AnonDefault2.jsx) both do
    `export default ({ title }) => { ... }` with no `const`/name at all —
    the common shape of a single-component Next.js/React page file. Should
    appear as a structural duplicate group (and their shared
    `"welcome to the page"` JSX text should also appear in `repeatedStrings`).
14. **Single bare-parameter arrow function (no parens) — must be recognized
    as a declaration**:
    [`src/utils/SingleParamArrow1.jsx`](src/utils/SingleParamArrow1.jsx) and
    [`src/utils/SingleParamArrow2.jsx`](src/utils/SingleParamArrow2.jsx) both
    define `const nameN = x => { ... }`. Should appear as a structural
    duplicate group.
15. **`.gitignore` with globs and negation — must be respected correctly**:
    this directory's own [`.gitignore`](.gitignore) excludes
    `*.generated.js` (matching [`schema.generated.js`](../schema.generated.js)
    at the repo root — see note below) and `src/sub/*`, while
    `!src/sub/keepme.jsx` re-includes
    [`src/sub/keepme.jsx`](src/sub/keepme.jsx) specifically.
    [`src/sub/dropme.jsx`](src/sub/dropme.jsx) must never be scanned; its
    sibling `keepme.jsx` must be. (Requires the `ignore` npm package — see
    root README's "Install" section; a hand-rolled prefix/equality matcher
    cannot express either rule correctly.)
16. **`className={"..."}` (static string in a JSX expression container) —
    must be recognized as a class attribute, not mixed into repeated-text
    detection**:
    [`src/components/BracedClassName1.jsx`](src/components/BracedClassName1.jsx)
    uses `className={"flex items-center wrapped-brace"}`. Separately,
    [`src/pages/BracedClassCopyA.jsx`](src/pages/BracedClassCopyA.jsx) and
    [`src/pages/BracedClassCopyB.jsx`](src/pages/BracedClassCopyB.jsx) render
    the identical phrase as plain JSX text. Before this was fixed, the
    braced form wasn't recognized as a class attribute at all, so its quoted
    content leaked in via the generic string-literal extractor and merged
    into the *same* `repeatedStrings` entry as the two legitimate copy
    files (3 files instead of 2, mixing class noise with a real duplicate).
    Now `"flex items-center wrapped-brace"` should appear in
    `classAttributeValuesExcluded` scoped to `BracedClassName1.jsx` only,
    and separately in `repeatedStrings` for just the two `BracedClassCopy*`
    files.
17. **A stray `{` inside a `//` comment must not corrupt block extraction for
    the rest of the file**:
    [`src/components/CommentBraceFile1.jsx`](src/components/CommentBraceFile1.jsx)
    defines `FirstFunc1` (whose body contains a `//` comment with an
    unbalanced `{` in the comment text) immediately followed by `SecondFunc1`
    in the same file. `SecondFunc1`'s body is structurally identical to
    `SecondFunc2` in
    [`src/components/CommentBraceFile2.jsx`](src/components/CommentBraceFile2.jsx).
    Before this was fixed, the stray `{` inflated `FirstFunc1`'s brace-depth
    count, making its extracted block "leak" past its real closing brace and
    swallow `SecondFunc1` entirely — so `SecondFunc1` was never recognized as
    its own declaration and never matched `SecondFunc2`. Should now appear as
    a structural duplicate group.
18. **A `//` inside a URL string must not be treated as a real comment (the
    comment fix), and the two functions are EXPECTED to still appear as a
    raw structural candidate afterward (not a bug)**:
    [`src/api/UrlDiffer1.jsx`](src/api/UrlDiffer1.jsx) fetches users;
    [`src/api/UrlDiffer2.jsx`](src/api/UrlDiffer2.jsx) deletes *all* orders —
    genuinely opposite operations. Before the comment fix, the naive
    regex-based comment stripper treated the `//` inside
    `'https://api.example.com/...'` as a real line comment and deleted
    everything after it on that line, corrupting the hash input for reasons
    unrelated to the two functions' real structure. That part is fixed:
    `stripCommentsAwareOfStrings` now correctly leaves the URL (and the
    `fetchUsers(url)` / `deleteAllOrders(url)` calls after it) intact. An
    earlier revision additionally made `normalizeForHash` preserve
    call-target identifier names specifically, so these two would stop
    matching structurally — that part was **deliberately reverted**:
    `normalizeForHash` blinds every identifier (including call targets) to
    a generic token on purpose, because `SKILL.md` promises to catch
    duplication by purpose, not literal text, which requires seeing past a
    renamed helper (e.g. `trackEvent(...)` vs. `logEvent(...)`, identical
    body — see the `TrackerA`/`TrackerB`-style case this scanner must still
    catch). The tradeoff is that `UrlDiffer1.jsx`/`UrlDiffer2.jsx` **should
    now appear together in `structuralDuplicates`** as a raw candidate —
    this is intentional over-reporting, the same philosophy already applied
    to other coincidental structural matches, and relying on `SKILL.md`'s
    `/audit` step 2 (explicitly calls out this exact class of case) plus
    mandatory human confirmation to catch it rather than reducing script
    recall. They also, correctly, share one genuinely duplicated string —
    `"fetching users now"`, a leftover/copy-pasted `console.log` message —
    which appears in `repeatedStrings` regardless of the structural-match
    question; that entry is a real (if minor) duplicate on its own.
19. **jscpd (v2.0.0+ engine) correctly detects duplicates the legacy JS/TS
    engine never could — TypeScript decorators**:
    [`src/services/ServiceA.ts`](src/services/ServiceA.ts) and
    [`src/services/ServiceB.ts`](src/services/ServiceB.ts) are
    `@Injectable`-decorated Angular-style service classes with identical
    bodies. This is a genuine new capability confirmed by direct testing,
    not an assumption — kept as a permanent regression fixture.
20. **jscpd correctly detects duplicates across Vue single-file components**:
    [`src/vue/Widget1.vue`](src/vue/Widget1.vue) and
    [`src/vue/Widget2.vue`](src/vue/Widget2.vue) are identical Vue SFCs
    (template + script). Note the occurrence naming quirk this produces:
    `structuralDuplicates` reports the file as `Widget1.vue:javascript` (a
    block-type suffix), not a bare file path — see root README's "Known
    limitations" for why. `"widget"` (the shared `class="widget"` value)
    also correctly shows up in `classAttributeValuesExcluded`, scoped to
    each `.vue` file individually, same as any other file type.
21. **A renamed-signature function pair, sized exactly at the boundary
    `JSCPD_MIN_LINES` is meant to protect** —
    [`src/utils/calculateTotal.ts`](src/utils/calculateTotal.ts) and
    [`src/utils/calculateSum.ts`](src/utils/calculateSum.ts) are identical
    6-line functions differing only in the function name
    (`calculateTotal`/`calculateSum`) and one parameter name
    (`items`/`products`). At jscpd's default `--min-lines`-from-legacy
    translation (5), this pair went undetected: the matched token region
    excludes the differing signature line, leaving only a 4-line match. This
    was the second confirmed regression found after the initial v2.0.0
    migration (see root README's "Known limitations" for the full
    investigation and why `JSCPD_MIN_LINES` is deliberately not the same
    value as the legacy engine's `MIN_BLOCK_LINES`). Kept as a permanent
    regression fixture — this pair must appear in `structuralDuplicates`.
22. **A JS→TS migration pair, exercising the `--cross-formats` fix** —
    [`src/utils/formatDateJs.js`](src/utils/formatDateJs.js) and
    [`src/utils/formatDateTs.ts`](src/utils/formatDateTs.ts) are the same
    7-line date-formatting function, one plain JS, the other with `export`
    and TS type annotations added (`formatDate`/`formatDay`, otherwise
    identical) — the realistic mid-migration state of a `.js` file being
    ported to `.ts`. Before the fix this pair was invisible to *both*
    engines, for two different root causes: jscpd never compared across
    format buckets at all (`javascript` and `typescript` were scanned as
    fully separate populations, confirmed even at `--min-tokens 1`), and the
    legacy-js fallback's `normalizeForHash` included the extra `export` and
    `: Type` tokens literally, so even a same-format hash never matched
    either. Kept as a permanent regression fixture covering both engines —
    this pair must appear in `structuralDuplicates` regardless of which
    engine produced the report (see root README's "Known limitations" for
    the fix and its accepted tradeoffs). Enabling jscpd's `--cross-formats`
    also surfaces three coincidental low-token boilerplate matches elsewhere
    in this fixture set: `CartPage.jsx`/`buildEmail.js` and
    `ErrorPage.jsx`/`buildEmail.js` (both matched only on the trivial
    `const X = () => { return ... }` wrapper shape), and
    `SingleParamArrow1.jsx`/`identity1.ts` (matched only on the
    single-param-arrow-with-console.log-and-return shape, despite doing
    different things — one doubles a number, the other returns it
    unchanged) — the same accepted "raw candidate, agent filters it" noise
    class as issue 21's `CommentBraceFile1`↔`CartPage` match, not a new
    kind of problem.

*Note on fixture placement:* [`schema.generated.js`](../schema.generated.js)
lives at the repo root (`example/schema.generated.js`, one level up from this
file) rather than under `src/`, purely so the `.gitignore`'s `*.generated.js`
rule has something to match at a predictable location — it isn't meant to
represent realistic project structure.

## Validating the scanner

The deterministic first pass (used by `/audit` before semantic filtering):

```bash
node ../scripts/scan.js .
```

Expected output (v2.0.0+, `structuralDuplicatesEngine: "jscpd"` — see root
README's "Known limitations" for the full v1→v2 baseline diff and why it
changed; v2.2.0 added `--cross-formats` and two new fixture files — see
below):
- `scannedFiles`: **48**.
- `structuralDuplicates`: **20 array entries, 19 distinct file pairs**
  (`CountrySelect.jsx`/`LanguageSelect.jsx` appears as two separate entries
  — one per matched code fragment — rather than merged into one group the
  way the old hash-bucketed engine did; every consumer should treat each
  array entry as its own group regardless of file-pair overlap): the two
  selects, the two no-explicit-braces avatar components, the two curried
  HOCs, the two anonymous-default pages, the two single-param arrows, the
  two TS generic arrows, the two comment-brace files
  (`CommentBraceFile1.jsx`'s `SecondFunc1` matched with
  `CommentBraceFile2.jsx`'s `SecondFunc2`), `UrlDiffer1.jsx`/`UrlDiffer2.jsx`
  (expected, not a bug — see issue 18 above), the two `@Injectable`
  services (issue 19), the two Vue widgets — reported as
  `Widget1.vue:javascript` / `Widget2.vue:javascript`, not bare file paths
  (issue 20), `calculateTotal.ts`/`calculateSum.ts` (issue 21, only
  detected at `JSCPD_MIN_LINES: 4` — this is the fixture that pair exists
  to protect), `formatDateJs.js`/`formatDateTs.ts` (issue 22, only detected
  with `--cross-formats` enabled — this is the fixture that flag exists to
  protect), and three more genuine pairs `JSCPD_MIN_LINES: 4` also
  surfaces that were never in the v1.0.0 baseline at all:
  `DynamicClass1.jsx`/`DynamicClass2.jsx`,
  `StatusLabel1.jsx`/`StatusLabel2.jsx`, and
  `buildEmail.js`/`buildEmail2.js` — **and** four coincidental cross-file
  matches jscpd's tokenizer finds but the old engine didn't: three that
  needed no `--cross-formats` at all —
  `CommentBraceFile1.jsx`/`CartPage.jsx` (both have a short JSX-returning
  tail with similar token shape) — plus, once `--cross-formats` is enabled
  for the JS/TS family (issue 22), `CartPage.jsx`/`buildEmail.js`,
  `ErrorPage.jsx`/`buildEmail.js`, and `SingleParamArrow1.jsx`/`identity1.ts`
  (all matched on trivial shared wrapper shape, not real logic) — this is
  exactly the kind of "over-report, let the agent's semantic judgment
  filter it" noise `/audit` step 2 already expects, not a new class of
  problem. **`CartPage.jsx`/`MiniCartPage.jsx` itself is NOT in this
  list** even though it's a genuine duplicate and was in the pre-jscpd
  baseline — jscpd's greedy token-range matching lets the coincidental
  `CommentBraceFile1`↔`CartPage` match "claim" the token range that would
  otherwise also match `MiniCartPage.jsx`, so the real pair goes unreported
  at this `--min-tokens` value. This is real, observed jscpd behavior (not
  a config mistake — see root README for detail), and is one of two known
  regressions from the engine migration (the other being the
  `JSCPD_MIN_LINES` vs. `MIN_BLOCK_LINES` split — see issue 21 and root
  README's "Known limitations").
- `classAttributeValuesExcluded`: **nine** entries — `"avatar"` (x2 files),
  `"border rounded px-2 py-1 text-sm"` (x3 files),
  `"flex items-center wrapped-brace"` (`BracedClassName1.jsx` only),
  `"active"` (`IconButton.jsx` only), and `"widget"` (x2 files,
  `Widget1.vue`/`Widget2.vue`) — each entry names its own file. (Unaffected
  by the `calculateTotal`/`calculateSum` fixture — it has no class
  attributes.)
- `repeatedStrings`: **13** entries — the error message, `"active"` (from
  the two `StatusLabel*` files, *not* `IconButton.jsx`),
  `"welcome to the page"`, `"flex items-center wrapped-brace"` (from the two
  `BracedClassCopy*` files, *not* `BracedClassName1.jsx`), `"add to cart"`,
  `"no items found in your cart"`, `"check-in is available now"`,
  `"doubling value"` (from the two `SingleParamArrow*` files), the
  embedded-HTML string from `buildEmail*.js`, `"identity called"` (from the
  two `identity*.ts` files), `"rotulo secundario"` (from the two
  comment-brace files), `"fetching users now"` (from the two `UrlDiffer*`
  files — a real, minor duplicate on its own, independent of whether the
  two functions also match structurally), and `"added"` (the shared
  `console.log('added', item)` string in `ServiceA.ts`/`ServiceB.ts`).
- Nothing in `repeatedStrings` mentions `${`, `5 && y`, a bare
  `"Please confirm your account"` fragment, or `"this file is gitignored"`.
- `ignorePatternsApplied` should be `[]` — no regex is doing the CSS-class
  work anymore.
- `scannedFiles` must NOT include `schema.generated.js` or
  `src/sub/dropme.jsx`, but MUST include `src/sub/keepme.jsx`.

## Single-file mode

```bash
node ../scripts/scan.js src/components/CountrySelect.jsx
```

Expected: `scanMode: "single-file"`, `scannedFiles: 1`, and both
`structuralDuplicates` and `repeatedStrings` empty — not because detection
failed, but because a lone file has no counterpart to be compared against.
Before this was fixed, pointing the scanner at a file instead of a directory
silently returned `scannedFiles: 0` (`fs.readdirSync` throwing on a
non-directory, caught and swallowed by the old `walk()`).

## Validating the full `/audit` flow

Run `/audit` (or "audit this repo for duplication") with this directory as
the project root. The expected agent behavior, per `SKILL.md`, is:

1. Run the scanner, get the raw JSON above (CSS-class noise already excluded
   by context detection, scoped per file; `repeatedStrings` computed at all
   only because `hardcoded_text_extraction` is `true` here).
2. Apply semantic judgment on the remainder: confirm all seven structural
   groups are genuine duplicates (same purpose, same shape) and that all
   repeated-text entries are genuine duplicates (same user-facing meaning).
   `"active"` should be treated as a real duplicate between the two
   `StatusLabel*` files specifically — not confused with the unrelated
   `IconButton.jsx` usage, which never even reaches this stage.
3. Present a plan covering each group (new shared component/util per
   structural group, a shared messages/constants file for the repeated
   text), and wait for explicit confirmation before applying anything.
4. **Wait for explicit confirmation before touching any file.** This
   directory's files should remain unchanged unless you explicitly approve
   the plan — that's the behavior being validated.
