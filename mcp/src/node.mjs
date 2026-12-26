// The sources were written for a browser. These are the two differences that matter outside one.
import { version } from '../package.json';

if (!globalThis.navigator) globalThis.navigator = { language: 'en-US' };

// Browsers introduce themselves to the services they ask. So should this.
const plain = globalThis.fetch;
globalThis.fetch = (url, options = {}) => plain(url, { ...options, headers: { 'user-agent': `Overheard-MCP/${version} (+https://github.com/MehulKumars/overheard)`, ...options.headers } });
