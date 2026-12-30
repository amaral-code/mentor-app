import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MicroTask } from '@mentor/core/types';
import {
  QUADRO_ARVORE,
  XP_DA_TAREFA,
  caminhoEntreArvores,
  centroDaToca,
  duracaoDaFase,
  formasDaArvore,
  montarFloresta,
  proximaFase,
  rotuloDaArvore,
  type Arvore,
  type Evento,
  type Fase,
} from '@mentor/core/florestaDoDia';
import { DURACAO_DA_ENTRADA, INICIO_DO_ZOOM, MOVIMENTOS, ZOOM_FINAL, trajetoDaEntrada, trajetoDaEscalada } from '@mentor/core/animacaoSagui';
import { DURACAO_DA_CORRIDA, POSE_DA_CORRIDA, pesNoPercurso, trajetoDaCorrida, type PoseDaCorrida } from '@mentor/core/corridaDoSagui';
import {
  CAMINHO_DA_FOLHA,
  CONTORNO_DO_EFEITO,
  COR_DO_EFEITO,
  NERVURA_DA_FOLHA,
  POP_DO_TITULO,
  TAMANHO_DO_EFEITO,
  caminhoDaEstrela,
  efeitosDaFase,
  tremorDaCamera,
  type Efeito,
} from '@mentor/core/cutsceneDaToca';
import { anunciar, vibrar } from '../../ui/acessibilidade';
import { Botao } from '../../ui/Botao';
import { imagemSagui, type PoseSagui } from '../../ui/sagui';
import { Texto } from '../../ui/Texto';
import { cor, raio } from '../../ui/tema';
import { acertoPorMateria, registrarComprovacao } from '@mentor/core/painelAluno';
import { safeGet, safeSet } from '@mentor/core/safeStorage';
import { useAppStore } from '@mentor/state/appStore';
import {
  SOBRE_O_TIPO,
  TIPO_DA_ESPECIE,
  acertos,
  falaDaChegada,
  falaDeAbertura,
  falaDoFim,
  avancar,
  materiaDaArvore,
  montarMissao,
  novaRodada,
  passou,
  precisaAcertar,
  responder,
  type Rodada,
} from '@mentor/core/missaoDaArvore';
import { materiaDaOrdem } from '@mentor/core/planoPelaMeta';
import { ordemDaMissaoDoAluno, usePersonalizacaoStore } from '@mentor/state/personalizacaoStore';
import { useCoresSinal } from '../../ui/preferenciasAcessibilidade';

/*
 * Floresta do dia no app: o mesmo desenho e a mesma ordem de fases do web
 * (@mentor/core/florestaDoDia). O sagui sobe pelo tronco no thread de UI
 * (Reanimated), entra na toca e a toca abre num círculo que cresce a
 * partir do buraco. XP só pela comprovação, como antes.
 */

function DesenhoArvore({ arvore, largura }: { arvore: Arvore; largura: number }) {
  const formas = useMemo(() => formasDaArvore(arvore), [arvore]);
  return (
    <Svg width={largura} height={(largura * QUADRO_ARVORE.altura) / QUADRO_ARVORE.largura} viewBox={`0 0 ${QUADRO_ARVORE.largura} ${QUADRO_ARVORE.altura}`}>
      {formas.map((f, i) =>
        f.forma === 'circulo' ? (
          <Circle key={i} cx={f.cx} cy={f.cy} r={f.r} fill={f.cor} />
        ) : f.forma === 'elipse' ? (
          <Ellipse key={i} cx={f.cx} cy={f.cy} rx={f.rx} ry={f.ry} fill={f.cor} />
        ) : f.forma === 'linha' ? (
          <Path key={i} d={f.d} fill="none" stroke={f.cor} strokeWidth={f.espessura} strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <Path key={i} d={f.d} fill={f.cor} stroke={f.contorno} strokeWidth={f.contorno ? f.espessura ?? 2 : undefined} strokeLinejoin="round" />
        ),
      )}
    </Svg>
  );
}

/* ------------------------------------------------------------------ */

/* Trajeto do core em sequência de withTiming: cada trecho dura a fração
   de tempo que o core deu a ele. Trecho curtíssimo é a troca de braço
   (espelho), que tem de ser instantânea. */
function emSequencia(valores: number[], tempos: number[], totalMs: number, facilidade = Easing.inOut(Easing.quad)) {
  const passos = valores.slice(1).map((v, i) => withTiming(v, { duration: Math.max(0, (tempos[i + 1] - tempos[i]) * totalMs), easing: facilidade }));
  return withSequence(withTiming(valores[0], { duration: 0 }), ...passos);
}

