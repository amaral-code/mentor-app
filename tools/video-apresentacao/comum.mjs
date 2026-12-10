import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const pw = createRequire(import.meta.url)('playwright');
/** CHROMIUM_PATH: usar um Chromium já instalado quando a versão do Playwright não tem o dela. */
export const chromium = { launch: (o = {}) => pw.chromium.launch({ ...o, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) }) };
const AQUI = dirname(fileURLToPath(import.meta.url));
export const RAIZ = resolve(AQUI, '../..');
/** Capturas e quadros gravados (fora do git: ver .gitignore). */
export const OUT = resolve(AQUI, 'saida');
mkdirSync(OUT, { recursive: true });
export const URL_APP = process.env.URL_APP || 'http://localhost:5180/';

export async function abrir({ w = 1280, h = 720, dpr = 1.5, rotas } = {}) {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text().slice(0, 160)); });
  if (rotas) await p.route('**/api/generate', rotas);
  await p.goto(URL_APP, { waitUntil: 'networkidle' });
  /* Sessão de aluno fictícia injetada no MESMO módulo da store que o app
     usa (o Vite serve os pacotes por /@fs/): o app abre logado sem banco. */
  await p.evaluate(async (raiz) => {
    const m = await import(`/@fs${raiz}/packages/state/src/appStore.ts`);
    window.__st = m.useAppStore;
    m.useAppStore.getState().setSession({ uid: '00000000-0000-4000-8000-000000000001', email: 'ana@exemplo.invalid', nome: 'Ana', role: 'student', onboardingCompleted: true, metasEstudo: ['Passar no ENEM'] });
  }, RAIZ);
  // Esconde a Companhia de Foco flutuante, que cobriria as telas gravadas.
  await p.addStyleTag({ content: '.fixed.z-\\[80\\]{display:none!important} ::-webkit-scrollbar{display:none} html{scrollbar-width:none}' });
  await p.waitForTimeout(1200);
  return { b, p };
}
export const aba = (p, t) => p.evaluate((t) => window.__st.getState().setActiveTab(t), t);

/** Grava um trecho ao vivo com o screencast do Chromium (quadros com horário). */
export async function gravar(p, nome, acao, msDepois) {
  const dir = `${OUT}/${nome}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const cdp = await p.context().newCDPSession(p);
  const quadros = [];
  cdp.on('Page.screencastFrame', async (f) => {
    const i = quadros.length;
    quadros.push({ i, t: f.metadata.timestamp });
    writeFileSync(`${dir}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(f.data, 'base64'));
    try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {}
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1, maxWidth: 1920, maxHeight: 1080 });
  const t0 = Date.now();
  await acao();
  await p.waitForTimeout(msDepois);
  await cdp.send('Page.stopScreencast');
  const base = quadros[0]?.t ?? 0;
  writeFileSync(`${dir}/quadros.json`, JSON.stringify(quadros.map((q) => ({ i: q.i, t: +(q.t - base).toFixed(3) }))));
  console.log(nome, quadros.length, 'quadros em', Date.now() - t0, 'ms');
}
export const foto = (p, nome) => p.screenshot({ path: `${OUT}/${nome}.png` });
