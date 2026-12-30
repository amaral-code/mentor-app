/**
 * Personalização (migration 035): mapa do que o aluno sabe, perfil de
 * aprendizagem e o controle dele.
 *
 * Tudo por função do banco. O mapa é gravado DENTRO de
 * `responder_questao`; daqui o cliente só lê, vota e liga ou desliga.
 * Leitura que falha devolve null (a tela segue sem personalização);
 * escrita que falha propaga, para a tela desfazer o que mostrou.
 */
import { lerPersonalizacao, type DadosPersonalizacao, type Formato } from '@mentor/core/perfilAprendizagem';
import { clienteAtivo, exigir, falhou, getSupabase } from './supabaseHelpers';

export class PersonalizacaoRepository {
  async carregar(): Promise<DadosPersonalizacao | null> {
    const sb = getSupabase();
    if (!clienteAtivo() || !sb) return null;
    const { data, error } = await sb.rpc('minha_personalizacao');
    if (error) {
      falhou('minha_personalizacao', error);
      return null;
    }
    return lerPersonalizacao(data);
  }

  async avaliar(mensagemId: string, util: boolean, formato: Formato): Promise<void> {
    const sb = getSupabase();
    if (!clienteAtivo() || !sb) throw new Error('Sem conexão com o servidor.');
    const { error } = await sb.rpc('avaliar_resposta_mentor', {
      p_mensagem: mensagemId.slice(0, 80),
      p_util: util,
      p_formato: formato,
    });
    if (error) exigir('avaliar_resposta_mentor', error);
  }

  async definirLigada(ligada: boolean): Promise<boolean> {
    const sb = getSupabase();
    if (!clienteAtivo() || !sb) throw new Error('Sem conexão com o servidor.');
    const { data, error } = await sb.rpc('definir_personalizacao', { p_ligada: ligada });
    if (error) exigir('definir_personalizacao', error);
    return data !== false;
  }

  async apagar(): Promise<void> {
    const sb = getSupabase();
    if (!clienteAtivo() || !sb) throw new Error('Sem conexão com o servidor.');
    const { error } = await sb.rpc('apagar_meu_perfil_aprendizagem');
    if (error) exigir('apagar_meu_perfil_aprendizagem', error);
  }
}

export const personalizacaoRepository = new PersonalizacaoRepository();
