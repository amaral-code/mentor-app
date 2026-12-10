/**
 * Questões do banco do ENEM (migration 034), sem nada de rede.
 *
 * Quem fala com o Supabase é `@mentor/api/QuestoesRepository`; aqui fica
 * o que web e app precisam decidir igual: como uma linha do banco vira
 * `QuizQuestion`, como o banco e a IA dividem uma rodada e como a
 * correção do servidor entra na questão.
 *
 * O gabarito NÃO vem do banco no sorteio. A questão nasce com
 * `correta = -1` e `corrigidaNoServidor = true`; a tela só sabe a certa
 * depois de `responder_questao`. Sem isso, o gabarito estaria no
 * navegador e bastaria abrir o console para gabaritar.
 */
import type { QuizQuestion } from './types';

/** Uma linha de `sortear_questoes` (034). */
export interface LinhaQuestaoBanco {
  id: string;
  ano: number | null;
  fonte: string;
  materia: string;
  topico: string | null;
  texto_base: string | null;
  enunciado: string;
  alternativas: unknown;
  tem_imagem: boolean;
  dificuldade: string;
}

export interface CorrecaoDoServidor {
  acertou: boolean;
  correta: number;
  explicacao: string | null;
}

/** Índice que diz "ainda não corrigida". Nunca bate com uma alternativa. */
export const SEM_GABARITO = -1;

function textoDaAlternativa(a: unknown): string {
  if (typeof a === 'string') return a;
  if (a && typeof a === 'object' && 'texto' in a) return String((a as { texto: unknown }).texto ?? '');
  return '';
}

/**
 * Linha do banco para o formato do quiz. Devolve null se a linha não
 * tiver o mínimo para a tela (enunciado e de 2 a 5 alternativas): melhor
 * pular uma questão do que desenhar uma quebrada.
 */
export function paraQuestaoDoQuiz(linha: LinhaQuestaoBanco): QuizQuestion | null {
  const alternativas = Array.isArray(linha.alternativas) ? linha.alternativas.map(textoDaAlternativa) : [];
  if (!linha.enunciado || alternativas.length < 2 || alternativas.length > 5) return null;
  if (alternativas.some((a) => !a.trim())) return null;
  const dificuldade = linha.dificuldade === 'facil' || linha.dificuldade === 'dificil' ? linha.dificuldade : 'media';
  return {
    id: linha.id,
    materia: linha.materia,
    topico: linha.topico ?? undefined,
    textoBase: linha.texto_base?.trim() || undefined,
    enunciado: linha.enunciado,
    alternativas,
    correta: SEM_GABARITO,
    explicacao: '',
    fonte: linha.fonte,
    dificuldade,
    corrigidaNoServidor: true,
  };
}

/**
 * Tópicos que viram consulta ao banco. "Geral" (ou nada escolhido) é
 * uma consulta só, sem filtro: devolve [null].
 */
export function topicosParaConsulta(topicos: string[]): (string | null)[] {
  const especificos = [...new Set(topicos.filter((t) => t && t !== 'Geral'))];
  return especificos.length === 0 ? [null] : especificos;
}

/**
 * Junta o que veio de cada tópico numa rodada só: sem repetir questão,
 * alternando entre os tópicos (para três tópicos não virarem dez
 * questões do primeiro) e cortando na quantidade pedida.
 */
export function juntarPorTopico(listas: QuizQuestion[][], quantidade: number): QuizQuestion[] {
  const vistas = new Set<string>();
  const saida: QuizQuestion[] = [];
  const maior = Math.max(0, ...listas.map((l) => l.length));
  for (let i = 0; i < maior && saida.length < quantidade; i++) {
    for (const lista of listas) {
      const q = lista[i];
      if (!q || vistas.has(q.id)) continue;
      vistas.add(q.id);
      saida.push(q);
      if (saida.length >= quantidade) break;
    }
  }
  return saida;
}

/** Quantas questões a IA ainda precisa gerar depois do banco. */
export function faltamParaIa(quantidade: number, doBanco: number): number {
  return Math.max(0, Math.floor(quantidade) - Math.max(0, doBanco));
}

/**
 * A rodada final: primeiro o banco (questão real, gabarito oficial),
 * depois a IA para completar. Corta na quantidade.
 */
export function montarRodada(doBanco: QuizQuestion[], daIa: QuizQuestion[], quantidade: number): QuizQuestion[] {
  return [...doBanco, ...daIa].slice(0, Math.max(0, Math.floor(quantidade)));
}

/**
 * A correção do servidor entra na questão: a partir daqui a tela, o
 * gabarito final e o placar por tópico leem `correta` como sempre.
 * Não muda o array recebido.
 */
export function aplicarCorrecao(questoes: QuizQuestion[], indice: number, c: CorrecaoDoServidor): QuizQuestion[] {
  return questoes.map((q, i) =>
    i === indice ? { ...q, correta: c.correta, explicacao: c.explicacao?.trim() || q.explicacao } : q,
  );
}
