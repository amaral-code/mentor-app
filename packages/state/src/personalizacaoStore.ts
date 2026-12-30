import { create } from 'zustand';
import { personalizacaoRepository } from '@mentor/api/PersonalizacaoRepository';
import { resumoPorMateria } from '@mentor/core/dominio';
import {
  definirPerfilDaSessao,
  formatoDaResposta,
  montarPerfil,
  personalizacaoAtiva,
  type DadosPersonalizacao,
  type PerfilAprendizagem,
} from '@mentor/core/perfilAprendizagem';
import { diasAteAProva } from '@mentor/core/primeiroAcesso';
import { ordemDaMissao } from '@mentor/core/planoPelaMeta';

/**
 * Personalização do aluno (migration 035), compartilhada pelo web e pelo app.
 *
 * Carrega uma vez no login (`carregarDadosDoUsuario`) e mantém o perfil da
 * sessão do `@mentor/core` em dia: é ele que entra em toda chamada de IA.
 * Desligada, no grupo de comparação ou sem login, o perfil da sessão é
 * null e a IA fala como antes.
 */
export interface PersonalizacaoState {
  dados: DadosPersonalizacao | null;
  perfil: PerfilAprendizagem;
  carregado: boolean;
  /** Votos dados nesta sessão, por id da mensagem, para o botão ficar marcado. */
  votos: Record<string, boolean>;
  carregar: () => Promise<void>;
  /** Liga ou desliga. Devolve false se o servidor recusou. */
  alternar: (ligada: boolean) => Promise<boolean>;
  apagar: () => Promise<boolean>;
  /** Voto útil / não útil numa resposta do Mentor. */
  avaliar: (mensagemId: string, texto: string, util: boolean) => Promise<boolean>;
  limpar: () => void;
}

const VAZIO = { dados: null, perfil: {}, carregado: false, votos: {} };

/** Aplica no core o perfil que a IA deve receber. */
function aplicar(dados: DadosPersonalizacao | null): PerfilAprendizagem {
  const perfil = dados ? montarPerfil(dados) : {};
  definirPerfilDaSessao(personalizacaoAtiva(dados) ? perfil : null);
  return perfil;
}

export const usePersonalizacaoStore = create<PersonalizacaoState>((set, get) => ({
  ...VAZIO,

  carregar: async () => {
    const dados = await personalizacaoRepository.carregar();
    set({ dados, perfil: aplicar(dados), carregado: true });
  },

  alternar: async (ligada) => {
    const antes = get().dados;
    if (!antes) return false;
    const depois = { ...antes, ligada };
    set({ dados: depois, perfil: aplicar(depois) });
    try {
      await personalizacaoRepository.definirLigada(ligada);
      return true;
    } catch {
      set({ dados: antes, perfil: aplicar(antes) });
      return false;
    }
  },

  apagar: async () => {
    try {
      await personalizacaoRepository.apagar();
    } catch {
      return false;
    }
    const antes = get().dados;
    const depois = antes ? { ...antes, dominio: [], proficiencia: [], votos: [] } : null;
    set({ dados: depois, perfil: aplicar(depois), votos: {} });
    return true;
  },

  avaliar: async (mensagemId, texto, util) => {
    const formato = formatoDaResposta(texto);
    const anterior = get().votos[mensagemId];
    set({ votos: { ...get().votos, [mensagemId]: util } });
    try {
      await personalizacaoRepository.avaliar(mensagemId, util, formato);
    } catch {
      const votos = { ...get().votos };
      if (anterior === undefined) delete votos[mensagemId];
      else votos[mensagemId] = anterior;
      set({ votos });
      return false;
    }
    // O voto entra no perfil já, sem esperar o próximo login.
    const dados = get().dados;
    if (dados) {
      const depois = { ...dados, votos: [...dados.votos, { formato, util }] };
      set({ dados: depois, perfil: aplicar(depois) });
    }
    return true;
  },

  limpar: () => {
    definirPerfilDaSessao(null);
    set({ ...VAZIO });
  },
}));

/** Domínio médio por matéria (0 a 1), para a ordem da Floresta do dia. */
export function dominioPorMateria(dados: DadosPersonalizacao | null): Record<string, number | null> {
  const mapa: Record<string, number | null> = {};
  for (const r of resumoPorMateria(dados?.dominio ?? [])) mapa[r.materia] = r.dominio;
  return mapa;
}

/** Dias até a prova pelo que o servidor devolveu, ou null. */
export function diasParaProva(dados: DadosPersonalizacao | null): number | null {
  return diasAteAProva(dados?.dataProva ?? null);
}

/**
 * Ordem das matérias da Floresta do dia pela meta (etapa 2), ou null
 * quando a personalização não está em uso: aí a floresta segue a regra
 * antiga (a matéria que o aluno mais erra no aparelho).
 */
export function ordemDaMissaoDoAluno(
  dados: DadosPersonalizacao | null,
  acertoLocal: { materia: string; pct: number }[],
): string[] | null {
  if (!dados || !personalizacaoAtiva(dados)) return null;
  return ordemDaMissao({ dominio: dominioPorMateria(dados), acertoLocal, curso: dados.curso, diasParaProva: diasParaProva(dados) });
}
