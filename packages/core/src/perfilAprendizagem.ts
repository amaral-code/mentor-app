/**
 * Perfil de aprendizagem (etapa 3 da personalização).
 *
 * Um resumo curto de como o aluno aproveita melhor o Mentor, montado com
 * o que ele declarou (curso, data da prova) e o que o app observa (votos
 * útil / não útil, horário e duração das sessões). Entra em TODA chamada
 * de IA por dois caminhos:
 *
 *   - `sendToAI` (aiService): `comRegraDeEscrita` acrescenta
 *     `instrucaoDoPerfil(perfilDaSessao())`, no mesmo ponto único da regra
 *     de escrita;
 *   - chat do Mentor (`/api/chat/completions`): o cliente manda só os
 *     CAMPOS (`perfilParaEnvio`), nunca o texto. O servidor valida cada um
 *     contra uma lista fechada e monta as frases ele mesmo
 *     (server/chatPrompt.js), para o cliente não injetar instrução no
 *     system prompt. Há teste provando que os dois textos são iguais.
 *
 * O que NÃO entra, por decisão aprovada: nome, e-mail, escola, texto de
 * conversa, caderno, humor e qualquer dado de saúde. O prompt sai para o
 * provedor de IA.
 */
import { diasAteAProva } from './primeiroAcesso';
import { MIN_RESPOSTAS_TOPICO, resumoPorMateria, rotuloDoDominio, type LinhaDominio, type LinhaProficiencia, type RotuloDominio } from './dominio';

export type Formato = 'curta' | 'media' | 'passo_a_passo';
export type Turno = 'manha' | 'tarde' | 'noite' | 'madrugada';

export interface PerfilAprendizagem {
  formato?: 'curta' | 'passo_a_passo';
  turno?: Turno;
  sessaoMinutos?: number;
  curso?: string;
  diasParaProva?: number;
}

/** O que `minha_personalizacao()` devolve, já normalizado. */
export interface DadosPersonalizacao {
  ligada: boolean;
  grupo: 'personalizado' | 'comparacao';
  /** Fim das 4 semanas do grupo de comparação, ISO. */
  comparacaoAte: string | null;
  curso: string | null;
  dataProva: string | null;
  dominio: LinhaDominio[];
  proficiencia: LinhaProficiencia[];
  votos: { formato: Formato; util: boolean }[];
  estudo: { hora: number | null; em: number; segundos: number }[];
}

/* ------------------------------------------------------------------ */
/* Leitura da resposta do banco                                        */
/* ------------------------------------------------------------------ */

const FORMATOS: Formato[] = ['curta', 'media', 'passo_a_passo'];
const num = (v: unknown, padrao = 0) => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : padrao;
};

/**
 * Mesma limpeza de `limparTextoLivre` (server/chatPrompt.js): sem quebra
 * de linha nem símbolo, 60 caracteres. O curso é digitado pelo aluno e
 * vai para o prompt; e os dois lados precisam montar o mesmo texto.
 */
