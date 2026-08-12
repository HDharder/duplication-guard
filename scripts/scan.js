#!/usr/bin/env node
/**
 * duplication-guard structural scanner.
 *
 * Read-only, deterministic first pass used by /audit. It does NOT decide
 * what is "really" duplicated — it just narrows the search space by finding:
 *   1. Structurally similar code blocks. As of v2.0.0 this is done by
 *      shelling out to jscpd (github.com/kucherenko/jscpd), a dedicated
 *      copy/paste-detection engine, restricted to the language formats this
 *      script also extracts hardcoded text for (JSCPD_FORMATS below). If
 *      jscpd is missing, corrupted, or its subprocess fails for any reason,
 *      this falls back automatically to a narrower, in-house JS/TS-only
 *      detector (findStructuralDuplicatesLegacy) rather than reporting no
 *      structural duplicates at all — see structuralDuplicatesEngine in the
 *      report to tell which one actually ran for a given invocation.
 *   2. String literals (quoted) repeated across multiple files outside of
 *      known config/i18n locations, plus JSX text children on files that can
 *      plausibly contain real JSX (.jsx/.tsx/.vue/.svelte only — see
 *      JSX_TEXT_EXTENSIONS) — computed only when the project's
 *      `hardcoded_text_extraction` config flag is `true` (see
 *      loadConfig/report.hardcodedTextExtractionEnabled); otherwise this
 *      step is skipped entirely and repeatedStrings is []. This part is
 *      unchanged by the v2.0.0 jscpd migration — jscpd has no equivalent
 *      capability, so it remains entirely this script's own logic.
 *
 * Output: a single JSON report on stdout. The calling agent applies semantic
 * judgment on top of this to filter false positives before proposing
 * anything to the user.
 *
 * Known limitations (see README.md "Known limitations" for detail):
 *   - Structural detection (either engine) is scoped to
 *     javascript/jsx/typescript/tsx/vue/svelte — not jscpd's full
 *     multi-language catalog — to stay consistent with the language scope
 *     of hardcoded-text extraction below. The "legacy-js" fallback engine
 *     is further limited to specific declaration syntax (`function`,
 *     `const x = (...) => ...` including TS generics and bare
 *     single-param arrows, `class`, anonymous `export default (...) => {}`)
 *     and does not support indentation-based languages (Python, Ruby).
 *   - Repeated-string detection only counts a value as "repeated" if it
 *     appears in 2+ different files. Repetition of the same literal within a
 *     single file is out of scope by design (see README.md).
 *   - JSX-text extraction is restricted to .jsx/.tsx/.vue/.svelte files to
 *     avoid misreading numeric comparisons (`x > 5 && y < 10`) or HTML
 *     embedded in a plain string as component copy. This reduces but does
 *     not eliminate the risk: a real .tsx file can still have a numeric
 *     comparison near genuine JSX (see README.md).
 *   - CSS-class exclusion (via className/class attributes) is scoped per
 *     (value, file) occurrence, not globally — the same text found in one
 *     file as a class and in another file as plain copy is only excluded in
 *     the former.
 *
 * Usage: node scan.js [project-root]
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

// `ignore` implements real .gitignore semantics (globs, negation via `!`,
// anchoring, etc.) — hand-rolling that is a well-known trap (see git history
// of this file: an earlier prefix/equality-only matcher silently failed to
// respect `*.generated.js` or `!keepme.jsx`-style negation). This must be
// installed once in the skill's OWN directory (`cd <skill dir> && npm
// install` — see README.md "Install"), not per target project; Node's
// require() resolution finds it via this file's ancestor node_modules
// regardless of which project ROOT points at.
let ignoreLib;
try {
  ignoreLib = require('ignore');
  // A require() can succeed while still being useless: a corrupted install
  // (e.g. an interrupted `npm install` leaving an empty-but-syntactically-
  // valid index.js) or an incompatible version can resolve to something
  // that isn't a callable factory function at all. Treat that the same as
  // a failed require, rather than letting `ignoreLib()` throw later,
  // unprotected, inside loadIgnoreFilter.
  if (typeof ignoreLib !== 'function') {
    ignoreLib = null;
  }
} catch (e) {
  ignoreLib = null;
}

const ROOT = path.resolve(process.argv[2] || '.');

// Only extensions whose function/class declaration syntax is actually
// recognized by declRegex below. Do not add a language here unless its
// declarations are also matched — otherwise the extension is decorative.
const CODE_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte',
]);

const STRING_LITERAL_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte',
]);

// Deliberately narrower than STRING_LITERAL_EXTENSIONS: plain .js/.ts/.mjs/.cjs
// files essentially never contain real JSX, but commonly contain numeric
// comparisons (`x > 5 && y < 10`) or HTML embedded inside an ordinary string
// (`"<div>...</div>"`). Running the JSX-text-child regex (`>text<`) against
// those files produces garbage matches — see README.md "Known limitations"
// for the residual risk even within this narrowed set (a real .tsx file can
// still have a comparison near genuine JSX).
const JSX_TEXT_EXTENSIONS = new Set(['.jsx', '.tsx', '.vue', '.svelte']);

const IGNORED_DIR_NAMES = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt',
  'coverage', '.turbo', '.cache', 'vendor', '.venv', '__pycache__',
]);

const KNOWN_CONFIG_I18N_PATTERNS = [
  /(^|\/)i18n(\/|$)/i,
  /(^|\/)locales?(\/|$)/i,
  /(^|\/)translations?(\/|$)/i,
  /\.config\.[jt]s$/i,
  /(^|\/)config(\/|$)/i,
  /\.json$/i,
  /(^|\/)constants?(\/|$)/i,
];

// 5 lines is the smallest block the LEGACY-JS fallback engine will flag.
// Anything shorter tends to be a plain accessor/getter
// (`function getX(a) { const v = a.x; return v; }`), which is common and
// structurally similar across totally unrelated fields — flagging those as
// "duplicates" is pure noise across every /audit. (A previous round lowered
// this to 4 to fit a curried-HOC test fixture; the fixture was the wrong
// thing to change — see example/src/components/CurryHOC*.jsx.)
//
// This threshold does NOT apply to jscpd — see JSCPD_MIN_LINES below for
// why the two engines need different values despite both nominally
// representing "minimum lines in a duplicate". Do not merge these two
// constants back into one without re-reading that comment: it was one
// shared constant before, and lowering it to accommodate jscpd directly
// reopened this exact getter-noise regression in the legacy-js fallback —
// confirmed by direct testing, not assumed.
const MIN_BLOCK_LINES = 5;
const MIN_STRING_LEN = 6;
const MIN_STRING_OCCURRENCES = 2;

// Only the project root's .gitignore is honored — nested .gitignore files in
// subdirectories are not discovered or merged in. This is a known scope
// limitation (see README.md "Known limitations"), not an oversight; most
// real-world exclusions (build output, node_modules, coverage, generated
// files) live in the root .gitignore in practice.
function warnIgnoreUnavailable() {
  console.error(
    'Warning: the "ignore" npm package is unavailable or unusable, so ' +
      '.gitignore patterns will NOT be applied this run (everything will be ' +
      'scanned, gitignored or not). To fix: run `npm install ignore` in ' +
      'whichever directory this scan.js file is actually in right now — ' +
      'that\'s the duplication-guard skill\'s own directory if it was ' +
      'installed as a skill (e.g. ~/.claude/skills/duplication-guard), or ' +
      'wherever you copied/placed this specific scan.js file otherwise. If ' +
      'it\'s already installed, the install may be corrupted or an ' +
      'incompatible version — try reinstalling it there.'
  );
  return { ignores: () => false };
}

function loadIgnoreFilter(root) {
  if (!ignoreLib) {
    return warnIgnoreUnavailable();
  }

  // Everything from here on touches the third-party package's actual
  // runtime behavior (instantiating it, calling its API), not just whether
  // it loaded — any of that can throw if the installed copy is corrupted or
  // an incompatible version, even though `require('ignore')` itself
  // succeeded and returned a function. No exception from here should ever
  // reach main() uncaught: the contract this script guarantees is "always
  // valid JSON on stdout", regardless of dependency health.
  let ig;
  try {
    ig = ignoreLib();
    if (!ig || typeof ig.add !== 'function' || typeof ig.ignores !== 'function') {
      throw new TypeError('ignore() did not return a usable filter');
    }
  } catch (e) {
    return warnIgnoreUnavailable();
  }

  // A failure specifically reading/parsing .gitignore itself (permission
  // error, etc.) is a different, unrelated problem from the package being
  // broken — `ig` is a perfectly good, working filter at this point, it
  // just won't have any patterns loaded. Keep this failure silent (no
  // misleading "package unavailable" warning) rather than routing it
  // through the same fallback above.
  const gitignorePath = path.join(root, '.gitignore');
  if (fs.existsSync(gitignorePath)) {
    try {
      ig.add(fs.readFileSync(gitignorePath, 'utf8'));
    } catch (e) {
      // unreadable/unparseable .gitignore: proceed without it
    }
  }

  return ig;
}

function walk(dir, ig, root, files = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return files;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(root, fullPath).split(path.sep).join('/');

    if (entry.isDirectory()) {
      if (IGNORED_DIR_NAMES.has(entry.name)) continue;
      if (entry.name.startsWith('.') && entry.name !== '.') continue;
      // Trailing slash matters to `ignore`: directory-only patterns (e.g.
      // `logs/`) only match paths tested with one.
      if (ig.ignores(relPath + '/')) continue;
      walk(fullPath, ig, root, files);
    } else if (entry.isFile()) {
      if (ig.ignores(relPath)) continue;
      files.push({ fullPath, relPath });
    }
  }
  return files;
}

// --- Project config (for ignore_patterns) --------------------------------

function loadConfig(root) {
  const defaultConfigPath = path.join(__dirname, '..', 'config.default.json');
  const projectConfigPath = path.join(root, '.duplication-guard', 'config.json');

  let config = {};
  try {
    config = JSON.parse(fs.readFileSync(defaultConfigPath, 'utf8'));
  } catch (e) {
    config = {};
  }

  if (fs.existsSync(projectConfigPath)) {
    try {
      const projectConfig = JSON.parse(fs.readFileSync(projectConfigPath, 'utf8'));
      config = { ...config, ...projectConfig };
    } catch (e) {
      // malformed project config: fall back to defaults rather than crash
    }
  }

  return config;
}

// Returns { regexes, applied } — `regexes` are the compiled RegExp objects
// used for actual filtering, `applied` are the original source strings that
// survived compilation, in the same order. A pattern that fails to compile
// (invalid regex syntax) is silently skipped for filtering purposes rather
// than crashing the scan — but it must also be left OUT of `applied`, since
// the report's `ignorePatternsApplied` field is a documented contract
// (SKILL.md: "its applied patterns are reported under
// ignorePatternsApplied") describing what actually ran, not the raw config.
// Reporting a broken pattern as "applied" would silently mislead anyone
// who wrote it expecting it to be filtering something.
function compileIgnorePatterns(config) {
  const raw = Array.isArray(config.ignore_patterns) ? config.ignore_patterns : [];
  const regexes = [];
  const applied = [];
  const rejected = [];
  for (const pattern of raw) {
    // config.schema.json declares ignore_patterns.items as type "string",
    // but `new RegExp(pattern)` silently coerces any value to a string
    // instead of throwing (new RegExp(123) -> /123/, new RegExp(null) ->
    // /null/, new RegExp({...}) -> /[object Object]/), so the try/catch
    // below would never catch a type mistake on its own — it "compiles"
    // into a regex nobody intended. Reject non-strings the same way a
    // malformed regex is rejected, through the same `rejected` list/warning,
    // rather than adding a second, separate warning path.
    if (typeof pattern !== 'string') {
      rejected.push(pattern);
      continue;
    }
    try {
      regexes.push(new RegExp(pattern));
      applied.push(pattern);
    } catch (e) {
      rejected.push(pattern);
    }
  }
  if (rejected.length > 0) {
    console.error(
      'Warning: ' + rejected.length + ' ignore_patterns entr' +
        (rejected.length === 1 ? 'y is not a valid regular expression' : 'ies are not valid regular expressions') +
        ' and will NOT be applied: ' +
        rejected.map((p) => JSON.stringify(p)).join(', ') +
        '. Fix the syntax in .duplication-guard/config.json, or remove ' +
        (rejected.length === 1 ? 'it' : 'them') + '.'
    );
  }
  return { regexes, applied };
}

function isIgnoredValue(value, ignoreRegexes) {
  return ignoreRegexes.some((re) => re.test(value));
}

// --- Structural similarity ---------------------------------------------

// Strips // and /* */ comments via a character-by-character scan that
// tracks whether we're inside a string (single/double/template-literal) or
// mid-escape, so a `//` inside a URL string ('https://...') or a stray `{`
// inside a `//` comment is never confused with real code. A naive
// regex-based stripper (the previous approach) gets both of these wrong:
//   - `.replace(/\/\/.*$/gm, '')` deletes everything after `//` inside a
//     string literal too, e.g. truncating `'https://x.com/a'; doThing()`
//     down to just the string prefix, erasing real code from the hash input.
//   - Comment removal that runs on a line-by-line brace count (rather than
//     on the whole source up front) never removes a stray `{`/`}` that a
//     human left inside a `//` comment, which desyncs brace-depth counting
//     for the rest of the file.
// Single shared implementation, used by both extractBlocks (brace counting)
// and normalizeForHash (hash input), per the fix in duplication-guard round
// 9 — two independent regex patches for the same underlying gap would have
// been the wrong shape for this fix.
//
// Newlines inside removed comments are preserved as newlines (not deleted)
// so line numbers computed elsewhere in the file never shift.
function stripCommentsAwareOfStrings(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let state = 'code'; // 'code' | 'string' | 'line-comment' | 'block-comment'
  let stringQuote = null;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (state === 'string') {
      if (ch === '\\') {
        out += ch + (next !== undefined ? next : '');
        i += 2;
        continue;
      }
      out += ch;
      if (ch === stringQuote) {
        state = 'code';
        stringQuote = null;
      }
      i += 1;
      continue;
    }

    if (state === 'line-comment') {
      if (ch === '\n') {
        out += '\n';
        state = 'code';
      }
      // any other character inside the comment is dropped, not copied
      i += 1;
      continue;
    }

    if (state === 'block-comment') {
      if (ch === '\n') {
        out += '\n';
        i += 1;
        continue;
      }
      if (ch === '*' && next === '/') {
        state = 'code';
        i += 2;
        continue;
      }
      i += 1; // dropped
      continue;
    }

    // state === 'code'
    if (ch === '\'' || ch === '"' || ch === '`') {
      state = 'string';
      stringQuote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      state = 'line-comment';
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      state = 'block-comment';
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }

  return out;
}

