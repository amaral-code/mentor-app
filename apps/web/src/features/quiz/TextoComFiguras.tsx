import { imagemPermitida, partesDoTexto } from '@mentor/core/bancoDeQuestoes';

/**
 * Texto de questão do ENEM com as figuras no meio, na ordem da prova.
 * Figura fora do nosso armazenamento não é desenhada (a CSP bloquearia
 * e ficaria um ícone de imagem quebrada); a questão inteira já é
 * descartada antes, em `paraQuestaoDoQuiz`, então isto é só a segunda trava.
 */
export function TextoComFiguras({ texto, className }: { texto: string; className: string }) {
  const partes = partesDoTexto(texto);
  if (!partes.some((p) => p.tipo === 'imagem')) return <p className={className}>{texto}</p>;
  return (
    <div className="space-y-3">
      {partes.map((p, i) =>
        p.tipo === 'texto' ? (
          <p key={i} className={className}>{p.texto}</p>
        ) : imagemPermitida(p.url) ? (
          <img
            key={i}
            src={p.url}
            alt={p.descricao || 'Figura da questão'}
            loading="lazy"
            className="block max-w-full h-auto mx-auto rounded-xl border-2 border-slate-200 bg-white"
          />
        ) : null,
      )}
    </div>
  );
}
