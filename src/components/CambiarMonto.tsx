'use client'

import { useState } from 'react'
import { useAuth } from '@/lib/auth'
import { cambiarMontoDesde, esquemaDeAlquiler, etiquetaMes, formatoBs } from '@/lib/esquemaPago'
import { estadoCuotas } from '@/lib/cobros'
import { montoEscrito } from '@/lib/planillaAnual'

// Cambia el monto mensual de un alquiler con contrato desde un mes: las
// cuotas anteriores quedan como estaban.
export function CambiarMonto({ alquiler, mesInicial, movimientos, onListo, onCancelar }: { alquiler: any; mesInicial?: string; movimientos: any[]; onListo: (mensaje: string) => void; onCancelar: () => void }) {
  const { obtenerToken } = useAuth()
  const ahora = new Date()
  const mesHoy = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`
  const hasta = alquiler.fechaFin ? alquiler.fechaFin.slice(0, 7) : `${ahora.getFullYear() + 1}-12`
  const cuotas = estadoCuotas(alquiler, movimientos, { hasta })
  // Meses desde los que se puede separar el cambio sin tocar los anteriores.
  const opciones = cuotas.filter((c) => cambiarMontoDesde(alquiler, c.mes, 1))
  const [desde, setDesde] = useState((opciones.find((c) => c.mes === mesInicial) || opciones.find((c) => c.mes >= mesHoy && c.pagado === 0) || opciones[opciones.length - 1])?.mes || '')
  const [monto, setMonto] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')

  const actual = cuotas.find((c) => c.mes === desde)?.montoMensual || 0
  const nuevo = montoEscrito(monto) || 0
  const esquema = nuevo > 0 && desde ? cambiarMontoDesde(alquiler, desde, nuevo) : null
  // Meses ya cobrados completos que pasarían a deber una diferencia.
  const conSaldo = esquema
    ? estadoCuotas({ ...alquiler, esquemaPago: esquema }, movimientos, { hasta }).filter((c) => c.estado === 'parcial' && cuotas.find((x) => x.mes === c.mes)?.estado === 'pagada')
    : []
  const escalonado = (esquemaDeAlquiler(alquiler)?.tramos.length || 0) > 1

  async function guardar() {
    setError('')
    if (!esquema) return setError('Escribí el monto nuevo, por ejemplo 2500.')
    setGuardando(true)
    try {
      const token = await obtenerToken()
      const d = await fetch(`/api/alquileres/${alquiler.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ esquemaPago: esquema, motivo: `Monto ${formatoBs(nuevo)} desde ${etiquetaMes(desde).toLowerCase()} (planilla anual)` }),
      }).then((r) => r.json())
      if (d.error) return setError(d.error)
      onListo(`✓ ${alquiler.inquilinoNombre}: ${formatoBs(nuevo)} por mes desde ${etiquetaMes(desde).toLowerCase()}.`)
    } catch (err: any) {
      setError(err.message || 'No se pudo cambiar el monto.')
    } finally {
      setGuardando(false)
    }
  }

  const input = 'w-full px-3 py-2.5 rounded-lg border border-line font-body text-sm text-ink bg-white'
  const et = 'font-body text-[11px] text-inksoft block mb-1'
  if (!opciones.length) return <div className="font-body text-sm text-inksoft">Este contrato no tiene cuotas para cambiar. Revisá sus fechas en Alquileres.</div>

  return (
    <form onSubmit={(e) => { e.preventDefault(); guardar() }} className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className={et}>Monto nuevo por mes</span>
          <input autoFocus inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder={String(actual)} className={input} />
        </label>
        <label>
          <span className={et}>Desde</span>
          <select value={desde} onChange={(e) => setDesde(e.target.value)} className={input}>
            {opciones.map((c) => <option key={c.mes} value={c.mes}>{etiquetaMes(c.mes)}{c.pagado > 0 ? ' (con cobros)' : ''}</option>)}
          </select>
        </label>
      </div>
      <div className="font-body text-xs text-inksoft">
        Hoy para {etiquetaMes(desde).toLowerCase()} corresponden {formatoBs(actual)}. Los meses anteriores no cambian{escalonado ? '; los aumentos que tenía de ahí en adelante se reemplazan por este monto' : ''}. El documento firmado tampoco se modifica.
      </div>
      {conSaldo.length > 0 && (
        <div className="font-body text-xs text-[#6A5011] border border-ocre bg-ocresoft rounded-lg px-3 py-2">
          Ojo: {conSaldo.map((c) => etiquetaMes(c.mes).toLowerCase()).join(', ')} ya {conSaldo.length === 1 ? 'estaba pagado' : 'estaban pagados'} y {conSaldo.length === 1 ? 'pasaría' : 'pasarían'} a deber la diferencia.
        </div>
      )}
      {error && <div role="alert" className="font-body text-xs text-rojo">{error}</div>}
      <div className="flex gap-2">
        <button type="submit" disabled={guardando} className="flex-1 min-h-[44px] rounded-lg bg-verde text-white font-body text-sm font-semibold disabled:opacity-60">{guardando ? 'Guardando...' : 'Cambiar monto'}</button>
        <button type="button" onClick={onCancelar} className="px-4 min-h-[44px] rounded-lg border border-line bg-white font-body text-sm text-ink">Cancelar</button>
      </div>
    </form>
  )
}
