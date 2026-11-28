#!/usr/bin/env node
// ws.mjs — utility for the skills ecosystem (state in .work-state/, per repository or per project).
// No dependencies. Usage: node <plugin>/kit/ws.mjs <command> [args]
//
// Commands:
//   init                     creates .work-state/ in the current repository (excluded from git) or in the project folder
//   dir                      prints the absolute path of .work-state/ (resolves projects and worktrees)
//   event k=v [k=v ...]      appends a line to events.log and regenerates the dashboard
//   render                   regenerates index.json and dashboard.html from tasks/*.md
//   serve [port]             local server (127.0.0.1) for the live dashboard
//   context-status           lists the context sources and tells whether context-summary.md is stale
//   hook                     hook entry point (Stop, SubagentStop, PostToolUse, PostToolUseFailure): reads JSON from stdin
//   guard                    PreToolUse hook: blocks git push when the task gate has not passed, and spec self-approval
//   worktree add|remove <id> task worktrees in .worktrees/<id>/ (inside the folder, for dispatch)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const KIT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIRNAME = '.work-state';
const WT_DIR = '.worktrees'; // dispatch worktrees: inside the folder, so a sandbox that only exposes the folder can see them

// ---------- git / paths ----------

function git(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

// One spelling per folder: resolves symlinks (macOS /var -> /private/var) and Windows 8.3 short names,
// so that paths from git, from the session and from tool calls compare equal. A file that does not
// exist yet is resolved through its nearest existing parent.
function canonical(p) {
  const abs = path.resolve(p);
  try { return fs.realpathSync.native(abs); } catch {}
  const parent = path.dirname(abs);
  return parent === abs ? abs : path.join(canonical(parent), path.basename(abs));
}

// Is `file` a task file of this state folder? Case-insensitive, for Windows and macOS.
function isTaskFile(stateDir, file) {
  const tasksDir = canonical(path.join(stateDir, 'tasks')) + path.sep;
  return file.endsWith('.md') && canonical(file).toLowerCase().startsWith(tasksDir.toLowerCase());
}

// Root of the main repository, even when called from inside a worktree.
function mainRepoRoot(cwd) {
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
  if (!common) return '';
  return path.basename(common) === '.git' ? path.dirname(common) : common;
}

// Two state modes:
//   repository: <main repository root>/.work-state/
//   project:    <project folder>/.work-state/, when the folder is not a git repository but contains
//               repositories (e.g. backend/, frontend/ and a context repository)
// The state is found by walking up from the cwd, the way git finds .git; a worktree outside the project
// folder walks up from its main repository.

function findUp(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, DIRNAME, 'config.json'))) return path.join(dir, DIRNAME);
    const parent = path.dirname(dir);
    if (parent === dir) return '';
    dir = parent;
  }
}

// Only an existing .work-state (hooks, event, render): cheap, never scans folders.
function findStateDir(cwd = process.cwd()) {
  if (process.env.WORK_STATE_DIR) {
    const d = path.resolve(process.env.WORK_STATE_DIR);
    return fs.existsSync(d) ? d : '';
  }
  const found = findUp(cwd);
  if (found) return found;
  const root = mainRepoRoot(cwd);
  return root ? findUp(root) : '';
}

// Where the state is or would be (dir, before init).
function resolveStateDir(cwd = process.cwd()) {
  if (process.env.WORK_STATE_DIR) return path.resolve(process.env.WORK_STATE_DIR);
  const found = findStateDir(cwd);
  if (found) return found;
  const root = mainRepoRoot(cwd);
  if (root) return path.join(root, DIRNAME);
  return findRepos(cwd).length ? path.join(path.resolve(cwd), DIRNAME) : '';
}

function readConfig(stateDir) {
  try { return JSON.parse(fs.readFileSync(path.join(stateDir, 'config.json'), 'utf8')); } catch { return {}; }
}

const REPO_SKIP = new Set(['node_modules', '.git', DIRNAME, '.worktrees', 'dist', 'build', 'vendor', 'coverage']);

function isRepoDir(dir) {
  const g = path.join(dir, '.git');
  let st;
  try { st = fs.statSync(g); } catch { return false; }
  if (st.isDirectory()) return true;
  // .git as a file: submodules count; worktrees (gitdir: .../worktrees/<name>) do not
  try { return !/[\\/]worktrees[\\/]/.test(fs.readFileSync(g, 'utf8')); } catch { return false; }
}

// Repositories inside the project folder, up to 3 levels deep (including nested repositories).
function findRepos(root, depth = 3, out = []) {
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (!e.isDirectory() || REPO_SKIP.has(e.name) || e.name.endsWith('-wt')) continue;
    const p = path.join(root, e.name);
    if (isRepoDir(p)) out.push(p);
    if (depth > 1) findRepos(p, depth - 1, out);
  }
  return out;
}