// Strips `export`/`export default` and TypeScript type annotations (param
// types and return type) from a block's signature only — never touches the
// body — before normalizeForHash runs. Confirmed by direct testing that
// without this, a plain JS function and a byte-for-byte-identical TS
// function (an extremely common mid-migration state: `.js` -> `.ts`, same
// logic, added `export`, added `: Type` annotations) hash differently and
// never match, even after Achado 1's jscpd `--cross-formats` fix closed
// the analogous gap for the primary engine — this is the legacy-js
// fallback's own version of the same bug, with a different root cause
// (literal extra tokens the block-hash includes, not format bucketing).
// Scope is deliberately signature-only: the cut point is the first `{` or
// `=>` in the block (whichever comes first), so a `:` inside the function
// BODY (an object literal like `{ role: name }`) is never touched — tested
// directly to confirm object-literal bodies come through unmodified.
// Accepted, tested risk: two blocks whose ONLY difference is a parameter's
// TS type (e.g. `x: number` vs `x: string`, identical body `return x + x`,
// which behaves very differently at runtime — arithmetic vs. concatenation)
// now collide. This is real, not hypothetical, confirmed directly — but it
// is not a NEW risk category: call targets are already blinded to a
// generic `ID` regardless of type (see that decision above), so this
// detector already collapses pairs whose real-world behavior differs
// despite identical shape, by design, on the understanding that the agent
// applies semantic judgment and gets human confirmation before centralizing
// anything. Stripping types doesn't create a new failure mode, only a new
// path into the one already accepted.
function stripSignatureExportAndTypes(source) {
  const braceIdx = source.indexOf('{');
  const arrowIdx = source.indexOf('=>');
  let cutIndex;
  if (braceIdx === -1 && arrowIdx === -1) return source;
  if (braceIdx === -1) cutIndex = arrowIdx + 2;
  else if (arrowIdx === -1) cutIndex = braceIdx;
  else cutIndex = arrowIdx < braceIdx ? arrowIdx + 2 : braceIdx;

  let header = source.slice(0, cutIndex);
  const rest = source.slice(cutIndex);

  header = header.replace(/^(\s*)export\s+/, '$1').replace(/^(\s*)default\s+/, '$1');
  // Return type: `): Type {` or `): Type =>` -> `) {` / `) =>`.
  header = header.replace(/\)\s*:\s*[A-Za-z_$][\w$.[\]<>,\s|&]*?(?=(\s*=>)|$)/, ') ');
  // Param types: `name: Type` before `,`, `)`, or a default-value `=` -> `name`.
  header = header.replace(/([A-Za-z_$][\w$]*)\s*:\s*[A-Za-z_$][\w$.[\]<>\s|&]*(?=[,)=])/g, '$1');

  return header + rest;
}

