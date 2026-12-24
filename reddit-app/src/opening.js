// The post itself: one button that opens the app at full size.
import { requestExpandedMode } from '@devvit/web/client';

document.getElementById('open').addEventListener('click', (e) => requestExpandedMode(e, 'app', { title: 'Overheard' }));
