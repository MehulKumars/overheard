// Makes the plain-text copy of the privacy page that assistants read, so the two can't drift apart: node scripts/pages-as-text.mjs
import { readFile, writeFile } from 'node:fs/promises';

const site = new URL('../site/', import.meta.url);
const base = 'https://mehulkumars.github.io/overheard/';
const plain = (s) => s.replace(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g, (_, to, t) => `[${t}](${new URL(to, base).href})`).replace(/<\/?code>/g, '`').split(/<[^>]+>/).join('').replaceAll('&amp;', '&').trim();

export async function privacy() {
  const page = await readFile(new URL('privacy.html', site), 'utf8');
  const main = page.slice(page.indexOf('<main'), page.indexOf('</main>'));
  return `${[...main.matchAll(/<(h1|h2|h3|p)[^>]*>(.*?)<\/\1>/gs)].map(([, tag, text]) => `${{ h1: '# ', h2: '## ', h3: '### ', p: '' }[tag]}${plain(text)}`).join('\n\n')}\n`;
}

if (process.argv[1] === new URL(import.meta.url).pathname) await writeFile(new URL('privacy.md', site), await privacy());
