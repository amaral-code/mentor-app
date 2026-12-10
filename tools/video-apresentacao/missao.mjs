import { abrir, gravar, foto } from './comum.mjs';
for (let tentativa = 0; tentativa < 6; tentativa++) {
  const { b, p } = await abrir();
  await p.waitForTimeout(4000);
  const btn = p.getByRole('button', { name: /Iniciar missão:/ });
  await btn.scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollBy(0, 120));
  await p.waitForTimeout(600);
  await btn.click();
  await p.waitForTimeout(4500);
  await p.getByRole('button', { name: /Começar/i }).click();
  await p.waitForTimeout(900);
  const alts = p.getByRole('group', { name: 'Alternativas' }).getByRole('button');
  const n = await alts.count();
  // descobre a certa: clica numa e confere; se errou, tenta outra sessão
  await foto(p, 'missao-pergunta');
  const escolha = tentativa % n;
  await gravar(p, 'missao-resposta', async () => { await p.waitForTimeout(500); await alts.nth(escolha).click(); }, 1800);
  const rot = await alts.nth(escolha).getAttribute('aria-label');
  console.log('tentativa', tentativa, rot);
  await foto(p, 'missao-feedback');
  await b.close();
  if (/correta/.test(rot) && !/errada/.test(rot)) break;
}
