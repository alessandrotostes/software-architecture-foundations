// Security tests for kit/ws.mjs and the dashboard (audit findings SEC-01 to SEC-06).
// Run: node --test
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = path.join(ROOT, 'kit', 'ws.mjs');
const BASE_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !['WS_TASK', 'WS_AGENT', 'WORK_STATE_DIR', 'WS_ALLOW_PUSH'].includes(k)),
);

function ws(args, { cwd, input, env = {} }) {
  return spawnSync(process.execPath, [WS, ...args], {
    cwd,
    input: input === undefined ? undefined : JSON.stringify(input),
    env: { ...BASE_ENV, ...env },
    encoding: 'utf8',
  });
}
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function makeRepo(dir, branch) {
  fs.mkdirSync(dir, { recursive: true });
  git(['init', '-q', '-b', 'main'], dir);
  git(['config', 'user.email', 'teste@example.com'], dir);
  git(['config', 'user.name', 'Teste'], dir);
  git(['commit', '-q', '--allow-empty', '-m', 'inicial'], dir);
  if (branch) git(['checkout', '-q', '-b', branch], dir);
}
function write(file, content = '') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
const pre = (cwd, command) => ({ cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });

let tmp;
beforeEach(() => { tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-sec-'))); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

// ---------- SEC-01: dashboard ----------

describe('SEC-01 painel', () => {
  test('deve manter um único bloco de script quando o título tem padrões $ do replace', () => {
    const repo = path.join(tmp, 'r');
    makeRepo(repo);
    assert.equal(ws(['init'], { cwd: repo }).status, 0);
    write(path.join(repo, '.work-state', 'tasks', '1234.md'), "---\nid: 1234\ntitulo: \"x$'$`alert(document.domain)//$&\"\n---\n");
    assert.equal(ws(['render'], { cwd: repo }).status, 0);
    const html = fs.readFileSync(path.join(repo, '.work-state', 'dashboard.html'), 'utf8');
    assert.equal(html.match(/<script\b/g).length, 1);
    const ini = html.indexOf('const INITIAL = ') + 'const INITIAL = '.length;
    const fim = ini + html.slice(ini).search(/;\r?\n/);
    const dados = JSON.parse(html.slice(ini, fim));
    assert.equal(dados.tasks[0].titulo, "x$'$`alert(document.domain)//$&");
  });

  test('o template deve ter CSP e só aceitar links http e https', () => {
    const tpl = fs.readFileSync(path.join(ROOT, 'kit', 'dashboard.template.html'), 'utf8');
    assert.match(tpl, /http-equiv="Content-Security-Policy"[^>]*default-src 'none'/);
    const src = tpl.match(/function safeUrl[\s\S]*?\r?\n}\r?\n/);
    assert.ok(src, 'sem safeUrl');
    const safeUrl = new Function(`${src[0]}; return safeUrl;`)();
    assert.equal(safeUrl('javascript:alert(1)'), '');
    assert.equal(safeUrl('data:text/html,<script>x</script>'), '');
    assert.equal(safeUrl('https://dev.azure.com/o/p/_workitems/edit/1'), 'https://dev.azure.com/o/p/_workitems/edit/1');
    assert.doesNotMatch(tpl, /href="\$\{esc\((?!safeUrl)/, 'href sem safeUrl');
  });
});

// ---------- SEC-02: server ----------

function request(port, { path: p = '/', host, method = 'GET' } = {}) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: host ? { Host: host } : {} }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on('error', (e) => resolve({ status: 0, body: e.code }));
    req.end();
  });
}

