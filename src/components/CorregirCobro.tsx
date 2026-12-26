'use client'

import { useState } from 'react'
import { useAuth } from '@/lib/auth'
import { cuotaDelMes, etiquetaMes, fechaCorta, formatoBs, redondear } from '@/lib/esquemaPago'
import { esCobroDeAlquiler, mesDeCobro } from '@/lib/cobros'
import { montoEscrito } from '@/lib/planillaAnual'

// Corrige o borra los cobros ya registrados de un mes de un alquiler.
export function CorregirCobro({ alquiler, mes, movimientos, onListo, onCambiarMensual, onCancelar }: { alquiler: any; mes: string; movimientos: any[]; onListo: (mensaje: string) => void; onCambiarMensual: () => void; onCancelar: () => void }) {
  const { obtenerToken } = useAuth()
  const cobros = movimientos.filter((m) => esCobroDeAlquiler(m, alquiler.id) && mesDeCobro(m) === mes)
  const [id, setId] = useState<string>(cobros[0]?.id || '')
  const cobro = cobros.find((c) => c.id === id)
  const [monto, setMonto] = useState(String(cobro?.monto ?? ''))
  const [fecha, setFecha] = useState(cobro?.fecha || '')
  const [explicacion, setExplicacion] = useState(cobro?.nota || '')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')

  const cuota = cuotaDelMes(alquiler, mes)
  const nuevo = montoEscrito(monto) || 0
  const otros = cobros.filter((c) => c.id !== id).reduce((s, c) => s + Number(c.monto || 0), 0)
  const saldo = cuota ? redondear(cuota.monto - otros - nuevo) : 0
  const nombreMes = etiquetaMes(mes).toLowerCase()

  function elegir(c: any) {
    setId(c.id)
    setMonto(String(c.monto))
    setFecha(c.fecha || '')
    setExplicacion(c.nota || '')
    setError('')
  }

  async function mandar(ruta: string, method: string, body: any, listo: string) {
    setError('')
    setGuardando(true)
    try {
      const token = await obtenerToken()
      const d = await fetch(ruta, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }).then((r) => r.json())
      if (d.error) return setError(d.error)
      onListo(listo)
    } catch (err: any) {
      setError(err.message || 'No se pudo guardar.')
    } finally {
      setGuardando(false)
    }
  }
  function guardar() {
    if (!(nuevo > 0)) return setError('Escribí un monto mayor a cero. Si no pagó, usá "Borrar cobro".')
    if (saldo < -0.009) return setError('Es más de lo que corresponde ese mes.')
    if (saldo > 0.009 && explicacion.trim().length < 5) return setError('Queda como pago parcial: escribí por qué no pagó todo.')
    mandar(`/api/cobrar-alquiler/${id}`, 'PATCH', { monto: nuevo, fecha, explicacion: saldo > 0.009 ? explicacion : '' }, `✓ ${alquiler.inquilinoNombre}: ${nombreMes} corregido a ${formatoBs(nuevo)}.`)
  }
  function borrar() {
    if (!confirm(`¿Borrar el cobro de ${formatoBs(Number(cobro.monto))} de ${nombreMes}? También sale de Ingresos y gastos.`)) return
    mandar(`/api/movimientos/${id}`, 'DELETE', undefined, `✓ ${alquiler.inquilinoNombre}: cobro de ${nombreMes} borrado.`)
  }

  const input = 'w-full px-3 py-2.5 rounded-lg border border-line font-body text-sm text-ink bg-white'
  const et = 'font-body text-[11px] text-inksoft block mb-1'
  if (!cobro) return <div className="font-body text-sm text-inksoft">No hay cobros registrados en {nombreMes}.</div>

  return (
    <form onSubmit={(e) => { e.preventDefault(); guardar() }} className="flex flex-col gap-3">
      <div className="font-body text-xs text-inksoft">
        {etiquetaMes(mes)}{cuota ? ` · corresponden ${formatoBs(cuota.monto)}` : ''}
      </div>
      {cobros.length > 1 && (
        <label>
          <span className={et}>Hay {cobros.length} pagos en este mes. ¿Cuál corregís?</span>
          <select value={id} onChange={(e) => elegir(cobros.find((c) => c.id === e.target.value))} className={input}>
            {cobros.map((c) => <option key={c.id} value={c.id}>{formatoBs(Number(c.monto))} del {fechaCorta(c.fecha)}</option>)}
          </select>
        </label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className={et}>Monto que pagó</span>
          <input autoFocus onFocus={(e) => e.target.select()} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} className={input} />
        </label>
        <label>
          <span className={et}>Fecha en que pagó</span>
          <input type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} className={input} />
        </label>
      </div>
      {saldo < -0.009 && (
        <div className="font-body text-xs text-[#6A5011] border border-ocre bg-ocresoft rounded-lg px-3 py-2">
          Es más de lo que corresponde ese mes. Si el alquiler era mayor, primero <button type="button" onClick={onCambiarMensual} className="underline font-semibold">cambiá el monto mensual</button> desde {nombreMes}.
        </div>
      )}
      {saldo > 0.009 && nuevo > 0 && (
        <label>
          <span className={et}>Faltan {formatoBs(saldo)}. ¿Por qué no pagó todo? (queda una alerta para la reunión)</span>
          <textarea rows={2} value={explicacion} onChange={(e) => setExplicacion(e.target.value)} className={input} />
        </label>
      )}
      {error && <div role="alert" className="font-body text-xs text-rojo">{error}</div>}
      <div className="flex gap-2 flex-wrap">
        <button type="submit" disabled={guardando} className="flex-1 min-h-[44px] rounded-lg bg-verde text-white font-body text-sm font-semibold disabled:opacity-60">{guardando ? 'Guardando...' : 'Guardar corrección'}</button>
        <button type="button" onClick={borrar} disabled={guardando} className="px-4 min-h-[44px] rounded-lg border border-rojo bg-white font-body text-sm text-rojo">Borrar cobro</button>
        <button type="button" onClick={onCancelar} className="px-4 min-h-[44px] rounded-lg border border-line bg-white font-body text-sm text-ink">Cancelar</button>
      </div>
    </form>
  )
}
