# software-architecture-foundations

🇧🇷 Português · [🇺🇸 English](README.en.md)

Fundamentos de arquitetura de software para agentes de código, destilados de quatro livros:

- **Clean Architecture**, de Robert C. Martin
- **Padrões de Projeto**, de Gamma, Helm, Johnson e Vlissides (GoF)
- **TDD: Desenvolvimento Guiado por Testes**, de Kent Beck
- **Engenharia de Software, 9ª ed.**, de Ian Sommerville

Inclui aplicação prática em **TypeScript, Node.js e React** e integração com
**Spec-Driven Development** e **Context Engineering** (specs, ADRs e documentação viva).

É só uma skill: orienta o agente a projetar, testar e revisar, mas não instala hooks, não
dispara agentes e não roda nada sozinha. O formato segue o padrão aberto **Agent Skills**
(`SKILL.md` + `references/`), lido por Claude Code, OpenAI Codex, Cursor, GitHub Copilot,
Gemini CLI, Windsurf, Cline, OpenCode, Goose, Roo Code e outros. Para ferramentas sem suporte a
skills há o arquivo `AGENTS.md`.

```
.claude-plugin/                   ← permite instalar como plugin do Claude Code
skills/
  software-architecture-foundations/
    SKILL.md                      ← regras centrais + fluxo de trabalho (carregado quando a skill ativa)
    references/                   ← carregados sob demanda
      clean-architecture.md
      design-patterns.md
      tdd.md
      software-engineering.md
      review-checklist.md
      typescript-react.md         ← portas, composição, fronteiras e testes em TS/React
      spec-driven.md              ← specs, critérios de aceite, ADRs e documentação viva
AGENTS.md                         ← versão enxuta "sempre ativa" para qualquer agente
```

## Instalação

### Claude Code: plugin

```
/plugin marketplace add alessandrotostes/software-architecture-foundations
/plugin install software-architecture-foundations@alessandrotostes
```

### Instalador universal (detecta os agentes instalados)

No seu projeto:
```bash
npx skills add alessandrotostes/software-architecture-foundations
```

### Copiando a pasta `skills/software-architecture-foundations/`

| Ferramenta | No projeto | Global (todas as pastas) |
|---|---|---|
| Claude Code | `.claude/skills/software-architecture-foundations/` | `~/.claude/skills/software-architecture-foundations/` |
| Codex, Cursor, GitHub Copilot, Gemini CLI, Cline, OpenCode, Amp | `.agents/skills/software-architecture-foundations/` | conforme a ferramenta |
| Windsurf | `.windsurf/skills/…` | `~/.codeium/windsurf/skills/…` |
| Goose | `.goose/skills/…` | `~/.config/goose/skills/…` |
| Continue | `.continue/skills/…` | `~/.continue/skills/…` |
| Roo Code | `.roo/skills/…` | `~/.roo/skills/…` |

```bash
mkdir -p .agents/skills .claude/skills
cp -r skills/software-architecture-foundations .agents/skills/
cp -r skills/software-architecture-foundations .claude/skills/
```

### Ferramentas sem suporte a skills

Copie `AGENTS.md` para a raiz do projeto (lido por Codex, Cursor, Copilot, Jules, Aider e
outros) ou para `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`,
`.cursor/rules/arquitetura.mdc` ou `.windsurfrules`.

## Como usar

Ela ativa sozinha quando a tarefa envolve projetar, implementar, refatorar ou revisar código.
Você também pode pedir:
- "Use a skill software-architecture-foundations para revisar este PR."
- "Proponha a arquitetura deste módulo seguindo Clean Architecture e TDD."
- "Este `switch` por tipo deveria virar um padrão de projeto? Qual e por quê?"

## Personalização

Regras do projeto vencem as da skill. Coloque-as onde o projeto já guarda contexto
(`CLAUDE.md`, `CONTEXT.md`, `docs/adr/`), ou acrescente ao fim do `SKILL.md` uma seção
**"Convenções do projeto"**.

## Licença

Texto original de resumo e síntese, licenciado sob [CC BY 4.0](LICENSE). Autoria, forma de atribuição e escopo da licença em [NOTICE.md](NOTICE.md).
Os livros citados pertencem aos seus autores e editoras; este material não reproduz trechos
extensos das obras — as descrições foram escritas com palavras próprias, com citações curtas
e atribuídas.