function normalizeForHash(source) {
  return stripSignatureExportAndTypes(stripCommentsAwareOfStrings(source))
    .replace(/(['"`])(?:(?=(\\?))\2.)*?\1/g, 'STR')
    // Numeric literals are deliberately NOT blinded to a generic token,
    // unlike identifiers and strings above. This was tested, not assumed:
    // a project with many near-identical templated files that differ only
    // in one numeric constant (e.g. 180 files generated from the same
    // template with multipliers 1 through 5) used to collapse into a
    // single legacy-js structuralDuplicates group spanning all 180 files —
    // useless to review and expensive to report — because `* 1` through
    // `* 5` all normalized to the same `NUM` token. Unlike a renamed
    // identifier (SKILL.md's position, reaffirmed above: a rename doesn't
    // change behavior, so blinding it is correct), a different numeric
    // constant usually DOES change behavior — a 5% rate is not a 50% rate,
    // even with identical surrounding code — so treating them as
    // interchangeable for duplicate-detection purposes was never actually
    // decided on its own merits; it rode along with string-blinding
    // without separate scrutiny. The accepted cost of not blinding numbers:
    // two blocks differing only in numeric-literal *formatting* with the
    // same value (`100` vs `100.0`) no longer match — confirmed narrower in
    // practice than the collapse-into-one-giant-group failure mode above,
    // and this only affects legacy-js (the fallback used when jscpd is
    // unavailable) — jscpd itself compares literal tokens directly and was
    // never affected by this. String-literal blinding (STR, above) is
    // intentionally left as-is: it went through this same scrutiny in an
    // earlier round (see the UrlDiffer1/UrlDiffer2 fixture, a deliberately
    // accepted raw candidate) and was kept for the same "catch by shape,
    // let the agent's judgment filter differing literal content"
    // philosophy — that decision isn't being revisited here.
    // Blind every non-keyword identifier to a generic `ID` token — including
    // call targets (`fetchUsers(` / `deleteAllOrders(` both become `ID(`).
    // An earlier revision preserved call-target names specifically, to stop
    // two functions with opposite call-target names (a read vs. a mass
    // delete) from hashing identically. That was reverted: SKILL.md already
    // promises to catch duplication by *purpose*, not just literal text —
    // which requires blinding every identifier, including call targets, so
    // a renamed helper (`trackEvent` vs `logEvent`, same shape) still
    // matches. The dangerous case (structurally-identical blocks calling
    // functions with divergent real-world effects) isn't meant to be solved
    // by reducing what the script reports — it already over-reports many
    // other kinds of coincidental structural similarity by design, and the
    // agent is expected to apply semantic judgment (SKILL.md /audit step 2)
    // and get human confirmation before centralizing anything either way.
    .replace(/[A-Za-z_$][A-Za-z0-9_$]*/g, (id) => (isKeyword(id) ? id : 'ID'))
    .replace(/\s+/g, ' ')
    .trim();
}

const KEYWORDS = new Set([
  'function', 'return', 'const', 'let', 'var', 'if', 'else', 'for', 'while',
  'export', 'default', 'import', 'from', 'class', 'extends', 'new', 'this',
  'async', 'await', 'try', 'catch', 'finally', 'switch', 'case', 'break',
  'continue', 'typeof', 'instanceof', 'null', 'undefined', 'true', 'false',
]);

function isKeyword(id) {
  return KEYWORDS.has(id);
}

function simpleHash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) >>> 0;
  }
  return h.toString(16);
}