function SaguiNoTronco({ fase, largura, alturaToca, todasFeitas }: { fase: Fase; largura: number; alturaToca: number; todasFeitas: boolean }) {
  const reduzido = useReducedMotion();
  const escala = largura / QUADRO_ARVORE.largura;
  const alturaArvore = QUADRO_ARVORE.altura * escala;
  const tamanho = Math.round(largura * 0.46);
  const toca = centroDaToca(alturaToca);
  const tocaPx = { x: toca.x * escala, y: toca.y * escala };
  // Centrado no tronco (não ao lado): o corpo fica por cima do buraco, abraçando o tronco enquanto sobe.
  const porta = { x: tocaPx.x - tamanho / 2, y: tocaPx.y - tamanho * 0.62 };
  const chao = alturaArvore - tamanho * 0.95;

  const x = useSharedValue(porta.x);
  const y = useSharedValue(porta.y);
  const ex = useSharedValue(1);
  const ey = useSharedValue(1);
  const giro = useSharedValue(0);
  const opac = useSharedValue(1);

  useEffect(() => {
    [x, y, ex, ey, giro, opac].forEach((v) => cancelAnimation(v));
    const parar = () => {
      x.value = porta.x;
      y.value = porta.y;
      ex.value = 1;
      ey.value = 1;
      giro.value = 0;
      opac.value = 1;
    };
    if (reduzido) {
      parar();
      if (fase === 'entrando' || fase === 'dentro') opac.value = 0;
      return;
    }
    if (todasFeitas) {
      parar();
      const m = MOVIMENTOS.pular;
      const tempos = m.quadros.map((qd) => qd.t);
      y.value = withRepeat(emSequencia(m.quadros.map((qd) => porta.y + qd.y * tamanho), tempos, m.duracaoMs), -1);
      ey.value = withRepeat(emSequencia(m.quadros.map((qd) => qd.escalaY), tempos, m.duracaoMs), -1);
      return;
    }
    if (fase === 'subindo') {
      const { pontos, duracaoMs } = trajetoDaEscalada(chao, porta.y, porta.x);
      const tempos = pontos.map((p) => p.t);
      opac.value = 1;
      // Balanço lateral: o corpo pende para o lado da mão que agarra o tronco.
      x.value = emSequencia(pontos.map((p) => p.x), tempos, duracaoMs);
      y.value = emSequencia(pontos.map((p) => p.y), tempos, duracaoMs, Easing.out(Easing.quad));
      ex.value = emSequencia(pontos.map((p) => p.escalaX), tempos, duracaoMs, Easing.linear);
      ey.value = emSequencia(pontos.map((p) => p.escalaY), tempos, duracaoMs);
      giro.value = emSequencia(pontos.map((p) => p.giro), tempos, duracaoMs);
    } else if (fase === 'pronto') {
      parar();
      // Acena da porta, com uma pausa entre um aceno e outro.
      const m = MOVIMENTOS.acenar;
      giro.value = withRepeat(withSequence(emSequencia(m.quadros.map((qd) => qd.giro), m.quadros.map((qd) => qd.t), m.duracaoMs), withTiming(0, { duration: 1400 })), -1);
    } else if (fase === 'dentro') {
      // Já está lá dentro: invisível no buraco. Repetir a entrada aqui, com
      // a câmera em zoom, fazia um sagui gigante cruzar a tela.
      x.value = tocaPx.x - tamanho / 2;
      y.value = tocaPx.y - tamanho / 2;
      ex.value = 0.05;
      ey.value = 0.05;
      opac.value = 0;
    } else if (fase === 'entrando') {
      const pontos = trajetoDaEntrada(porta, tocaPx, tamanho);
      const tempos = pontos.map((p) => p.t);
      x.value = emSequencia(pontos.map((p) => p.x), tempos, DURACAO_DA_ENTRADA);
      y.value = emSequencia(pontos.map((p) => p.y), tempos, DURACAO_DA_ENTRADA);
      ex.value = emSequencia(pontos.map((p) => p.escalaX), tempos, DURACAO_DA_ENTRADA);
      ey.value = emSequencia(pontos.map((p) => p.escalaY), tempos, DURACAO_DA_ENTRADA);
      giro.value = emSequencia(pontos.map((p) => p.giro), tempos, DURACAO_DA_ENTRADA);
      opac.value = emSequencia(pontos.map((p) => p.opacidade), tempos, DURACAO_DA_ENTRADA);
    } else if (fase === 'saindo') {
      const ms = duracaoDaFase('saindo', false);
      x.value = tocaPx.x - tamanho / 2;
      y.value = tocaPx.y - tamanho / 2;
      ex.value = 0.1;
      ey.value = 0.1;
      opac.value = 0;
      giro.value = 0;
      x.value = withTiming(porta.x, { duration: ms });
      y.value = withTiming(porta.y, { duration: ms, easing: Easing.out(Easing.back(1.4)) });
      ex.value = withTiming(1, { duration: ms });
      ey.value = withTiming(1, { duration: ms });
      opac.value = withTiming(1, { duration: ms / 2 });
    }
  }, [fase, todasFeitas, reduzido, porta.x, porta.y, chao, tamanho, tocaPx.x, tocaPx.y, x, y, ex, ey, giro, opac]);

  const estilo = useAnimatedStyle(() => ({
    opacity: opac.value,
    transform: [{ translateX: x.value }, { translateY: y.value }, { rotate: `${giro.value}deg` }, { scaleX: ex.value }, { scaleY: ey.value }],
  }));
  const pose = todasFeitas ? 'pose_17' : fase === 'subindo' || fase === 'entrando' || fase === 'dentro' ? 'pulando' : 'pose_15';
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: tamanho, height: tamanho, zIndex: 2 }, estilo]}>
      <Image source={imagemSagui(pose)} style={{ width: tamanho, height: tamanho, resizeMode: 'contain' }} accessible={false} />
    </Animated.View>
  );
}

/* ------------------------------------------------------------------ */

/* Efeitos da cutscene (@mentor/core/cutsceneDaToca): poeira, folhas,
   estrelinhas, linhas de velocidade e o "puf". Cada um anda por um
   progresso de 0 a 1 interpolado nos quadros do core, no thread de UI. */
const ESTRELA = caminhoDaEstrela();
const TREMOR = tremorDaCamera();

function DesenhoDoEfeito({ e, largura, altura }: { e: Efeito; largura: number; altura: number }) {
  const corEfeito = COR_DO_EFEITO[e.tipo];
  const contorno = CONTORNO_DO_EFEITO[e.tipo];
  if (e.tipo === 'estrela' || e.tipo === 'puf')
    return (
      <Svg width={largura} height={altura} viewBox="0 0 100 100">
        <Path d={ESTRELA} fill={corEfeito} stroke={contorno} strokeWidth={contorno ? 7 : undefined} strokeLinejoin="round" />
      </Svg>
    );
  if (e.tipo === 'folha')
    return (
      <Svg width={largura} height={altura} viewBox="0 0 20 13">
        <Path d={CAMINHO_DA_FOLHA} fill={corEfeito} stroke={contorno} strokeWidth={1.5} />
        <Path d={NERVURA_DA_FOLHA} stroke={contorno} strokeWidth={1} />
      </Svg>
    );
  if (e.tipo === 'brilho')
    return (
      <Svg width={largura} height={altura}>
        <Defs>
          <RadialGradient id="brilhoToca" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={corEfeito} stopOpacity={0.95} />
            <Stop offset="1" stopColor={corEfeito} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse cx={largura / 2} cy={altura / 2} rx={largura / 2} ry={altura / 2} fill="url(#brilhoToca)" />
      </Svg>
    );
  return <View style={{ width: largura, height: altura, borderRadius: altura, backgroundColor: corEfeito, opacity: e.tipo === 'velocidade' ? 0.85 : 1 }} />;
}

function UmEfeito({ e, tamanho, ancora }: { e: Efeito; tamanho: number; ancora: { x: number; y: number } }) {
  const p = useSharedValue(0);
  const visivel = useSharedValue(0);
  useEffect(() => {
    const anda = withTiming(1, { duration: e.duracaoMs, easing: Easing.out(Easing.quad) });
    if (e.pausaEntreRepeticoesMs !== undefined) {
      p.value = withDelay(e.atrasoMs, withRepeat(withSequence(withTiming(0, { duration: 0 }), anda, withTiming(1, { duration: e.pausaEntreRepeticoesMs })), -1));
    } else {
      p.value = withDelay(e.atrasoMs, anda);
    }
    visivel.value = withDelay(e.atrasoMs, withTiming(1, { duration: 0 }));
    return () => {
      cancelAnimation(p);
      cancelAnimation(visivel);
    };
  }, [e, p, visivel]);
  const tempos = e.quadros.map((qd) => qd.t);
  const dx = e.quadros.map((qd) => qd.dx * tamanho);
  const dy = e.quadros.map((qd) => qd.dy * tamanho);
  const esc = e.quadros.map((qd) => qd.escala);
  const giro = e.quadros.map((qd) => qd.giro);
  const opac = e.quadros.map((qd) => qd.opacidade);
  const estilo = useAnimatedStyle(() => ({
    opacity: visivel.value * interpolate(p.value, tempos, opac),
    transform: [
      { translateX: interpolate(p.value, tempos, dx) },
      { translateY: interpolate(p.value, tempos, dy) },
      { rotate: `${interpolate(p.value, tempos, giro)}deg` },
      { scale: interpolate(p.value, tempos, esc) },
    ],
  }));
  const w = TAMANHO_DO_EFEITO[e.tipo].largura * tamanho;
  const h = TAMANHO_DO_EFEITO[e.tipo].altura * tamanho;
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: ancora.x - w / 2, top: ancora.y - h / 2, width: w, height: h, zIndex: e.tipo === 'brilho' ? 1 : 3 }, estilo]}>
      <DesenhoDoEfeito e={e} largura={w} altura={h} />
    </Animated.View>
  );
}

