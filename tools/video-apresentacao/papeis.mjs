import { copyFileSync } from 'node:fs';
import { chromium, OUT, RAIZ, URL_APP } from './comum.mjs';

// O sagui do cartão final: pose_15, a que acena de verdade.
copyFileSync(`${RAIZ}/apps/web/public/mascot/512/pose_15.png`, `${OUT}/sagui.png`);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 3 });
await p.goto(URL_APP, { waitUntil: 'networkidle' });
await p.waitForTimeout(800);
const cards = p.getByRole('radio');
for (let i = 0; i < 4; i++) await cards.nth(i).screenshot({ path: `${OUT}/papel-${i}.png` });
await b.close();
