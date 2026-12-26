// Sets up the repository's page and protection on GitHub. Run it once, signed in as the owner:
//   gh auth login
//   node scripts/github-settings.mjs
// It needs GitHub's command-line tool (https://cli.github.com). Running it again changes nothing new.
import { spawnSync } from 'node:child_process';

const repo = 'MehulKumars/overheard';
const SETTINGS = [
  ['Description and website', 'PATCH', '', {
    description: 'See what people really say about something. One search across Bluesky, Hacker News, app reviews, Reddit and more, with a source for every quote. Runs in your browser (Rust and WebAssembly) and in AI assistants (MCP).',
    homepage: 'https://mehulkumars.github.io/overheard/',
  }],
  ['Topics', 'PUT', '/topics', { names: ['reddit', 'webassembly', 'rust', 'mcp', 'mcp-server', 'user-research', 'market-research', 'social-listening', 'hacker-news', 'bluesky', 'lemmy', 'youtube', 'app-reviews', 'search', 'privacy', 'local-first', 'devvit', 'llms-txt'] }],
  ['Hide the empty Wiki and Projects tabs, and tidy up branches after merging', 'PATCH', '', { has_wiki: false, has_projects: false, delete_branch_on_merge: true }],
  ['Private reports of security problems', 'PUT', '/private-vulnerability-reporting'],
  ['Warnings about libraries with security problems', 'PUT', '/vulnerability-alerts'],
  ['Automatic fixes for those', 'PUT', '/automated-security-fixes'],
  ['Protect main from being deleted or overwritten', 'POST', '/rulesets', {
    name: 'Protect main', target: 'branch', enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
  }],
  ['Publish the site only from its own workflow', 'PUT', '/pages', { build_type: 'workflow' }],
  ['Remove the old branch "probe"', 'DELETE', '/git/refs/heads/probe'],
  ['Remove the old branch "redesign"', 'DELETE', '/git/refs/heads/redesign'],
];

const gh = (args, input) => spawnSync('gh', args, { input, encoding: 'utf8' });
if (gh(['auth', 'status']).status !== 0) { console.error('Install GitHub\'s tool from https://cli.github.com, run "gh auth login", then start this again.'); process.exit(1); }

let failed = 0;
for (const [what, method, path, body] of SETTINGS) {
  const r = gh(['api', '-X', method, `repos/${repo}${path}`, ...(body ? ['--input', '-'] : [])], body ? JSON.stringify(body) : undefined);
  const said = `${r.stdout}${r.stderr}`;
  // Already done, on an earlier run.
  const before = /must be unique|Reference does not exist/i.test(said);
  if (r.status === 0 || before) console.log(`done    ${what}`);
  else { failed++; console.log(`failed  ${what}: ${/"message":\s*"([^"]+)"/.exec(said)?.[1] ?? said.trim().split('\n').at(-1)}`); }
}
process.exit(failed ? 1 : 0);