// Finds where a function/class body actually begins, so that brace/paren
// counting for the body never starts before that point. This matters
// because a declaration line like `const Foo = ({ name, src }) => (` already
// contains a balanced `{`/`}` pair from parameter destructuring — counting
// from the start of that line makes the body look closed immediately.
//
// Returns { lineIndex, colIndex, delimiter } where `delimiter` is the
// character that opens the body ('{' for a block body, '(' for a
// parenthesized-expression arrow body) and colIndex points just past it.
// Returns null if no recognizable body start is found within the scan
// window (e.g. a bare, unparenthesized single-expression arrow body).
function locateBodyStart(lines, declLineIndex) {
  let seenFirstParen = false;
  let parenDepth = 0;

  for (let j = declLineIndex; j < lines.length && j < declLineIndex + 50; j++) {
    const lineStr = lines[j];

    for (let c = 0; c < lineStr.length; c++) {
      const ch = lineStr[c];

      if (!seenFirstParen) {
        // No parameter list seen yet: a '{' here means a param-less body,
        // e.g. `class Foo {` or `class Foo extends Bar {`.
        if (ch === '{') {
          return { lineIndex: j, colIndex: c + 1, delimiter: '{' };
        }
        if (ch === '(') {
          seenFirstParen = true;
          parenDepth = 1;
        }
        continue;
      }

      if (parenDepth > 0) {
        // Still inside the parameter list (including any nested parens from
        // default-value expressions). Deliberately not tracking braces here
        // — destructuring braces inside the param list must not affect this.
        if (ch === '(') parenDepth++;
        else if (ch === ')') parenDepth--;
        continue;
      }

      // Past the parameter list. Look for '=>' (arrow) or a direct '{'
      // (plain `function`/method block with no arrow).
      if (ch === '=' && lineStr[c + 1] === '>') {
        return resolveArrowBody(lines, j, c + 2, 0);
      }
      if (ch === '{') {
        return { lineIndex: j, colIndex: c + 1, delimiter: '{' };
      }
    }
  }
  return null;
}

// Resolves what comes after an arrow ('=>'), distinguishing a real body from
// another curried parameter list. `(Component) => (props) => { ... }` has
// two arrows: the first one is followed by '(props)', which LOOKS like a
// parenthesized-expression body but is actually the parameter list of the
// *next* arrow function. We only know the difference by checking what comes
// right after that parenthesized group's matching ')': if it's another
// '=>', the group was a parameter list and the real body is further along;
// if not, the group genuinely is the body.
//
// This is applied in a loop rather than just once, so chains longer than
// one level of currying are also handled — explicitly exercised up to 2
// levels (`(a) => (b) => { ... }`) by the test fixtures; deeper chains use
// the same generic mechanism but are not explicitly tested. depthGuard caps
// the loop to avoid runaway scanning on malformed input.
function resolveArrowBody(lines, lineIndex, colIndex, depthGuard) {
  if (depthGuard > 8) return null;

  const next = findNextSignificantChar(lines, lineIndex, colIndex);
  if (!next) return null;

  if (next.char === '{') {
    return { lineIndex: next.lineIndex, colIndex: next.colIndex + 1, delimiter: '{' };
  }
  if (next.char !== '(') {
    return null; // bare expression body (e.g. `=> x + 1`) — not supported
  }

  const close = findMatchingParenClose(lines, next.lineIndex, next.colIndex);
  if (!close) return null;

  const after = findNextSignificantChar(lines, close.lineIndex, close.colIndex + 1);
  if (after && after.char === '=' && lines[after.lineIndex][after.colIndex + 1] === '>') {
    // The parenthesized group was another curried parameter list — keep
    // resolving past this second arrow instead of treating it as the body.
    return resolveArrowBody(lines, after.lineIndex, after.colIndex + 2, depthGuard + 1);
  }

  // Genuinely a parenthesized-expression body, e.g. `=> (\n  <div>...</div>\n)`.
  return { lineIndex: next.lineIndex, colIndex: next.colIndex + 1, delimiter: '(' };
}

function findNextSignificantChar(lines, startLine, startCol) {
  for (let j = startLine; j < lines.length && j < startLine + 10; j++) {
    const lineStr = lines[j];
    const from = j === startLine ? startCol : 0;
    for (let c = from; c < lineStr.length; c++) {
      const ch = lineStr[c];
      if (ch === ' ' || ch === '\t') continue;
      return { char: ch, lineIndex: j, colIndex: c };
    }
  }
  return null;
}

// Finds the ')' matching the '(' at (lineIndex, colIndex) (colIndex must
// point AT the opening paren itself), tracking nested parens.
function findMatchingParenClose(lines, lineIndex, colIndex) {
  let depth = 0;
  for (let j = lineIndex; j < lines.length && j < lineIndex + 50; j++) {
    const lineStr = lines[j];
    const start = j === lineIndex ? colIndex : 0;
    for (let c = start; c < lineStr.length; c++) {
      const ch = lineStr[c];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) return { lineIndex: j, colIndex: c };
      }
    }
  }
  return null;
}

