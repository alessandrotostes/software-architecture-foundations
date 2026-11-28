# Project rules

## Comments are always in English

Every code comment in this repository is written in **English**, always, with no exceptions:

- `//`, `/* */` and `#` comments in source files (`.mjs`, `.js`, `.ts`, `.html` scripts, `.css`, `.yml`, shell);
- `<!-- -->` comments in HTML;
- comments inside code examples in Markdown files (for example the `# ...` notes in `kit/formato.md`).

This applies to new code and to every line you touch. When you edit a file that still has a
comment in another language, translate it in the same change.

What stays in Brazilian Portuguese: the prose of the docs and skills (`README.md`, `SKILL.md`,
`kit/*.md`), messages shown to the user, test names, and data values such as task phases
(`implementando`, `aguardando-decisao`) and config keys (`push_automatico`).

`test/convencoes.test.mjs` fails the build when a comment in a source file contains Portuguese
accented characters.

## Other rules

- Changes reach `main` only through a pull request; `main` is protected.
- Run `node --test` before opening a pull request. CI runs it on Linux, macOS and Windows.
- New behavior in `kit/ws.mjs` gets a test first.
- Bump the version in `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` and the
  `metadata.version` of `skills/software-architecture-foundations/SKILL.md` together, with a
  `CHANGELOG.md` entry.
