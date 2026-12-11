/**
 * Banco de questões do ENEM (migration 034).
 *
 * Duas chamadas, as duas por função do banco:
 *   - `sortear_questoes`: a rodada, SEM gabarito, sem repetir o que o
 *     aluno viu há pouco (acertada some por 30 dias, errada volta em 1);
 *   - `responder_questao`: corrige no servidor e só então devolve a certa.
 *
 * Leitura que falha vira lista vazia (o quiz cai na IA, como antes da
 * 034). Correção que falha PROPAGA: a tela precisa saber que a resposta
 * não foi corrigida para deixar o aluno tentar de novo.
 */
import {
  juntarPorTopico,
  paraQuestaoDoQuiz,
  topicosParaConsulta,
  type CorrecaoDoServidor,
  type LinhaQuestaoBanco,
} from '@mentor/core/bancoDeQuestoes';
import type { QuizQuestion } from '@mentor/core/types';
import { clienteAtivo, exigir, falhou, getSupabase } from './supabaseHelpers';

export class QuestoesRepository {
  /**
   * Questões da matéria. Com mais de um tópico, uma consulta por tópico
   * (em paralelo), alternando entre eles na rodada final.
   */
  async sortear(materia: string, quantidade: number, topicos: string[] = []): Promise<QuizQuestion[]> {
    if (!clienteAtivo() || quantidade <= 0) return [];
    const sb = getSupabase()!;
    const consultas = topicosParaConsulta(topicos);
    const listas = await Promise.all(
      consultas.map(async (topico) => {
        const { data, error } = await sb.rpc('sortear_questoes', {
          p_materia: materia,
          p_quantidade: quantidade,
          // A tela desenha figura desde que elas foram para o Storage; a
          // que ainda aponta para fora é descartada em paraQuestaoDoQuiz.
          p_com_imagem: true,
          ...(topico ? { p_topico: topico } : {}),
        });
        if (error) {
          falhou('sortear_questoes', error);
          return [];
        }
        return ((data ?? []) as LinhaQuestaoBanco[])
          .map(paraQuestaoDoQuiz)
          .filter((q): q is QuizQuestion => q !== null);
      }),
    );
    return juntarPorTopico(listas, quantidade);
  }

  /** Corrige a resposta no servidor. Lança erro se não conseguir. */
  async responder(questaoId: string, alternativa: number, tempoSegundos: number): Promise<CorrecaoDoServidor> {
    const sb = getSupabase();
    if (!clienteAtivo() || !sb) throw new Error('Sem conexão com o servidor para corrigir.');
    const { data, error } = await sb.rpc('responder_questao', {
      p_questao: questaoId,
      p_alternativa: alternativa,
      p_tempo: Math.max(0, Math.min(900, Math.round(tempoSegundos))),
    });
    if (error) exigir('responder_questao', error);
    const linha = Array.isArray(data) ? data[0] : data;
    if (!linha) throw new Error('responder_questao: resposta vazia');
    return { acertou: linha.acertou, correta: linha.correta, explicacao: linha.explicacao ?? null };
  }
}

export const questoesRepository = new QuestoesRepository();
