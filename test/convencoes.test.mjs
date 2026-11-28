// Project conventions enforced in CI (see CLAUDE.md).
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PT_CHARS = /[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/;

// Comment text per line, without the code around it. Strings are removed first so that a `//`
// inside a string (a URL, a regex) is not taken for a comment.
function comments(file, text) {
  const out = [];
  const ext = path.extname(file);
  text.split(/\r?\n/).forEach((line, i) => {
    let found = [];
    if (['.mjs', '.js', '.ts', '.html', '.css'].includes(ext)) {
      const code = line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
      const m = code.match(/(?:^|[^:\\])\/\/(.*)$/);
      if (m) found.push(m[1]);
      for (const c of code.matchAll(/\/\*(.*?)(?:\*\/|$)/g)) found.push(c[1]);
      for (const c of line.matchAll(/<!--(.*?)(?:-->|$)/g)) found.push(c[1]);
    } else if (['.yml', '.yaml', '.sh'].includes(ext) || path.basename(file) === '.gitignore') {
      const m = line.match(/(?:^|\s)#(.*)$/);
      if (m) found.push(m[1]);
    }
    for (const c of found) out.push({ line: i + 1, text: c.trim() });
  });
  return out;
}

test('comentários de código devem estar em inglês', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((f) => f && /\.(mjs|js|ts|html|css|ya?ml|sh)$|(^|\/)\.gitignore$/.test(f));
  const problems = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const c of comments(f, text)) if (PT_CHARS.test(c.text)) problems.push(`${f}:${c.line} ${c.text}`);
  }
  assert.deepEqual(problems, [], `comentários fora do inglês:\n${problems.join('\n')}`);
});