function EfeitosDaCena({ fase, largura, alturaToca }: { fase: Fase; largura: number; alturaToca: number }) {
  const escala = largura / QUADRO_ARVORE.largura;
  const tamanho = Math.round(largura * 0.46);
  const toca = centroDaToca(alturaToca);
  const ancoras = { chao: { x: largura / 2, y: QUADRO_ARVORE.altura * escala }, toca: { x: toca.x * escala, y: toca.y * escala } };
  const efeitos = useMemo(() => efeitosDaFase(fase), [fase]);
  return (
    <>
      {efeitos.map((e, i) => (
        <UmEfeito key={`${fase}-${i}`} e={e} tamanho={tamanho} ancora={ancoras[e.ancora]} />
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */

const POSES_DA_CORRIDA = Object.keys(POSE_DA_CORRIDA) as PoseDaCorrida[];

/** Uma pose da corrida: todas andam juntas, só a da vez fica visível. */
function PoseCorrendo({ pose, pontos, tamanho }: { pose: PoseDaCorrida; pontos: ReturnType<typeof trajetoDaCorrida>['pontos']; tamanho: number }) {
  const x = useSharedValue(pontos[0].x);
  const y = useSharedValue(pontos[0].y);
  const ex = useSharedValue(pontos[0].escalaX);
  const ey = useSharedValue(pontos[0].escalaY);
  const giro = useSharedValue(pontos[0].giro);
  const opac = useSharedValue(pontos[0].pose === pose ? 1 : 0);
  useEffect(() => {
    const tempos = pontos.map((p) => p.t);
    const lin = Easing.linear;
    x.value = emSequencia(pontos.map((p) => p.x), tempos, DURACAO_DA_CORRIDA, lin);
    y.value = emSequencia(pontos.map((p) => p.y), tempos, DURACAO_DA_CORRIDA, lin);
    ex.value = emSequencia(pontos.map((p) => p.escalaX), tempos, DURACAO_DA_CORRIDA, lin);
    ey.value = emSequencia(pontos.map((p) => p.escalaY), tempos, DURACAO_DA_CORRIDA, lin);
    giro.value = emSequencia(pontos.map((p) => p.giro), tempos, DURACAO_DA_CORRIDA, lin);
    opac.value = emSequencia(pontos.map((p) => (p.pose === pose ? 1 : 0)), tempos, DURACAO_DA_CORRIDA, lin);
    return () => [x, y, ex, ey, giro, opac].forEach((v) => cancelAnimation(v));
  }, [pontos, pose, x, y, ex, ey, giro, opac]);
  // O core dá o giro como aparece na tela; aqui o giro vem antes do
  // espelho na lista, então já sai certo sem trocar o sinal.
  const estilo = useAnimatedStyle(() => ({
    opacity: opac.value,
    transform: [{ translateX: x.value }, { translateY: y.value }, { rotate: `${giro.value}deg` }, { scaleX: ex.value }, { scaleY: ey.value }],
  }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: tamanho, height: tamanho, transformOrigin: ['50%', '100%', 0] }, estilo]}>
      <Image source={imagemSagui(POSE_DA_CORRIDA[pose] as PoseSagui)} style={{ width: tamanho, height: tamanho, resizeMode: 'contain' }} accessible={false} />
    </Animated.View>
  );
}

function PoeiraDaCorrida({ x, y, t, grande, tamanho }: { x: number; y: number; t: number; grande: boolean; tamanho: number }) {
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withDelay(t * DURACAO_DA_CORRIDA, withTiming(1, { duration: grande ? 550 : 400, easing: Easing.out(Easing.quad) }));
    return () => cancelAnimation(p);
  }, [p, t, grande]);
  const fim = grande ? 2 : 1.6;
  const estilo = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, [0, 0.15, 1], [0, 0.85, 0]),
    transform: [{ translateY: -10 * p.value }, { scale: interpolate(p.value, [0, 0.15, 1], [0.4, 1, fim]) }],
  }));
  const w = tamanho * (grande ? 0.42 : 0.24);
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: x - w / 2, top: y - w * 0.35, width: w, height: w * 0.5, borderRadius: w, backgroundColor: '#D6C3A5' }, estilo]} />;
}

/**
 * A corrida até a árvore seguinte (@mentor/core/corridaDoSagui): desce
 * da toca, galopa pelo caminho deitado para a frente como um macaquinho,
 * freia no pé da árvore nova e faz o "bora!" antes de subir.
 */
function SaguiCorrendo({
  de,
  para,
  arvores,
  canto,
  largura,
  alturaArvore,
}: {
  de: number;
  para: number;
  arvores: Arvore[];
  canto: (indice: number) => { x: number; y: number } | null;
  largura: number;
  alturaArvore: number;
}) {
  const tamanho = Math.round(largura * 0.46);
  const percurso = useMemo(() => {
    const pes = arvores.map((a) => {
      const c = canto(a.indice);
      return c ? { x: c.x + largura / 2, y: c.y + alturaArvore } : null;
    });
    const trecho = pesNoPercurso(pes, de, para);
    const origem = canto(de);
    if (!origem || trecho.some((p) => !p)) return null;
    const escala = largura / QUADRO_ARVORE.largura;
    const toca = centroDaToca(arvores[de].alturaToca);
    const saida = { x: origem.x + toca.x * escala - tamanho / 2, y: origem.y + toca.y * escala - tamanho * 0.62 };
    return { ...trajetoDaCorrida(saida, trecho as { x: number; y: number }[], tamanho), chegada: trecho[trecho.length - 1] as { x: number; y: number } };
    // Mede uma vez por corrida.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [de, para, largura, alturaArvore, tamanho]);

  const balao = useSharedValue(0);
  useEffect(() => {
    balao.value = withDelay(DURACAO_DA_CORRIDA * 0.82, withTiming(1, { duration: 250, easing: Easing.out(Easing.back(1.6)) }));
    return () => cancelAnimation(balao);
  }, [balao]);
  const estiloBalao = useAnimatedStyle(() => ({ opacity: Math.min(1, balao.value * 1.5), transform: [{ scale: 0.6 + 0.4 * balao.value }] }));
  if (!percurso) return null;
  const { pontos, poeiras, chegada } = percurso;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 20 }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {poeiras.map((p, i) => (
        <PoeiraDaCorrida key={i} {...p} tamanho={tamanho} />
      ))}
      {POSES_DA_CORRIDA.map((pose) => (
        <PoseCorrendo key={pose} pose={pose} pontos={pontos} tamanho={tamanho} />
      ))}
      <Animated.View style={[estilos.balaoCorrida, { left: chegada.x - 110, top: chegada.y - tamanho * 1.45 }, estiloBalao]}>
        <Texto negrito cor={cor.tinta900} style={{ textAlign: 'center' }}>
          {falaDaChegada(arvores[para].especie)}
        </Texto>
      </Animated.View>
    </View>
  );
}

