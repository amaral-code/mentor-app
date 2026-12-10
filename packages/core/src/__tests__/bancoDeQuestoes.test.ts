import { describe, expect, it } from 'vitest';
import {
  SEM_GABARITO,
  aplicarCorrecao,
  faltamParaIa,
  imagemPermitida,
  juntarPorTopico,
  montarRodada,
  paraQuestaoDoQuiz,
  partesDoTexto,
  semImagens,
  topicosParaConsulta,
  type LinhaQuestaoBanco,
} from '../bancoDeQuestoes';
import type { QuizQuestion } from '../types';

const linha = (over: Partial<LinhaQuestaoBanco> = {}): LinhaQuestaoBanco => ({
  id: 'enem-2023-136',
  ano: 2023,
  fonte: 'ENEM 2023, questão 136',
  materia: 'Matemática',
  topico: 'Funções',
  texto_base: 'Uma loja vende...',
  enunciado: 'Qual o valor?',
  alternativas: [{ texto: '1' }, { texto: '2' }, { texto: '3' }, { texto: '4' }, { texto: '5' }],
  tem_imagem: false,
  dificuldade: 'media',
  ...over,
});

const q = (id: string): QuizQuestion => ({ id, materia: 'Matemática', enunciado: id, alternativas: ['a', 'b'], correta: 0, explicacao: '' });

describe('paraQuestaoDoQuiz', () => {
  it('converte a linha do banco e NUNCA traz gabarito', () => {
    const r = paraQuestaoDoQuiz(linha())!;
    expect(r.alternativas).toEqual(['1', '2', '3', '4', '5']);
    expect(r.correta).toBe(SEM_GABARITO);
    expect(r.corrigidaNoServidor).toBe(true);
    expect(r.textoBase).toBe('Uma loja vende...');
    expect(r.fonte).toBe('ENEM 2023, questão 136');
    expect(r.topico).toBe('Funções');
  });

  it('aceita alternativa em texto puro', () => {
    expect(paraQuestaoDoQuiz(linha({ alternativas: ['a', 'b', 'c', 'd'] }))!.alternativas).toEqual(['a', 'b', 'c', 'd']);
  });

  it('pula a questão que a tela não consegue desenhar', () => {
    expect(paraQuestaoDoQuiz(linha({ alternativas: [{ texto: 'só uma' }] }))).toBeNull();
    expect(paraQuestaoDoQuiz(linha({ alternativas: [{ texto: 'a' }, { texto: '' }] }))).toBeNull();
    expect(paraQuestaoDoQuiz(linha({ alternativas: null }))).toBeNull();
    expect(paraQuestaoDoQuiz(linha({ enunciado: '' }))).toBeNull();
    expect(paraQuestaoDoQuiz(linha({ alternativas: Array(6).fill({ texto: 'x' }) }))).toBeNull();
  });

  it('texto base vazio e tópico nulo somem, dificuldade estranha vira média', () => {
    const r = paraQuestaoDoQuiz(linha({ texto_base: '  ', topico: null, dificuldade: 'xyz' }))!;
    expect(r.textoBase).toBeUndefined();
    expect(r.topico).toBeUndefined();
    expect(r.dificuldade).toBe('media');
  });
});

const FIG = 'https://abc.supabase.co/storage/v1/object/public/questoes/enem/2023/95/a.png';

