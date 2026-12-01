import { DURACAO_DA_ENTRADA, INICIO_DO_ZOOM } from './animacaoSagui';
import type { Fase } from './florestaDoDia';

/*
 * Efeitos da cutscene do sagui entrando na árvore, aprovada no Figma
 * ("Cutscene · Sagui entra na árvore"): poeira no pulo do chão, folha
 * caindo a cada agarrada, estrelinhas e brilho na porta da toca, linhas
 * de velocidade no salto, "puf" de estrelas quando ele some no buraco,
 * tremor da câmera no zoom e o título "MISSÃO!" que pula ao abrir a toca.
 *
 * Tudo é dado, sem desenho de plataforma: o web (motion) e o app
 * (Reanimated) tocam os mesmos quadros. As medidas estão em unidades do
 * TAMANHO DO SAGUI, para a cena caber em qualquer largura de árvore, e
 * os tempos cabem dentro da duração de cada fase (duracaoDaFase): um
 * efeito que passasse do fim seria cortado quando a fase troca.
 */

export type TipoEfeito = 'poeira' | 'folha' | 'estrela' | 'velocidade' | 'puf' | 'brilho';

/** De onde o efeito sai: o pé do tronco ou o centro do buraco da toca. */
export type Ancora = 'chao' | 'toca';

export interface QuadroEfeito {
  /** Fração da duração do efeito, de 0 a 1. */
  t: number;
  /** Deslocamento a partir da âncora, em tamanhos de sagui. */
  dx: number;
  dy: number;
  escala: number;
  giro: number;
  opacidade: number;
}

export interface Efeito {
  tipo: TipoEfeito;
  ancora: Ancora;
  atrasoMs: number;
  duracaoMs: number;
  /** Só nos efeitos que repetem enquanto a fase dura (porta da toca). */
  pausaEntreRepeticoesMs?: number;
  quadros: QuadroEfeito[];
}

/** Largura e altura de cada efeito, em tamanhos de sagui. */
export const TAMANHO_DO_EFEITO: Record<TipoEfeito, { largura: number; altura: number }> = {
  poeira: { largura: 0.22, altura: 0.11 },
  folha: { largura: 0.2, altura: 0.13 },
  estrela: { largura: 0.15, altura: 0.15 },
  velocidade: { largura: 0.035, altura: 0.3 },
  puf: { largura: 0.11, altura: 0.11 },
  brilho: { largura: 1, altura: 1.08 },
};

export const COR_DO_EFEITO: Record<TipoEfeito, string> = {
  poeira: '#D6C3A5',
  folha: '#22C55E',
  estrela: '#FCD34D',
  velocidade: '#FFFFFF',
  puf: '#FEF3C7',
  brilho: '#FDE68A',
};

/** Contorno do traço "adesivo", igual ao da árvore. */
export const CONTORNO_DO_EFEITO: Partial<Record<TipoEfeito, string>> = {
  folha: '#14532D',
  estrela: '#D97706',
};

const q = (t: number, dx: number, dy: number, escala: number, giro: number, opacidade: number): QuadroEfeito => ({ t, dx, dy, escala, giro, opacidade });

/** Duração da subida (três ciclos de escalada, ver duracaoDaFase). */
const SUBIDA_MS = 1800;
const CICLO_MS = SUBIDA_MS / 3;

function efeitosDaSubida(): Efeito[] {
  // Poeira: ele agacha e pula do chão para o tronco; três nuvenzinhas
  // abrem para os lados e somem.
  const poeira: Efeito[] = [-1, 0, 1].map((lado) => ({
    tipo: 'poeira',
    ancora: 'chao',
    atrasoMs: 60,
    duracaoMs: 560,
    quadros: [q(0, lado * 0.12, -0.04, 0.5, 0, 0.85), q(1, lado * 0.42, -0.1, 2.2, 0, 0)],
  }));
  // Uma folha cai da copa a cada puxada, balançando. A última é mais
  // curta para terminar antes da subida (e da fase) acabar.
  const folhas: Efeito[] = [0, 1, 2].map((c) => {
    const atrasoMs = Math.round(CICLO_MS * c + 150);
    const lado = c % 2 === 0 ? -1 : 1;
    return {
      tipo: 'folha',
      ancora: 'toca',
      atrasoMs,
      duracaoMs: Math.min(1000, SUBIDA_MS - atrasoMs - 40),
      quadros: [
        q(0, lado * 0.55, -1.05, 1, 0, 1),
        q(0.33, lado * 0.55 + 0.18, -0.6, 1, 70 * lado, 1),
        q(0.66, lado * 0.55 - 0.14, -0.15, 1, 140 * lado, 0.9),
        q(1, lado * 0.55 + 0.1, 0.35, 1, 220 * lado, 0),
      ],
    };
  });
  return [...poeira, ...folhas];
}

/** Posições das estrelinhas em volta da porta (mesmas do Figma). */
const ESTRELAS_DA_PORTA: [number, number][] = [
  [-0.42, -0.28],
  [0.37, -0.36],
  [-0.37, 0.24],
  [0.4, 0.2],
];