/** Câmera: depois do mergulho, a árvore cresce em volta do buraco; na saída, volta. */
function ArvoreComZoom({ fase, ativo, origem, children, largura, altura }: { fase: Fase; ativo: boolean; origem: { x: number; y: number }; children: ReactNode; largura: number; altura: number }) {
  const reduzido = useReducedMotion();
  const zoom = useSharedValue(1);
  const tremor = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(zoom);
    cancelAnimation(tremor);
    tremor.value = 0;
    if (!ativo || reduzido) {
      zoom.value = 1;
      return;
    }
    if (fase === 'entrando') {
      const espera = DURACAO_DA_ENTRADA * INICIO_DO_ZOOM;
      zoom.value = withSequence(withTiming(1, { duration: espera }), withTiming(ZOOM_FINAL, { duration: DURACAO_DA_ENTRADA - espera, easing: Easing.in(Easing.quad) }));
      // Tremor da câmera junto com o mergulho no buraco.
      tremor.value = emSequencia(TREMOR.x, TREMOR.tempos, DURACAO_DA_ENTRADA);
    } else if (fase === 'dentro') {
      zoom.value = ZOOM_FINAL;
    } else if (fase === 'saindo') {
      zoom.value = withTiming(1, { duration: 450, easing: Easing.out(Easing.quad) });
    } else {
      zoom.value = 1;
    }
  }, [fase, ativo, reduzido, zoom, tremor]);
  const estilo = useAnimatedStyle(() => ({ transform: [{ translateX: tremor.value }, { scale: zoom.value }] }));
  return (
    <Animated.View style={[{ width: largura, height: altura, transformOrigin: [origem.x, origem.y, 0], zIndex: ativo && fase !== 'pronto' ? 10 : 0 }, estilo]}>
      {children}
    </Animated.View>
  );
}

/* ------------------------------------------------------------------ */

/** Na missão, o sagui cai pelo buraco lá de cima e aterrissa de pé. */
function SaguiAterrissando() {
  const reduzido = useReducedMotion();
  const y = useSharedValue(reduzido ? 0 : -260);
  const ex = useSharedValue(reduzido ? 1 : 0.9);
  const ey = useSharedValue(reduzido ? 1 : 1.1);
  useEffect(() => {
    if (reduzido) return;
    const queda = 340;
    y.value = withSequence(withTiming(-260, { duration: 300 }), withTiming(0, { duration: queda, easing: Easing.in(Easing.quad) }));
    // Achata no impacto, estica de volta e assenta.
    ex.value = withSequence(withTiming(0.9, { duration: 300 + queda }), withTiming(1.18, { duration: 90 }), withTiming(0.96, { duration: 120 }), withTiming(1, { duration: 140 }));
    ey.value = withSequence(withTiming(1.1, { duration: 300 + queda }), withTiming(0.78, { duration: 90 }), withTiming(1.06, { duration: 120 }), withTiming(1, { duration: 140 }));
  }, [reduzido, y, ex, ey]);
  const estilo = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value }, { scaleX: ex.value }, { scaleY: ey.value }],
  }));
  return (
    <Animated.View style={[{ alignSelf: 'center', transformOrigin: ['50%', '100%', 0] }, estilo]}>
      <Image source={imagemSagui('estudando')} style={estilos.saguiDentro} accessible={false} />
    </Animated.View>
  );
}

/** "MISSÃO!" pula na abertura da toca, como na cutscene do Figma. */
function TituloMissao() {
  const reduzido = useReducedMotion();
  const p = useSharedValue(reduzido ? 1 : 0);
  useEffect(() => {
    if (reduzido) return;
    p.value = withDelay(POP_DO_TITULO.atrasoMs, withTiming(1, { duration: POP_DO_TITULO.duracaoMs, easing: Easing.out(Easing.quad) }));
  }, [reduzido, p]);
  const tempos = [...POP_DO_TITULO.tempos];
  const escalas = [...POP_DO_TITULO.escala];
  const opacs = [...POP_DO_TITULO.opacidade];
  const estilo = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, tempos, opacs),
    transform: [{ scale: interpolate(p.value, tempos, escalas) }],
  }));
  return (
    <Animated.View style={[{ alignSelf: 'flex-start', transformOrigin: ['0%', '50%', 0] }, estilo]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Texto variante="titulo" cor="#FDE68A" style={estilos.missaoPop}>
        MISSÃO!
      </Texto>
    </Animated.View>
  );
}

const ICONE_DO_TIPO = { escolha: 'list', verdadeiroFalso: 'checkmark-done', umaOuOutra: 'git-compare' } as const;
const TOM_DO_SELO = {
  ceu: { fundo: '#E3EEFF', borda: '#C7DCFD', texto: '#1E56B8' },
  violeta: { fundo: '#EDE9FE', borda: '#DDD6FE', texto: '#5B21B6' },
  laranja: { fundo: '#FFEDD5', borda: '#FED7AA', texto: '#9A3412' },
} as const;

/** Selo do tipo de missão: cor e ícone por formato de árvore, e a matéria. */
function SeloDoTipo({ especie, materia }: { especie: Arvore['especie']; materia: string }) {
  const tipo = TIPO_DA_ESPECIE[especie];
  const sobre = SOBRE_O_TIPO[tipo];
  const tom = TOM_DO_SELO[sobre.tom];
  return (
    <View style={{ marginTop: 6, gap: 4 }}>
      <View style={[estilos.seloTipo, { backgroundColor: tom.fundo, borderColor: tom.borda }]}>
        <Ionicons name={ICONE_DO_TIPO[tipo]} size={12} color={tom.texto} />
        <Texto style={{ fontSize: 11, fontWeight: '800', color: tom.texto }}>{sobre.nome}</Texto>
      </View>
      <Texto variante="legenda">{materia}</Texto>
    </View>
  );
}

/** Céu atrás da floresta: degradê, sol e nuvens. Só cenário. */
function CeuDaFloresta({ largura, altura }: { largura: number; altura: number }) {
  if (!largura || !altura) return null;
  return (
    <Svg pointerEvents="none" width={largura} height={altura} style={{ position: 'absolute', left: 0, top: 0 }}>
      <Defs>
        <LinearGradient id="ceuFloresta" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#E0F2FE" />
          <Stop offset="0.3" stopColor="#F0F9FF" />
          <Stop offset="0.72" stopColor="#F7FEE7" />
          <Stop offset="1" stopColor="#DCFCE7" />
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={largura} height={altura} rx={26} fill="url(#ceuFloresta)" />
      <Circle cx={largura - 46} cy={40} r={20} fill="#FDE68A" />
      <Circle cx={largura - 46} cy={40} r={30} fill="#FDE68A" opacity={0.35} />
      <Ellipse cx={largura * 0.18} cy={40} rx={30} ry={11} fill="#FFFFFF" />
      <Ellipse cx={largura * 0.24} cy={32} rx={19} ry={12} fill="#FFFFFF" />
      <Ellipse cx={largura * 0.58} cy={70} rx={24} ry={8} fill="#FFFFFF" />
    </Svg>
  );
}

