import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { imagemPermitida, partesDoTexto } from '@mentor/core/bancoDeQuestoes';
import { TextoRico } from '../mentor/TextoRico';
import { cor, raio } from '../../ui/tema';

/**
 * Figura de questão na largura do cartão. O RN não sabe a altura de uma
 * imagem remota: sem medir, ou ela vira uma faixa fina ou estica o
 * gráfico. `Image.getSize` dá a proporção; até chegar, fica 4:3.
 */
export function FiguraDaQuestao({ url, descricao, alturaMaxima }: { url: string; descricao: string; alturaMaxima?: number }) {
  const [proporcao, setProporcao] = useState(4 / 3);
  useEffect(() => {
    let vivo = true;
    Image.getSize(url, (w, h) => { if (vivo && w > 0 && h > 0) setProporcao(w / h); }, () => {});
    return () => { vivo = false; };
  }, [url]);
  if (!imagemPermitida(url)) return null;
  return (
    <Image
      source={{ uri: url }}
      accessibilityLabel={descricao || 'Figura da questão'}
      resizeMode="contain"
      style={{
        width: '100%',
        aspectRatio: proporcao,
        maxHeight: alturaMaxima,
        borderRadius: raio.md,
        backgroundColor: cor.branco,
      }}
    />
  );
}

/** Texto de questão do ENEM com as figuras no meio, na ordem da prova. */
export function TextoComFiguras({ texto }: { texto: string }) {
  const partes = partesDoTexto(texto);
  if (!partes.some((p) => p.tipo === 'imagem')) return <TextoRico texto={texto} />;
  return (
    <View style={{ gap: 8 }}>
      {partes.map((p, i) =>
        p.tipo === 'texto' ? <TextoRico key={i} texto={p.texto} /> : <FiguraDaQuestao key={i} url={p.url} descricao={p.descricao} />,
      )}
    </View>
  );
}
