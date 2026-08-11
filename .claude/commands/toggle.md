---
description: Enable/disable a duplication-guard sub-feature, set central_dir_convention, or add an ignore_patterns regex, for this project.
argument-hint: <feature> <on|off|value|regex>
---

Follow the "`/toggle` — control sub-features" section of the
`duplication-guard` skill's `SKILL.md` exactly. Do not reimplement that logic
here — read `SKILL.md` from the `duplication-guard` skill for the full
procedure.

The arguments given to this command are: $ARGUMENTS

Parse them per the key's type in `config.schema.json` (the authoritative
list — don't hardcode an assumed count of keys, it has grown before):
`<feature> <on|off>` for boolean keys (`duplication_detection`,
`hardcoded_text_extraction`, `retroactive_audit_enabled`); `<feature>
<value>` for the string key (`central_dir_convention`); `<feature> <regex>`
for the array key (`ignore_patterns`), which appends rather than replaces.
Reject unknown feature names.
