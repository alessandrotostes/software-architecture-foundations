# Política de segurança · Security policy

## Como reportar uma vulnerabilidade

Não abra issue pública. Use o **reporte privado de vulnerabilidades** do GitHub:
aba **Security** → **Report a vulnerability** neste repositório.

Inclua, se puder:

- o arquivo e a versão afetados (o `version` de `.claude-plugin/plugin.json`);
- os passos para reproduzir e o impacto esperado;
- uma sugestão de correção, se tiver.

Você recebe uma resposta em até 7 dias. Depois de corrigido, o problema entra no `CHANGELOG.md` com crédito a quem reportou, se a pessoa quiser.

## O que está no escopo

- `kit/ws.mjs`: estado local, servidor do painel e hooks;
- `kit/dashboard.template.html`: o painel;
- `hooks/hooks.json` e as skills do fluxo (`skills/spec`, `implement`, `gate`, `dispatch`, `sync`, `painel`), inclusive instruções que levem um agente a vazar dados ou executar algo indevido.

## Versões com correção

Só a versão mais recente do `main` recebe correções.

---

**English.** Please do not open a public issue. Report vulnerabilities privately through
GitHub: **Security** tab → **Report a vulnerability**. Include the affected file and version,
reproduction steps and impact. You will get a reply within 7 days. Only the latest `main`
receives fixes.