function defaultBranch(repo) {
  const head = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], repo);
  if (head) return head.replace(/^origin\//, '');
  for (const b of ['main', 'master', 'develop']) {
    if (git(['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], repo) || git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${b}`], repo)) return b;
  }
  return '';
}

// https://user:token@host/x.git -> https://host/x.git (credentials never reach config.json)
function sanitizeRemote(url) {
  return (url || '').replace(/^([a-z][\w+.-]*:\/\/)[^@\/]+@/i, '$1');
}

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// Segments of a compound command: splits on &&, ||, ;, |, & and newlines outside quotes.
function splitSegments(cmd) {
  const out = [];
  let cur = '';
  let q = '';
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { if (c === q) q = ''; cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === ';' || c === '\n' || c === '&' || c === '|') {
      if ((c === '&' || c === '|') && cmd[i + 1] === c) i++;
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

const unquote = (s) => s.replace(/^(["'])(.*)\1$/, '$2').replace(/^~(?=$|[\\/])/, os.homedir());
const CD_SEG = /^(?:cd|pushd|Set-Location)\s+("[^"]+"|'[^']+'|\S+)$/i;

// Folder each segment runs in: `cd fe && git status && cd ../be && git push` -> the push runs in be.
function segmentDirs(cmd, cwd) {
  const gitC = (s, base) => {
    const gc = s.match(/\bgit(?:\.exe)?["']?\s+(?:\S+\s+)*?-C\s*("[^"]+"|'[^']+'|[^\s;&|]+)/i);
    return gc ? path.resolve(base, unquote(gc[1])) : base;
  };
  let dir = cwd;
  const out = [];
  for (const seg of splitSegments(cmd)) {
    const m = seg.match(CD_SEG);
    if (m) {
      const next = path.resolve(dir, unquote(m[1]));
      // if the folder does not exist from here, Claude Code has probably already applied the cd to the cwd
      if (isDir(next)) dir = next;
      out.push({ seg, dir });
      continue;
    }
    const alvo = gitC(seg, dir);
    out.push({ seg, dir: isDir(alvo) ? alvo : isDir(gitC(seg, cwd)) ? gitC(seg, cwd) : dir });
  }
  return out;
}

// Folder of the first segment matching `re` (the command behind the event); otherwise, of the last segment.
function commandCwd(cmd, cwd, re) {
  const dirs = segmentDirs(cmd, cwd);
  const hit = re && dirs.find((d) => re.test(d.seg));
  if (hit) return hit.dir;
  return dirs.length ? dirs[dirs.length - 1].dir : cwd;
}

// Project mode: path of the repository (relative to the project folder) where the command ran.
function repoOf(stateDir, cwd) {
  if (readConfig(stateDir).modo !== 'projeto') return '';
  const root = mainRepoRoot(cwd);
  if (!root) return '';
  const rel = path.relative(canonical(path.dirname(stateDir)), canonical(root));
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.replace(/\\/g, '/') : '';
}

function currentBranch(cwd) {
  return git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
}

// feat/1234-filtro-periodo -> 1234
function taskFromBranch(branch) {
  const m = (branch || '').match(/(?:^|[\/_-])(\d{2,})(?:[\/_-]|$)/);
  return m ? m[1] : '';
}

// .../.worktrees/<id>/... -> <id>
function taskFromWorktreePath(p) {
  const m = path.resolve(p).match(/[\\/]\.worktrees[\\/]([^\\/]+)/);
  return m ? m[1] : '';
}

function inferTask(cwd, stateDir = findStateDir(cwd)) {
  if (process.env.WS_TASK) return process.env.WS_TASK;
  if (mainRepoRoot(cwd)) return taskFromBranch(currentBranch(cwd));
  const wt = taskFromWorktreePath(cwd);
  if (wt && stateDir && fs.existsSync(path.join(stateDir, 'tasks', `${wt}.md`))) return wt;
  // Project root, outside any repository: use the task only if exactly one branch has a task file.
  const cfg = stateDir ? readConfig(stateDir) : {};
  if (cfg.modo !== 'projeto') return '';
  const ids = new Set();
  for (const r of cfg.repos || []) {
    const id = taskFromBranch(currentBranch(path.join(path.dirname(stateDir), r.caminho)));
    if (id && fs.existsSync(path.join(stateDir, 'tasks', `${id}.md`))) ids.add(id);
  }
  return ids.size === 1 ? [...ids][0] : '';
}

function inferAgent(cwd) {
  if (process.env.WS_AGENT) return process.env.WS_AGENT;
  const top = git(['rev-parse', '--show-toplevel'], cwd);
  const wt = taskFromWorktreePath(top || cwd);
  if (wt) return `wt-${wt}`;
  if (!top) return 'principal'; // project root
  return path.resolve(top) === path.resolve(mainRepoRoot(cwd)) ? 'principal' : path.basename(top);
}

function localIso(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

function writeAtomic(file, content) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content);
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.writeFileSync(file, content);
    try { fs.unlinkSync(tmp); } catch {}
  }
}

// ---------- frontmatter ----------

function parseScalar(raw) {
  let v = raw.trim();
  if (/^["']/.test(v)) {
    const q = v[0];
    const end = v.indexOf(q, 1);
    return end > 0 ? v.slice(1, end) : v.slice(1);
  }
  v = v.replace(/\s+#.*$/, '').trim();
  if (v.startsWith('[') && v.endsWith(']')) {
    return v.slice(1, -1).split(',').map((s) => parseScalar(s)).filter((s) => s !== '');
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null' || v === '~') return null;
  return v;
}

export function parseFrontmatter(text) {
  const m = text.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/);
  if (!m) return { data: {}, body: text };
  const data = {};
  let listKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = line.match(/^\s+-\s+(.*)$/) || line.match(/^-\s+(.*)$/);
    if (item && listKey) {
      data[listKey].push(parseScalar(item[1]));
      continue;
    }
    const kv = line.match(/^([\w.-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, rest] = kv;
    if (rest.replace(/\s+#.*$/, '').trim() === '') {
      data[key] = [];
      listKey = key;
    } else {
      data[key] = parseScalar(rest);
      listKey = null;
    }
  }
  return { data, body: m[2] };
}

function section(body, title) {
  const re = new RegExp(`^##\\s+${title}\\s*$`, 'im');
  const m = body.match(re);
  if (!m) return null;
  const rest = body.slice(m.index + m[0].length);
  const next = rest.search(/^##\s+/m);
  return next >= 0 ? rest.slice(0, next) : rest;
}

function firstField(block, label) {
  if (!block) return '';
  const m = block.match(new RegExp(`^\\s*-\\s*${label}\\s*:?\\s*(.+)$`, 'im'));
  return m ? m[1].trim() : '';
}

// ---------- events ----------

function parseEventLine(line) {
  const ts = line.split(/\s+/, 1)[0];
  const ev = { ts, raw: line };
  const re = /(\w[\w-]*)=("([^"]*)"|\S+)/g;
  let m;
  while ((m = re.exec(line))) ev[m[1]] = m[3] !== undefined ? m[3] : m[2];
  return ev;
}

function readEvents(stateDir) {
  const file = path.join(stateDir, 'events.log');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(parseEventLine);
}

function appendEvent(stateDir, fields, cwd) {
  const f = { ...fields };
  if (!f.task) f.task = inferTask(cwd, stateDir) || '-';
  if (!f.agente) f.agente = inferAgent(cwd);
  const order = ['task', 'agente', 'evento'];
  const keys = [...order.filter((k) => k in f), ...Object.keys(f).filter((k) => !order.includes(k))];
  const parts = keys.map((k) => {
    const v = String(f[k]).replace(/[\r\n"]+/g, ' ').trim();
    return /\s/.test(v) || v === '' ? `${k}="${v}"` : `${k}=${v}`;
  });
  fs.appendFileSync(path.join(stateDir, 'events.log'), `${localIso()} ${parts.join(' ')}\n`);
}

// ---------- render ----------

const ESPERA_POR_MIM = new Set(['revisao-humana', 'teste-navegador', 'teste-manual']);

function classify(t) {
  const pend = Array.isArray(t.pendencias) ? t.pendencias : [];
  if (t.fase === 'aguardando-decisao') return { ordem: 0, grupo: 'decisao' };
  if (
    (t.fase === 'spec' && t.spec_aprovada !== true) ||
    t.fase === 'revisao' ||
    t.fase === 'teste-manual' ||
    pend.some((p) => ESPERA_POR_MIM.has(p))
  ) return { ordem: 1, grupo: 'espera' };
  if (t.fase === 'bloqueada' || pend.some((p) => /^aguarda-filha-|conflito|ci-falhando/.test(p))) return { ordem: 2, grupo: 'bloqueada' };
  if (t.fase === 'pronta-merge') return { ordem: 4, grupo: 'pronta' };
  if (t.fase === 'nova' || !t.fase) return { ordem: 5, grupo: 'nova' };
  return { ordem: 3, grupo: 'andamento' };
}

function loadTasks(stateDir, events) {
  const dir = path.join(stateDir, 'tasks');
  if (!fs.existsSync(dir)) return [];
  const lastEventByTask = {};
  for (const e of events) if (e.task) lastEventByTask[e.task] = e;
  const tasks = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    const file = path.join(dir, name);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const { data, body } = parseFrontmatter(text);
    const id = String(data.id ?? name.replace(/\.md$/, ''));
    const crit = section(body, 'Crit[ée]rios de aceite') || '';
    const checks = [...crit.matchAll(/^\s*-\s*\[([ xX])\]\s*(.*)$/gm)];
    const decisao = section(body, 'Decis[ãa]o necess[áa]ria');
    const novo = section(body, 'Trabalho novo descoberto');
    const mtime = fs.statSync(file).mtime;
    const last = lastEventByTask[id];
    const candidates = [data.atualizado_em, mtime.toISOString(), last && last.ts]
      .filter(Boolean)
      .map((s) => new Date(s))
      .filter((d) => !isNaN(d));
    const atividade = candidates.length ? new Date(Math.max(...candidates)) : mtime;
    const lista = (v) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
    const t = {
      ...data,
      id,
      // project mode: a task may touch several repositories (repos) and have one PR in each (prs)
      repo: data.repo || lista(data.repos).join(', '),
      pr: data.pr || lista(data.prs).join(', '),
      pendencias: Array.isArray(data.pendencias) ? data.pendencias : data.pendencias ? [data.pendencias] : [],
      filhas: Array.isArray(data.filhas) ? data.filhas.map(String) : data.filhas ? [String(data.filhas)] : [],
      mae: data.mae != null && data.mae !== '' ? String(data.mae) : '',
      ca_ok: checks.filter((c) => c[1] !== ' ').length,
      ca_total: checks.length,
      decisao: decisao ? firstField(decisao, 'O que [ée]') || 'ver arquivo da task' : '',
      trabalho_novo: novo ? firstField(novo, 'O que [ée]') || 'ver arquivo da task' : '',
      ultima_atividade: localIso(atividade),
      ultimo_evento: last ? `${last.evento || ''}${last.resultado ? ' (' + last.resultado + ')' : ''}` : '',
      arquivo: path.relative(stateDir, file).replace(/\\/g, '/'),
    };
    Object.assign(t, classify(t));
    tasks.push(t);
  }
  // children's progress on the parent task
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  for (const t of tasks) {
    const kids = tasks.filter((k) => k.mae === t.id || t.filhas.includes(k.id));
    t.filhas = [...new Set([...t.filhas, ...kids.map((k) => k.id)])];
    t.filhas_prontas = t.filhas.filter((k) => byId[k] && byId[k].fase === 'pronta-merge').length;
  }
  return tasks;
}

function render(stateDir) {
  if (!fs.existsSync(stateDir)) throw new Error(`não existe: ${stateDir} (rode: ws.mjs init)`);
  const events = readEvents(stateDir);
  const tasks = loadTasks(stateDir, events);
  const syncs = events.filter((e) => e.evento === 'sync');
  const config = readConfig(stateDir);
  const roots = tasks.filter((t) => !t.mae || !tasks.some((m) => m.id === t.mae));
  const resumo = {
    decisao: tasks.filter((t) => t.grupo === 'decisao').length,
    espera: tasks.filter((t) => t.grupo === 'espera').length,
    bloqueada: tasks.filter((t) => t.grupo === 'bloqueada').length,
    andamento: tasks.filter((t) => t.grupo === 'andamento').length,
    pronta: tasks.filter((t) => t.grupo === 'pronta').length,
    total: tasks.length,
    raizes: roots.length,
  };
  const index = {
    gerado_em: localIso(),
    repo: config.projeto || config.repo || path.basename(path.dirname(stateDir)),
    ado_url: config.ado_url || '',
    ultima_sync: syncs.length ? syncs[syncs.length - 1].ts : null,
    resumo,
    tasks,
    eventos: events.slice(-40).reverse().map((e) => e.raw),
  };
  const json = JSON.stringify(index, null, 2);
  writeAtomic(path.join(stateDir, 'index.json'), json);
  const tpl = fs.readFileSync(path.join(KIT_DIR, 'dashboard.template.html'), 'utf8');
  const safe = JSON.stringify(index).replace(/</g, '\\u003c');
  // a function, not a string: in a replacement string, $' $` $& would expand into pieces of the template
  // (including </script>), letting a task title open a new script block
  writeAtomic(path.join(stateDir, 'dashboard.html'), tpl.replace('/*__INITIAL_DATA__*/null', () => safe));
  return index;
}

// ---------- init ----------

// Owner-only (0700/0600): the state holds task specs, agent logs and, in worktrees, copies of .env.
// No effect on Windows, where access comes from the user profile ACLs.
function createStateDir(stateDir) {
  fs.mkdirSync(path.join(stateDir, 'tasks'), { recursive: true, mode: 0o700 });
  try { fs.chmodSync(stateDir, 0o700); } catch {}
  const ev = path.join(stateDir, 'events.log');
  if (!fs.existsSync(ev)) fs.writeFileSync(ev, '', { mode: 0o600 });
}

// push_automatico: false -> headless agents stop at the gate and the person pushes after reviewing.
const ADO_DEFAULTS = { ado_url: '', ado_projeto: '', ado_area: '', max_agentes: 2, push_automatico: false };

function init(cwd) {
  const existing = findStateDir(cwd);
  if (existing && readConfig(existing).modo === 'projeto') return initProject(path.dirname(existing));
  const root = mainRepoRoot(cwd);
  if (root) return initRepo(root);
  if (!findRepos(cwd).length) throw new Error('não é um repositório git nem uma pasta de projeto com repositórios git dentro');
  return initProject(path.resolve(cwd));
}

// Project mode: the folder is not versioned, so there is nothing to exclude from git.
function initProject(root) {
  const stateDir = path.join(root, DIRNAME);
  createStateDir(stateDir);
  const file = path.join(stateDir, 'config.json');
  const cfg = fs.existsSync(file) ? readConfig(stateDir) : { modo: 'projeto', projeto: path.basename(root), repos: [], ...ADO_DEFAULTS };
  cfg.repos = Array.isArray(cfg.repos) ? cfg.repos : [];
  const known = new Set(cfg.repos.map((r) => r.caminho));
  for (const dir of findRepos(root)) {
    const caminho = path.relative(root, dir).replace(/\\/g, '/');
    if (known.has(caminho)) continue;
    const repo = { caminho, remote: sanitizeRemote(git(['remote', 'get-url', 'origin'], dir)), base: defaultBranch(dir) };
    // context-only repository (ADRs, conventions): read for rules, no tasks or PRs
    if (/^\.?context/i.test(path.basename(dir))) repo.contexto = true;
    const locais = localFiles(dir);
    if (locais.length) repo.arquivos_locais = locais;
    cfg.repos.push(repo);
  }
  cfg.repos.sort((a, b) => a.caminho.localeCompare(b.caminho));
  writeAtomic(file, JSON.stringify(cfg, null, 2) + '\n');
  try { fs.chmodSync(file, 0o600); } catch {}
  render(stateDir);
  return stateDir;
}

function initRepo(root) {
  const stateDir = path.join(root, DIRNAME);
  createStateDir(stateDir);
  const cfg = path.join(stateDir, 'config.json');
  if (!fs.existsSync(cfg)) {
    const remote = sanitizeRemote(git(['remote', 'get-url', 'origin'], root));
    const locais = localFiles(root);
    fs.writeFileSync(cfg, JSON.stringify({ repo: path.basename(root), remote, ...(locais.length ? { arquivos_locais: locais } : {}), ...ADO_DEFAULTS }, null, 2) + '\n', { mode: 0o600 });
  }
  excludeLocally(root, DIRNAME);
  render(stateDir);
  return stateDir;
}

// Appends a line to the repository's info/exclude (never to the team's .gitignore). The file lives
// in the common git dir, so it applies to the main checkout and to every worktree.
function appendExclude(repoDir, line) {
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], repoDir) || path.join(repoDir, '.git');
  const exclude = path.join(common, 'info', 'exclude');
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  if (!cur.split(/\r?\n/).some((l) => l.trim() === line)) {
    fs.appendFileSync(exclude, `${cur && !cur.endsWith('\n') ? '\n' : ''}${line}\n`);
  }
}

function excludeLocally(root, name) {
  const exclude = path.join(root, '.git', 'info', 'exclude');
  const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  if (!cur.split(/\r?\n/).some((l) => l.trim() === name)) appendExclude(root, `${name}/`);
}

// .env* files at the repository root that git ignores: a new worktree lacks them, so dispatch copies them.
function localFiles(repo) {
  let names;
  try { names = fs.readdirSync(repo); } catch { return []; }
  const cand = names.filter((n) => /^\.env(\..+)?$/.test(n) && !/example|sample|template/i.test(n));
  if (!cand.length) return [];
  return git(['check-ignore', ...cand], repo).split(/\r?\n/).filter(Boolean).sort();
}

// ---------- worktrees (dispatch) ----------
//
// One worktree per task repository, at <folder>/.worktrees/<id>/<path> (project mode) or
// <repo>/.worktrees/<id> (repository mode). They live inside the session folder on purpose: in a
// sandbox that only exposes that folder, a worktree outside it would not exist.

function gitOrThrow(args, cwd, what) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    throw new Error(`${what}: ${String(e.stderr || e.message).trim()}`);
  }
}

// The id becomes a file and folder name: no slashes, no `..`, no leading `-`.
function assertSafeId(id) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(String(id)) || String(id).includes('..')) {
    throw new Error(`id inválido: ${JSON.stringify(id)} (use só letras, números, _ . e -)`);
  }
}

// Branch and base go on the git command line: a value starting with `-` would become an option.
function assertSafeRef(ref, repo, what) {
  const r = String(ref);
  if (!r || r.startsWith('-') || !git(['check-ref-format', '--branch', r], repo)) {
    throw new Error(`${what} inválida: ${JSON.stringify(r)} (não é um nome de branch aceito pelo git)`);
  }
}

function readTask(stateDir, id) {
  assertSafeId(id);
  const file = path.join(stateDir, 'tasks', `${id}.md`);
  if (!fs.existsSync(file)) throw new Error(`a task ${id} não existe em ${path.dirname(file)}`);
  return parseFrontmatter(fs.readFileSync(file, 'utf8')).data;
}

function taskRepos(stateDir, id, data) {
  const root = path.dirname(stateDir);
  const cfg = readConfig(stateDir);
  if (cfg.modo !== 'projeto') {
    return [{ caminho: '.', repo: root, wt: path.join(root, WT_DIR, id), base: cfg.base, arquivos_locais: cfg.arquivos_locais || [] }];
  }
  const lista = (Array.isArray(data.repos) ? data.repos : data.repos ? [data.repos] : []).map(String);
  if (!lista.length) throw new Error(`a task ${id} não tem repos: a spec define quais repositórios ela toca`);
  return lista.map((c) => {
    const r = (cfg.repos || []).find((x) => x.caminho === c);
    if (!r) throw new Error(`o repositório ${c} da task ${id} não está em config.repos (rode ws.mjs init)`);
    return { caminho: c, repo: path.join(root, c), wt: path.join(root, WT_DIR, id, c), base: r.base, arquivos_locais: r.arquivos_locais || [] };
  });
}

function copyLocalFiles(r) {
  const copied = [];
  for (const f of r.arquivos_locais) {
    const src = path.resolve(r.repo, f);
    const dst = path.resolve(r.wt, f);
    // only a real file inside the repository: on Windows, another drive makes path.relative return an
    // absolute path (not starting with ..), and a symbolic link would take the copy outside
    const rel = path.relative(r.repo, src);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    let st;
    try { st = fs.lstatSync(src); } catch { continue; }
    if (!st.isFile()) continue;
    if (!fs.existsSync(dst)) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      try { fs.chmodSync(dst, 0o600); } catch {}
      copied.push(f);
    }
    // if the task branch does not ignore the file (usually secrets), a `git add -A` would commit it
    if (!git(['check-ignore', f], r.wt)) appendExclude(r.wt, `/${f.replace(/\\/g, '/')}`);
  }
  return copied;
}

function worktreeAdd(stateDir, id) {
  const data = readTask(stateDir, id);
  const branch = String(data.branch || '');
  if (!branch) throw new Error(`a task ${id} não tem branch`);
  const repos = taskRepos(stateDir, id, data);
  // check everything before creating any worktree, so the task is never left half done
  for (const r of repos) {
    assertSafeRef(branch, r.repo, 'branch');
    if (r.base) assertSafeRef(r.base, r.repo, 'base');
    if (isDir(r.wt)) {
      if (currentBranch(r.wt) !== branch) throw new Error(`${r.wt} existe mas não está na branch ${branch}`);
    } else if (currentBranch(r.repo) === branch) {
      throw new Error(`a branch ${branch} está em uso na cópia principal de ${r.caminho}: troque essa cópia para outra branch (ex.: ${r.base || 'main'}) antes do dispatch`);
    }
  }
  const projeto = readConfig(stateDir).modo === 'projeto';
  if (!projeto) excludeLocally(repos[0].repo, WT_DIR);
  const worktrees = [];
  for (const r of repos) {
    let estado = 'reaproveitado';
    if (!isDir(r.wt)) {
      fs.mkdirSync(path.dirname(r.wt), { recursive: true, mode: 0o700 });
      const exists = git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], r.repo);
      const base = r.base || defaultBranch(r.repo) || 'HEAD';
      const start = git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`], r.repo) ? `origin/${base}` : base;
      const args = exists ? ['worktree', 'add', r.wt, branch] : ['worktree', 'add', '--no-track', '-b', branch, r.wt, start];
      gitOrThrow(args, r.repo, `não consegui criar o worktree de ${r.caminho}`);
      estado = 'criado';
    }
    worktrees.push({ caminho: r.caminho, path: r.wt, estado, copiados: copyLocalFiles(r) });
  }
  const cwd = projeto ? path.join(path.dirname(stateDir), WT_DIR, id) : repos[0].wt;
  return { task: id, branch, cwd, worktrees };
}

function worktreeRemove(stateDir, id) {
  const repos = taskRepos(stateDir, id, readTask(stateDir, id)).filter((r) => isDir(r.wt));
  const dirty = repos.filter((r) => gitOrThrow(['status', '--porcelain'], r.wt, `não consegui ler ${r.wt}`) !== '');
  if (dirty.length) throw new Error(`há alterações não commitadas em: ${dirty.map((r) => r.caminho).join(', ')}. Commite ou descarte antes de remover`);
  // --force only because ignored files (copied .env, node_modules) would block the removal
  for (const r of repos) gitOrThrow(['worktree', 'remove', '--force', r.wt], r.repo, `não consegui remover o worktree de ${r.caminho}`);
  try { fs.rmdirSync(path.join(path.dirname(stateDir), WT_DIR, id)); } catch {}
  return { task: id, removidos: repos.map((r) => r.caminho) };
}

// ---------- context-status ----------

const SKIP = new Set(['node_modules', '.git', DIRNAME, '.worktrees', 'dist', 'build', 'bin', 'obj', '.next', 'coverage', 'vendor']);
const CONTEXT_DIRS = new Set(['context', 'contexto', '.context', 'docs', 'doc', 'adr', 'adrs', 'decisions']);
// agent rules inside hidden folders: .claude/rules, .kiro/steering, .cursor/rules
const RULE_DIRS = new Set(['rules', 'steering']);
// history and plans are not rules: they stay out of the summary
const CONTEXT_NOISE_DIRS = new Set(['plans', 'planos', 'archive', 'arquivo', 'legacy']);
const CONTEXT_NOISE_FILE = /^changelog/i;
const CONFIG_RE = /^(\.eslintrc.*|eslint\.config\..*|tsconfig.*\.json|package\.json|\.editorconfig|\.prettierrc.*|prettier\.config\..*|biome\.json|\.stylelintrc.*|Directory\.Build\.props|\.globalconfig|pyproject\.toml|ruff\.toml)$/i;
const MAX_FONTES = 1000;

function isContextDir(name, parent) {
  const n = name.toLowerCase();
  return CONTEXT_DIRS.has(n) || (RULE_DIRS.has(n) && path.basename(parent).startsWith('.'));
}

function walk(dir, depth, out, inContext) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (out.length >= MAX_FONTES) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP.has(e.name) || e.name.endsWith('-wt')) continue;
      if (inContext) { if (depth > 0 && !CONTEXT_NOISE_DIRS.has(e.name.toLowerCase())) walk(p, depth - 1, out, true); }
      else if (isContextDir(e.name, dir)) walk(p, 4, out, true);
      else if (depth > 0) walk(p, depth - 1, out, false);
    } else if (inContext ? /\.(md|mdx|txt|adoc|ya?ml|json)$/i.test(e.name) && !CONTEXT_NOISE_FILE.test(e.name) : ['CLAUDE.md', 'CONTEXT.md', 'AGENTS.md'].includes(e.name) || CONFIG_RE.test(e.name)) {
      out.push(p);
    }
  }
}

function contextStatus(cwd) {
  const stateDir = resolveStateDir(cwd);
  // project mode: the context is the whole project folder (every repository plus the context one)
  const top = (stateDir && readConfig(stateDir).modo === 'projeto' ? path.dirname(stateDir) : git(['rev-parse', '--show-toplevel'], cwd)) || cwd;
  const files = [];
  walk(top, 2, files, false);
  const summary = stateDir ? path.join(stateDir, 'context-summary.md') : '';
  const summaryTime = summary && fs.existsSync(summary) ? fs.statSync(summary).mtimeMs : 0;
  let newest = 0;
  let newestFile = '';
  for (const f of files) {
    const t = fs.statSync(f).mtimeMs;
    if (t > newest) { newest = t; newestFile = f; }
  }
  return {
    raiz: top,
    resumo: summary,
    resumo_existe: summaryTime > 0,
    desatualizado: summaryTime === 0 || newest > summaryTime,
    fonte_mais_recente: newestFile ? path.relative(top, newestFile).replace(/\\/g, '/') : '',
    fontes: files.map((f) => path.relative(top, f).replace(/\\/g, '/')),
  };
}

// ---------- hooks ----------

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

// git in any form (git, git.exe, "git", /usr/bin/git, C:\...\git.exe) with global options before the
// subcommand: `git -C backend push`, `git -c "a=b c" commit`, `git --no-pager push`, `git --git-dir=x push`
const GIT_PREFIX = String.raw`(?:^|[\s;&|(\\/"'])git(?:\.exe)?["']?(?:\s+(?:-[Cc]\s*(?:"[^"]*"|'[^']*'|[^\s;&|]+)|--?[^\s;&|]+))*\s+`;
const gitCmd = (sub) => new RegExp(`${GIT_PREFIX}${sub}\\b`, 'i');
const GIT_PUSH = gitCmd('push');

const BASH_EVENTS = [
  [gitCmd('commit'), 'commit'],
  [GIT_PUSH, 'push'],
  [/\bgh\s+pr\s+create\b|\baz\s+repos\s+pr\s+create\b/, 'pr-aberto'],
  [/\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b|\bnpx\s+(jest|vitest|playwright)\b|\b(jest|vitest|pytest|dotnet\s+test|go\s+test|cargo\s+test|mvn\s+test|gradle\w*\s+test)\b/, 'teste'],
];

// Claude Code fires PostToolUse when the command exits 0 (the response has no exitCode)
// and PostToolUseFailure when it exits with another code (`error: "Exit code N"`).
function testResult(name, input) {
  const resp = input.tool_response && typeof input.tool_response === 'object' ? input.tool_response : {};
  const code = resp.exitCode ?? resp.exit_code ?? resp.returnCode;
  if (code !== undefined) return code === 0 ? 'ok' : 'falhou';
  if (name === 'PostToolUseFailure') return input.is_interrupt ? 'interrompido' : 'falhou';
  return resp.interrupted ? 'interrompido' : 'ok';
}

function hook() {
  let input = {};
  try { input = JSON.parse(readStdin() || '{}'); } catch {}
  const tool = input.tool_name;
  const ti = input.tool_input || {};
  const shell = tool === 'Bash' || tool === 'PowerShell';
  const sessionCwd = input.cwd || process.cwd();
  const shellHit = shell ? BASH_EVENTS.find(([re]) => re.test(String(ti.command || ''))) : null;
  const cwd = shell ? commandCwd(String(ti.command || ''), sessionCwd, shellHit && shellHit[0]) : sessionCwd;
  const stateDir = findStateDir(cwd);
  if (!stateDir) return; // no .work-state: do nothing
  const name = input.hook_event_name;
  const fields = {};
  if (name === 'Stop') fields.evento = 'agente-parado';
  else if (name === 'SubagentStop') fields.evento = 'subagente-finalizado';
  else if (name === 'PostToolUse' || name === 'PostToolUseFailure') {
    const failed = name === 'PostToolUseFailure';
    if (shell) {
      const hit = shellHit;
      if (!hit) return;
      if (hit[1] === 'teste') fields.resultado = testResult(name, input);
      else if (failed) return; // a failed commit, push or PR did not happen
      fields.evento = hit[1];
      const repo = repoOf(stateDir, cwd);
      if (repo) fields.repo = repo;
    } else if (failed) return;
    else if (['Edit', 'Write', 'MultiEdit'].includes(tool)) {
      const fp = path.resolve(sessionCwd, String(ti.file_path || ''));
      if (!isTaskFile(stateDir, fp)) return;
      fields.evento = 'task-atualizada';
      fields.task = path.basename(fp, '.md');
    } else return;
  } else return;
  appendEvent(stateDir, fields, cwd);
  render(stateDir);
}

// Returns the block message for a push run in `dir`, or '' when the push may go ahead.
function pushBlock(dir) {
  const stateDir = findStateDir(dir);
  const task = stateDir ? inferTask(dir, stateDir) : '';
  if (!stateDir || !task) return '';
  const file = path.join(stateDir, 'tasks', `${task}.md`);
  if (!fs.existsSync(file)) return '';
  const { data } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
  if (data.gate === 'passou') return '';
  return (
    `Push bloqueado: o gate da task ${task} está "${data.gate || 'nao-rodou'}". ` +
    `Rode /gate ${task} e só faça push quando gate: passou. ` +
    `Para liberar manualmente, a pessoa pode definir WS_ALLOW_PUSH=1.\n`
  );
}

// Only the person approves a spec: a headless agent (WS_AGENT set) may not write spec_aprovada: true.
function guardEdit(input) {
  if (!process.env.WS_AGENT) return 0;
  const ti = input.tool_input || {};
  const stateDir = findStateDir(input.cwd || process.cwd());
  if (!stateDir) return 0;
  const fp = path.resolve(input.cwd || process.cwd(), String(ti.file_path || ''));
  if (!isTaskFile(stateDir, fp)) return 0;
  const novo = [ti.new_string, ti.content, ...(Array.isArray(ti.edits) ? ti.edits.map((e) => e && e.new_string) : [])]
    .filter((s) => typeof s === 'string').join('\n');
  if (!/^\s*spec_aprovada:\s*["']?true\b/m.test(novo)) return 0;
  let atual = false;
  try { atual = parseFrontmatter(fs.readFileSync(fp, 'utf8')).data.spec_aprovada === true; } catch {}
  if (atual) return 0;
  process.stderr.write('Bloqueado: só a pessoa aprova a spec. Um agente headless não pode gravar spec_aprovada: true; pare e peça a aprovação.\n');
  return 2;
}

function guard() {
  let input = {};
  try { input = JSON.parse(readStdin() || '{}'); } catch {}
  if (['Edit', 'Write', 'MultiEdit'].includes(input.tool_name)) return guardEdit(input);
  if (process.env.WS_ALLOW_PUSH === '1') return 0;
  const cmd = String((input.tool_input || {}).command || '');
  if (!GIT_PUSH.test(cmd)) return 0;
  // Fail closed: once the command is a push, any error while checking blocks it instead of letting it through.
  try {
    for (const { seg, dir } of segmentDirs(cmd, input.cwd || process.cwd())) {
      if (!GIT_PUSH.test(seg)) continue;
      const msg = pushBlock(dir);
      if (msg) { process.stderr.write(msg); return 2; }
    }
    return 0;
  } catch (e) {
    process.stderr.write(`Push bloqueado: não consegui conferir o gate da task (${e.message}). Confira o .work-state e tente de novo.\n`);
    return 2;
  }
}

// ---------- serve ----------

// Only what the dashboard consumes. Specs, agent logs and config.json never leave through the server.
const ROTAS = new Map([
  ['/', ['dashboard.html', 'text/html; charset=utf-8']],
  ['/dashboard.html', ['dashboard.html', 'text/html; charset=utf-8']],
  ['/index.json', ['index.json', 'application/json; charset=utf-8']],
]);

function serve(stateDir, port) {
  // Host checked against DNS rebinding: a site pointing its own domain at 127.0.0.1 reads nothing
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  const server = http.createServer((req, res) => {
    const fim = (code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(msg); };
    try {
      if (!hosts.has(String(req.headers.host || '').toLowerCase())) return fim(403, 'Host não permitido');
      if (req.method !== 'GET' && req.method !== 'HEAD') return fim(405, 'método não permitido');
      const rota = ROTAS.get((req.url || '/').split('?')[0]);
      if (!rota) return fim(404, 'não encontrado');
      const file = path.join(stateDir, rota[0]);
      if (!fs.existsSync(file) || fs.lstatSync(file).isSymbolicLink()) return fim(404, 'não encontrado');
      res.writeHead(200, { 'Content-Type': rota[1], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch {
      if (!res.headersSent) fim(500, 'erro');
      else res.destroy();
    }
  });
  server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `porta ${port} em uso (o painel já pode estar no ar: http://127.0.0.1:${port}/)` : e.message); process.exit(1); });
  server.listen(port, '127.0.0.1', () => console.log(`painel: http://127.0.0.1:${port}/  (Ctrl+C para parar)`));
}

// ---------- main ----------

function parseKv(args) {
  const out = {};
  for (const a of args) {
    const i = a.indexOf('=');
    if (i > 0) out[a.slice(0, i)] = a.slice(i + 1);
  }
  return out;
}

function existingStateDir(cwd) {
  const d = findStateDir(cwd);
  if (!d) throw new Error('sem .work-state (rode: ws.mjs init)');
  return d;
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const cwd = process.cwd();
  try {
    switch (cmd) {
      case 'init': console.log(init(cwd)); break;
      case 'dir': {
        const d = resolveStateDir(cwd);
        if (!d) throw new Error('não é um repositório git nem uma pasta de projeto com repositórios git dentro');
        console.log(d); break;
      }
      case 'event': {
        const d = existingStateDir(cwd);
        const kv = parseKv(args);
        if (!kv.evento) throw new Error('informe evento=<nome>');
        appendEvent(d, kv, cwd);
        render(d);
        break;
      }
      case 'render': {
        const idx = render(existingStateDir(cwd));
        console.log(`${idx.resumo.total} tasks; decisão: ${idx.resumo.decisao}, espera por você: ${idx.resumo.espera}, bloqueadas: ${idx.resumo.bloqueada}, prontas: ${idx.resumo.pronta}`);
        break;
      }
      case 'serve': serve(existingStateDir(cwd), Number(args[0]) || 4777); break;
      case 'context-status': console.log(JSON.stringify(contextStatus(cwd), null, 2)); break;
      case 'worktree': {
        const [sub, id] = args;
        if (!['add', 'remove'].includes(sub) || !id) throw new Error('uso: ws.mjs worktree add|remove <id>');
        const d = existingStateDir(cwd);
        console.log(JSON.stringify(sub === 'add' ? worktreeAdd(d, id) : worktreeRemove(d, id), null, 2));
        break;
      }
      case 'hook': try { hook(); } catch {} process.exit(0); // a hook never fails the session
      case 'guard': { let code = 0; try { code = guard(); } catch {} process.exit(code); }
      default:
        const help = [];
        for (const l of fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1)) {
          if (!l.startsWith('//')) break;
          help.push(l.replace(/^\/\/ ?/, ''));
        }
        console.log(help.join('\n'));
        process.exit(cmd ? 1 : 0);
    }
  } catch (e) {
    console.error(`ws: ${e.message}`);
    process.exit(1);
  }
}

main();