describe('SEC-02 servidor do painel', () => {
  let srv;
  let port;
  let repo;

  beforeEach(async () => {
    repo = path.join(tmp, 'r');
    makeRepo(repo);
    assert.equal(ws(['init'], { cwd: repo }).status, 0);
    write(path.join(repo, '.work-state', 'tasks', '1234.md'), '---\nid: 1234\ntitulo: SEGREDO-DA-SPEC\n---\n');
    write(path.join(repo, '.work-state', 'agent-1234.log'), 'SEGREDO-DO-LOG');
    write(path.join(repo, '.work-state-x', 's.txt'), 'SEGREDO-IRMAO');
    ws(['render'], { cwd: repo });
    port = 40000 + Math.floor(Math.random() * 20000);
    srv = spawn(process.execPath, [WS, 'serve', String(port)], { cwd: repo, env: BASE_ENV });
    await new Promise((ok) => srv.stdout.once('data', ok));
  });
  // Wait for the exit: on Windows the folder stays locked while the server is still running.
  afterEach(async () => {
    const saiu = new Promise((ok) => srv.once('exit', ok));
    srv.kill();
    await saiu;
  });

  test('deve servir o painel e o index.json para 127.0.0.1 e localhost', async () => {
    assert.equal((await request(port)).status, 200);
    assert.equal((await request(port, { path: '/index.json', host: `localhost:${port}` })).status, 200);
    assert.equal((await request(port, { path: '/dashboard.html' })).headers['x-content-type-options'], 'nosniff');
  });

  test('deve recusar Host de outro domínio (DNS rebinding)', async () => {
    const r = await request(port, { path: '/index.json', host: `evil.example:${port}` });
    assert.equal(r.status, 403);
  });

  test('não deve servir specs, logs nem pastas irmãs', async () => {
    for (const p of ['/tasks/1234.md', '/agent-1234.log', '/config.json', '/events.log', '/../.work-state-x/s.txt', '/%2e%2e/.work-state-x/s.txt']) {
      const r = await request(port, { path: p });
      assert.equal(r.status, 404, p);
      assert.doesNotMatch(r.body, /SEGREDO/, p);
    }
  });

  test('deve recusar métodos que não sejam GET ou HEAD', async () => {
    assert.equal((await request(port, { method: 'POST' })).status, 405);
  });

  test('não deve cair com URL malformada', async () => {
    await request(port, { path: '/%E0%A4%A' });
    assert.equal((await request(port)).status, 200);
  });
});

// ---------- SEC-04: worktrees ----------

describe('SEC-04 worktrees', () => {
  let repo;
  beforeEach(() => {
    repo = path.join(tmp, 'r');
    makeRepo(repo);
    assert.equal(ws(['init'], { cwd: repo }).status, 0);
  });

  test('deve recusar id com caminho', () => {
    // the fake task sits where tasks/../../.. would find it; the worktree would land outside the test folder
    write(path.join(tmp, 'fora', 'evil.md'), '---\nid: x\nbranch: feat/55-y\n---\n');
    for (const sub of ['add', 'remove']) {
      for (const id of ['../../../fora/evil', '..', 'a/b', 'a\\b', '-x']) {
        const r = ws(['worktree', sub, id], { cwd: repo });
        assert.notEqual(r.status, 0, `${sub} ${id}`);
        assert.match(r.stderr, /id inválido/, `${sub} ${id}`);
      }
    }
    assert.equal(git(['worktree', 'list', '--porcelain'], repo).split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
  });

  test('deve recusar branch que o git leria como opção ou ref inválida', () => {
    for (const b of ['--help', '-x', 'feat/a..b', 'feat/a b']) {
      write(path.join(repo, '.work-state', 'tasks', '2222.md'), `---\nid: 2222\nbranch: "${b}"\n---\n`);
      const r = ws(['worktree', 'add', '2222'], { cwd: repo });
      assert.notEqual(r.status, 0, b);
      assert.match(r.stderr, /branch inválida/, b);
    }
    assert.equal(fs.existsSync(path.join(repo, '.worktrees', '2222')), false);
  });

  test('não deve copiar arquivo local que é link simbólico', { skip: process.platform === 'win32' }, () => {
    write(path.join(tmp, 'segredo.txt'), 'SEGREDO');
    fs.symlinkSync(path.join(tmp, 'segredo.txt'), path.join(repo, '.env'));
    const cfgFile = path.join(repo, '.work-state', 'config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    cfg.arquivos_locais = ['.env'];
    fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    write(path.join(repo, '.work-state', 'tasks', '4444.md'), '---\nid: 4444\nbranch: feat/4444-x\n---\n');
    const r = ws(['worktree', 'add', '4444'], { cwd: repo });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).worktrees[0].copiados, []);
  });

  test('não deve copiar arquivos_locais fora do repositório', () => {
    const fora = path.join(tmp, 'segredo.txt');
    write(fora, 'SEGREDO');
    const cfgFile = path.join(repo, '.work-state', 'config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    cfg.arquivos_locais = [fora, '../segredo.txt'];
    fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    write(path.join(repo, '.work-state', 'tasks', '3333.md'), '---\nid: 3333\nbranch: feat/3333-x\n---\n');
    const r = ws(['worktree', 'add', '3333'], { cwd: repo });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).worktrees[0].copiados, []);
  });
});

