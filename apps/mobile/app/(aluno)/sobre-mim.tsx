import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAppStore } from '@mentor/state/appStore';
import { usePersonalizacaoStore } from '@mentor/state/personalizacaoStore';
import { montarTelaPersonalizacao, type MateriaNaTela } from '@mentor/core/perfilAprendizagem';
import { Botao } from '../../src/ui/Botao';
import { Cartao } from '../../src/ui/Cartao';
import { Tela } from '../../src/ui/Tela';
import { Texto } from '../../src/ui/Texto';
import { cor, raio } from '../../src/ui/tema';

const COR_DO_ROTULO: Record<MateriaNaTela['rotulo'], { fundo: string; texto: string }> = {
  Dominado: { fundo: cor.esmeralda50, texto: cor.esmeralda700 },
  'Quase lá': { fundo: cor.ambar100, texto: cor.ambar700 },
  'Precisa de reforço': { fundo: cor.vermelho50, texto: cor.vermelho700 },
  'Poucos dados': { fundo: cor.cinza100, texto: cor.cinza400 },
};

/**
 * O que o Mentor sabe sobre mim (035). Mesmos textos do Perfil do web
 * (`montarTelaPersonalizacao`). Pais, professores e escola não leem isto.
 */
export default function SobreMim() {
  const dados = usePersonalizacaoStore((s) => s.dados);
  const carregado = usePersonalizacaoStore((s) => s.carregado);
  const setToast = useAppStore((s) => s.setToast);
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const tela = useMemo(() => (dados ? montarTelaPersonalizacao(dados) : null), [dados]);

  async function alternar() {
    if (!dados) return;
    setOcupado(true);
    const ok = await usePersonalizacaoStore.getState().alternar(!dados.ligada);
    setOcupado(false);
    if (!ok) setToast('Não foi possível mudar agora.', 'error');
  }

  async function apagar() {
    setOcupado(true);
    const ok = await usePersonalizacaoStore.getState().apagar();
    setOcupado(false);
    setConfirmando(false);
    setToast(ok ? 'Apagado. O mapa recomeça a partir da sua próxima resposta.' : 'Não foi possível apagar agora.', ok ? 'success' : 'error');
  }

  return (
    <Tela cabecalho={{ titulo: 'Sobre mim', subtitulo: 'O que o Mentor sabe sobre você', cor: 'ceu', pose: 'aprovacao', voltar: true }}>
      {!carregado ? (
        <Texto variante="legenda">Carregando…</Texto>
      ) : !tela || !dados ? (
        <Cartao>
          <Texto>Sem conexão com o servidor agora. Tente de novo mais tarde.</Texto>
        </Cartao>
      ) : (
        <>
          <Cartao estilo={{ gap: 8 }}>
            <Texto variante="legenda">{tela.aviso}</Texto>
            {tela.frases.length > 0 ? (
              tela.frases.map((f) => <Texto key={f}>• {f}</Texto>)
            ) : (
              <Texto>Ainda não deu para tirar conclusões. Responda questões e avalie as respostas do Mentor com os botões útil e não útil.</Texto>
            )}
          </Cartao>

          {tela.materias.length > 0 ? (
            <Cartao estilo={{ gap: 10 }}>
              <Texto variante="subtitulo" accessibilityRole="header">
                O que eu domino
              </Texto>
              {tela.materias.map((m) => (
                <View key={m.materia} style={estilos.materia}>
                  <View style={estilos.linha}>
                    <Texto negrito>{m.materia}</Texto>
                    {m.pct !== null ? <Texto variante="legenda">{m.pct}%</Texto> : null}
                    <View style={[estilos.selo, { backgroundColor: COR_DO_ROTULO[m.rotulo].fundo }]}>
                      <Texto variante="legenda" negrito cor={COR_DO_ROTULO[m.rotulo].texto}>
                        {m.rotulo}
                      </Texto>
                    </View>
                  </View>
                  {m.fracos.length > 0 ? <Texto variante="legenda">Reforçar: {m.fracos.join(', ')}</Texto> : null}
                  {m.fortes.length > 0 ? <Texto variante="legenda">Firme em: {m.fortes.join(', ')}</Texto> : null}
                </View>
              ))}
            </Cartao>
          ) : null}

          {tela.estado !== 'comparacao' ? (
            <Botao
              titulo={dados.ligada ? 'Desligar a personalização' : 'Ligar a personalização'}
              variante="secundario"
              desabilitado={ocupado}
              aoTocar={() => void alternar()}
            />
          ) : null}
          {confirmando ? (
            <Cartao estilo={{ gap: 10 }}>
              <Texto variante="legenda">
                Apaga seus votos e o mapa do que você domina. Suas respostas do quiz ficam, para o app não repetir questão. Horário e
                duração vêm do seu histórico de estudo: para o Mentor parar de usar, desligue a personalização.
              </Texto>
              <Botao titulo="Sim, apagar" variante="perigo" desabilitado={ocupado} aoTocar={() => void apagar()} />
              <Botao titulo="Cancelar" variante="fantasma" desabilitado={ocupado} aoTocar={() => setConfirmando(false)} />
            </Cartao>
          ) : (
            <Botao titulo="Apagar o que o Mentor sabe" variante="fantasma" icone="trash-outline" desabilitado={ocupado} aoTocar={() => setConfirmando(true)} />
          )}
        </>
      )}
    </Tela>
  );
}

const estilos = StyleSheet.create({
  materia: { gap: 4, paddingVertical: 8, borderTopWidth: 1, borderTopColor: cor.cinza100 },
  linha: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  selo: { marginLeft: 'auto', paddingHorizontal: 10, paddingVertical: 3, borderRadius: raio.pilula },
});
