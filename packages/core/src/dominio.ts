/**
 * Mapa do que o aluno sabe (migration 035).
 *
 * Duas medidas, atualizadas a cada resposta do banco de questões:
 *
 *   1. Proficiência por matéria e dificuldade por questão, no estilo Elo
 *      do xadrez (é o modelo de Rasch com atualização online). Acertar
 *      uma questão que quase ninguém acerta sobe mais; a própria questão
 *      fica mais fácil ou mais difícil conforme os alunos respondem.
 *   2. Domínio por tópico, por knowledge tracing bayesiano (BKT): a chance
 *      de o aluno já ter aprendido aquele tópico, revista pela resposta.
 *
 * QUEM GRAVA É O BANCO. Estas funções são o espelho exato do SQL da 035
 * (`_prob_acerto`, `_fator_k`, `_dominio_apos` e `_registrar_aprendizado`):
 * servem para a tela explicar o número e para o teste provar que os dois
 * lados dão o mesmo resultado (supabase/__tests__/migracoes.test.mjs). Se
 * mudar uma constante aqui, mude lá, ou o teste de equivalência quebra.
 * O cliente nunca grava domínio: daria para se dar "Dominado" pelo console.
 */

/** Chance inicial de já saber um tópico nunca respondido. */
export const P_INICIAL = 0.25;
/** Chance de aprender o tópico só por ter praticado uma questão dele. */
export const P_APRENDE = 0.08;
/** Abaixo disto (com respostas suficientes) o tópico conta como fraco. */
export const LIMITE_FRACO = 0.6;
export const LIMITE_DOMINADO = 0.8;
/** Respostas no tópico antes de chamá-lo de fraco ou dominado. */
export const MIN_RESPOSTAS_TOPICO = 3;
/**
 * Respostas na matéria antes de o sorteio mudar. Com menos que isso o
 * mapa ainda erra feio sobre o aluno, e o sorteio fica como era.
 */
export const MIN_RESPOSTAS_MATERIA = 10;
/** Resposta certa em menos tempo que isto conta como possível chute. */
export const SEGUNDOS_DE_CHUTE = 8;
/** Faixa de acerto esperado onde se aprende mais: nem fácil nem impossível. */
export const FAIXA_IDEAL = { min: 0.6, max: 0.8, alvo: 0.7 } as const;

const limitar = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);

/** Chance de acerto de um aluno com proficiência `theta` numa questão de dificuldade `d`. */
export function probAcerto(theta: number, d: number): number {
  return 1 / (1 + Math.exp(-(theta - d)));
}

/** Passo do Elo: grande no começo, menor conforme as respostas se acumulam. */
export function fatorK(respostas: number): number {
  return 0.4 / (1 + 0.05 * Math.max(respostas, 0));
}

/** Dificuldade de partida de uma questão importada, pelo rótulo que ela traz. */
export function dificuldadeInicial(rotulo: string | null | undefined): number {
  if (rotulo === 'facil') return -1;
  if (rotulo === 'dificil') return 1;
  return 0;
}

export interface ResultadoElo {
  theta: number;
  dificuldade: number;
  esperado: number;
}

/** Atualiza proficiência do aluno e dificuldade da questão depois de uma resposta. */
export function atualizarElo(
  theta: number,
  respostasAluno: number,
  dificuldade: number,
  respostasQuestao: number,
  acertou: boolean,
): ResultadoElo {
  const esperado = probAcerto(theta, dificuldade);
  const r = acertou ? 1 : 0;
  return {
    theta: limitar(theta + fatorK(respostasAluno) * (r - esperado), -4, 4),
    dificuldade: limitar(dificuldade - fatorK(respostasQuestao) * (r - esperado), -4, 4),
    esperado,
  };
}

/**
 * Chute e deslize do BKT, conforme a questão e o tempo.
 *
 * Questão fácil para o aluno: acertar diz pouco (chute alto). Questão
 * difícil: errar diz pouco (deslize alto). Certa em menos de 8 segundos
 * pode ter sido chute, então pesa menos.
 */
