/**
 * Créditos dos autores, no rodapé de todas as telas (pedido do dono).
 *
 * Fica no fluxo normal da página, e não fixo: fixo, disputaria espaço com
 * a barra inferior do celular e cobriria conteúdo. Texto pequeno e cinza
 * para não competir com a tela, mas em slate-500: o 400 fica abaixo do
 * contraste AA sobre o branco.
 */
export function Creditos({ className = '' }: { className?: string }) {
  return (
    <footer className={`py-4 text-center text-[11px] text-slate-500 select-none ${className}`}>
      Feito por Miguel Amaral e Daniel Otavio
    </footer>
  );
}
