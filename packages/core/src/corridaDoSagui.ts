import type { PoseSagui } from './animacaoSagui';

/*
 * A corrida do sagui de uma árvore para a outra: pula da porta da toca
 * para o chão, galopa pelo caminho de terra como um macaquinho (corpo
 * deitado para a frente, as mãos quase no chão, alternando o salto
 * esticado com a pisada encolhida) e, no pé da árvore nova, freia, faz o
 * "bora!" e se agacha para subir.
 *
 * Não há desenho do sagui de quatro patas: o galope é feito com as duas
 * poses de corrida da arte original (pose_12 encolhida, pose_19
 * esticada), inclinadas para a frente. Mesma regra do resto da floresta:
 * só transformação da arte, sem desenho novo.
 *
 * Tudo em pixels da lista de árvores. `x` e `y` são o canto da imagem,
 * como em trajetoDaEscalada, e o fim bate exatamente com o começo da
 * subida (centro do tronco, pé no chão), para não haver tranco na troca
 * de fase.
 */

export const DURACAO_DA_CORRIDA = 2600;
/** Até aqui ele desce da toca para o chão. */
export const FIM_DA_DESCIDA = 0.13;
/** Até aqui ele galopa; o resto é frear e se preparar. */
export const FIM_DO_GALOPE = 0.74;

export type PoseDaCorrida = 'descendo' | 'encolhido' | 'esticado' | 'pronto';

export const POSE_DA_CORRIDA: Record<PoseDaCorrida, PoseSagui> = {
  descendo: 'pulando',
  encolhido: 'pose_12',
  esticado: 'pose_19',
  pronto: 'pose_07',
};

export interface PontoCorrida {
  t: number;
  x: number;
  y: number;
  escalaX: number;
  escalaY: number;
  /** Giro VISUAL na tela (horário positivo), já depois do espelho. */
  giro: number;
  pose: PoseDaCorrida;
}

/** Poeira que levanta onde as patas batem no chão (centro, em pixels). */
export interface Poeira {
  t: number;
  x: number;
  y: number;
  grande: boolean;
}

interface Xy {
  x: number;
  y: number;
}

/* Como cada pose segura o corpo. A pisada encolhida deita mais (as mãos
   vão ao chão); no ar o corpo estica e levanta um pouco o peito. */
const CORPO: Record<PoseDaCorrida, { sx: number; sy: number; giro: number }> = {
  descendo: { sx: 1, sy: 1, giro: -8 },
  encolhido: { sx: 1.1, sy: 0.88, giro: 36 },
  esticado: { sx: 0.95, sy: 1.07, giro: 20 },
  pronto: { sx: 1, sy: 1, giro: 0 },
};

/* O mesmo traçado de caminhoEntreArvores: curva com as alças na altura
   do meio, então o x anda sempre num sentido só dentro de um trecho. */
function pontoNaCurva(a: Xy, b: Xy, s: number): Xy {
  const meio = (a.y + b.y) / 2;
  const u = 1 - s;
  const x = u * u * u * a.x + 3 * u * u * s * a.x + 3 * u * s * s * b.x + s * s * s * b.x;
  const y = u * u * u * a.y + 3 * u * u * s * meio + 3 * u * s * s * meio + s * s * s * b.y;
  return { x, y };
}

/** Amostra o caminho inteiro por comprimento, para o passo ter tamanho constante. */
function amostrarCaminho(pes: Xy[]): { pontos: (Xy & { dir: number })[]; comprimento: number[] } {
  const pontos: (Xy & { dir: number })[] = [];
  const comprimento: number[] = [];
  let total = 0;
  for (let i = 1; i < pes.length; i++) {
    const dir = pes[i].x >= pes[i - 1].x ? 1 : -1;
    for (let k = i === 1 ? 0 : 1; k <= 24; k++) {
      const p = pontoNaCurva(pes[i - 1], pes[i], k / 24);
      if (pontos.length) total += Math.hypot(p.x - pontos[pontos.length - 1].x, p.y - pontos[pontos.length - 1].y);
      pontos.push({ ...p, dir });
      comprimento.push(total);
    }
  }
  return { pontos, comprimento };
}

function noComprimento(amostra: ReturnType<typeof amostrarCaminho>, alvo: number): Xy & { dir: number } {
  const { pontos, comprimento } = amostra;
  let i = 1;
  while (i < comprimento.length - 1 && comprimento[i] < alvo) i++;
  const ini = comprimento[i - 1];
  const k = comprimento[i] > ini ? Math.min(1, Math.max(0, (alvo - ini) / (comprimento[i] - ini))) : 1;
  const a = pontos[i - 1];
  const b = pontos[i];
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, dir: b.dir };
}

/**
 * @param saida canto da imagem do sagui na porta da toca de onde sai
 * @param pes   pé de cada árvore no caminho (centro do tronco, chão), da
 *              árvore de saída até a de chegada, nessa ordem
 */