export function chuteEDeslize(esperado: number, tempoSegundos: number): { chute: number; deslize: number } {
  let chute = limitar(0.2 + 0.3 * (esperado - 0.5), 0.1, 0.35);
  if (tempoSegundos > 0 && tempoSegundos < SEGUNDOS_DE_CHUTE) chute = Math.max(chute, 0.5);
  const deslize = limitar(0.1 + 0.2 * (0.5 - esperado), 0.05, 0.25);
  return { chute, deslize };
}

/** Domínio do tópico depois de uma resposta (BKT com aprendizado por prática). */
export function dominioApos(p: number, acertou: boolean, esperado: number, tempoSegundos: number): number {
  const { chute, deslize } = chuteEDeslize(esperado, tempoSegundos);
  const posterior = acertou
    ? (p * (1 - deslize)) / (p * (1 - deslize) + (1 - p) * chute)
    : (p * deslize) / (p * deslize + (1 - p) * (1 - chute));
  return limitar(posterior + (1 - posterior) * P_APRENDE, 0.01, 0.99);
}

/* ------------------------------------------------------------------ */
/* Leitura para a tela                                                 */
/* ------------------------------------------------------------------ */

export interface LinhaDominio {
  materia: string;
  topico: string;
  p: number;
  respostas: number;
  acertos: number;
}

export interface LinhaProficiencia {
  materia: string;
  theta: number;
  respostas: number;
}

export type RotuloDominio = 'Dominado' | 'Quase lá' | 'Precisa de reforço' | 'Poucos dados';

export function rotuloDoDominio(l: Pick<LinhaDominio, 'p' | 'respostas'>): RotuloDominio {
  if (l.respostas < MIN_RESPOSTAS_TOPICO) return 'Poucos dados';
  if (l.p >= LIMITE_DOMINADO) return 'Dominado';
  if (l.p >= LIMITE_FRACO) return 'Quase lá';
  return 'Precisa de reforço';
}

export function topicoFraco(l: Pick<LinhaDominio, 'p' | 'respostas'>): boolean {
  return l.respostas >= MIN_RESPOSTAS_TOPICO && l.p < LIMITE_FRACO;
}

export interface ResumoMateria {
  materia: string;
  /** Média do domínio, ponderada por respostas, só dos tópicos com dados suficientes. Null sem nenhum. */
  dominio: number | null;
  respostas: number;
  fortes: string[];
  fracos: string[];
}

/**
 * Uma linha por matéria para "o que eu domino": a média dos tópicos
 * medidos e até três fortes e três fracos. Tópico com menos de 3
 * respostas não entra em nenhuma lista: um acerto só não é domínio.
 */
export function resumoPorMateria(linhas: LinhaDominio[]): ResumoMateria[] {
  const porMateria = new Map<string, LinhaDominio[]>();
  for (const l of linhas) {
    const lista = porMateria.get(l.materia) ?? [];
    lista.push(l);
    porMateria.set(l.materia, lista);
  }
  const resumo: ResumoMateria[] = [];
  for (const [materia, lista] of porMateria) {
    const medidos = lista.filter((l) => l.respostas >= MIN_RESPOSTAS_TOPICO);
    const peso = medidos.reduce((s, l) => s + l.respostas, 0);
    const dominio = peso > 0 ? medidos.reduce((s, l) => s + l.p * l.respostas, 0) / peso : null;
    const ordenados = [...medidos].sort((a, b) => b.p - a.p);
    resumo.push({
      materia,
      dominio,
      respostas: lista.reduce((s, l) => s + l.respostas, 0),
      fortes: ordenados.filter((l) => l.p >= LIMITE_DOMINADO).slice(0, 3).map((l) => l.topico),
      fracos: [...ordenados].reverse().filter((l) => l.p < LIMITE_FRACO).slice(0, 3).map((l) => l.topico),
    });
  }
  return resumo.sort((a, b) => b.respostas - a.respostas || a.materia.localeCompare(b.materia));
}