// Extract candidate blocks: naive top-level function/component boundaries,
// seeded at lines that look like a declaration, with body-start detection
// (see locateBodyStart) so that parameter destructuring never desyncs the
// depth count.
function extractBlocks(source) {
  const rawLines = source.split('\n');
  // Comments are stripped once, up front, over the whole source — not
  // per-line — so a stray `{`/`}` left inside a `//` comment can never
  // desync the brace-depth count below (see stripCommentsAwareOfStrings).
  // Newlines are preserved by that function, so `lines` and `rawLines` stay
  // index-aligned; declaration matching and depth counting run on the
  // comment-free `lines`, while the extracted block's stored `source` uses
  // `rawLines` so it still reads like the real file.
  const lines = stripCommentsAwareOfStrings(source).split('\n');
  // Alternatives, in order:
  //   1. `function foo(...) {` (optionally exported/default/async)
  //   2. `const foo = (...) => ...` (optionally exported/default/async), with
  //      an optional TypeScript generic parameter list between `=` and `(`
  //      (e.g. `const identity = <T,>(value: T): T => {`) — the charset is
  //      deliberately restricted to letters/digits/`_`/`$`/comma/whitespace
  //      so it cannot match an arbitrary `<expr>` comparison, only a
  //      generics-shaped one.
  //   3. `const foo = x => ...` — single bare parameter, no parens.
  //   4. `class Foo {` (optionally exported)
  //   5. `export default (...) => ...` — anonymous default-exported arrow
  //      function (no `const`/name at all), common for single-component
  //      page files.
  const declRegex =
    /^(export\s+)?(default\s+)?(async\s+)?function\b|^(export\s+)?(default\s+)?const\s+[A-Za-z0-9_$]+\s*=\s*(async\s*)?(<[A-Za-z0-9_$,\s]*>)?\s*\(|^(export\s+)?(default\s+)?const\s+[A-Za-z0-9_$]+\s*=\s*(async\s*)?[A-Za-z_$][A-Za-z0-9_$]*\s*=>|^(export\s+)?class\s+[A-Za-z0-9_$]+|^export\s+default\s+(async\s+)?\(/;

  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (!declRegex.test(lines[i].trim())) continue;

    const bodyStart = locateBodyStart(lines, i);
    if (!bodyStart) continue;

    const { lineIndex: bodyLineIndex, colIndex, delimiter } = bodyStart;
    const closeChar = delimiter === '{' ? '}' : ')';
    let depth = 1; // the opening delimiter itself has already been consumed
    let end = bodyLineIndex;

    outer: for (let j = bodyLineIndex; j < lines.length && j < i + 400; j++) {
      const lineStr = lines[j];
      const startCol = j === bodyLineIndex ? colIndex : 0;
      for (let c = startCol; c < lineStr.length; c++) {
        const ch = lineStr[c];
        if (ch === delimiter) depth++;
        else if (ch === closeChar) depth--;
        if (depth <= 0) {
          end = j;
          break outer;
        }
      }
      end = j;
    }

    if (end - i + 1 >= MIN_BLOCK_LINES) {
      blocks.push({
        startLine: i + 1,
        endLine: end + 1,
        source: rawLines.slice(i, end + 1).join('\n'),
      });
      i = end; // don't re-scan inside this block
    }
  }
  return blocks;
}

// Legacy in-house structural detector (regex/hash-based, JS/TS-family only).
// As of v2.0.0 this is no longer the primary engine — jscpd is (see
// findStructuralDuplicatesViaJscpd below) — but it's kept, unmodified, as the
// fallback when jscpd is missing/corrupted/fails to run. Falling back to a
// narrower-but-working detector was a deliberate choice over reporting
// structuralDuplicates: [] with just a warning: a silent capability loss
// (nothing detected, no obvious sign anything is wrong beyond a stderr line)
// is worse than falling back to a detector that's been exercised against 17
// rounds of adversarial test fixtures and is known to work for the language
// family it covers. See README.md "Known limitations" for what this fallback
// does and doesn't catch relative to jscpd.
function findStructuralDuplicatesLegacy(files) {
  const buckets = new Map(); // hash -> [{relPath, startLine, endLine, lineCount}]

  for (const file of files) {
    const ext = path.extname(file.relPath);
    if (!CODE_EXTENSIONS.has(ext)) continue;

    let source;
    try {
      source = fs.readFileSync(file.fullPath, 'utf8');
    } catch (e) {
      continue;
    }

    const blocks = extractBlocks(source);
    for (const block of blocks) {
      const normalized = normalizeForHash(block.source);
      if (normalized.length < 40) continue; // too small to be meaningful
      const hash = simpleHash(normalized);
      const entry = {
        file: file.relPath,
        startLine: block.startLine,
        endLine: block.endLine,
        lineCount: block.endLine - block.startLine + 1,
      };
      if (!buckets.has(hash)) buckets.set(hash, []);
      buckets.get(hash).push(entry);
    }
  }

  const duplicateGroups = [];
  for (const [hash, occurrences] of buckets.entries()) {
    if (occurrences.length < 2) continue;
    duplicateGroups.push({ structuralHash: hash, occurrences });
  }

  duplicateGroups.sort((a, b) => b.occurrences.length - a.occurrences.length);
  return duplicateGroups;
}

// --- jscpd-backed structural detection (primary engine as of v2.0.0) ----

// jscpd is bundled the same way `ignore` is: installed once into this
// skill's own node_modules (see README.md "Install"), resolved here via
// __dirname (this file's own real location on disk), which is correct
// regardless of the caller's cwd or which of the two install methods
// (manual copy vs. plugin) is in play — see SKILL.md "Locating this skill's
// own files" for why that distinction matters for the *invocation* of
// scan.js itself; once scan.js is actually running, everything it resolves
// via __dirname is automatically correct.
function locateJscpdBinary() {
  const binPath = path.join(__dirname, '..', 'node_modules', '.bin', 'jscpd');
  try {
    if (fs.existsSync(binPath) && fs.statSync(binPath).isFile()) {
      return binPath;
    }
  } catch (e) {
    // fall through to null
  }
  return null;
}

// jscpd has no line-count-only mode — it always also requires a minimum
// *token* count (default 50) before considering a block a clone. Our own
// config only ever had a line-count concept (MIN_BLOCK_LINES), so there is
// no config value to translate this from. Empirically (see README.md "Known
// limitations"): every real structural-duplicate fixture built across 17
// rounds of testing this project falls in the 27-52 token range for a
// 5-9 line block, and jscpd's default 50-token floor silently drops most of
// them. 5 was chosen as the lowest value that recovers the most real pairs
// with the least coincidental cross-file noise — no single value recovers
// 100% of known pairs with 0% noise, because jscpd's clone matching is
// greedy over token ranges shared across the whole scanned set: a
// coincidental low-token match elsewhere in the codebase can "claim" a
// token range that would otherwise also match a genuine pair, and which
// candidate wins is not simply monotonic in the threshold. This is real,
// observed jscpd behavior, not a translation bug on our end — see
// README.md for the specific case (CartPage/MiniCartPage) this costs us.
const JSCPD_MIN_TOKENS = 5;

// jscpd's own `--min-lines` is DELIBERATELY a different value from
// MIN_BLOCK_LINES, not a straight translation of it — this was tested, not
// assumed. jscpd measures "duplicated lines" as the span of the actually-
// matched token region, which EXCLUDES a differing signature line (renamed
// function/parameter). A realistic 6-line function pair that differs only
// in the function name and one parameter name — e.g.
// `calculateTotal(items)` vs. `calculateSum(products)`, otherwise identical
// bodies (see example/src/utils/calculateTotal.ts /calculateSum.ts) — has a
// matched region of only 4 lines once the signature is excluded, so it was
// silently dropped at `--min-lines 5` despite being an obvious 6-line
// duplicate to a human reader. Confirmed by testing a range of
// `--min-lines` values (2 through 5) against the full example/ fixture set
// plus purpose-built boundary fixtures at 4/5/7 total lines:
//   - `--min-lines 4` recovers the reported bug and 3 more genuine pairs
//     (DynamicClass1/2, StatusLabel1/2, buildEmail/buildEmail2) that were
//     never in the v1.0.0 baseline either, at the cost of exactly zero
//     additional coincidental noise pairs beyond the one already documented
//     (CommentBraceFile1↔CartPage) — a strict improvement in every test run.
//   - `--min-lines 3` and below reopen the kind of noise `--min-tokens` was
//     already fighting: dozens of coincidental cross-file matches between
//     otherwise-unrelated files sharing trivial JSX boilerplate (37 distinct
//     pairs at `--min-lines 2` vs. 15 at `--min-lines 4`, on the same
//     fixture set) — not usable.
//   - This is NOT a complete fix: even a 4-5 total-line function differing
//     ONLY in its name (same parameter name, e.g. `sumA(x)` vs `sumB(x)`)
//     still has a matched-region span too short to clear `--min-lines 4`,
//     confirmed with dedicated boundary fixtures. Catching every
//     minimal-realistic-size renamed duplicate would require `--min-lines`
//     low enough to reopen the noise above — there is no single value that
//     avoids this tradeoff, the same honest conclusion already reached for
//     `JSCPD_MIN_TOKENS`.
//   - A declaration-boundary-aware post-filter (measure MIN_BLOCK_LINES
//     against the whole enclosing function/class, not jscpd's raw matched
//     span) was considered and deliberately NOT implemented: it would
//     require reintroducing JS/TS-specific declaration-boundary parsing
//     (the same fragility class this migration moved away from) as a
//     mandatory step even for languages jscpd understands natively that
//     our own parser doesn't (Vue, TS decorators) — and it wouldn't even
//     help, since jscpd's tokenizer must already find the tokens similar
//     enough to register as a clone candidate at all before any post-filter
//     could run; a post-filter can only ever narrow jscpd's own candidate
//     list, never recover a pair jscpd's `--min-tokens`/matching didn't
//     find in the first place.
// Critically, this value is NOT shared with MIN_BLOCK_LINES (the legacy-js
// engine's own threshold) — lowering the legacy engine's threshold to 4
// was directly confirmed, by testing, to reopen the exact getter-noise
// regression MIN_BLOCK_LINES=5 exists to prevent (see its own comment
// above), because the legacy engine hashes the WHOLE block with all
// identifiers (including field-access names) blinded, unlike jscpd which
// only "loses" the differing signature tokens. The two engines need
// different numbers for what looks like the same config concept.
const JSCPD_MIN_LINES = 4;

// Formats scoped to the same JS/TS-family language set the rest of this
// script already understands for hardcoded-text extraction
// (STRING_LITERAL_EXTENSIONS/JSX_TEXT_EXTENSIONS) — not jscpd's full
// 223+-language catalog. This keeps the report internally consistent (no
// point flagging a structural duplicate in a language where repeatedStrings
// never runs) and avoids jscpd treating this project's own Markdown docs as
// scannable source, which produced pure noise in testing (README.md code
// fences "duplicating" each other). Widening this is a reasonable future
// enhancement now that jscpd does the heavy lifting, but out of scope here.
const JSCPD_FORMATS = 'javascript,jsx,typescript,tsx,vue,svelte';

// Without this, jscpd NEVER compares code across different formats, even
// byte-for-byte-identical logic — confirmed directly: a `.js` file and a
// `.ts` file with an otherwise-identical function landed in completely
// separate format buckets (javascript: 1 file analyzed, 0% duplication /
// typescript: 1 file analyzed, 0% duplication — never compared against
// each other) even at `--min-tokens 1`. In practice this makes a gradual
// `.js` -> `.ts` migration (or `.jsx` -> `.tsx`) — an extremely common
// refactor — structurally invisible for however long the same logic lives
// in both files, no matter how low the thresholds are, because format is
// jscpd's outermost partition, checked before any token comparison runs.
// jscpd's own `--cross-formats` flag (a real, documented option, not an
// undocumented workaround) fixes exactly this: formats named in the same
// group are compared against each other, with TS type annotations
// stripped before comparison. Confirmed directly with a `formatDate`
// (.js) / `formatDay` (.ts) pair — identical logic, differing only in an
// `export`, a rest of the TS-only param/return type annotations, and the
// function name — 0 matches without this flag, 1 clean 72-token match
// with it. Also confirmed working the same way for a `.jsx`/`.tsx`
// component pair.
// Accepted cost, also directly tested: enabling this on the example/
// fixture set surfaces 3 new candidate pairs, not 1 — alongside the
// genuine JS/TS catch, 2 are boilerplate false positives (an unrelated
// page component and a one-line email-template helper, matched only on
// the trivial `const X = () => { return ... }` wrapper shape, 8-12
// tokens each). This is NOT a new category of noise: it's the same
// low-token-near-threshold false-positive class this project already
// accepts and documents elsewhere (e.g. the UrlDiffer1/UrlDiffer2 raw
// candidate, 25 tokens) — the calling agent is already expected to filter
// structuralDuplicates before proposing anything, per every note in this
// report. Only the javascript/jsx/typescript/tsx family is grouped here;
// vue and svelte are deliberately left out of this group — jscpd already
// extracts their embedded <script> blocks into a same-named format bucket
// (e.g. a .vue file's script contents get compared as "javascript") on
// its own, which is a different, already-existing mechanism this flag
// does not need to touch.
const JSCPD_CROSS_FORMATS = 'javascript,jsx,typescript,tsx';

function buildJscpdIgnoreGlobs() {
  return Array.from(IGNORED_DIR_NAMES)
    .map((name) => `**/${name}/**`)
    .join(',');
}

// Runs jscpd as a subprocess against `root`, returning the parsed
// jscpd-report.json contents, or null on ANY failure (binary not
// executable, subprocess crash/timeout, missing/unparseable report file).
// Every failure mode returns null uniformly rather than throwing, so the
// caller's fallback-to-legacy-detector path is the only place that needs to
// reason about "did jscpd actually work".
function runJscpd(root, jscpdPath) {
  let outDir;
  try {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duplication-guard-jscpd-'));
  } catch (e) {
    return null;
  }

  try {
    const args = [
      root,
      '--min-lines', String(JSCPD_MIN_LINES),
      '--min-tokens', String(JSCPD_MIN_TOKENS),
      '--format', JSCPD_FORMATS,
      '--cross-formats', JSCPD_CROSS_FORMATS,
      '--ignore', buildJscpdIgnoreGlobs(),
      '--reporters', 'json',
      '--output', outDir,
      '--silent',
    ];
    // No --exit-code flag: jscpd only exits non-zero on duplicates found if
    // that flag is explicitly passed, so a clean exit 0 here means "the
    // subprocess ran successfully", not "no duplicates were found".
    const result = spawnSync(jscpdPath, args, { encoding: 'utf8', timeout: 60000 });
    if (result.error || result.status !== 0) {
      return null;
    }

    const reportPath = path.join(outDir, 'jscpd-report.json');
    if (!fs.existsSync(reportPath)) return null;

    const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.duplicates)) return null;
    return parsed;
  } catch (e) {
    return null;
  } finally {
    try {
      fs.rmSync(outDir, { recursive: true, force: true });
    } catch (e) {
      // best-effort cleanup; a leftover temp dir is not worth failing over
    }
  }
}