function efeitosDaPorta(): Efeito[] {
  const brilho: Efeito = {
    tipo: 'brilho',
    ancora: 'toca',
    atrasoMs: 0,
    duracaoMs: 1400,
    pausaEntreRepeticoesMs: 0,
    quadros: [q(0, 0, 0, 1, 0, 0.3), q(0.5, 0, 0, 1.06, 0, 0.65), q(1, 0, 0, 1, 0, 0.3)],
  };
  const estrelas: Efeito[] = ESTRELAS_DA_PORTA.map(([dx, dy], i) => ({
    tipo: 'estrela',
    ancora: 'toca',
    atrasoMs: 80 + i * 70,
    duracaoMs: 800,
    pausaEntreRepeticoesMs: 1700,
    quadros: [q(0, dx, dy, 0, 0, 1), q(0.27, dx, dy, 1.25, 30, 1), q(0.55, dx, dy, 0.9, 55, 1), q(1, dx, dy, 0, 90, 1)],
  }));
  return [brilho, ...estrelas];
}

function efeitosDaEntrada(): Efeito[] {
  const ms = (t: number) => Math.round(t * DURACAO_DA_ENTRADA);
  // Brilho cresce até o mergulho: a toca "chama" o sagui.
  const brilho: Efeito = {
    tipo: 'brilho',
    ancora: 'toca',
    atrasoMs: 0,
    duracaoMs: ms(INICIO_DO_ZOOM),
    quadros: [q(0, 0, 0, 1, 0, 0.5), q(1, 0, 0, 1.15, 0, 1)],
  };
  // Linhas de velocidade embaixo dele no salto (trajetoDaEntrada: 0,14 a 0,36).
  const linhas: Efeito[] = [-0.2, 0, 0.2].map((dx, i) => ({
    tipo: 'velocidade',
    ancora: 'toca',
    atrasoMs: ms(0.15) + i * 25,
    duracaoMs: ms(0.26),
    quadros: [q(0, dx, -0.55, 1, 0, 0.9), q(1, dx, -0.1, 1, 0, 0)],
  }));
  // "Puf" de estrelas quando ele some no buraco, antes do zoom começar.
  const puf: Efeito[] = (
    [
      [-0.3, -0.08],
      [0.27, -0.14],
      [-0.16, 0.22],
      [0.22, 0.19],
      [0, -0.3],
    ] as [number, number][]
  ).map(([dx, dy]) => ({
    tipo: 'puf',
    ancora: 'toca',
    atrasoMs: ms(INICIO_DO_ZOOM - 0.1),
    duracaoMs: ms(0.28),
    quadros: [q(0, dx * 0.4, dy * 0.4, 0, 0, 1), q(0.4, dx, dy, 1.4, 50, 1), q(1, dx * 1.2, dy * 1.2, 0, 120, 1)],
  }));
  return [brilho, ...linhas, ...puf];
}

/** Os efeitos que acompanham o sagui em cada fase da floresta. */
export function efeitosDaFase(fase: Fase): Efeito[] {
  switch (fase) {
    case 'subindo':
      return efeitosDaSubida();
    case 'pronto':
      return efeitosDaPorta();
    case 'entrando':
      return efeitosDaEntrada();
    default:
      return [];
  }
}

/**
 * Tremor da câmera durante o zoom na toca, em pixels, nos tempos da
 * entrada (0 a 1). Pequeno de propósito: com a árvore crescendo nove
 * vezes, mais que isso vira enjoo.
 */
export function tremorDaCamera(): { tempos: number[]; x: number[] } {
  const z = INICIO_DO_ZOOM;
  const passo = (1 - z) / 6;
  return {
    tempos: [0, z, z + passo, z + 2 * passo, z + 3 * passo, z + 4 * passo, z + 5 * passo, 1],
    x: [0, 0, 5, -5, 4, -3, 2, 0],
  };
}

/**
 * "MISSÃO!" pula na abertura da toca: nasce pequeno, passa do tamanho e
 * assenta. Começa quando o círculo da toca já cobriu boa parte da tela.
 */
export const POP_DO_TITULO = {
  atrasoMs: 250,
  duracaoMs: 500,
  tempos: [0, 0.6, 1],
  escala: [0.3, 1.12, 1],
  opacidade: [0, 1, 1],
} as const;

/** Estrela de cinco pontas num quadro 100 x 100 (estrelinha e "puf"). */
export function caminhoDaEstrela(interno = 0.42): string {
  const pontos: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 50 : 50 * interno;
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    pontos.push(`${(50 + r * Math.cos(ang)).toFixed(1)} ${(50 + r * Math.sin(ang)).toFixed(1)}`);
  }
  return `M${pontos.join(' L')} Z`;
}

/** Folha com nervura, num quadro 20 x 13. */
export const CAMINHO_DA_FOLHA = 'M1 6.5 Q10 -2 19 6.5 Q10 15 1 6.5 Z';
export const NERVURA_DA_FOLHA = 'M3 6.5 L17 6.5';
