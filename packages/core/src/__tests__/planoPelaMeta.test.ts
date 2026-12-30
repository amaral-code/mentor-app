import { describe, expect, it } from 'vitest';
import { lacuna, materiaDaOrdem, ordemDaMissao, pesosDoCurso, PESOS_REVISADOS, urgencia } from '../planoPelaMeta';
import { MATERIAS_DA_MISSAO } from '../sessaoQuiz';

const vazio = { dominio: {}, acertoLocal: [] };

describe('pesos por curso', () => {
  it('a tabela fica desligada até um professor revisar', () => {
    expect(PESOS_REVISADOS).toBe(false);
    expect(pesosDoCurso('Medicina')).toEqual({ linguagens: 1, humanas: 1, natureza: 1, matematica: 1, redacao: 1 });
  });

  it('revisada, acha a família pelo começo da palavra, sem acento nem caixa', () => {
    expect(pesosDoCurso('Medicina', true).natureza).toBe(3);
    expect(pesosDoCurso('engenharia civil', true).matematica).toBe(3);
    expect(pesosDoCurso('Ciência da Computação', true).matematica).toBe(3);
    expect(pesosDoCurso('DIREITO', true).humanas).toBe(3);
    // "física" dentro de "Educação Física" casa com Exatas: aceitável na v1,
    // e um dos motivos de a tabela passar por um professor antes.
    expect(pesosDoCurso('Gastronomia', true).matematica).toBe(1);
    expect(pesosDoCurso(null, true).matematica).toBe(1);
  });
});

describe('urgência', () => {
  it('1 longe da prova, 2 no dia, sem data é 1', () => {
    expect(urgencia(365)).toBe(1);
    expect(urgencia(180)).toBe(1);
    expect(urgencia(90)).toBeCloseTo(1.5, 12);
    expect(urgencia(0)).toBe(2);
    expect(urgencia(-5)).toBe(2);
    expect(urgencia(null)).toBe(1);
  });
});

describe('lacuna', () => {
  it('domínio do servidor primeiro, depois acerto local, depois 0,5', () => {
    const e = { dominio: { Física: 0.8 }, acertoLocal: [{ materia: 'Física', pct: 10 }, { materia: 'Química', pct: 30 }] };
    expect(lacuna('Física', e)).toBeCloseTo(0.2, 12);
    expect(lacuna('Química', e)).toBeCloseTo(0.7, 12);
    expect(lacuna('Biologia', e)).toBe(0.5);
  });
});

describe('ordem da missão', () => {
  it('sem dado nenhum, é a ordem da lista do quiz, sem Redação', () => {
    const ordem = ordemDaMissao(vazio);
    expect(ordem).toEqual(MATERIAS_DA_MISSAO.filter((m) => m !== 'Redação'));
  });

  it('a maior lacuna vem primeiro', () => {
    const ordem = ordemDaMissao({ dominio: { Química: 0.1, Matemática: 0.9 }, acertoLocal: [] });
    expect(ordem[0]).toBe('Química');
    expect(ordem.at(-1)).toBe('Matemática');
  });

  it('com a tabela revisada, o curso puxa a área dele, mais ainda perto da prova', () => {
    const base = { dominio: { Biologia: 0.6, História: 0.4 }, acertoLocal: [], curso: 'Medicina', pesosRevisados: true };
    // Longe da prova: Biologia 3 x 0,4 = 1,2 contra História 1 x 0,6 = 0,6.
    expect(ordemDaMissao({ ...base, diasParaProva: 300 }).indexOf('Biologia')).toBeLessThan(
      ordemDaMissao({ ...base, diasParaProva: 300 }).indexOf('História'),
    );
    // Sem a tabela, quem tem mais lacuna (História) vai antes.
    const semTabela = ordemDaMissao({ ...base, pesosRevisados: false });
    expect(semTabela.indexOf('História')).toBeLessThan(semTabela.indexOf('Biologia'));
  });

  it('materiaDaOrdem dá a volta na lista', () => {
    expect(materiaDaOrdem(0, ['A', 'B'])).toBe('A');
    expect(materiaDaOrdem(3, ['A', 'B'])).toBe('B');
  });
});