export function trajetoDaCorrida(saida: Xy, pes: Xy[], tamanho: number): { pontos: PontoCorrida[]; poeiras: Poeira[] } {
  const canto = (pe: Xy) => ({ x: pe.x - tamanho / 2, y: pe.y - tamanho * 0.95 });
  const destino = pes[pes.length - 1];
  const sentidoInicial = pes.length > 1 && pes[1].x < pes[0].x ? -1 : 1;
  const chave: { t: number; x: number; y: number; pose: PoseDaCorrida; dir: number; sx?: number; sy?: number; giro?: number }[] = [];
  const poeiras: Poeira[] = [];

  // 1. Desce da toca: agacha na porta, pula para fora e cai no pé da árvore.
  const pe0 = canto(pes[0]);
  chave.push({ t: 0, ...saida, pose: 'pronto', dir: 1 });
  chave.push({ t: 0.04, x: saida.x, y: saida.y + tamanho * 0.04, pose: 'pronto', dir: 1, sx: 1.08, sy: 0.9 });
  chave.push({ t: 0.08, x: (saida.x + pe0.x) / 2 + sentidoInicial * tamanho * 0.25, y: Math.min(saida.y, pe0.y) - tamanho * 0.18, pose: 'descendo', dir: sentidoInicial });
  chave.push({ t: FIM_DA_DESCIDA, ...pe0, pose: 'encolhido', dir: sentidoInicial });
  poeiras.push({ t: FIM_DA_DESCIDA, x: pes[0].x, y: pes[0].y, grande: true });

  // 2. Galope: um salto esticado e uma pisada encolhida por passada.
  if (pes.length > 1) {
    const amostra = amostrarCaminho(pes);
    const total = amostra.comprimento[amostra.comprimento.length - 1];
    const passadas = Math.max(3, Math.round(total / (tamanho * 0.6)));
    const tempo = (f: number) => FIM_DA_DESCIDA + (FIM_DO_GALOPE - FIM_DA_DESCIDA) * f;
    for (let k = 0; k < passadas; k++) {
      const ar = noComprimento(amostra, (total * (k + 0.5)) / passadas);
      const chao = noComprimento(amostra, (total * (k + 1)) / passadas);
      chave.push({ t: tempo((k + 0.5) / passadas), x: ar.x - tamanho / 2, y: ar.y - tamanho * 0.95 - tamanho * 0.2, pose: 'esticado', dir: ar.dir });
      chave.push({ t: tempo((k + 1) / passadas), x: chao.x - tamanho / 2, y: chao.y - tamanho * 0.95, pose: 'encolhido', dir: chao.dir });
      poeiras.push({ t: tempo((k + 1) / passadas), x: chao.x, y: chao.y, grande: false });
    }
  }

  // 3. Freia (escorrega um pouco e joga o corpo para trás), faz o "bora!"
  //    com o punho no alto e se agacha olhando para o tronco.
  const fim = canto(destino);
  const sentidoFinal = chave[chave.length - 1].dir;
  chave.push({ t: 0.8, x: fim.x + sentidoFinal * tamanho * 0.08, y: fim.y, pose: 'encolhido', dir: sentidoFinal, sx: 1.14, sy: 0.86, giro: -10 * sentidoFinal });
  poeiras.push({ t: 0.78, x: destino.x + sentidoFinal * tamanho * 0.1, y: destino.y, grande: true });
  chave.push({ t: 0.84, x: fim.x, y: fim.y - tamanho * 0.14, pose: 'pronto', dir: 1, sx: 0.94, sy: 1.08 });
  chave.push({ t: 0.89, ...fim, pose: 'pronto', dir: 1, sx: 1.1, sy: 0.9 });
  chave.push({ t: 0.93, ...fim, pose: 'pronto', dir: 1 });
  chave.push({ t: 0.97, x: fim.x, y: fim.y + tamanho * 0.03, pose: 'pronto', dir: 1, sx: 1.07, sy: 0.92 });
  chave.push({ t: 1, ...fim, pose: 'pronto', dir: 1 });

  const ponto = (c: (typeof chave)[number], estado: (typeof chave)[number]): PontoCorrida => {
    const corpo = CORPO[estado.pose];
    // Os ajustes finos (sx, sy, giro) valem só para o próprio quadro.
    const proprio = c === estado;
    return {
      t: c.t,
      x: c.x,
      y: c.y,
      escalaX: (proprio && c.sx !== undefined ? c.sx : corpo.sx) * estado.dir,
      escalaY: proprio && c.sy !== undefined ? c.sy : corpo.sy,
      giro: proprio && c.giro !== undefined ? c.giro : corpo.giro * estado.dir,
      pose: estado.pose,
    };
  };

  // Troca de pose e de sentido é instantânea: no instante da troca entra
  // uma cópia do quadro com o estado antigo. Interpolar entre as duas
  // fazia o sagui "derreter" (escalaX passando por zero no espelho, duas
  // poses meio transparentes uma sobre a outra).
  const pontos: PontoCorrida[] = [ponto(chave[0], chave[0])];
  for (let i = 1; i < chave.length; i++) {
    const antes = chave[i - 1];
    const agora = chave[i];
    if (antes.pose !== agora.pose || antes.dir !== agora.dir) {
      const velho = ponto(agora, antes);
      pontos.push({ ...velho, escalaX: CORPO[antes.pose].sx * antes.dir, escalaY: CORPO[antes.pose].sy, giro: CORPO[antes.pose].giro * antes.dir });
      pontos.push({ ...ponto(agora, agora), t: Math.min(1, agora.t + 0.002) });
    } else {
      pontos.push(ponto(agora, agora));
    }
  }
  return { pontos, poeiras };
}

/** Pés das árvores entre a de saída e a de chegada, na ordem do percurso. */
export function pesNoPercurso<T>(pes: T[], de: number, para: number): T[] {
  if (de === para) return [pes[para]];
  const passo = para > de ? 1 : -1;
  const lista: T[] = [];
  for (let i = de; i !== para + passo; i += passo) lista.push(pes[i]);
  return lista;
}