// ---------- SEC-05: push guard ----------

describe('SEC-05 trava de push', () => {
  let proj;
  const guard = (command, env = {}) => ws(['guard'], { cwd: proj, input: pre(proj, command), env }).status;

  beforeEach(() => {
    proj = path.join(tmp, 'p');
    makeRepo(path.join(proj, 'fe'));
    makeRepo(path.join(proj, 'be'), 'feat/5555-x');
    assert.equal(ws(['init'], { cwd: proj }).status, 0);
    write(path.join(proj, '.work-state', 'tasks', '5555.md'), '---\nid: 5555\nbranch: feat/5555-x\nrepos: [be]\ngate: parcial\n---\n');
  });

  test('deve bloquear variações do comando git push', () => {
    for (const c of ['cd be && git --no-pager push', 'cd be && "git" push', 'cd be && git.exe push', 'cd be && /usr/bin/git push',
      'cd be && git --git-dir=.git push', 'cd be && git -c "a=b c" push origin HEAD', 'git -C be push', '& "C:\\Program Files\\Git\\bin\\git.exe" -C be push']) {
      assert.equal(guard(c), 2, c);
    }
  });

  test('deve olhar o repositório de cada trecho de um comando encadeado', () => {
    assert.equal(guard('cd fe && git status && cd ../be && git push'), 2);
    assert.equal(guard('git -C fe status && git -C be push'), 2);
    assert.equal(guard('cd fe; git status; cd ../be; git push'), 2);
    assert.equal(guard('cd be && npm test || cd ../fe && git push'), 0, 'o push é do fe, que não tem task');
  });

  test('deve bloquear (fail-closed) quando não consegue ler a task de um push', () => {
    fs.rmSync(path.join(proj, '.work-state', 'tasks', '5555.md'));
    fs.mkdirSync(path.join(proj, '.work-state', 'tasks', '5555.md'));
    assert.equal(guard('cd be && git push'), 2);
  });

  test('não deve deixar um agente headless aprovar a própria spec', () => {
    const file = path.join(proj, '.work-state', 'tasks', '5555.md');
    const edit = { cwd: proj, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file, old_string: 'gate: parcial', new_string: 'gate: parcial\nspec_aprovada: true' } };
    assert.equal(ws(['guard'], { cwd: proj, input: edit, env: { WS_AGENT: 'wt-5555' } }).status, 2);
    assert.equal(ws(['guard'], { cwd: proj, input: edit }).status, 0, 'sessão interativa continua podendo');
    const writeAll = { ...edit, tool_name: 'Write', tool_input: { file_path: file, content: '---\nid: 5555\nspec_aprovada: true\n---\n' } };
    assert.equal(ws(['guard'], { cwd: proj, input: writeAll, env: { WS_AGENT: 'wt-5555' } }).status, 2);
  });

  test('não deve deixar aprovar a spec por um caminho com link', () => {
    const link = path.join(tmp, 'atalho');
    fs.symlinkSync(proj, link, 'junction');
    const file = path.join(link, '.work-state', 'tasks', '5555.md');
    const edit = { cwd: proj, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file, old_string: 'gate: parcial', new_string: 'spec_aprovada: true' } };
    assert.equal(ws(['guard'], { cwd: proj, input: edit, env: { WS_AGENT: 'wt-5555' } }).status, 2);
  });

  test('hooks.json deve mandar edições de arquivo para o guard', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
    const e = cfg.hooks.PreToolUse.find((x) => new RegExp(`^(?:${x.matcher})$`).test('Edit'));
    assert.ok(e && new RegExp(`^(?:${e.matcher})$`).test('Write') && e.hooks.some((h) => /ws\.mjs" guard$/.test(h.command)));
  });
});

// ---------- SEC-06: permissions ----------

test('SEC-06 .work-state deve ser criado só para o dono (Unix)', { skip: process.platform === 'win32' }, () => {
  const repo = path.join(tmp, 'r');
  makeRepo(repo);
  assert.equal(ws(['init'], { cwd: repo }).status, 0);
  assert.equal(fs.statSync(path.join(repo, '.work-state')).mode & 0o077, 0);
  assert.equal(fs.statSync(path.join(repo, '.work-state', 'config.json')).mode & 0o077, 0);
});