/** Estrela que sai do centro quando a missão é cumprida. */
function EstrelaDeFesta({ angulo, atraso }: { angulo: number; atraso: number }) {
  const k = useSharedValue(0);
  useEffect(() => {
    k.value = withSequence(withTiming(0, { duration: atraso }), withTiming(1, { duration: 1100, easing: Easing.out(Easing.quad) }));
  }, [k, atraso]);
  const estilo = useAnimatedStyle(() => ({
    opacity: 1 - k.value,
    transform: [{ translateX: Math.cos(angulo) * 120 * k.value }, { translateY: Math.sin(angulo) * 80 * k.value }, { scale: 0.3 + k.value * 0.7 }],
  }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 60, alignSelf: 'center' }, estilo]}>
      <Ionicons name="star" size={18} color={cor.ambar500} />
    </Animated.View>
  );
}

/**
 * Missão de quiz dentro da árvore (ver o web): o formato da árvore decide
 * o tipo, a resposta vale no primeiro toque e 60% de acerto conclui.
 */
function MissaoQuiz({
  arvore,
  materia,
  feita,
  aoConcluir,
  aoSair,
}: {
  arvore: Arvore;
  materia: string;
  feita: boolean;
  aoConcluir: (t: MicroTask, resultado: { acertos: number; total: number }) => void;
  aoSair: () => void;
}) {
  const sinal = useCoresSinal();
  const tipo = TIPO_DA_ESPECIE[arvore.especie];
  const sobre = SOBRE_O_TIPO[tipo];
  const [rodada, setRodada] = useState<Rodada>(() => novaRodada(montarMissao(tipo, materia)));
  const [comecou, setComecou] = useState(false);
  const reduzido = useReducedMotion();
  const concluiu = useRef(false);
  const item = rodada.itens[rodada.indice];
  const total = rodada.itens.length;
  const certas = acertos(rodada);

  useEffect(() => {
    if (rodada.terminou && passou(rodada) && !concluiu.current && !feita) {
      concluiu.current = true;
      aoConcluir(arvore.tarefa, { acertos: certas, total });
    }
  }, [rodada, feita, aoConcluir, arvore.tarefa, certas, total]);

  const selos = (
    <View style={estilos.selos}>
      <View style={[estilos.seloMissao, { backgroundColor: 'rgba(245,158,11,0.25)' }]}>
        <Texto variante="rotulo" cor={cor.ambar100}>
          {sobre.nome}
        </Texto>
      </View>
      <View style={[estilos.seloMissao, { backgroundColor: 'rgba(255,255,255,0.12)' }]}>
        <Texto variante="rotulo" cor={cor.ambar100}>
          {materia}
        </Texto>
      </View>
    </View>
  );

  if (feita && !rodada.terminou) {
    return (
      <View style={{ gap: 12 }}>
        {selos}
        <View style={estilos.concluida}>
          <Ionicons name="checkmark-circle" size={20} color={cor.branco} />
          <Texto negrito cor={cor.branco}>
            Missão já cumprida hoje
          </Texto>
        </View>
        <Botao titulo="Sair e ir para a próxima árvore" aoTocar={aoSair} />
      </View>
    );
  }

  if (!comecou && !rodada.terminou) {
    return (
      <View style={{ gap: 14 }}>
        {selos}
        {/* O sagui fala: o que vem e quanto precisa acertar. */}
        <View style={estilos.balao}>
          <View style={estilos.pontaBalao} />
          <Texto negrito centro cor={cor.tinta900}>
            {falaDeAbertura(tipo, materia, total)}
          </Texto>
          <Texto variante="legenda" centro>
            {sobre.explicacao}
          </Texto>
        </View>
        <Botao titulo="Começar" icone="play" variante="ambar" aoTocar={() => setComecou(true)} />
      </View>
    );
  }

  if (rodada.terminou) {
    const ok = passou(rodada);
    return (
      <View style={{ gap: 12 }}>
        {selos}
        <View style={[estilos.passo, ok ? estilos.passoFeito : null, { alignItems: 'center', gap: 4 }]} accessibilityLiveRegion="polite">
          {ok && !reduzido ? Array.from({ length: 10 }, (_, i) => <EstrelaDeFesta key={i} angulo={(i / 10) * Math.PI * 2} atraso={(i % 3) * 50} />) : null}
          <Image source={imagemSagui(ok ? 'pose_17' : 'meditando')} style={{ width: 96, height: 96, resizeMode: 'contain' }} accessible={false} />
          <Texto variante="numero" style={{ fontSize: 36 }}>
            {certas} de {total}
          </Texto>
          <Texto negrito cor={ok ? sinal.acerto : '#78350F'} centro>
            {falaDoFim(certas, total)}
          </Texto>
          {ok ? (
            <View style={estilos.pilulaXp}>
              <Ionicons name="flash" size={14} color="#451A03" />
              <Texto negrito cor="#451A03">
                +{XP_DA_TAREFA} XP
              </Texto>
            </View>
          ) : (
            <Texto variante="legenda" cor="#78350F">
              Precisa de {precisaAcertar(total)} acertos.
            </Texto>
          )}
        </View>
        {ok ? (
          <Botao titulo="Sair e ir para a próxima árvore" aoTocar={aoSair} />
        ) : (
          <Botao titulo="Tentar de novo com outras questões" variante="ambar" aoTocar={() => setRodada(novaRodada(montarMissao(tipo, materia)))} />
        )}
      </View>
    );
  }

  const respondida = rodada.escolhida !== null;
  const acertou = respondida && rodada.escolhida === item.correta;
  const binario = item.opcoes.length === 2;
  return (
    <View style={{ gap: 12 }}>
      {selos}
      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {rodada.itens.map((it, i) => {
          const feitaAqui = i < rodada.indice || (i === rodada.indice && respondida);
          const fundo = feitaAqui ? (rodada.respostas[i] === it.correta ? '#34D399' : '#F87171') : i === rodada.indice ? '#FCD34D' : 'rgba(255,255,255,0.2)';
          return <View key={i} style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: fundo }} />;
        })}
      </View>
      <View style={estilos.passo}>
        <Texto variante="rotulo" cor="#92400E">
          Questão {rodada.indice + 1} de {total}
        </Texto>
        <Texto negrito cor={cor.tinta900} style={{ marginTop: 4 }}>
          {item.enunciado}
        </Texto>
        {item.respostaProposta ? (
          <View style={estilos.proposta}>
            <Texto negrito cor={cor.tinta900}>
              Resposta proposta: {item.respostaProposta}
            </Texto>
          </View>
        ) : null}
        <View style={{ marginTop: 10, gap: 8, flexDirection: binario ? 'row' : 'column' }} accessibilityRole="radiogroup">
          {item.opcoes.map((op, i) => {
            const certa = respondida && i === item.correta;
            const errada = respondida && i === rodada.escolhida && !certa;
            return (
              <Pressable
                key={i}
                onPress={() => setRodada((r) => responder(r, i))}
                disabled={respondida}
                accessibilityRole="button"
                accessibilityLabel={`${op}${certa ? ', correta' : errada ? ', sua resposta, errada' : ''}`}
                style={[
                  estilos.opcao,
                  binario ? { flex: 1, alignItems: 'center' } : null,
                  certa ? { backgroundColor: sinal.acerto, borderColor: sinal.acerto } : errada ? { backgroundColor: sinal.erro, borderColor: sinal.erro } : respondida ? { opacity: 0.5 } : null,
                ]}
              >
                <Texto negrito cor={certa || errada ? cor.branco : cor.tinta900} centro={binario}>
                  {op}
                </Texto>
              </Pressable>
            );
          })}
        </View>
        {respondida ? (
          <View style={{ marginTop: 10, gap: 8 }} accessibilityLiveRegion="polite">
            <Texto negrito cor={acertou ? sinal.acerto : sinal.erro}>
              {acertou ? 'Mandou bem!' : 'Quase lá!'}
            </Texto>
            <Texto cor={cor.tinta700}>{item.explicacao}</Texto>
            <Botao titulo={rodada.indice >= total - 1 ? 'Ver resultado' : 'Próxima'} aoTocar={() => setRodada((r) => avancar(r))} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/* Vaga-lume do fundo da toca: brilha e flutua devagar. */
function Vagalume({ x, y, r, d, atraso, reduzido }: { x: number; y: number; r: number; d: number; atraso: number; reduzido: boolean }) {
  const k = useSharedValue(0.2);
  useEffect(() => {
    if (reduzido) {
      k.value = 0.5;
      return;
    }
    k.value = withDelay(atraso, withRepeat(withSequence(withTiming(1, { duration: d / 2 }), withTiming(0.3, { duration: d / 2 })), -1, true));
    return () => cancelAnimation(k);
  }, [k, reduzido, d, atraso]);
  const st = useAnimatedStyle(() => ({ opacity: k.value, transform: [{ translateY: (k.value - 0.5) * -16 }] }));
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: x, top: y, width: r, height: r, borderRadius: r / 2, backgroundColor: '#FDE68A' }, st]} />;
}