// Reformats jscpd's pairwise clone list into this script's existing
// structuralDuplicates shape ({ structuralHash, occurrences: [...] }), so
// every existing consumer (SKILL.md, the example/ regression fixtures) sees
// the same field names as before. jscpd reports each clone as exactly one
// firstFile/secondFile pair rather than N-way hash buckets like the legacy
// detector did, so each pair becomes its own group here (occurrences always
// length 2) — `structuralHash` is synthesized from the pair's own
// file+line+format signature purely to give each group a stable-looking
// identifier, not a real content hash. `language` is new (jscpd tells us
// the format; the legacy engine never could, being JS/TS-only) and is
// additive — no existing field is removed or renamed.
function reformatJscpdDuplicates(jscpdReport) {
  const groups = [];
  for (const clone of jscpdReport.duplicates) {
    const first = clone.firstFile;
    const second = clone.secondFile;
    if (!first || !second) continue;
    const signature = `${clone.format}|${first.name}:${first.start}-${first.end}|${second.name}:${second.start}-${second.end}`;
    groups.push({
      structuralHash: simpleHash(signature),
      language: clone.format,
      occurrences: [
        { file: first.name, startLine: first.start, endLine: first.end, lineCount: first.end - first.start + 1 },
        { file: second.name, startLine: second.start, endLine: second.end, lineCount: second.end - second.start + 1 },
      ],
    });
  }
  groups.sort((a, b) => b.occurrences.length - a.occurrences.length);
  return groups;
}

