# Project rules

## Comments are always in English

Every code comment in this repository is written in **English**, always, with no exceptions,
including comments inside code examples in Markdown files (for example in
`skills/software-architecture-foundations/references/*.md`). When you edit a file that still has a
comment in another language, translate it in the same change.

What stays in Brazilian Portuguese: the prose of the docs and the skill (`README.md`, `SKILL.md`,
`references/`), identifiers and values used in examples.

## Other rules

- Changes reach `main` only through a pull request; `main` is protected.
- This repository is the architecture skill only. The spec, gate and agents workflow lives in its
  own repository (`spec-gate-agents`); nothing here may depend on it.
- Bump the version in `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` and the
  `metadata.version` of `skills/software-architecture-foundations/SKILL.md` together, with a
  `CHANGELOG.md` entry.
