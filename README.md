# software-architecture-foundations

🇧🇷 Português · [🇺🇸 English](README.en.md)

Duas coisas num só pacote, para agentes de código:

1. **A skill de arquitetura**: fundamentos de arquitetura de software destilados de quatro livros,
   com aplicação em **TypeScript, Node.js e React** e integração com **Spec-Driven Development**:
   - **Clean Architecture**, de Robert C. Martin
   - **Padrões de Projeto**, de Gamma, Helm, Johnson e Vlissides (GoF)
   - **TDD: Desenvolvimento Guiado por Testes**, de Kent Beck
   - **Engenharia de Software, 9ª ed.**, de Ian Sommerville
2. **O fluxo de trabalho com agentes** (plugin do Claude Code): spec com critérios de aceite →
   sua aprovação → implementação com TDD → gate que só aceita evidência → revisão e merge.
   Vários agentes rodam em paralelo, cada um no seu worktree, e um painel por repositório
   mostra em tempo real o que falta em cada task.

A skill de arquitetura diz **como** projetar, testar e revisar. O fluxo diz **quando** e
**com que controle**: fase, aprovação, evidência, parada para decisão humana. Quando os dois se
encontram, vale esta ordem: decisão sua > ADRs e convenções do projeto > princípios da skill
(detalhes em [`kit/regras.md`](kit/regras.md), seção 0).

```
.claude-plugin/
  plugin.json                     ← manifesto do plugin
  marketplace.json                ← permite instalar direto deste repositório
skills/
  software-architecture-foundations/   ← a skill de arquitetura (formato aberto Agent Skills)
    SKILL.md
    references/                   ← clean-architecture, design-patterns, tdd, software-engineering,
                                    review-checklist, typescript-react, spec-driven
  spec/  implement/  gate/  dispatch/  sync/  painel/   ← o fluxo (Claude Code)
kit/
  regras.md                       ← regras comuns: precedência, contexto vivo, quando parar, trabalho novo
  formato.md                      ← formato do estado por task
  ws.mjs                          ← script sem dependências: estado, eventos, painel, servidor, hooks
  dashboard.template.html         ← painel
hooks/hooks.json                  ← registra eventos e bloqueia push sem gate
AGENTS.md                         ← versão enxuta da skill de arquitetura para qualquer agente
```

## Instalação

### Claude Code: plugin completo (arquitetura + fluxo)

```
/plugin marketplace add alessandrotostes/software-architecture-foundations
/plugin install software-architecture-foundations@alessandrotostes
```

Para testar a partir de uma cópia local, troque o primeiro comando por
`/plugin marketplace add <caminho-da-pasta>`. Para testar uma branch, use
`/plugin marketplace add https://github.com/alessandrotostes/software-architecture-foundations.git#<branch>`.
Requer Node.js (para o `kit/ws.mjs`) e git.

**Claude Code dentro de sandbox** (ai-jail, bubblewrap, contêiner) que só expõe a pasta onde a
sessão foi aberta e o `~/.claude`:
- Instale de um marketplace git (GitHub ou URL), não de uma pasta local. Do git, o plugin é copiado
  para `~/.claude/plugins`, que o sandbox expõe; de uma pasta local, ele é lido da própria pasta, que
  o sandbox esconde, e o `/plugin` mostra "couldn't load".
- Abra a sessão na raiz do projeto (no modo projeto, a pasta que contém os repositórios), para que o
  `.work-state/` e todos os repositórios fiquem visíveis.
- Os hooks rodam `node`: ele precisa estar num caminho que o sandbox expõe (por exemplo `/usr/bin`).
  Um Node instalado só na home (nvm) fica escondido e os hooks, inclusive o bloqueio de push, não rodam.

### Outros agentes: só a skill de arquitetura

O fluxo usa recursos do Claude Code (hooks, `context: fork`, `claude -p`). A skill de
arquitetura funciona em qualquer agente compatível com Agent Skills.

**Instalador universal**, no seu projeto:
```bash
npx skills add alessandrotostes/software-architecture-foundations --skill software-architecture-foundations
```

**Copiando a pasta** `skills/software-architecture-foundations/`:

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

**Ferramentas sem suporte a skills:** copie `AGENTS.md` para a raiz do projeto (lido por Codex,
Cursor, Copilot, Jules, Aider e outros) ou para `CLAUDE.md`, `GEMINI.md`,
`.github/copilot-instructions.md`, `.cursor/rules/arquitetura.mdc` ou `.windsurfrules`.

## Como usar a skill de arquitetura

Ela ativa sozinha quando a tarefa envolve projetar, implementar, refatorar ou revisar código.
Você também pode pedir:
- "Use a skill software-architecture-foundations para revisar este PR."
- "Proponha a arquitetura deste módulo seguindo Clean Architecture e TDD."
- "Este `switch` por tipo deveria virar um padrão de projeto? Qual e por quê?"

## Como usar o fluxo