describe('figuras da questão', () => {
  it('separa texto e figura na ordem', () => {
    expect(partesDoTexto(`Observe o gráfico.\n![grafico](${FIG})\nDepois responda.`)).toEqual([
      { tipo: 'texto', texto: 'Observe o gráfico.' },
      { tipo: 'imagem', url: FIG, descricao: 'grafico' },
      { tipo: 'texto', texto: 'Depois responda.' },
    ]);
    expect(partesDoTexto('')).toEqual([]);
    expect(partesDoTexto(null)).toEqual([]);
    expect(semImagens(`a ![](${FIG}) b`)).toBe('a\nb');
  });

  it('só aceita figura guardada no Supabase, por https', () => {
    expect(imagemPermitida(FIG)).toBe(true);
    expect(imagemPermitida('https://enem.dev/2023/questions/95/a.png')).toBe(false);
    expect(imagemPermitida('http://abc.supabase.co/a.png')).toBe(false);
    expect(imagemPermitida('https://supabase.co.evil.com/a.png')).toBe(false);
    expect(imagemPermitida('javascript:alert(1)')).toBe(false);
  });

  it('alternativa só com figura entra, com a figura ao lado', () => {
    const r = paraQuestaoDoQuiz(
      linha({ alternativas: [{ texto: '', imagem: FIG }, { texto: 'b', imagem: null }], tem_imagem: true }),
    )!;
    expect(r.alternativas).toEqual(['', 'b']);
    expect(r.alternativasImagens).toEqual([FIG, null]);
    expect(paraQuestaoDoQuiz(linha())!.alternativasImagens).toBeUndefined();
  });

  it('pula a questão com figura fora do nosso armazenamento', () => {
    expect(paraQuestaoDoQuiz(linha({ texto_base: '![](https://enem.dev/a.png)' }))).toBeNull();
    expect(paraQuestaoDoQuiz(linha({ alternativas: [{ texto: '', imagem: 'https://enem.dev/a.png' }, { texto: 'b' }] }))).toBeNull();
    expect(paraQuestaoDoQuiz(linha({ enunciado: `Veja ![](${FIG}) e responda.` }))).not.toBeNull();
  });
});

describe('topicosParaConsulta', () => {
  it('Geral ou nada vira uma consulta sem filtro', () => {
    expect(topicosParaConsulta(['Geral'])).toEqual([null]);
    expect(topicosParaConsulta([])).toEqual([null]);
  });
  it('tópicos específicos, sem repetir e sem o Geral', () => {
    expect(topicosParaConsulta(['Funções', 'Geral', 'Funções', 'Probabilidade'])).toEqual(['Funções', 'Probabilidade']);
  });
});

describe('juntarPorTopico', () => {
  it('alterna entre os tópicos, sem repetir, e corta na quantidade', () => {
    const r = juntarPorTopico([[q('a1'), q('a2'), q('a3')], [q('b1'), q('a1')]], 4);
    expect(r.map((x) => x.id)).toEqual(['a1', 'b1', 'a2', 'a3']);
  });
  it('listas vazias dão rodada vazia', () => {
    expect(juntarPorTopico([[], []], 5)).toEqual([]);
    expect(juntarPorTopico([], 5)).toEqual([]);
  });
});

describe('banco e IA na mesma rodada', () => {
  it('a IA só completa o que faltou', () => {
    expect(faltamParaIa(10, 7)).toBe(3);
    expect(faltamParaIa(10, 12)).toBe(0);
    expect(faltamParaIa(5, 0)).toBe(5);
  });
  it('o banco vem primeiro e a rodada corta na quantidade', () => {
    const r = montarRodada([q('banco1'), q('banco2')], [q('ia1'), q('ia2')], 3);
    expect(r.map((x) => x.id)).toEqual(['banco1', 'banco2', 'ia1']);
  });
});

describe('aplicarCorrecao', () => {
  it('põe o gabarito do servidor só na questão respondida, sem mudar o original', () => {
    const lista = [paraQuestaoDoQuiz(linha())!, paraQuestaoDoQuiz(linha({ id: 'outra' }))!];
    const r = aplicarCorrecao(lista, 0, { acertou: false, correta: 3, explicacao: 'Porque sim.' });
    expect(r[0].correta).toBe(3);
    expect(r[0].explicacao).toBe('Porque sim.');
    expect(r[1].correta).toBe(SEM_GABARITO);
    expect(lista[0].correta).toBe(SEM_GABARITO);
  });
  it('sem explicação do servidor, mantém a que havia', () => {
    const lista = [{ ...q('x'), explicacao: 'antiga' }];
    expect(aplicarCorrecao(lista, 0, { acertou: true, correta: 0, explicacao: null })[0].explicacao).toBe('antiga');
  });
});
