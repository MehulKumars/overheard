// Prints the newest version in CHANGELOG.md as `version=1.2.0` and writes its notes to a file.
import { readFile, writeFile } from 'node:fs/promises';

const log = await readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const [, version, notes] = /^## (\d+\.\d+\.\d+).*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(log) ?? [];
if (!version) throw new Error('CHANGELOG.md has no version like "## 1.2.0"');
if (process.argv[2]) await writeFile(process.argv[2], `${notes.trim()}\n`);
console.log(`version=${version}`);