/**
 * O cenário da toca: a árvore bonita vista pela boca lá em cima, a luz do
 * dia descendo e vaga-lumes no escuro. Só enfeite, atrás do conteúdo.
 */
function DecoracaoDaToca({ arvore, reduzido, largura, altura, topo }: { arvore: Arvore; reduzido: boolean; largura: number; altura: number; topo: number }) {
  const vagas = [
    { x: largura * 0.16, y: altura * 0.55, r: 5, d: 2200, atraso: 0 },
    { x: largura * 0.82, y: altura * 0.5, r: 4, d: 2600, atraso: 500 },
    { x: largura * 0.3, y: altura * 0.72, r: 6, d: 3000, atraso: 300 },
    { x: largura * 0.7, y: altura * 0.78, r: 4, d: 2400, atraso: 900 },
    { x: largura * 0.52, y: altura * 0.64, r: 5, d: 3200, atraso: 700 },
  ];
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width={largura} height={altura} style={{ position: 'absolute', left: 0, top: 0 }}>
        <Defs>
          <RadialGradient id="feixeToca" cx="0.5" cy="0" r="0.6">
            <Stop offset="0" stopColor="#FDE68A" stopOpacity={0.38} />
            <Stop offset="1" stopColor="#FDE68A" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={largura / 2 - 150} y={0} width={300} height={altura * 0.5} fill="url(#feixeToca)" />
      </Svg>
      <View style={[estilos.bocaToca, { top: topo - 10 }]}>
        <View style={{ position: 'absolute', top: 2, alignSelf: 'center', width: 118 }}>
          <DesenhoArvore arvore={arvore} largura={118} />
        </View>
      </View>
      {vagas.map((v, i) => (
        <Vagalume key={i} {...v} reduzido={reduzido} />
      ))}
    </View>
  );
}

function DentroDaToca({
  arvore,
  total,
  origem,
  materia,
  aoConcluir,
  aoSair,
}: {
  arvore: Arvore;
  total: number;
  origem: { x: number; y: number };
  materia: string;
  aoConcluir: (t: MicroTask, resultado: { acertos: number; total: number }) => void;
  aoSair: () => void;
}) {
  const reduzido = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const feita = arvore.tarefa.completed;

  // A toca abre num círculo que cresce a partir do buraco do tronco.
  const raioFinal = Math.hypot(width, height);
  const abre = useSharedValue(reduzido ? 1 : 0);
  const conteudo = useSharedValue(reduzido ? 1 : 0);
  useEffect(() => {
    if (reduzido) return;
    abre.value = withTiming(1, { duration: 550, easing: Easing.inOut(Easing.quad) });
    conteudo.value = withTiming(1, { duration: 500 });
  }, [reduzido, abre, conteudo]);
  useEffect(() => {
    anunciar(`Missão: ${arvore.tarefa.titulo}`);
  }, [arvore.tarefa.titulo]);

  const circulo = useAnimatedStyle(() => ({ transform: [{ scale: Math.max(0.001, abre.value) }] }));
  const aparecer = useAnimatedStyle(() => ({ opacity: conteudo.value, transform: [{ translateY: (1 - conteudo.value) * 16 }] }));


  return (
    <Modal visible transparent animationType="none" onRequestClose={aoSair} statusBarTranslucent>
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              left: origem.x - raioFinal,
              top: origem.y - raioFinal,
              width: raioFinal * 2,
              height: raioFinal * 2,
              borderRadius: raioFinal,
              backgroundColor: TERRA,
            },
            circulo,
          ]}
        />
        <Animated.View style={[{ flex: 1 }, aparecer]}>
          <DecoracaoDaToca arvore={arvore} reduzido={reduzido} largura={width} altura={height} topo={insets.top} />
          <ScrollView contentContainerStyle={[estilos.toca, { paddingTop: insets.top + 120, paddingBottom: insets.bottom + 32 }]}>
            <View style={estilos.topo}>
              <View style={{ flex: 1 }}>
                <Texto variante="rotulo" cor={cor.ambar100}>
                  Árvore {arvore.indice + 1} de {total}
                </Texto>
                <TituloMissao />
                <Texto variante="titulo" cor={cor.branco} accessibilityRole="header">
                  {arvore.tarefa.titulo}
                </Texto>
              </View>
              <Pressable onPress={aoSair} accessibilityRole="button" accessibilityLabel="Sair da toca" style={estilos.sair} hitSlop={8}>
                <Ionicons name="exit-outline" size={18} color={cor.ambar100} />
                <Texto negrito cor={cor.ambar100}>
                  Sair
                </Texto>
              </Pressable>
            </View>
            <SaguiAterrissando />

            <MissaoQuiz arvore={arvore} materia={materia} feita={feita} aoConcluir={aoConcluir} aoSair={aoSair} />
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */

