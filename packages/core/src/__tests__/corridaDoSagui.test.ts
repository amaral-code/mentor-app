import { describe, expect, it } from 'vitest';
import { DURACAO_DA_CORRIDA, FIM_DA_DESCIDA, FIM_DO_GALOPE, POSE_DA_CORRIDA, pesNoPercurso, trajetoDaCorrida } from '../corridaDoSagui';
import { trajetoDaEscalada } from '../animacaoSagui';
import { duracaoDaFase } from '../florestaDoDia';
import { falaDaChegada } from '../missaoDaArvore';

const T = 70;
const pes = [
  { x: 75, y: 230 },
  { x: 315, y: 470 },
];
const saida = { x: 40, y: 90 };

describe('corrida do sagui entre as árvores', () => {
  it('dura o mesmo que a fase "correndo"', () => {
    expect(DURACAO_DA_CORRIDA).toBe(duracaoDaFase('correndo', false));
    expect(duracaoDaFase('correndo', true)).toBe(0);
  });

  it('sai da porta e termina exatamente onde a subida começa', () => {
    const { pontos } = trajetoDaCorrida(saida, pes, T);
    expect(pontos[0]).toMatchObject({ t: 0, x: saida.x, y: saida.y });
    const fim = pontos[pontos.length - 1];
    expect(fim.t).toBe(1);
    // trajetoDaEscalada começa no canto (centro do tronco menos meia
    // imagem, chão menos 0,95 de imagem), com escala 1 e sem giro.
    const subida = trajetoDaEscalada(pes[1].y - T * 0.95, 0, pes[1].x - T / 2).pontos[0];
    expect(fim.x).toBeCloseTo(subida.x);
    expect(fim.y).toBeCloseTo(subida.y);
    expect([fim.escalaX, fim.escalaY, fim.giro]).toEqual([1, 1, 0]);
  });

  it('tempos em ordem e dentro de 0 a 1', () => {
    const { pontos, poeiras } = trajetoDaCorrida(saida, pes, T);
    for (let i = 1; i < pontos.length; i++) expect(pontos[i].t).toBeGreaterThanOrEqual(pontos[i - 1].t);
    for (const p of [...pontos, ...poeiras]) {
      expect(p.t).toBeGreaterThanOrEqual(0);
      expect(p.t).toBeLessThanOrEqual(1);
    }
  });

  it('galopa: alterna esticado e encolhido, deitado para a frente no sentido da corrida', () => {
    const { pontos } = trajetoDaCorrida(saida, pes, T);
    const galope = pontos.filter((p) => p.t > FIM_DA_DESCIDA && p.t <= FIM_DO_GALOPE);
    expect(galope.some((p) => p.pose === 'esticado')).toBe(true);
    expect(galope.some((p) => p.pose === 'encolhido')).toBe(true);
    // Correndo para a direita: sem espelho e girado no sentido horário.
    for (const p of galope) {
      expect(p.escalaX).toBeGreaterThan(0);
      expect(p.giro).toBeGreaterThan(15);
    }
    // Para a esquerda: espelhado e girado para o outro lado.
    const volta = trajetoDaCorrida(saida, [...pes].reverse(), T).pontos.filter((p) => p.t > FIM_DA_DESCIDA && p.t <= FIM_DO_GALOPE);
    for (const p of volta) {
      expect(p.escalaX).toBeLessThan(0);
      expect(p.giro).toBeLessThan(-15);
    }
  });

  it('troca de pose e de espelho é instantânea (quadro duplicado no mesmo lugar)', () => {
    const { pontos } = trajetoDaCorrida(saida, pes, T);
    for (let i = 1; i < pontos.length; i++) {
      const a = pontos[i - 1];
      const b = pontos[i];
      if (a.pose !== b.pose || Math.sign(a.escalaX) !== Math.sign(b.escalaX)) {
        expect(b.t - a.t).toBeLessThanOrEqual(0.0021);
        expect([b.x, b.y]).toEqual([a.x, a.y]);
      }
    }
  });

  it('levanta poeira em cada pisada e na freada', () => {
    const { poeiras } = trajetoDaCorrida(saida, pes, T);
    expect(poeiras.filter((p) => p.grande).length).toBeGreaterThanOrEqual(2);
    expect(poeiras.filter((p) => !p.grande).length).toBeGreaterThanOrEqual(3);
  });

  it('as poses vêm da arte original', () => {
    expect(Object.values(POSE_DA_CORRIDA)).toEqual(['pulando', 'pose_12', 'pose_19', 'pose_07']);
  });

  it('percurso passa pelas árvores do meio, nos dois sentidos', () => {
    expect(pesNoPercurso(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['a', 'b', 'c']);
    expect(pesNoPercurso(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['d', 'c', 'b']);
    expect(pesNoPercurso(['a', 'b'], 1, 1)).toEqual(['b']);
  });

  it('a fala da chegada diz o tipo da missão sem traço', () => {
    expect(falaDaChegada('pinheiro')).toBe('Agora é verdadeiro ou falso. Bora!');
    expect(falaDaChegada('redonda')).toBe('Agora é múltipla escolha. Bora!');
  });
});
