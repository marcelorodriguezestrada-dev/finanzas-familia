// Pasa de la planilla de cobros (contratos) a la anual. Son enlaces
// comunes a propósito: si hay cambios sin guardar, el navegador avisa.
export function SolapasPlanilla({ activa }: { activa: 'cobros' | 'anual' }) {
  const solapa = (on: boolean) => `px-3 py-1.5 font-body text-xs ${on ? 'bg-ink text-white font-semibold' : 'bg-white text-ink'}`
  return (
    <div className="inline-flex rounded-lg overflow-hidden border border-line mb-3">
      <a href="/planilla" aria-current={activa === 'cobros' ? 'page' : undefined} className={solapa(activa === 'cobros')}>Cobros por contrato</a>
      <a href="/planilla-anual" aria-current={activa === 'anual' ? 'page' : undefined} className={solapa(activa === 'anual')}>Año completo</a>
    </div>
  )
}