export function FlorestaDoDia({ tarefas }: { tarefas: MicroTask[] }) {
  const reduzido = useReducedMotion();
  const { width } = useWindowDimensions();
  const largura = width >= 820 ? 190 : 150;
  const floresta = useMemo(() => montarFloresta(tarefas), [tarefas]);
  const total = floresta.arvores.length;
  const [escolhida, setEscolhida] = useState<number | null>(null);
  const indiceSagui = escolhida !== null && floresta.arvores[escolhida] ? escolhida : floresta.indiceAtual >= 0 ? floresta.indiceAtual : total - 1;
  const [fase, setFase] = useState<Fase>('subindo');
  const disparar = useCallback((ev: Evento) => setFase((f) => proximaFase(f, ev)), []);
  /* Matéria de cada árvore: as que o aluno mais erra vêm primeiro. */
  const quizResults = useAppStore((st) => st.quizResults);
  const historico = useMemo(() => acertoPorMateria(quizResults), [quizResults]);
  /* Com a personalização (035), a ordem vem da meta: peso da área no curso
     vezes a lacuna, apertando perto da prova. Sem ela, a regra antiga. */
  const dadosPersonalizacao = usePersonalizacaoStore((st) => st.dados);
  const ordemPelaMeta = useMemo(() => ordemDaMissaoDoAluno(dadosPersonalizacao, historico), [dadosPersonalizacao, historico]);
  const materiaDe = (indice: number) => (ordemPelaMeta ? materiaDaOrdem(indice, ordemPelaMeta) : materiaDaArvore(indice, historico));
  /* Só a missão aprovada conclui a tarefa e dá o XP. */
  const concluirMissao = useCallback((t: MicroTask, r: { acertos: number; total: number }) => {
    registrarComprovacao(t.id, { texto: `Missão de quiz: ${r.acertos} de ${r.total}`, temFoto: false }, (k) => safeGet(k), (k, v) => void safeSet(k, v));
    useAppStore.getState().completeTask(t.id);
    void vibrar('acerto');
    anunciar(`${t.titulo} concluída. Mais ${XP_DA_TAREFA} XP.`);
  }, []);
  const tocas = useRef<(ComponentRef<typeof View> | null)[]>([]);
  const [origem, setOrigem] = useState({ x: width / 2, y: 300 });

  // De qual árvore ele sai correndo (ver o web).
  const primeira = useRef(true);
  const indiceAnterior = useRef(indiceSagui);
  const [corrida, setCorrida] = useState<{ de: number; para: number } | null>(null);
  useEffect(() => {
    if (primeira.current) {
      primeira.current = false;
      return;
    }
    if (fase !== 'dentro' && fase !== 'correndo') setCorrida({ de: indiceAnterior.current, para: indiceSagui });
    indiceAnterior.current = indiceSagui;
    disparar('mudouDeArvore');
    // fase de propósito fora das dependências: só a troca de árvore dispara.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indiceSagui, disparar]);

  useEffect(() => {
    if (fase !== 'correndo' && fase !== 'subindo' && fase !== 'entrando' && fase !== 'saindo') return;
    const t = setTimeout(() => disparar('fimDaAnimacao'), duracaoDaFase(fase, reduzido));
    return () => clearTimeout(t);
  }, [fase, reduzido, disparar]);

  useEffect(() => {
    if (fase === 'pronto' && escolhida !== null && floresta.arvores[escolhida]?.tarefa.completed) setEscolhida(null);
  }, [fase, escolhida, floresta]);

  /* Tocar na árvore só leva o sagui até ela; entrar na missão é sempre
     pelo botão "Iniciar missão" (ver o web). */
  function levarSaguiAte(indice: number) {
    // Correndo, ele já está a caminho de uma árvore: o toque espera.
    if (fase === 'correndo') return;
    if (indice !== indiceSagui) setEscolhida(indice);
  }

  function iniciarMissao(indice: number) {
    tocas.current[indice]?.measureInWindow((x, y, w, h) => setOrigem({ x: x + w / 2, y: y + h / 2 }));
    // Prende o sagui nesta árvore com a missão aberta (ver o web).
    setEscolhida(indice);
    disparar('tocar');
  }

  const escala = largura / QUADRO_ARVORE.largura;
  const alturaArvore = QUADRO_ARVORE.altura * escala;
  const arvoreDoSagui = floresta.arvores[indiceSagui];

  /* Caminho de terra pelos pés das árvores, medido pelo layout de cada
     linha (a árvore fica centrada na altura da linha, à esquerda ou à
     direita conforme o lado). */
  const [larguraLista, setLarguraLista] = useState(0);
  const [alturaLista, setAlturaLista] = useState(0);
  // O SVG precisa do tamanho em número: em porcentagem ele não cobria a
  // área inteira no web do Expo.
  const [tamanhoCena, setTamanhoCena] = useState({ w: 0, h: 0 });
  const [linhas, setLinhas] = useState<Record<number, { y: number; altura: number }>>({});
  const caminho = useMemo(() => {
    if (!larguraLista) return '';
    const pontos = floresta.arvores
      .filter((a) => linhas[a.indice])
      .map((a) => {
        const l = linhas[a.indice];
        const x = a.lado === 'esquerda' ? largura / 2 : larguraLista - largura / 2;
        return { x, y: l.y + (l.altura - alturaArvore) / 2 + alturaArvore - 10 };
      });
    return pontos.length === floresta.arvores.length ? caminhoEntreArvores(pontos) : '';
  }, [floresta.arvores, linhas, larguraLista, largura, alturaArvore]);

  /* Canto de cada árvore na lista: o mesmo cálculo do caminho, para a
     corrida passar por cima da terra. */
  const cantoDaArvore = (indice: number) => {
    const a = floresta.arvores[indice];
    const l = linhas[indice];
    if (!a || !l || !larguraLista) return null;
    return { x: a.lado === 'esquerda' ? 0 : larguraLista - largura, y: l.y + (l.altura - alturaArvore) / 2 };
  };

  return (
    <View style={estilos.cena} onLayout={(e) => setTamanhoCena({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <CeuDaFloresta largura={tamanhoCena.w} altura={tamanhoCena.h} />
      <View
        style={estilos.floresta}
        accessibilityRole="list"
        onLayout={(e) => {
          setLarguraLista(e.nativeEvent.layout.width);
          setAlturaLista(e.nativeEvent.layout.height);
        }}
      >
      {caminho ? (
        <Svg pointerEvents="none" width={larguraLista} height={alturaLista} style={{ position: 'absolute', left: 0, top: 0 }}>
          <Path d={caminho} fill="none" stroke="#E9D5B5" strokeWidth={22} strokeLinecap="round" />
          <Path d={caminho} fill="none" stroke="#FFF7E8" strokeWidth={4} strokeLinecap="round" strokeDasharray="2 16" />
        </Svg>
      ) : null}
      {fase === 'correndo' && !reduzido && corrida ? (
        <SaguiCorrendo key={`${corrida.de}-${corrida.para}`} de={corrida.de} para={corrida.para} arvores={floresta.arvores} canto={cantoDaArvore} largura={largura} alturaArvore={alturaArvore} />
      ) : null}
      {floresta.arvores.map((a) => {
        const comSagui = a.indice === indiceSagui;
        const toca = centroDaToca(a.alturaToca);
        return (
          <View
            key={a.tarefa.id}
            onLayout={(e) => {
              const { y, height } = e.nativeEvent.layout;
              setLinhas((atual) => ({ ...atual, [a.indice]: { y, altura: height } }));
            }}
            style={[estilos.linha, { flexDirection: a.lado === 'esquerda' ? 'row' : 'row-reverse', zIndex: comSagui && fase !== 'pronto' ? 10 : 0 }]}
          >
            <ArvoreComZoom fase={fase} ativo={comSagui} origem={{ x: toca.x * escala, y: toca.y * escala }} largura={largura} altura={alturaArvore}>
              <Pressable
                onPress={() => levarSaguiAte(a.indice)}
                disabled={a.estado === 'feita'}
                accessibilityRole="button"
                accessibilityLabel={rotuloDaArvore(a, total, comSagui)}
                accessibilityState={{ disabled: a.estado === 'feita' }}
              >
                <DesenhoArvore arvore={a} largura={largura} />
              </Pressable>
              <View
                ref={(el) => {
                  tocas.current[a.indice] = el;
                }}
                collapsable={false}
                pointerEvents="none"
                style={{ position: 'absolute', left: toca.x * escala - 10, top: toca.y * escala - 10, width: 20, height: 20 }}
              />
              {comSagui && !reduzido && !floresta.todasFeitas && fase !== 'correndo' ? <EfeitosDaCena fase={fase} largura={largura} alturaToca={a.alturaToca} /> : null}
              {comSagui && fase !== 'correndo' ? <SaguiNoTronco fase={fase} largura={largura} alturaToca={a.alturaToca} todasFeitas={floresta.todasFeitas} /> : null}
              {a.estado === 'feita' ? (
                <View style={estilos.selo}>
                  <Ionicons name="checkmark" size={18} color={cor.branco} />
                </View>
              ) : null}
            </ArvoreComZoom>
            <View
              style={[
                estilos.cartaoArvore,
                comSagui && a.estado !== 'feita' ? estilos.cartaoDaVez : null,
                { alignItems: a.lado === 'esquerda' ? 'flex-start' : 'flex-end' },
              ]}
            >
              <Texto variante="rotulo">Árvore {a.indice + 1}</Texto>
              <Texto
                negrito
                cor={a.estado === 'feita' ? cor.cinza400 : cor.tinta900}
                style={[{ textAlign: a.lado === 'esquerda' ? 'left' : 'right' }, a.estado === 'feita' ? { textDecorationLine: 'line-through' } : null]}
              >
                {a.tarefa.titulo}
              </Texto>
              <SeloDoTipo especie={a.especie} materia={materiaDe(a.indice)} />
              {comSagui && a.estado !== 'feita' ? (
                <Botao
                  /* "Iniciar" e não "Iniciar missão": no cartão estreito do
                     celular o texto quebrava em duas linhas dentro do botão.
                     O leitor de tela ouve o nome inteiro. */
                  titulo="Iniciar"
                  icone="play"
                  variante="ambar"
                  aoTocar={() => iniciarMissao(a.indice)}
                  desabilitado={fase === 'correndo' || fase === 'entrando' || fase === 'dentro'}
                  rotuloAcessivel={`Iniciar missão: ${a.tarefa.titulo}`}
                  compacto
                  estilo={{ marginTop: 8, alignSelf: 'stretch' }}
                />
              ) : null}
              {a.estado === 'feita' ? (
                <Texto variante="legenda" negrito cor={cor.esmeralda700}>
                  Missão cumprida
                </Texto>
              ) : null}
            </View>
          </View>
        );
      })}

      <View style={estilos.fim} accessible accessibilityLabel={floresta.todasFeitas ? 'Plano do dia completo' : 'Fim da floresta de hoje'}>
        <View style={[estilos.trofeu, { backgroundColor: floresta.todasFeitas ? cor.ambar500 : cor.cinza200 }]}>
          <Ionicons name="trophy" size={40} color={floresta.todasFeitas ? cor.branco : cor.cinza400} />
        </View>
        <Texto negrito cor={floresta.todasFeitas ? cor.ambar700 : cor.tinta500}>
          {floresta.todasFeitas ? 'Plano do dia completo!' : 'Termine as árvores para fechar o dia'}
        </Texto>
      </View>
      </View>

      {fase === 'dentro' && arvoreDoSagui ? (
        <DentroDaToca
          key={arvoreDoSagui.tarefa.id}
          arvore={arvoreDoSagui}
          total={total}
          origem={origem}
          materia={materiaDe(arvoreDoSagui.indice)}
          aoConcluir={concluirMissao}
          aoSair={() => disparar('fechar')}
        />
      ) : null}
    </View>
  );
}

const TERRA = '#5A341A';


const estilos = StyleSheet.create({
  balaoCorrida: { position: 'absolute', width: 220, alignItems: 'center', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16, borderWidth: 2, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' },
  missaoPop: { fontSize: 36, lineHeight: 42, fontWeight: '900', textShadowColor: 'rgba(245,158,11,0.75)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 14 },
  cena: { borderRadius: 28, borderWidth: 2, borderColor: '#E0F2FE', overflow: 'visible', paddingHorizontal: 10, paddingTop: 20, paddingBottom: 12 },
  floresta: { gap: 4, paddingVertical: 8, width: '100%', maxWidth: 480, alignSelf: 'center' },
  cartaoArvore: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderRadius: raio.lg,
    borderWidth: 2,
    borderColor: cor.cinza200,
    borderBottomWidth: 6,
    borderBottomColor: cor.cinza300,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  cartaoDaVez: { borderColor: '#FCD34D', borderBottomColor: '#D97706' },
  seloTipo: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' },
  balao: { backgroundColor: cor.branco, borderRadius: raio.lg, borderWidth: 2, borderColor: '#FDE68A', padding: 14, gap: 4 },
  pontaBalao: {
    position: 'absolute',
    top: -9,
    alignSelf: 'center',
    width: 16,
    height: 16,
    backgroundColor: cor.branco,
    borderLeftWidth: 2,
    borderTopWidth: 2,
    borderColor: '#FDE68A',
    transform: [{ rotate: '45deg' }],
  },
  pilulaXp: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#FBBF24', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, marginTop: 6 },
  linha: { alignItems: 'center', gap: 12 },
  selo: {
    position: 'absolute',
    bottom: 2,
    alignSelf: 'center',
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: cor.esmeralda700,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fim: { alignItems: 'center', gap: 8, marginTop: 12 },
  trofeu: { width: 88, height: 80, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  toca: { paddingHorizontal: 16, gap: 12, width: '100%', maxWidth: 520, alignSelf: 'center' },
  bocaToca: { position: 'absolute', alignSelf: 'center', width: 118, height: 118, borderRadius: 59, borderWidth: 6, borderColor: '#3B2412', overflow: 'hidden', backgroundColor: '#E8F3FF' },
  topo: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  sair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: raio.md,
    borderWidth: 2,
    borderColor: 'rgba(254,243,199,0.4)',
  },
  saguiDentro: { width: 112, height: 112, resizeMode: 'contain', alignSelf: 'center' },
  passo: { backgroundColor: '#FFFBEB', borderRadius: raio.lg, borderWidth: 2, borderColor: '#FDE68A', padding: 14 },
  passoFeito: { backgroundColor: '#ECFDF5', borderColor: cor.esmeralda700 },
  selos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  seloMissao: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  proposta: { marginTop: 10, padding: 10, borderRadius: raio.md, borderWidth: 2, borderStyle: 'dashed', borderColor: '#FCD34D', backgroundColor: cor.branco },
  opcao: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, borderRadius: raio.md, borderWidth: 2, borderColor: cor.cinza300, backgroundColor: cor.branco, justifyContent: 'center' },
  concluida: {
    marginTop: 10,
    minHeight: 46,
    borderRadius: raio.md,
    backgroundColor: cor.esmeralda700,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
});
