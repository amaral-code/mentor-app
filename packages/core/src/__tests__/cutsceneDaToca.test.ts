import { describe, expect, it } from 'vitest';
import { DURACAO_DA_ENTRADA, INICIO_DO_ZOOM } from '../animacaoSagui';
import { POP_DO_TITULO, caminhoDaEstrela, efeitosDaFase, tremorDaCamera } from '../cutsceneDaToca';
import { duracaoDaFase, type Fase } from '../florestaDoDia';

describe('cutscene da toca', () => {
  it('efeito de fase com fim cabe dentro da fase (senão é cortado na troca)', () => {
    for (const fase of ['subindo', 'entrando'] as Fase[]) {
      const dura = duracaoDaFase(fase, false);
      for (const e of efeitosDaFase(fase)) expect(e.atrasoMs + e.duracaoMs).toBeLessThanOrEqual(dura);
    }
  });

  it('quadros começam em 0, terminam em 1 e andam para frente', () => {
    for (const fase of ['subindo', 'pronto', 'entrando'] as Fase[]) {
      for (const e of efeitosDaFase(fase)) {
        expect(e.quadros[0].t).toBe(0);
        expect(e.quadros[e.quadros.length - 1].t).toBe(1);
        for (let i = 1; i < e.quadros.length; i++) expect(e.quadros[i].t).toBeGreaterThan(e.quadros[i - 1].t);
      }
    }
  });

  it('uma folha por agarrada e poeira no pulo do chão', () => {
    const subida = efeitosDaFase('subindo');
    expect(subida.filter((e) => e.tipo === 'folha')).toHaveLength(3);
    expect(subida.filter((e) => e.tipo === 'poeira').every((e) => e.ancora === 'chao')).toBe(true);
  });

  it('o puf acontece quando ele some, antes do zoom terminar', () => {
    const puf = efeitosDaFase('entrando').filter((e) => e.tipo === 'puf');
    expect(puf.length).toBeGreaterThan(0);
    for (const p of puf) {
      expect(p.atrasoMs).toBeLessThan(INICIO_DO_ZOOM * DURACAO_DA_ENTRADA);
      expect(p.quadros[p.quadros.length - 1].escala).toBe(0);
    }
  });

  it('na porta os efeitos repetem; nas outras fases não há efeito', () => {
    expect(efeitosDaFase('pronto').every((e) => e.pausaEntreRepeticoesMs !== undefined)).toBe(true);
    expect(efeitosDaFase('dentro')).toEqual([]);
    expect(efeitosDaFase('saindo')).toEqual([]);
  });

  it('o tremor só começa com o zoom e termina parado', () => {
    const { tempos, x } = tremorDaCamera();
    expect(tempos).toHaveLength(x.length);
    expect(tempos[1]).toBe(INICIO_DO_ZOOM);
    expect(x[0]).toBe(0);
    expect(x[1]).toBe(0);
    expect(x[x.length - 1]).toBe(0);
    for (const v of x) expect(Math.abs(v)).toBeLessThanOrEqual(6);
  });

  it('o título passa do tamanho e assenta em 1', () => {
    expect(Math.max(...POP_DO_TITULO.escala)).toBeGreaterThan(1);
    expect(POP_DO_TITULO.escala[POP_DO_TITULO.escala.length - 1]).toBe(1);
  });

  it('estrela tem dez pontas no caminho e fecha', () => {
    const d = caminhoDaEstrela();
    expect(d.startsWith('M50.0 0.0')).toBe(true);
    expect(d.split('L')).toHaveLength(10);
    expect(d.endsWith('Z')).toBe(true);
  });
});