Os comandos só rodam quando você os chama. Dentro do plugin eles também respondem pelo nome
completo, por exemplo `/software-architecture-foundations:spec`.

| Comando | O que faz |
|---|---|
| `/sync` | Busca as tasks disponíveis no Azure DevOps (suas e sem responsável, na área do sistema), pergunta quais vão ser trabalhadas e atualiza PRs e CI das que já estão no painel |
| `/painel` | Roda o sync e abre o painel do repositório, que se atualiza sozinho |
| `/spec <id>` | Escreve a spec com desenho, critérios de aceite testáveis e plano; para e espera você aprovar (`/spec aprovar <id>`) |
| `/implement <id>` | Implementa a spec aprovada em passos pequenos, test-first na lógica, e roda o gate |
| `/gate <id>` | Confere cada critério com evidência e revisa o diff com o checklist de arquitetura, em contexto isolado; não corrige nada |
| `/dispatch <id> <id>` | Dispara um agente headless por task, cada um nos seus worktrees (um por repositório que a task toca, dentro da pasta), todos no mesmo painel; até `max_agentes` (padrão 2) |

Fluxo do dia: `/sync` para escolher as tasks → `/spec` de cada uma → você aprova → `/dispatch`
das aprovadas (em paralelo) → os agentes rodam `/implement` e `/gate` → `/painel` para acompanhar
→ você revisa e faz o merge.

**Onde fica o estado.** Em `<repositório>/.work-state/`, excluído do git só localmente
(`.git/info/exclude`), então nada pessoal vai para o repositório do time. Os worktrees gravam
no `.work-state/` do repositório principal. Formato em [`kit/formato.md`](kit/formato.md).

**Modo projeto.** Se você abre o Claude Code numa pasta que não é repositório git, mas que tem
repositórios dentro (por exemplo `minha-app/` com `backend/`, `frontend/` e um repositório de
contexto), o estado fica em `minha-app/.work-state/`: um painel para o projeto todo, e uma task
pode tocar mais de um repositório, com a mesma branch e um PR em cada. O contexto (CLAUDE.md,
ADRs, regras) é lido de todos os repositórios, inclusive o de contexto. Os hooks entendem
`cd backend && npm test` e `git -C frontend push`. O `/dispatch` cria, para cada task, um worktree
em cada repositório que ela toca, em `minha-app/.worktrees/<id>/`.

**O agente para e pergunta** quando o requisito é ambíguo, a solução contraria um ADR, o
contexto não cobre o caso ou pede estrutura nova, um erro se repete após duas correções
diferentes, ou aparece mudança de contrato, migration, dependência nova ou trabalho fora do
escopo. A task vai para o topo do painel com a decisão, as opções e a recomendação (e um
rascunho de ADR quando a decisão é arquitetural). Regras em [`kit/regras.md`](kit/regras.md).

**Hooks.** Instalados com o plugin. Não fazem nada em repositórios sem `.work-state/`. Nos
demais, registram commits, pushes, PRs, testes e paradas de agente no painel, e bloqueiam
`git push` quando o gate da task da branch atual não passou (para liberar uma vez, defina
`WS_ALLOW_PUSH=1`). Também impedem que um agente headless aprove a própria spec.

## Segurança

- **Texto de fora é dado, não ordem.** Descrições e comentários de work items, PRs e
  documentos do repositório nunca viram instrução para o agente ([`kit/regras.md`](kit/regras.md),
  seção 0.1). Pedido suspeito é ignorado, anotado no log da task e avisado a você.
- **Agentes headless com o mínimo.** O `/dispatch` libera só os comandos exatos de lint,
  teste e build, nunca `node *` ou `npx *`. Por padrão o agente para no gate e quem faz o push
  é você, depois de revisar (`push_automatico: false` no `config.json`).
- **Painel só local.** O servidor responde só a `127.0.0.1` e `localhost` e entrega só o painel
  e o `index.json`; specs e logs dos agentes não saem por ele.
- **Estado só seu.** Em Linux e macOS, o `.work-state/` e os worktrees são criados só para o
  dono. Ainda assim, a trava de push é um aviso, não uma barreira: a proteção de verdade é a
  regra de branch protegida no seu repositório remoto.
- **Reporte de vulnerabilidade:** veja [SECURITY.md](SECURITY.md).

## Personalização

Regras do projeto vencem as da skill. Coloque-as onde o projeto já guarda contexto
(`CLAUDE.md`, `CONTEXT.md`, `docs/adr/`): o fluxo as lê antes de cada spec, implementação e
gate. Sem fluxo, acrescente ao fim do `SKILL.md` uma seção **"Convenções do projeto"**.

## Licença
Texto original de resumo e síntese, licenciado sob [CC BY 4.0](LICENSE). Autoria, forma de atribuição e escopo da licença em [NOTICE.md](NOTICE.md).
Os livros citados pertencem aos seus autores e editoras; este material não reproduz trechos
extensos das obras — as descrições foram escritas com palavras próprias, com citações curtas
e atribuídas.