export function limparTextoLivre(valor: unknown, max = 60): string {
  return String(valor ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^A-Za-zÀ-ÿ0-9 ._-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
const lista = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/** Normaliza o jsonb de `minha_personalizacao()`. Campo estranho vira o padrão, nunca erro. */
export function lerPersonalizacao(bruto: unknown): DadosPersonalizacao {
  const o = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  return {
    ligada: o.ligada !== false,
    grupo: o.grupo === 'comparacao' ? 'comparacao' : 'personalizado',
    comparacaoAte: typeof o.comparacao_ate === 'string' ? o.comparacao_ate : null,
    curso: typeof o.curso === 'string' && o.curso.trim() ? o.curso.trim() : null,
    dataProva: typeof o.data_prova === 'string' ? o.data_prova : null,
    dominio: lista(o.dominio).map((d) => ({
      materia: String(d.materia ?? ''),
      topico: String(d.topico ?? ''),
      p: num(d.p, 0.25),
      respostas: num(d.respostas),
      acertos: num(d.acertos),
    })),
    proficiencia: lista(o.proficiencia).map((p) => ({ materia: String(p.materia ?? ''), theta: num(p.theta), respostas: num(p.respostas) })),
    votos: lista(o.votos)
      .filter((v) => FORMATOS.includes(v.formato as Formato))
      .map((v) => ({ formato: v.formato as Formato, util: v.util === true })),
    estudo: lista(o.estudo).map((e) => ({
      hora: e.hora === null || e.hora === undefined ? null : num(e.hora),
      em: num(e.em),
      segundos: num(e.segundos),
    })),
  };
}

/** Personalização em uso: o aluno não desligou e não está no grupo de comparação. */
export function personalizacaoAtiva(d: Pick<DadosPersonalizacao, 'ligada' | 'grupo'> | null): boolean {
  return !!d && d.ligada && d.grupo === 'personalizado';
}

/* ------------------------------------------------------------------ */
/* Sinais observados                                                   */
/* ------------------------------------------------------------------ */

/**
 * Formato de uma resposta do Mentor, no momento do voto. Três ou mais
 * passos numerados é passo a passo; até 450 caracteres sem passos é curta.
 */
export function formatoDaResposta(texto: string): Formato {
  const passos = (texto.match(/^\s*\d+[.)]\s/gm) ?? []).length;
  if (passos >= 3) return 'passo_a_passo';
  if (texto.trim().length <= 450) return 'curta';
  return 'media';
}

/**
 * Formato preferido pelos votos. Taxa de "útil" com suavização (u+1)/(n+2):
 * com 1 voto só, nada se conclui. Precisa de 4 votos entre curta e passo a
 * passo e 0,2 de diferença entre as taxas.
 */
export function formatoPreferido(votos: { formato: Formato; util: boolean }[]): 'curta' | 'passo_a_passo' | undefined {
  const taxa = (f: Formato) => {
    const doFormato = votos.filter((v) => v.formato === f);
    const uteis = doFormato.filter((v) => v.util).length;
    return { n: doFormato.length, t: (uteis + 1) / (doFormato.length + 2) };
  };
  const curta = taxa('curta');
  const passo = taxa('passo_a_passo');
  if (curta.n + passo.n < 4) return undefined;
  if (curta.t - passo.t >= 0.2) return 'curta';
  if (passo.t - curta.t >= 0.2) return 'passo_a_passo';
  return undefined;
}

export function turnoDaHora(hora: number): Turno {
  if (hora >= 5 && hora < 12) return 'manha';
  if (hora >= 12 && hora < 18) return 'tarde';
  if (hora >= 18) return 'noite';
  return 'madrugada';
}

/** Turno em que o aluno mais estuda: 20 registros com hora, e o turno com metade ou mais deles. */
export function turnoPreferido(estudo: { hora: number | null }[]): Turno | undefined {
  const horas = estudo.map((e) => e.hora).filter((h): h is number => h !== null && h >= 0 && h <= 23);
  if (horas.length < 20) return undefined;
  const contagem = new Map<Turno, number>();
  for (const h of horas) contagem.set(turnoDaHora(h), (contagem.get(turnoDaHora(h)) ?? 0) + 1);
  const [turno, n] = [...contagem.entries()].sort((a, b) => b[1] - a[1])[0];
  return n / horas.length >= 0.5 ? turno : undefined;
}

/** Intervalo sem atividade que separa duas sessões. */
export const PAUSA_ENTRE_SESSOES_S = 30 * 60;

/**
 * Duração típica da sessão, em minutos (mediana, arredondada a 5).
 * Sessão = registros com menos de 30 minutos entre si. Precisa de 3.
 */
export function sessaoTipica(estudo: { em: number; segundos: number }[]): number | undefined {
  const ordenados = [...estudo].filter((e) => e.em > 0).sort((a, b) => a.em - b.em);
  const duracoes: number[] = [];
  let inicio: number | null = null;
  let fim = 0;
  for (const e of ordenados) {
    if (inicio === null || e.em - fim > PAUSA_ENTRE_SESSOES_S) {
      if (inicio !== null) duracoes.push(fim - inicio);
      inicio = e.em;
    }
    fim = Math.max(fim, e.em + Math.max(e.segundos, 0));
  }
  if (inicio !== null) duracoes.push(fim - inicio);
  if (duracoes.length < 3) return undefined;
  duracoes.sort((a, b) => a - b);
  const meio = Math.floor(duracoes.length / 2);
  const mediana = duracoes.length % 2 ? duracoes[meio] : (duracoes[meio - 1] + duracoes[meio]) / 2;
  return Math.min(Math.max(Math.round(mediana / 60 / 5) * 5, 5), 180);
}

/** Junta declarado e observado. Só entra o que tem base suficiente. */
export function montarPerfil(d: DadosPersonalizacao, hoje: Date = new Date()): PerfilAprendizagem {
  const perfil: PerfilAprendizagem = {};
  const formato = formatoPreferido(d.votos);
  if (formato) perfil.formato = formato;
  const turno = turnoPreferido(d.estudo);
  if (turno) perfil.turno = turno;
  const sessao = sessaoTipica(d.estudo);
  if (sessao) perfil.sessaoMinutos = sessao;
  const curso = limparTextoLivre(d.curso);
  if (curso) perfil.curso = curso;
  const dias = diasAteAProva(d.dataProva, hoje);
  if (dias !== null && dias >= 0) perfil.diasParaProva = dias;
  return perfil;
}

/* ------------------------------------------------------------------ */
/* Textos                                                              */
/* ------------------------------------------------------------------ */

const NOME_DO_TURNO: Record<Turno, string> = { manha: 'de manhã', tarde: 'à tarde', noite: 'à noite', madrugada: 'de madrugada' };

/** Frases para a tela "O que o Mentor sabe sobre mim". */
export function frasesParaOAluno(p: PerfilAprendizagem): string[] {
  const frases: string[] = [];
  if (p.formato === 'curta') frases.push('Você aproveita melhor respostas curtas e diretas.');
  if (p.formato === 'passo_a_passo') frases.push('Você aproveita melhor explicações passo a passo.');
  if (p.turno) frases.push(`Você costuma estudar ${NOME_DO_TURNO[p.turno]}.`);
  if (p.sessaoMinutos) frases.push(`Suas sessões de estudo duram uns ${p.sessaoMinutos} minutos.`);
  if (p.curso) frases.push(`Sua meta é ${p.curso}.`);
  if (p.diasParaProva !== undefined) frases.push(p.diasParaProva === 0 ? 'A prova é hoje.' : `Faltam ${p.diasParaProva} dias para a prova.`);
  return frases;
}

/**
 * Linhas do perfil para o system prompt. O MESMO texto é montado pelo
 * servidor para o chat (server/chatPrompt.js, `instrucaoDoPerfilChat`).
 */
export function linhasDoPerfil(p: PerfilAprendizagem): string[] {
  const linhas: string[] = [];
  if (p.formato === 'curta') linhas.push('Prefere respostas curtas e diretas: vá ao ponto, com no máximo um exemplo.');
  if (p.formato === 'passo_a_passo') linhas.push('Prefere explicação passo a passo, em etapas numeradas.');
  if (p.turno) linhas.push(`Costuma estudar ${NOME_DO_TURNO[p.turno]}.`);
  if (p.sessaoMinutos) linhas.push(`Sessões de cerca de ${p.sessaoMinutos} minutos: proponha atividades que caibam nesse tempo.`);
  if (p.curso) linhas.push(`Quer cursar ${p.curso}: quando ajudar, use exemplos ligados a essa área.`);
  if (p.diasParaProva !== undefined) linhas.push(`Faltam ${p.diasParaProva} dias para a prova.`);
  return linhas;
}

export function instrucaoDoPerfil(p: PerfilAprendizagem | null): string | null {
  if (!p) return null;
  const linhas = linhasDoPerfil(p);
  if (linhas.length === 0) return null;
  return ['PERFIL DO ALUNO (ajuste o jeito de explicar, sem dizer que sabe disso):', ...linhas.map((l) => `• ${l}`)].join('\n');
}

/* ------------------------------------------------------------------ */
/* Perfil da sessão                                                    */
/* ------------------------------------------------------------------ */

let perfilAtual: PerfilAprendizagem | null = null;

/** Chamado pela store depois de carregar; null ao sair ou desligar. */
export function definirPerfilDaSessao(p: PerfilAprendizagem | null): void {
  perfilAtual = p && Object.keys(p).length > 0 ? { ...p } : null;
}

export function perfilDaSessao(): PerfilAprendizagem | null {
  return perfilAtual;
}

/** Só os campos que o servidor aceita, para o corpo de `/api/chat/completions`. */
export function perfilParaEnvio(p: PerfilAprendizagem | null = perfilAtual): PerfilAprendizagem | undefined {
  if (!p) return undefined;
  const envio: PerfilAprendizagem = {};
  if (p.formato) envio.formato = p.formato;
  if (p.turno) envio.turno = p.turno;
  if (p.sessaoMinutos) envio.sessaoMinutos = p.sessaoMinutos;
  if (p.curso) envio.curso = p.curso;
  if (p.diasParaProva !== undefined) envio.diasParaProva = p.diasParaProva;
  return Object.keys(envio).length > 0 ? envio : undefined;
}

/* ------------------------------------------------------------------ */
/* Tela "O que o Mentor sabe sobre mim" (web e app)                    */
/* ------------------------------------------------------------------ */

export interface MateriaNaTela {
  materia: string;
  /** 0 a 100, ou null com poucos dados. */
  pct: number | null;
  rotulo: RotuloDominio;
  fortes: string[];
  fracos: string[];
}

export interface TelaPersonalizacao {
  estado: 'ligada' | 'desligada' | 'comparacao';
  /** Frase do topo, conforme o estado. */
  aviso: string;
  frases: string[];
  materias: MateriaNaTela[];
}

const diaMes = (iso: string | null): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export function montarTelaPersonalizacao(d: DadosPersonalizacao, hoje: Date = new Date()): TelaPersonalizacao {
  const estado = d.grupo === 'comparacao' ? 'comparacao' : d.ligada ? 'ligada' : 'desligada';
  const ate = diaMes(d.comparacaoAte);
  const aviso =
    estado === 'comparacao'
      ? `Você está no grupo que usa o app sem personalização${ate ? ` até ${ate}` : ''}. É assim que medimos se ela ajuda de verdade. Seu mapa continua sendo montado.`
      : estado === 'desligada'
        ? 'A personalização está desligada. O quiz, a floresta e o Mentor funcionam como antes, para todo mundo igual.'
        : 'O Mentor usa isto para escolher suas questões, a ordem das matérias e o jeito de explicar. Pais, professores e escola não veem esta tela.';
  const materias = resumoPorMateria(d.dominio).map((r) => ({
    materia: r.materia,
    pct: r.dominio === null ? null : Math.round(r.dominio * 100),
    rotulo: r.dominio === null ? ('Poucos dados' as const) : rotuloDoDominio({ p: r.dominio, respostas: MIN_RESPOSTAS_TOPICO }),
    fortes: r.fortes,
    fracos: r.fracos,
  }));
  return { estado, aviso, frases: frasesParaOAluno(montarPerfil(d, hoje)), materias };
}