function warnJscpdUnavailable(reason) {
  console.error(
    'Warning: jscpd (the structural-duplicate detection engine) ' + reason +
      '. Falling back to the built-in JS/TS-only structural detector for ' +
      'this run rather than reporting no structural duplicates at all. See ' +
      'README.md "Known limitations" for what the fallback does and does ' +
      'not catch relative to jscpd. To fix: run `npm install` in ' +
      'whichever directory this scan.js file is actually in — that\'s ' +
      'this skill\'s own directory (see "Locating this skill\'s own ' +
      'files" in SKILL.md), not the project being scanned.'
  );
}

// Tries jscpd first; returns null (never throws) if it's unavailable or
// fails for any reason, so the caller can fall back to the legacy detector.
function findStructuralDuplicatesViaJscpd(root) {
  const jscpdPath = locateJscpdBinary();
  if (!jscpdPath) {
    warnJscpdUnavailable('was not found');
    return null;
  }

  const report = runJscpd(root, jscpdPath);
  if (!report) {
    warnJscpdUnavailable('failed to run or produced no usable report');
    return null;
  }

  try {
    return reformatJscpdDuplicates(report);
  } catch (e) {
    warnJscpdUnavailable('produced a report in an unexpected format');
    return null;
  }
}

// Single entry point used by main(): tries jscpd, falls back to the legacy
// detector on any failure. Returns { duplicates, engine } so the report can
// state which engine actually produced the result for this run.
function findStructuralDuplicates(root, files) {
  const jscpdResult = findStructuralDuplicatesViaJscpd(root);
  if (jscpdResult !== null) {
    return { duplicates: jscpdResult, engine: 'jscpd' };
  }
  return { duplicates: findStructuralDuplicatesLegacy(files), engine: 'legacy-js' };
}

// --- Repeated strings (quoted literals + JSX text children) -------------

function isKnownConfigOrI18nFile(relPath) {
  return KNOWN_CONFIG_I18N_PATTERNS.some((re) => re.test(relPath));
}

