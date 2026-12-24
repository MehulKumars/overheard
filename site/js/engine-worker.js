// Runs the engine away from the page, so a large import never freezes the tab.
import { engine } from './engine-core.js';

const { ready, handle } = engine((message, transfer) => postMessage(message, transfer));
onmessage = (e) => handle(e.data);
ready.then(() => postMessage({ up: true }), (e) => postMessage({ up: false, error: e.message }));
