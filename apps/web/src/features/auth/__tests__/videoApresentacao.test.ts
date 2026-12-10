import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { CAPA_VIDEO_APRESENTACAO, FONTES_VIDEO_APRESENTACAO } from '@mentor/core/videoApresentacao';

/**
 * O vídeo da tela de login mora em `public/video/`, fora do bundle: nada
 * no build reclama se o arquivo sumir ou engordar. Este teste segura as
 * duas coisas e a regra de cache do host.
 */
const publico = resolve(__dirname, '../../../../public');
const MB = 1024 * 1024;

describe('vídeo de apresentação: arquivos publicados', () => {
  it('toda fonte e a capa existem em public/', () => {
    for (const caminho of [...FONTES_VIDEO_APRESENTACAO.map((f) => f.src), CAPA_VIDEO_APRESENTACAO]) {
      expect(() => statSync(resolve(publico, '.' + caminho)), caminho).not.toThrow();
    }
  });

  it('cabe no orçamento: 480p até 2 MB, 720p até 3,5 MB, capa até 60 KB', () => {
    for (const f of FONTES_VIDEO_APRESENTACAO) {
      const tamanho = statSync(resolve(publico, '.' + f.src)).size;
      expect(tamanho, f.src).toBeLessThanOrEqual(f.media ? 2 * MB : 3.5 * MB);
    }
    expect(statSync(resolve(publico, '.' + CAPA_VIDEO_APRESENTACAO)).size).toBeLessThanOrEqual(60 * 1024);
  });

  it('o host serve /video/ com cache imutável (por isso a versão vai no nome)', () => {
    const vercel = JSON.parse(readFileSync(resolve(__dirname, '../../../../../../vercel.json'), 'utf8'));
    const regra = vercel.headers.find((h: { source: string }) => h.source === '/video/(.*)');
    expect(regra?.headers[0].value).toContain('immutable');
  });

  it('o service worker não guarda o vídeo no precache (só o App Shell)', () => {
    const config = readFileSync(resolve(__dirname, '../../../../vite.config.ts'), 'utf8');
    const globs = /globPatterns:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? '';
    expect(globs).not.toMatch(/mp4|webm|webp/);
  });
});
