# Regression fixture: single-file mode must find the real project config

This directory is kept separate from `example/` deliberately, so it doesn't
perturb the file/entry counts documented in `example/README.md`. It exists
only to validate one specific behavior: when `scripts/scan.js` is pointed at
a single file (T8's single-file mode), it must resolve
`.duplication-guard/config.json` by searching upward from the file's
directory until it finds a `.duplication-guard/` folder — not by only
checking the file's immediate parent directory.

Structure:

```
example-single-file-config/
├── .duplication-guard/config.json   (hardcoded_text_extraction: true)
└── src/
    └── CopyA.jsx                     (the file actually being scanned)
```

`CopyA.jsx` is nested one level below the config — the common case, since
real code almost never sits at the project root next to
`.duplication-guard/`.

## Validating

```bash
node ../scripts/scan.js src/CopyA.jsx
```

Run from inside `example-single-file-config/`. Expected:
`hardcodedTextExtractionEnabled: true` — reflecting the root config, found by
walking up from `src/` to find `.duplication-guard/`.

Before this was fixed, single-file mode only checked the file's immediate
parent directory (`src/`, which has no `.duplication-guard/` of its own) and
silently fell back to the default (`hardcoded_text_extraction: false`)
without any indication that the real project config was never found.
