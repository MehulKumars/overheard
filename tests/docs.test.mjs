// Keeps the documents honest: links and pictures that exist, one version number everywhere, and workflows that
// only run code at exact versions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');
const docs = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.md'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter((f) => !f.startsWith('site/'));

/** GitHub's own way of turning a heading into an address. */
const anchors = (text) => new Set([...text.replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6} +(.+)$/gm)].map(([, t]) => t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')));

test('every link and picture in the documents leads somewhere', () => {
  const broken = [];
  for (const file of docs) {
    const text = read(file).replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    const links = [...text.matchAll(/\]\(([^)\s]+)[^)]*\)/g), ...text.matchAll(/(?:src|href|srcset)="([^"]+)"/g)].map((m) => m[1]);
    for (const link of links) {
      if (/^(https?:|mailto:)/.test(link)) continue;
      const [to, hash] = link.split('#');
      const target = to ? path.join(root, path.dirname(file), decodeURIComponent(to)) : path.join(root, file);
      // "../../issues" and the like are pages on GitHub, not files.
      if (path.relative(root, target).startsWith('..')) continue;
      if (!existsSync(target)) broken.push(`${file}: ${link}`);
      else if (hash && statSync(target).isFile() && target.endsWith('.md') && !anchors(readFileSync(target, 'utf8')).has(hash)) broken.push(`${file}: ${link}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('the newest version in the changelog is the one the code says it is', () => {
  const newest = execFileSync(process.execPath, ['scripts/release-notes.mjs'], { cwd: root, encoding: 'utf8' }).trim().split('=')[1];
  assert.equal(JSON.parse(read('mcp/package.json')).version, newest);
  assert.equal(/^version = "(.+)"/m.exec(read('engine/Cargo.toml'))[1], newest);
});

test('workflows run other people\'s code only at exact versions, with a time limit', () => {
  for (const f of readdirSync(path.join(root, '.github/workflows'))) {
    const text = read(`.github/workflows/${f}`);
    for (const [, use] of text.matchAll(/uses: (.+)/g)) assert.match(use, /@[0-9a-f]{40} # v\d/, `${f}: ${use}`);
    assert.equal(text.match(/runs-on:/g).length, text.match(/timeout-minutes:/g)?.length ?? 0, `${f}: a job has no time limit`);
    assert.match(text, /^permissions:\n {2}contents: read$/m, `${f}: starts with more access than reading`);
  }
});

test('nothing in the app can turn text into HTML or code', () => {
  const files = execFileSync('git', ['ls-files', 'site/js', 'reddit-app/src', 'mcp/src'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter((f) => /\.m?js$/.test(f));
  assert.ok(files.length > 20);
  for (const f of files) assert.doesNotMatch(read(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|srcdoc|\beval\(|new Function/, f);
});

test('time limits don\'t rely on something Node 20 can forget', () => {
  const files = execFileSync('git', ['ls-files', 'site/js', 'reddit-app/src', 'mcp/src'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter((f) => /\.m?js$/.test(f));
  for (const f of files) assert.doesNotMatch(read(f), /AbortSignal\.(any|timeout)\(/, `${f}: use within() from common.js`);
});
