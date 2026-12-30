import { useMemo, useState } from 'react';
import { Brain, Trash2 } from 'lucide-react';
import { useAppStore } from '@mentor/state/appStore';
import { usePersonalizacaoStore } from '@mentor/state/personalizacaoStore';
import { montarTelaPersonalizacao } from '@mentor/core/perfilAprendizagem';

const COR_DO_ROTULO: Record<string, string> = {
  Dominado: 'bg-emerald-100 text-emerald-700',
  'Quase lá': 'bg-amber-100 text-amber-700',
  'Precisa de reforço': 'bg-rose-100 text-rose-700',
  'Poucos dados': 'bg-slate-100 text-slate-600',
};

/**
 * O QUE O MENTOR SABE SOBRE MIM (035).
 *
 * Decisão aprovada: o aluno vê o perfil em frases simples, apaga e desliga.
 * Pais, professores e escola não leem nada disto. Os textos vêm de
 * `montarTelaPersonalizacao`, o mesmo do app.
 */
export function SecaoPersonalizacao() {
  const dados = usePersonalizacaoStore((s) => s.dados);
  const carregado = usePersonalizacaoStore((s) => s.carregado);
  const setToast = useAppStore((s) => s.setToast);
  const [confirmandoApagar, setConfirmandoApagar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const tela = useMemo(() => (dados ? montarTelaPersonalizacao(dados) : null), [dados]);

  if (!carregado) return null;
  if (!dados || !tela) return null;

  async function alternar() {
    setOcupado(true);
    const ok = await usePersonalizacaoStore.getState().alternar(!dados!.ligada);
    setOcupado(false);
    if (!ok) setToast('Não foi possível mudar agora.', 'error');
  }

  async function apagar() {
    setOcupado(true);
    const ok = await usePersonalizacaoStore.getState().apagar();
    setOcupado(false);
    setConfirmandoApagar(false);
    setToast(ok ? 'Apagado. O mapa recomeça a partir da sua próxima resposta.' : 'Não foi possível apagar agora.', ok ? 'success' : 'error');
  }

  return (
    <div id="secao-personalizacao" className="glass-card rounded-2xl p-5 scroll-mt-24">
      <h2 className="text-sm font-semibold text-slate-700 mb-1 flex items-center gap-2">
        <Brain size={15} className="text-ceu-500" /> O que o Mentor sabe sobre mim
      </h2>
      <p className="text-xs text-slate-500 mb-4 leading-relaxed">{tela.aviso}</p>

      {tela.frases.length > 0 ? (
        <ul className="space-y-1.5 mb-4">
          {tela.frases.map((f) => (
            <li key={f} className="text-sm text-tinta-900">• {f}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-600 mb-4">
          Ainda não deu para tirar conclusões. Responda questões e avalie as respostas do Mentor com os botões útil e não útil.
        </p>
      )}

      {tela.materias.length > 0 && (
        <div className="mb-4">
          <h3 className="text-xs text-slate-500 mb-2 font-medium uppercase tracking-wider">O que eu domino</h3>
          <ul className="space-y-2">
            {tela.materias.map((m) => (
              <li key={m.materia} className="glass-light rounded-xl p-3 border border-slate-200">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-tinta-900">{m.materia}</span>
                  {m.pct !== null && <span className="text-xs text-slate-500 tabular-nums">{m.pct}%</span>}
                  <span className={`ml-auto text-[11px] px-2 py-0.5 rounded-full font-extrabold ${COR_DO_ROTULO[m.rotulo]}`}>{m.rotulo}</span>
                </div>
                {m.fracos.length > 0 && <p className="text-xs text-slate-600 mt-1">Reforçar: {m.fracos.join(', ')}</p>}
                {m.fortes.length > 0 && <p className="text-xs text-slate-600 mt-1">Firme em: {m.fortes.join(', ')}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {tela.estado !== 'comparacao' && (
          <button type="button" disabled={ocupado} onClick={() => void alternar()} className="btn-secondary h-10 px-4 text-sm">
            {dados.ligada ? 'Desligar a personalização' : 'Ligar a personalização'}
          </button>
        )}
        {confirmandoApagar ? (
          <>
            <button type="button" disabled={ocupado} onClick={() => void apagar()} className="btn-perigo h-10 px-4 text-sm">
              Sim, apagar
            </button>
            <button type="button" disabled={ocupado} onClick={() => setConfirmandoApagar(false)} className="btn-secondary h-10 px-4 text-sm">
              Cancelar
            </button>
          </>
        ) : (
          <button type="button" disabled={ocupado} onClick={() => setConfirmandoApagar(true)} className="btn-secondary h-10 px-4 text-sm inline-flex items-center gap-1.5">
            <Trash2 size={14} /> Apagar o que o Mentor sabe
          </button>
        )}
      </div>
      {confirmandoApagar && (
        <p className="text-xs text-slate-500 mt-2">
          Apaga seus votos e o mapa do que você domina. Suas respostas do quiz ficam, para o app não repetir questão.
          Horário e duração vêm do seu histórico de estudo: para o Mentor parar de usar, desligue a personalização.
        </p>
      )}
    </div>
  );
}
