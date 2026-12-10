/**
 * Vídeo de apresentação da tela de login.
 *
 * O vídeo foi montado a partir da interface real (telas gravadas do app
 * rodando, com a cutscene do sagui, o quiz, o Mentor, a redação e o
 * foco). Os arquivos ficam em `apps/web/public/video/`, com a versão no
 * nome: o host serve `/video/*` com cache imutável de um ano, então um
 * vídeo novo PRECISA de nome novo, senão quem já viu continua com o velho.
 *
 * A decisão de tocar sozinho mora aqui, sem DOM, para ter teste: a tela
 * só lê as preferências do navegador e pergunta.
 */

export const VERSAO_VIDEO_APRESENTACAO = 'v1';

const base = `/video/apresentacao-${VERSAO_VIDEO_APRESENTACAO}`;

export interface FonteVideo {
  src: string;
  type: string;
  /** Media query da fonte. Sem ela, vale para qualquer tela. */
  media?: string;
}

/**
 * Ordem importa: o navegador pega a PRIMEIRA fonte que serve. As de 480p
 * vêm antes, presas ao celular, porque lá o vídeo ocupa uns 350px de
 * largura e o 720p só gastaria dados. WebM (VP9) antes de MP4 (H.264)
 * em cada tamanho: é uns 12% menor, e quem não toca WebM (Safari antigo)
 * cai no MP4.
 */
export const FONTES_VIDEO_APRESENTACAO: readonly FonteVideo[] = [
  { src: `${base}-480.webm`, type: 'video/webm; codecs="vp9"', media: '(max-width: 767px)' },
  { src: `${base}-480.mp4`, type: 'video/mp4', media: '(max-width: 767px)' },
  { src: `${base}-720.webm`, type: 'video/webm; codecs="vp9"' },
  { src: `${base}-720.mp4`, type: 'video/mp4' },
];

export const CAPA_VIDEO_APRESENTACAO = `${base}-capa.webp`;

/** Duração real do arquivo, em segundos (26,0). */
export const DURACAO_VIDEO_APRESENTACAO = 26;

/**
 * O que aparece escrito no vídeo, na ordem. Serve de descrição para leitor
 * de tela (o vídeo não tem áudio: todo o conteúdo é visual) e trava, no
 * teste, que o roteiro só cita o que o app tem de verdade.
 */
export const ROTEIRO_VIDEO_APRESENTACAO: readonly string[] = [
  'Midnight Mentor. Seu ENEM em modo missão.',
  'Floresta do dia: seu plano do dia vira floresta, e o sagui sobe até a toca.',
  'Missão na toca: cada árvore é uma missão de perguntas.',
  'Mentor com IA: travou? O Mentor explica.',
  'Quiz adaptativo: errou ou acertou, entende o porquê.',
  'Redação 1000: nota nas 5 competências do ENEM.',
  'Foco e Escudo: celular longe, foco vira moeda.',
  'Ligas, ranking, loja do sagui e revisões.',
  'No computador e no celular.',
  'Para alunos, famílias e escolas.',
  'Bora estudar? Entre agora.',
];

export interface CondicoesDoAparelho {
  /** `prefers-reduced-motion: reduce`. */
  reduzirMovimento: boolean;
  /** `navigator.connection.saveData` (modo de economia de dados). */
  economiaDeDados: boolean;
  /** `navigator.connection.effectiveType`: 'slow-2g' | '2g' | '3g' | '4g'. */
  tipoDeConexao?: string | null;
}

/**
 * `automatico`: começa sozinho, sem som, quando aparece na tela.
 * `sob_demanda`: mostra a capa com um botão de reproduzir.
 *
 * Sob demanda quando:
 *   - a pessoa pediu menos movimento no sistema (um vídeo de cortes
 *     rápidos é exatamente o que essa preferência existe para evitar);
 *   - o aparelho está em economia de dados;
 *   - a conexão medida é 3G ou pior: são 1,5 MB, e a tela de login não
 *     pode disputar banda com o próprio login.
 * Sem a informação de conexão (Safari e Firefox não expõem), toca: é o
 * caso comum, e o vídeo só carrega depois que a página terminou.
 */
export function modoDoVideo(c: CondicoesDoAparelho): 'automatico' | 'sob_demanda' {
  if (c.reduzirMovimento || c.economiaDeDados) return 'sob_demanda';
  const tipo = (c.tipoDeConexao ?? '').toLowerCase();
  if (tipo === 'slow-2g' || tipo === '2g' || tipo === '3g') return 'sob_demanda';
  return 'automatico';
}
