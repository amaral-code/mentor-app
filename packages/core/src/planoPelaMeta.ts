/**
 * Ordem das matérias pela meta do aluno (etapa 2 da personalização).
 *
 * A missão de cada árvore da Floresta do dia pega uma matéria. Antes ela
 * ia só pela que o aluno mais erra no aparelho. Agora a prioridade é:
 *
 *     prioridade = peso da área no curso ^ urgência × lacuna na matéria
 *
 *   - lacuna: 1 menos o domínio medido no servidor (035); sem medida, o
 *     acerto do quiz guardado no aparelho; sem nada, 0,5 (não sabemos, e
 *     matéria nunca vista também merece uma árvore);
 *   - peso: quanto a área conta no curso desejado (Medicina puxa
 *     Natureza, Direito puxa Humanas e Redação);
 *   - urgência: 1 até seis meses da prova, subindo até 2 no dia dela.
 *     Perto da prova, a área que mais pesa no curso manda mais.
 *
 * PESOS DESLIGADOS ATÉ A REVISÃO. A tabela abaixo foi escrita a partir do
 * que é comum no SISU, sem revisão de professor. O dono aprovou que ela
 * só vá para o ar depois dessa revisão: enquanto `PESOS_REVISADOS` for
 * false, todo curso tem peso 1 e só a lacuna e a prova contam. Revisou?
 * Troque a constante para true.
 */
import { MATERIAS_DA_MISSAO } from './sessaoQuiz';

export const PESOS_REVISADOS = false;

export type Area = 'linguagens' | 'humanas' | 'natureza' | 'matematica' | 'redacao';

export const AREA_DA_MATERIA: Record<string, Area> = {
  Português: 'linguagens',
  Inglês: 'linguagens',
  Espanhol: 'linguagens',
  Redação: 'redacao',
  História: 'humanas',
  Geografia: 'humanas',
  Filosofia: 'humanas',
  Sociologia: 'humanas',
  Biologia: 'natureza',
  Física: 'natureza',
  Química: 'natureza',
  Matemática: 'matematica',
};

export type Pesos = Record<Area, number>;

const IGUAIS: Pesos = { linguagens: 1, humanas: 1, natureza: 1, matematica: 1, redacao: 1 };

/**
 * Pesos relativos por família de curso. As palavras são procuradas no
 * começo de palavra do curso digitado, sem acento e sem caixa
 * ("Engenharia Civil" acha "engenharia"). A primeira família que casar vale.
 */
export const PESOS_POR_CURSO: { nome: string; palavras: string[]; pesos: Pesos }[] = [
  {
    nome: 'Saúde',
    palavras: ['medicina', 'enfermagem', 'odontologia', 'farmacia', 'biomedicina', 'nutricao', 'fisioterapia', 'veterinaria', 'biologia', 'ciencias biologicas'],
    pesos: { natureza: 3, matematica: 2, linguagens: 1.5, humanas: 1, redacao: 2 },
  },
  {
    nome: 'Exatas',
    palavras: ['engenharia', 'computacao', 'sistemas de informacao', 'matematica', 'fisica', 'quimica', 'estatistica', 'arquitetura'],
    pesos: { matematica: 3, natureza: 2.5, linguagens: 1, humanas: 1, redacao: 1.5 },
  },
  {
    nome: 'Humanas e Direito',
    palavras: ['direito', 'relacoes internacionais', 'ciencias sociais', 'historia', 'filosofia', 'geografia', 'psicologia', 'servico social'],
    pesos: { humanas: 3, linguagens: 2.5, redacao: 2.5, matematica: 1, natureza: 1 },
  },
  {
    nome: 'Linguagens e Comunicação',
    palavras: ['letras', 'jornalismo', 'publicidade', 'comunicacao', 'cinema', 'design'],
    pesos: { linguagens: 3, redacao: 2.5, humanas: 2, matematica: 1, natureza: 1 },
  },
  {
    nome: 'Negócios',
    palavras: ['administracao', 'economia', 'contabeis', 'ciencias contabeis', 'gestao'],
    pesos: { matematica: 2.5, humanas: 2, linguagens: 1.5, redacao: 1.5, natureza: 1 },
  },
];

const semAcento = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Pesos do curso digitado. Curso desconhecido, vazio ou tabela não revisada: todos 1. */
export function pesosDoCurso(curso: string | null | undefined, revisados: boolean = PESOS_REVISADOS): Pesos {
  if (!revisados || !curso) return IGUAIS;
  const texto = ` ${semAcento(curso)}`;
  const familia = PESOS_POR_CURSO.find((f) => f.palavras.some((p) => texto.includes(` ${p}`)));
  return familia?.pesos ?? IGUAIS;
}

/** 1 até 180 dias da prova; sobe em linha reta até 2 no dia. Sem data: 1. */
export function urgencia(diasParaProva: number | null | undefined): number {
  if (diasParaProva === null || diasParaProva === undefined || !Number.isFinite(diasParaProva)) return 1;
  return 1 + Math.min(Math.max((180 - diasParaProva) / 180, 0), 1);
}

export interface EntradaOrdem {
  /** Domínio medido no servidor, 0 a 1, por matéria. Matéria ausente ou null: sem medida. */
  dominio: Record<string, number | null | undefined>;
  /** Acerto do quiz guardado no aparelho, 0 a 100. */
  acertoLocal: { materia: string; pct: number }[];
  curso?: string | null;
  diasParaProva?: number | null;
  /** Para teste: a tabela de pesos vale mesmo sem revisão. */
  pesosRevisados?: boolean;
}

export function lacuna(materia: string, e: Pick<EntradaOrdem, 'dominio' | 'acertoLocal'>): number {
  const medido = e.dominio[materia];
  if (typeof medido === 'number' && Number.isFinite(medido)) return 1 - medido;
  const local = e.acertoLocal.find((a) => a.materia === materia);
  if (local) return 1 - Math.min(Math.max(local.pct, 0), 100) / 100;
  return 0.5;
}

/**
 * Matérias da missão em ordem de prioridade. Empate fica na ordem da
 * lista do quiz, para a floresta não trocar de matéria a cada render.
 */
export function ordemDaMissao(e: EntradaOrdem): string[] {
  const pesos = pesosDoCurso(e.curso, e.pesosRevisados ?? PESOS_REVISADOS);
  const exp = urgencia(e.diasParaProva);
  const materias = MATERIAS_DA_MISSAO.filter((m) => m !== 'Redação');
  return materias
    .map((materia, i) => {
      const area = AREA_DA_MATERIA[materia] ?? 'linguagens';
      return { materia, i, prioridade: Math.pow(pesos[area], exp) * lacuna(materia, e) };
    })
    .sort((a, b) => b.prioridade - a.prioridade || a.i - b.i)
    .map((x) => x.materia);
}

/** Matéria da árvore de índice `indice`, dando a volta na lista. */
export function materiaDaOrdem(indice: number, ordem: string[]): string {
  return ordem[((indice % ordem.length) + ordem.length) % ordem.length];
}
