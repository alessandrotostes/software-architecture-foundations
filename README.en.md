# software-architecture-foundations

[🇧🇷 Português](README.md) · 🇺🇸 English

Software architecture fundamentals for AI coding agents, distilled from four classic books:

- **Clean Architecture** by Robert C. Martin
- **Design Patterns** by Gamma, Helm, Johnson and Vlissides (GoF)
- **Test-Driven Development: By Example** by Kent Beck
- **Software Engineering, 9th ed.** by Ian Sommerville

Includes hands-on guidance for **TypeScript, Node.js and React** and integration with
**Spec-Driven Development** and **Context Engineering** (specs, ADRs and living documentation).

It is only a skill: it guides the agent in designing, testing and reviewing, but installs no
hooks, starts no agents and runs nothing on its own. It follows the open **Agent Skills** format
(`SKILL.md` + `references/`), read by Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini
CLI, Windsurf, Cline, OpenCode, Goose, Roo Code and others. For tools without skill support there
is `AGENTS.md`.

> The content is written in Brazilian Portuguese. Agents read it regardless of the language you
> prompt in, and the trigger description includes English keywords.

```
.claude-plugin/                   ← lets you install it as a Claude Code plugin
skills/
  software-architecture-foundations/
    SKILL.md                      ← core rules + workflow (loaded when the skill activates)
    references/                   ← loaded on demand: clean-architecture, design-patterns, tdd,
                                    software-engineering, review-checklist, typescript-react, spec-driven
AGENTS.md                         ← lean, always-on version for any agent
```

## Installation

**Claude Code plugin:**
```
/plugin marketplace add alessandrotostes/software-architecture-foundations
/plugin install software-architecture-foundations@alessandrotostes
```

**Universal installer**, in your project:
```bash
npx skills add alessandrotostes/software-architecture-foundations
```

**Copy the folder** `skills/software-architecture-foundations/`:

| Tool | Project | Global |
|---|---|---|
| Claude Code | `.claude/skills/software-architecture-foundations/` | `~/.claude/skills/software-architecture-foundations/` |
| Codex, Cursor, GitHub Copilot, Gemini CLI, Cline, OpenCode, Amp | `.agents/skills/software-architecture-foundations/` | per tool |
| Windsurf | `.windsurf/skills/…` | `~/.codeium/windsurf/skills/…` |
| Goose | `.goose/skills/…` | `~/.config/goose/skills/…` |
| Continue | `.continue/skills/…` | `~/.continue/skills/…` |
| Roo Code | `.roo/skills/…` | `~/.roo/skills/…` |

**Tools without skill support:** copy `AGENTS.md` to the project root (or into `CLAUDE.md`,
`GEMINI.md`, `.github/copilot-instructions.md`, `.cursor/rules/`, `.windsurfrules`).

## Usage

It activates on its own when a task involves designing, implementing, refactoring or reviewing
code. You can also ask:
- "Use the software-architecture-foundations skill to review this PR."
- "Propose this module's architecture following Clean Architecture and TDD."
- "Should this type-based `switch` become a design pattern? Which one and why?"

Project rules win over the skill's. Keep them where the project already stores context
(`CLAUDE.md`, `CONTEXT.md`, `docs/adr/`), or add a **"Convenções do projeto"** section at the end
of `SKILL.md`.

## License
Original summary and synthesis, licensed under [CC BY 4.0](LICENSE). Copyright, suggested attribution and license scope are in [NOTICE.md](NOTICE.md).
The referenced books belong to their authors and publishers; this material does not reproduce
extended passages — descriptions are written in original wording, with short attributed quotes.
