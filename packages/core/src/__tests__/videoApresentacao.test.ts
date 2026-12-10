import { describe, expect, it } from 'vitest';
import {
  CAPA_VIDEO_APRESENTACAO,
  FONTES_VIDEO_APRESENTACAO,
  ROTEIRO_VIDEO_APRESENTACAO,
  VERSAO_VIDEO_APRESENTACAO,
  modoDoVideo,
} from '../videoApresentacao';

const normal = { reduzirMovimento: false, economiaDeDados: false };

describe('videoApresentacao: quando tocar sozinho', () => {
  it('toca sozinho no caso comum, inclusive sem informação de conexão', () => {
    expect(modoDoVideo(normal)).toBe('automatico');
    expect(modoDoVideo({ ...normal, tipoDeConexao: '4g' })).toBe('automatico');
    expect(modoDoVideo({ ...normal, tipoDeConexao: null })).toBe('automatico');
  });

  it('respeita o pedido de menos movimento', () => {
    expect(modoDoVideo({ ...normal, reduzirMovimento: true, tipoDeConexao: '4g' })).toBe('sob_demanda');
  });

  it('respeita a economia de dados', () => {
    expect(modoDoVideo({ ...normal, economiaDeDados: true, tipoDeConexao: '4g' })).toBe('sob_demanda');
  });

  it('não baixa o vídeo sozinho em 3G ou pior', () => {
    for (const tipo of ['slow-2g', '2g', '3g', '3G']) {
      expect(modoDoVideo({ ...normal, tipoDeConexao: tipo })).toBe('sob_demanda');
    }
  });
});

describe('videoApresentacao: arquivos', () => {
  it('toda fonte e a capa carregam a versão no nome (o cache é imutável)', () => {
    for (const f of FONTES_VIDEO_APRESENTACAO) expect(f.src).toContain(`-${VERSAO_VIDEO_APRESENTACAO}-`);
    expect(CAPA_VIDEO_APRESENTACAO).toContain(`-${VERSAO_VIDEO_APRESENTACAO}-`);
  });

  it('as fontes do celular vêm antes das gerais (o navegador pega a primeira que serve)', () => {
    const ultimaDoCelular = FONTES_VIDEO_APRESENTACAO.map((f) => !!f.media).lastIndexOf(true);
    const primeiraGeral = FONTES_VIDEO_APRESENTACAO.findIndex((f) => !f.media);
    expect(ultimaDoCelular).toBeLessThan(primeiraGeral);
    // Sem uma fonte geral em MP4, o Safari antigo ficaria sem vídeo.
    expect(FONTES_VIDEO_APRESENTACAO.some((f) => !f.media && f.type === 'video/mp4')).toBe(true);
  });

  it('o roteiro descreve o vídeo sem travessão nem hífen solto', () => {
    expect(ROTEIRO_VIDEO_APRESENTACAO.length).toBeGreaterThan(5);
    for (const linha of ROTEIRO_VIDEO_APRESENTACAO) expect(linha).not.toMatch(/[—–]|\s-\s/);
  });
});
