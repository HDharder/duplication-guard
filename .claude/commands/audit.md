---
description: Retroactively audit the project for duplicated code and (optionally) hardcoded text, and propose centralization.
---

Follow the "Retroactive mode — `/audit`" section of the `duplication-guard`
skill's `SKILL.md` exactly. Do not reimplement that logic here — read
`SKILL.md` from the `duplication-guard` skill for the full procedure
(locate the skill's own `scripts/scan.js` per SKILL.md's "Locating this
skill's own files" — never assume a bare relative `scripts/scan.js` path
works, since this command runs with the audited project as the working
directory, not the skill's directory — then run it, apply semantic
judgment, present a plan, wait for explicit confirmation before applying
anything).

Arguments passed to this command, if any, should be treated as a path scope
to limit the audit (e.g. `/audit src/components`). If no arguments are given,
audit the whole project.
