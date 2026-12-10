import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from './comum.mjs';
const modo = process.argv[2] || 'previa';
const AQUI = dirname(fileURLToPath(import.meta.url));
const TIPOS = { '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
// Servidor estático mínimo: o fetch() da composição não lê file://.
const servidor = createServer(async (req, res) => {
  try {
    const caminho = normalize(join(AQUI, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!caminho.startsWith(AQUI)) throw new Error('fora');
    const corpo = await readFile(caminho);
    res.writeHead(200, { 'Content-Type': TIPOS[extname(caminho)] || 'application/octet-stream' });
    res.end(corpo);
  } catch { res.writeHead(404); res.end(); }
}).listen(0, '127.0.0.1');
await new Promise((r) => servidor.once('listening', r));
const PORTA = servidor.address().port;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
p.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text().slice(0, 200)); });
p.on('pageerror', (e) => console.log('PAGEERR', e.message));
await p.goto(`http://127.0.0.1:${PORTA}/comp/index.html`, { waitUntil: 'networkidle' });
await p.evaluate(() => window.pronto);
const FPS = 30;
if (modo === 'capa') {
  // Capa do <video>: a abertura sem a frase de baixo, onde a tela põe o
  // botão de reproduzir quando o vídeo não toca sozinho.
  await p.evaluate(() => window.render(1.4));
  await p.evaluate(() => { document.getElementById('c0frase').style.visibility = 'hidden'; });
  await p.screenshot({ path: join(AQUI, 'saida', 'capa.png') });
} else if (modo === 'previa') {
  const ts = (process.argv[3] || '0.5,1.2,1.7,2.5,3.5,4.6,5.2,6.2,7.2,8.0,9.2,10.4,11.0,11.8,12.9,13.8,14.6,15.5,16.4,17.6,18.4,19.2,20.3,21.2,22.3,23.0,24.0,25.5').split(',').map(Number);
  for (const t of ts) { await p.evaluate((t) => window.render(t), t); await p.screenshot({ path: `${AQUI}/saida/previa-${String(t.toFixed(2)).padStart(5, '0')}.png` }); }
} else {
  const N = Math.round((await p.evaluate(() => window.DURACAO)) * FPS);
  const ff = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '10', '-pix_fmt', 'yuv444p', join(AQUI, 'saida', 'mestre.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  for (let f = 0; f < N; f++) {
    await p.evaluate((t) => window.render(t), f / FPS);
    const buf = await p.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if (f % 60 === 0) console.log('quadro', f, '/', N, ((Date.now() - t0) / 1000).toFixed(0) + 's');
  }
  ff.stdin.end(); await new Promise((r) => ff.on('close', r));
}
await b.close();
servidor.close();
