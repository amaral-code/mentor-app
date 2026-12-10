import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import {
  CAPA_VIDEO_APRESENTACAO,
  DURACAO_VIDEO_APRESENTACAO,
  FONTES_VIDEO_APRESENTACAO,
  ROTEIRO_VIDEO_APRESENTACAO,
  modoDoVideo,
} from '@mentor/core/videoApresentacao';

/** `navigator.connection` só existe no Chromium; o tipo do DOM não o declara. */
type ConexaoDoNavegador = { saveData?: boolean; effectiveType?: string };

function condicoesDoAparelho() {
  const conexao = (navigator as Navigator & { connection?: ConexaoDoNavegador }).connection;
  return {
    reduzirMovimento: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    economiaDeDados: conexao?.saveData === true,
    tipoDeConexao: conexao?.effectiveType ?? null,
  };
}

/** Resolve quando a página terminou de carregar: o vídeo nunca disputa banda com o login. */
function aposCarregarPagina(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise((r) => window.addEventListener('load', () => r(), { once: true }));
}

/**
 * Vídeo de apresentação do Mentor, no herói da tela de login.
 *
 * Desempenho: as <source> só entram no DOM depois que a página terminou de
 * carregar E o vídeo apareceu na tela (ou a pessoa apertou o play). Com
 * `preload="none"` sozinho o Safari ainda baixa metadados; sem fonte
 * nenhuma, não há o que baixar. Até lá fica só a capa (16 KB, WebP).
 *
 * Toca sem som e em laço; pausa quando sai da tela. Como há movimento por
 * mais de 5 segundos, o botão de pausa é obrigatório (WCAG 2.2.2). Quem
 * pausou continua pausado ao rolar a página de volta.
 */
export function VideoApresentacao({ className = '' }: { className?: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const caixaRef = useRef<HTMLDivElement>(null);
  const descricaoId = useId();
  const [modo, setModo] = useState<'automatico' | 'sob_demanda'>(() => modoDoVideo(condicoesDoAparelho()));
  const [liberado, setLiberado] = useState(false);
  const [tocando, setTocando] = useState(false);
  const pausadoPelaPessoa = useRef(false);
  const visivel = useRef(false);
  const modoRef = useRef(modo);
  modoRef.current = modo;

  const tocar = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    // React não reflete `muted` como atributo; sem a propriedade, o
    // navegador recusa a reprodução automática.
    v.muted = true;
    v.play().catch(() => {
      // Política de autoplay do navegador (modo de economia de bateria,
      // por exemplo): vira sob demanda em vez de ficar parado sem botão.
      setModo('sob_demanda');
      setTocando(false);
    });
  }, []);

  // Libera as fontes: no automático, quando a página carregou e o vídeo
  // está visível; sob demanda, só no clique (ver alternar).
  useEffect(() => {
    const caixa = caixaRef.current;
    if (!caixa) return;
    let ativo = true;
    const observador = new IntersectionObserver(
      ([entrada]) => {
        // isIntersecting continua true com 1% à vista: o que vale é a fração.
        visivel.current = entrada.intersectionRatio >= 0.35;
        const v = videoRef.current;
        if (!visivel.current) {
          v?.pause();
          return;
        }
        if (modo !== 'automatico' || pausadoPelaPessoa.current) return;
        if (liberado) tocar();
        else void aposCarregarPagina().then(() => { if (ativo && visivel.current) setLiberado(true); });
      },
      { threshold: [0, 0.35] },
    );
    observador.observe(caixa);
    return () => { ativo = false; observador.disconnect(); };
  }, [modo, liberado, tocar]);

  // As <source> acabaram de entrar: o elemento precisa de load() para
  // escolher uma delas (trocar filhos não recarrega sozinho).
  // O modo entra por ref: se o play() for recusado e o modo virar sob
  // demanda, recarregar e tentar de novo só repetiria a recusa.
  useEffect(() => {
    if (!liberado) return;
    videoRef.current?.load();
    if (!pausadoPelaPessoa.current && (modoRef.current === 'sob_demanda' || visivel.current)) tocar();
  }, [liberado, tocar]);

  const alternar = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!liberado) {
      pausadoPelaPessoa.current = false;
      setLiberado(true);
      return;
    }
    if (v.paused) {
      pausadoPelaPessoa.current = false;
      tocar();
    } else {
      pausadoPelaPessoa.current = true;
      v.pause();
    }
  }, [liberado, tocar]);

  const mostrarCapaComPlay = !tocando && (modo === 'sob_demanda' || pausadoPelaPessoa.current) && !liberado;

  return (
    <div className={`relative ${className}`}>
      {/* O sagui espia por cima do cartão: o vídeo é dele também. */}
      <img
        src="/mascot/256/pose_15.png"
        alt=""
        width={256}
        height={256}
        className="absolute -top-12 right-2 md:-top-16 md:right-4 w-20 h-20 md:w-28 md:h-28 object-contain z-10 pointer-events-none motion-safe:animate-float-suave"
      />
      <div
        ref={caixaRef}
        className="relative aspect-video w-full overflow-hidden rounded-3xl border-2 border-slate-200 bg-azul-700 shadow-lip"
      >
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-cover"
          poster={CAPA_VIDEO_APRESENTACAO}
          muted
          loop
          playsInline
          preload="none"
          disablePictureInPicture
          aria-label={`Vídeo de apresentação do Midnight Mentor, ${DURACAO_VIDEO_APRESENTACAO} segundos, sem áudio`}
          aria-describedby={descricaoId}
          onPlay={() => setTocando(true)}
          onPause={() => setTocando(false)}
        >
          {liberado && FONTES_VIDEO_APRESENTACAO.map((f) => (
            <source key={f.src} src={f.src} type={f.type} media={f.media} />
          ))}
        </video>

        {mostrarCapaComPlay ? (
          <button
            type="button"
            onClick={alternar}
            className="group absolute inset-0 flex items-end justify-center pb-3 md:pb-4"
          >
            {/* Pílula embaixo, e não no meio: a capa já tem o nome e a frase
                no centro, e o play por cima deles embaralhava os dois. */}
            <span className="flex items-center gap-2 rounded-full bg-amber-500 py-2 pl-2 pr-4 text-xs md:text-sm font-extrabold uppercase tracking-wider text-white shadow-[0_4px_0_#B45309] transition-transform group-hover:-translate-y-0.5 group-active:translate-y-1 group-active:shadow-none">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/25">
                <Play size={16} fill="currentColor" className="ml-0.5" aria-hidden="true" />
              </span>
              Conheça o Mentor em {DURACAO_VIDEO_APRESENTACAO} segundos
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={alternar}
            aria-label={tocando ? 'Pausar vídeo de apresentação' : 'Reproduzir vídeo de apresentação'}
            className="absolute bottom-2.5 right-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-tinta-900/60 text-white backdrop-blur-sm transition-colors hover:bg-tinta-900/80"
          >
            {tocando ? <Pause size={18} fill="currentColor" aria-hidden="true" /> : <Play size={18} fill="currentColor" className="ml-0.5" aria-hidden="true" />}
          </button>
        )}
      </div>
      <div id={descricaoId} className="sr-only">
        {ROTEIRO_VIDEO_APRESENTACAO.map((linha) => <p key={linha}>{linha}</p>)}
      </div>
    </div>
  );
}