function extractStringLiterals(source) {
  const results = [];
  const regex = /(['"`])((?:(?!\1)[^\\]|\\.)*)\1/g;
  let match;
  while ((match = regex.exec(source)) !== null) {
    const quote = match[1];
    const value = match[2];
    if (quote === '`' && value.includes('${')) {
      // Has interpolation — not static text, so it's not a valid centralize-
      // this-text candidate at all. Skip the whole literal rather than
      // reporting the dynamic template syntax as if it were fixed copy.
      continue;
    }
    if (value.length < MIN_STRING_LEN) continue;
    if (/^[a-zA-Z0-9_.\-\/]+$/.test(value) && !/\s/.test(value) && value.length < 12) {
      // looks like an identifier/path/class-name-ish token rather than user-facing text
      continue;
    }
    results.push(value);
  }
  return results;
}

// Extracts JSX text children: plain text sitting between a tag's closing
// '>' and the next '<', e.g. `<p>Something went wrong.</p>`. Interpolated
// expressions like `{name}` are excluded by the character class (no '{'/'}'
// inside the match), so `<span>{name}</span>` does not get treated as
// literal text.
function extractJsxTextLiterals(source) {
  const results = [];
  const regex = />([^<>{}]+)</g;
  let match;
  while ((match = regex.exec(source)) !== null) {
    const text = match[1].replace(/\s+/g, ' ').trim();
    if (text.length < MIN_STRING_LEN) continue;
    results.push(text);
  }
  return results;
}

// Extracts the value of `className="..."` / `class="..."` attributes
// (single or double quotes). This is the primary, context-based defense
// against CSS-class noise: a value's *shape* (lowercase, hyphenated, etc.)
// cannot reliably distinguish a Tailwind class string from ordinary prose
// that happens to contain a hyphenated word ("check-in", "sign-up",
// "up-to-date") — but *where the value came from* can. A value seen here is
// excluded from repeatedStrings only for the specific file it was found in
// (see collectClassAttributeOccurrences/findRepeatedStrings) — not globally,
// since the same text can legitimately be plain copy in an unrelated file.
function extractClassAttributeValues(source) {
  const results = [];
  // Matches both `className="..."` (direct) and `className={"..."}` /
  // `className={'...'}` (a static string wrapped in a JSX expression
  // container, common out of habit or lint rules) via the optional `\{?`/
  // `\}?`. Does not match genuinely dynamic expressions
  // (`className={cond ? a : b}`, template literals with `${...}`) — the
  // quote must appear immediately (mod whitespace) after the optional `{`,
  // which a ternary or backtick never satisfies. That remains out of scope.
  const regex = /\b(?:className|class)\s*=\s*\{?\s*(["'])((?:(?!\1).)*)\1\s*\}?/g;
  let match;
  while ((match = regex.exec(source)) !== null) {
    const value = match[2].trim();
    if (value) results.push(value);
  }
  return results;
}

// Collects className/class attribute values per FILE (not as one global
// set), so exclusion can be scoped to the specific (value, file) occurrence
// that was actually a class attribute — not the value everywhere it shows up
// in the project. Two unrelated files can share the same string where only
// one of them used it as a class: e.g. `className="active"` in a button
// component vs. `<span>active</span>` (plain UI copy) in an unrelated status
// label elsewhere. Only the first is a class attribute; the second is a
// legitimate hardcoded-text candidate and must still be able to repeat
// across other non-class occurrences.
function collectClassAttributeOccurrences(files) {
  const byFile = new Map(); // file (relPath) -> Set<value>

  for (const file of files) {
    const ext = path.extname(file.relPath);
    if (!STRING_LITERAL_EXTENSIONS.has(ext)) continue;
    if (isKnownConfigOrI18nFile(file.relPath)) continue;

    let source;
    try {
      source = fs.readFileSync(file.fullPath, 'utf8');
    } catch (e) {
      continue;
    }

    const values = extractClassAttributeValues(source);
    if (values.length === 0) continue;

    if (!byFile.has(file.relPath)) byFile.set(file.relPath, new Set());
    const set = byFile.get(file.relPath);
    for (const value of values) set.add(value);
  }

  return byFile;
}

function findRepeatedStrings(files, ignoreRegexes, hardcodedTextExtractionEnabled, classAttributeValuesByFile) {
  if (!hardcodedTextExtractionEnabled) {
    // Deterministic gate: skip extraction entirely rather than computing the
    // list and relying on the calling agent to remember not to act on it.
    return [];
  }

  const occurrences = new Map(); // value -> { files: string[], sources: Set<string> }

  for (const file of files) {
    const ext = path.extname(file.relPath);
    if (!STRING_LITERAL_EXTENSIONS.has(ext)) continue;
    if (isKnownConfigOrI18nFile(file.relPath)) continue;

    let source;
    try {
      source = fs.readFileSync(file.fullPath, 'utf8');
    } catch (e) {
      continue;
    }

    const tagged = [
      ...extractStringLiterals(source).map((value) => ({ value, source: 'string-literal' })),
      // Only files that can plausibly contain real JSX are scanned for JSX
      // text children — plain .js/.ts/.mjs/.cjs files essentially never have
      // real JSX, but frequently have numeric comparisons (`x > 5 && y < 10`)
      // or HTML embedded in an ordinary string, both of which the `>text<`
      // regex would otherwise misread as component copy.
      ...(JSX_TEXT_EXTENSIONS.has(ext)
        ? extractJsxTextLiterals(source).map((value) => ({ value, source: 'jsx-text' }))
        : []),
    ];

    const classValuesInThisFile = classAttributeValuesByFile.get(file.relPath) || new Set();

    // De-dupe within the same file first, so a value used 3x in one file
    // still only counts as one occurrence for that file (cross-file
    // repetition is what this function measures — see README.md "Known
    // limitations" for same-file repetition, which is intentionally out of
    // scope here).
    const seenInFile = new Map(); // value -> Set<source>
    for (const { value, source: src } of tagged) {
      // Context-based exclusion runs first and is authoritative for this
      // category, but only for THIS occurrence: a value is only excluded
      // here if THIS file used it as a className/class attribute — the same
      // value found in a different, unrelated file is not affected (see
      // collectClassAttributeOccurrences above).
      if (classValuesInThisFile.has(value)) continue;
      if (isIgnoredValue(value, ignoreRegexes)) continue;
      if (!seenInFile.has(value)) seenInFile.set(value, new Set());
      seenInFile.get(value).add(src);
    }

    for (const [value, sources] of seenInFile.entries()) {
      if (!occurrences.has(value)) occurrences.set(value, { files: [], sources: new Set() });
      const entry = occurrences.get(value);
      entry.files.push(file.relPath);
      for (const s of sources) entry.sources.add(s);
    }
  }

  const repeated = [];
  for (const [value, entry] of occurrences.entries()) {
    if (entry.files.length >= MIN_STRING_OCCURRENCES) {
      repeated.push({ value, files: entry.files, sources: Array.from(entry.sources) });
    }
  }

  repeated.sort((a, b) => b.files.length - a.files.length);
  return repeated;
}

// --- Main -----------------------------------------------------------------

// Walks upward from startDir looking for a `.duplication-guard/` directory
// (the same "walk up until you find the config" pattern ESLint/Prettier/etc.
// use), stopping at the filesystem root. Needed for single-file mode: code
// files are almost always nested well below the project root
// (`src/`, `src/components/`, ...), so using just the file's immediate
// parent directory as configRoot would essentially never find the real
// project config in practice — it would silently fall back to defaults
// every time. Returns startDir unchanged if nothing is found anywhere above
// it, which is the correct (and should be rare) fallback-to-defaults case.
function findProjectRoot(startDir) {
  let dir = startDir;
  while (true) {
    if (fs.existsSync(path.join(dir, '.duplication-guard'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break; // reached the filesystem root
    dir = parent;
  }
  return startDir;
}

function main() {
  if (!fs.existsSync(ROOT)) {
    console.error(JSON.stringify({ error: `Path not found: ${ROOT}` }));
    process.exit(1);
  }

  // Pointing the scanner at a single file (instead of a directory) used to
  // silently produce scannedFiles: 0, since walk() expects a directory to
  // read entries from. Treat a file argument as a one-file scan instead —
  // useful for checking a single component in isolation — rather than
  // failing quietly. Config is resolved by searching upward from the file's
  // directory for a `.duplication-guard/` folder (see findProjectRoot),
  // since the file itself is almost never at the project root.
  const isSingleFile = fs.statSync(ROOT).isFile();
  const configRoot = isSingleFile ? findProjectRoot(path.dirname(ROOT)) : ROOT;

  const config = loadConfig(configRoot);
  const { regexes: ignoreRegexes, applied: ignorePatternsApplied } = compileIgnorePatterns(config);
  const hardcodedTextExtractionEnabled = config.hardcoded_text_extraction === true;

  const files = isSingleFile
    ? [{ fullPath: ROOT, relPath: path.basename(ROOT) }]
    : walk(ROOT, loadIgnoreFilter(ROOT), ROOT);

  const { duplicates: structuralDuplicates, engine: structuralDuplicatesEngine } =
    findStructuralDuplicates(ROOT, files);
  const classAttributeValuesByFile = hardcodedTextExtractionEnabled
    ? collectClassAttributeOccurrences(files)
    : new Map();
  const repeatedStrings = findRepeatedStrings(
    files,
    ignoreRegexes,
    hardcodedTextExtractionEnabled,
    classAttributeValuesByFile
  );

  const classAttributeValuesExcluded = [];
  for (const [file, valueSet] of classAttributeValuesByFile.entries()) {
    for (const value of valueSet) {
      classAttributeValuesExcluded.push({ value, file, source: 'css-class-attribute' });
    }
  }

  const report = {
    root: ROOT,
    scanMode: isSingleFile ? 'single-file' : 'directory',
    scannedFiles: files.length,
    hardcodedTextExtractionEnabled,
    ignorePatternsApplied,
    classAttributeValuesExcluded,
    structuralDuplicates,
    structuralDuplicatesEngine,
    repeatedStrings,
    notes: [
      'This is a raw structural/textual triage, not a semantic judgment.',
      'The calling agent must filter false positives before proposing anything to the user.',
      'structuralDuplicates is produced by jscpd (structuralDuplicatesEngine: "jscpd") when available, with automatic fallback to a narrower built-in JS/TS-only detector ("legacy-js") if jscpd is missing, corrupted, or fails to run — check structuralDuplicatesEngine if the specific detection behavior for a given run matters (see README.md "Known limitations" for what differs between the two).',
      'repeatedStrings is only computed when hardcoded_text_extraction is enabled — see report.hardcodedTextExtractionEnabled. When disabled, repeatedStrings is always [] and no string/JSX-text extraction runs at all.',
      'repeatedStrings.sources distinguishes quoted literals ("string-literal") from JSX text children ("jsx-text"); JSX-text extraction only runs on .jsx/.tsx/.vue/.svelte files.',
      'CSS-class exclusion is context-based and scoped PER OCCURRENCE (value + file), not global: a value is excluded from repeatedStrings only for the specific file where it was seen as a className/class attribute (listed under classAttributeValuesExcluded, each entry naming its file). The same value found in a different, unrelated file where it was not used as a class attribute still counts as a normal hardcoded-text candidate there. ignore_patterns is a secondary/manual filter for cases context detection cannot see (e.g. classes built dynamically via clsx()/classnames(), or used in style={{...}}).',
      'repeatedStrings only counts repetition ACROSS files, by design; repetition within a single file is not reported (see README.md "Known limitations").',
      'Structural detection is scoped to javascript/jsx/typescript/tsx/vue/svelte in both engines (JSCPD_FORMATS in scripts/scan.js) — jscpd itself supports far more languages, but this project only extracts hardcoded text for this same language set, so widening structural detection alone would produce structuralDuplicates entries with no corresponding repeatedStrings coverage. The "legacy-js" fallback engine (used only when jscpd is unavailable) is further limited to specific declaration syntax (function / const-arrow / class, including TS generics, single-bare-param arrows, and anonymous `export default (...) => {}`) — see structuralDuplicatesEngine.',
      'Only the target directory\'s own .gitignore (if any) is honored; nested .gitignore files in subdirectories are not discovered or merged (see README.md "Known limitations").',
      ...(isSingleFile
        ? ['scanMode is "single-file": only this one file was scanned, so structuralDuplicates/repeatedStrings will never show a match here on their own — duplication is inherently a cross-file/cross-location concept, so a lone file has nothing to be compared against.']
        : []),
    ],
  };

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

main();
