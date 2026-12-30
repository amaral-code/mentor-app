import { describe, expect, it } from 'vitest';
import {
  atualizarElo,
  chuteEDeslize,
  dificuldadeInicial,
  dominioApos,
  P_INICIAL,
  probAcerto,
  resumoPorMateria,
  rotuloDoDominio,
  topicoFraco,
} from '../dominio';

describe('Elo', () => {
  it('aluno e questão do mesmo nível: 50% de chance', () => {
    expect(probAcerto(0, 0)).toBeCloseTo(0.5, 12);
  });

  it('acertar questão difícil sobe mais que acertar fácil', () => {
    const dificil = atualizarElo(0, 0, 1, 0, true);
    const facil = atualizarElo(0, 0, -1, 0, true);
    expect(dificil.theta).toBeGreaterThan(facil.theta);
    expect(dificil.theta).toBeGreaterThan(0);
  });

  it('a questão fica mais fácil quando é acertada e mais difícil quando é errada', () => {
    expect(atualizarElo(0, 0, 0, 0, true).dificuldade).toBeLessThan(0);
    expect(atualizarElo(0, 0, 0, 0, false).dificuldade).toBeGreaterThan(0);
  });

  it('o passo diminui com as respostas e o valor fica entre -4 e 4', () => {
    const cedo = atualizarElo(0, 0, 0, 0, true).theta;
    const tarde = atualizarElo(0, 200, 0, 0, true).theta;
    expect(tarde).toBeLessThan(cedo);
    expect(atualizarElo(3.99, 0, -4, 0, true).theta).toBeLessThanOrEqual(4);
  });

  it('dificuldade de partida pelo rótulo', () => {
    expect([dificuldadeInicial('facil'), dificuldadeInicial('media'), dificuldadeInicial('dificil'), dificuldadeInicial(null)]).toEqual([-1, 0, 1, 0]);
  });
});

describe('domínio por tópico (BKT)', () => {
  it('acerto sobe, erro desce', () => {
    expect(dominioApos(P_INICIAL, true, 0.5, 30)).toBeGreaterThan(P_INICIAL);
    expect(dominioApos(P_INICIAL, false, 0.5, 30)).toBeLessThan(P_INICIAL);
  });

  it('acerto em questão difícil para o aluno vale mais que em fácil', () => {
    expect(dominioApos(0.4, true, 0.2, 30)).toBeGreaterThan(dominioApos(0.4, true, 0.9, 30));
  });

  it('erro em questão difícil derruba menos que erro em fácil', () => {
    expect(dominioApos(0.6, false, 0.2, 30)).toBeGreaterThan(dominioApos(0.6, false, 0.9, 30));
  });

  it('acerto rápido demais pesa menos (pode ter sido chute)', () => {
    expect(dominioApos(0.4, true, 0.5, 4)).toBeLessThan(dominioApos(0.4, true, 0.5, 40));
    expect(chuteEDeslize(0.5, 4).chute).toBe(0.5);
    // Tempo 0 é "não medido", não chute.
    expect(chuteEDeslize(0.5, 0).chute).toBeCloseTo(0.2, 12);
  });

  it('fica sempre entre 1% e 99%', () => {
    let p = P_INICIAL;
    for (let i = 0; i < 50; i++) p = dominioApos(p, true, 0.1, 30);
    expect(p).toBeLessThanOrEqual(0.99);
    for (let i = 0; i < 50; i++) p = dominioApos(p, false, 0.9, 30);
    expect(p).toBeGreaterThanOrEqual(0.01);
  });
});

describe('leitura para a tela', () => {
  const linhas = [
    { materia: 'Matemática', topico: 'Funções', p: 0.3, respostas: 6, acertos: 1 },
    { materia: 'Matemática', topico: 'Geometria', p: 0.9, respostas: 4, acertos: 4 },
    { materia: 'Matemática', topico: 'Estatística', p: 0.95, respostas: 2, acertos: 2 },
    { materia: 'Física', topico: 'Ondas', p: 0.7, respostas: 3, acertos: 2 },
  ];

  it('rótulos, e tópico com menos de 3 respostas não é julgado', () => {
    expect(linhas.map(rotuloDoDominio)).toEqual(['Precisa de reforço', 'Dominado', 'Poucos dados', 'Quase lá']);
    expect(topicoFraco(linhas[0])).toBe(true);
    expect(topicoFraco({ p: 0.1, respostas: 2 })).toBe(false);
  });

  it('resumo por matéria: média ponderada só dos medidos, fortes e fracos', () => {
    const [mat, fis] = resumoPorMateria(linhas);
    expect(mat.materia).toBe('Matemática');
    expect(mat.respostas).toBe(12);
    expect(mat.dominio).toBeCloseTo((0.3 * 6 + 0.9 * 4) / 10, 12);
    expect(mat.fortes).toEqual(['Geometria']);
    expect(mat.fracos).toEqual(['Funções']);
    expect(fis).toMatchObject({ materia: 'Física', fortes: [], fracos: [] });
  });

  it('matéria sem tópico medido tem domínio nulo, não zero', () => {
    expect(resumoPorMateria([{ materia: 'Química', topico: 'pH', p: 0.5, respostas: 1, acertos: 0 }])[0].dominio).toBeNull();
  });
});
