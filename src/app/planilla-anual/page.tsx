'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/lib/auth'
import { PaginaProtegida } from '@/components/PaginaProtegida'
import { CambiarMonto } from '@/components/CambiarMonto'
import { CorregirCobro } from '@/components/CorregirCobro'
import { RegistrarCobro } from '@/components/RegistrarCobro'
import { VisorContrato } from '@/components/VisorContrato'
import { SolapasPlanilla } from '@/components/SolapasPlanilla'
import { fechaCorta, formatoBs, redondear } from '@/lib/esquemaPago'
import { esCobroDeAlquiler, mesDeCobro } from '@/lib/cobros'
import { aCSV, descargarArchivo, norm } from '@/lib/planilla'
import { MESES_ANIO, mesCortoDe, FilaAnual, montoEscrito, pagadoEn, totalFila, armarFilas, contratoParecido, leerPlanillaPegada, sumarPegadas } from '@/lib/planillaAnual'

// Planilla del año completo: una fila por inquilino y una columna por mes,
// con o sin contrato, para ver el balance general del año.

const num = (n: number) => formatoBs(n, false)
// "Bs 2.300" o, si es escalonado, "Bs 2.300 (3 meses), después Bs 2.500"
const montoContrato = (tramos: { monto: number; meses: number | null }[]) =>
  tramos.map((t) => `${formatoBs(t.monto)}${t.meses && tramos.length > 1 ? ` (${t.meses} ${t.meses === 1 ? 'mes' : 'meses'})` : ''}`).join(', después ') || '—'
const tituloVentana = { monto: 'Cambiar monto', cobro: 'Registrar cobro', corregir: 'Corregir cobro' }
const CAMPOS = ['ubicacion', 'propiedad', 'nombre'] as const

export default function PlanillaAnualPage() {
  const { obtenerToken } = useAuth()
  const hoy = new Date()
  const anioHoy = String(hoy.getFullYear())
  const mesHoy = String(hoy.getMonth() + 1).padStart(2, '0')

  const [anio, setAnio] = useState(anioHoy)
  const [filas, setFilas] = useState<FilaAnual[] | null>(null)
  const [original, setOriginal] = useState<FilaAnual[]>([])
  const [borradas, setBorradas] = useState<string[]>([])
  const [movimientos, setMovimientos] = useState<any[]>([])
  const [alquileres, setAlquileres] = useState<any[]>([])
  const [error, setError] = useState('')
  const [mensaje, setMensaje] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [pegando, setPegando] = useState(false)
  const [texto, setTexto] = useState('')
  const [traer, setTraer] = useState<{ origen: string; lista: FilaAnual[] | null; elegidos: string[] } | null>(null)
  const [viendo, setViendo] = useState<FilaAnual | null>(null)
  // Ventana abierta: cambiar el monto del contrato o registrar un cobro.
  const [ventana, setVentana] = useState<{ tipo: 'monto' | 'cobro' | 'corregir'; alquilerId: string; mes: string } | null>(null)

  async function pedir(ruta: string) {
    const token = await obtenerToken()
    const d = await fetch(ruta, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json())
    if (d.error) throw new Error(d.error)
    return d
  }
  async function leerAnio(a: string) {
    const [g, alq, p, u, m] = await Promise.all([`/api/planilla-anual?anio=${a}`, '/api/alquileres', '/api/propiedades', '/api/unidades', '/api/movimientos'].map(pedir))
    const alquileres = alq.alquileres || []
    return { alquileres, movimientos: m.movimientos || [], filas: armarFilas(a, { guardadas: g.filas || [], alquileres, propiedades: p.propiedades || [], unidades: u.unidades || [], movimientos: m.movimientos || [] }) }
  }
  async function cargar(a: string, vigente = () => true) {
    try {
      const d = await leerAnio(a)
      if (!vigente()) return
      setFilas(d.filas)
      setOriginal(d.filas)
      setBorradas([])
      setMovimientos(d.movimientos)
      setAlquileres(d.alquileres)
    } catch (err: any) {
      if (vigente()) setError(err.message || 'No se pudieron cargar los datos.')
    }
  }
  useEffect(() => {
    let activo = true
    setFilas(null)
    setError('')
    cargar(anio, () => activo)
    return () => {
      activo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anio])

  // Tras cambiar un monto o registrar un cobro: actualiza lo que sale de
  // los contratos sin perder lo que se está escribiendo en la planilla.
  async function contratoActualizado(texto: string) {
    setVentana(null)
    setError('')
    setMensaje('')
    try {
      const d = await leerAnio(anio)
      const alDia = (l: FilaAnual[]) =>
        l.map((f) => {
          const n = f.alquilerId ? d.filas.find((x) => x.alquilerId === f.alquilerId) : null
          return n ? { ...f, canon: n.canon, fijos: n.fijos, contrato: n.contrato } : f
        })
      setFilas((p) => alDia(p!))
      setOriginal(alDia)
      setMovimientos(d.movimientos)
      setAlquileres(d.alquileres)
      setMensaje(texto)
    } catch {
      setError('Se guardó, pero no se pudo actualizar la pantalla. Recargá la página.')
    }
  }

  // Qué cambió en cada fila respecto de lo guardado.
  const pendientes = useMemo(() => {
    const out: { fila: FilaAnual; cambios: any; cantidad: number }[] = []
    for (const f of filas || []) {
      const o = original.find((x) => x.key === f.key)
      const cambios: any = {}
      if (!f.alquilerId) {
        for (const c of CAMPOS) if (f[c] !== (o?.[c] ?? '')) cambios[c] = f[c]
        if (f.canon !== (o?.canon ?? '')) cambios.canon = montoEscrito(f.canon)
      }
      const meses: Record<string, number | null | undefined> = {}
      for (const m of MESES_ANIO) if ((f.meses[m] ?? '') !== (o?.meses[m] ?? '')) meses[m] = montoEscrito(f.meses[m])
      if (Object.keys(meses).length) cambios.meses = meses
      const cantidad = Object.keys(cambios).filter((k) => k !== 'meses').length + Object.keys(meses).length
      if (cantidad) out.push({ fila: f, cambios, cantidad })
    }
    return out
  }, [filas, original])
  const cantCambios = pendientes.reduce((s, p) => s + p.cantidad, 0) + borradas.length

  useEffect(() => {
    const aviso = (e: BeforeUnloadEvent) => {
      if (cantCambios > 0) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', aviso)
    return () => window.removeEventListener('beforeunload', aviso)
  }, [cantCambios])

  function editar(key: string, cambios: Partial<FilaAnual>) {
    setMensaje('')
    setError('')
    setFilas((p) => p!.map((f) => (f.key === key ? { ...f, ...cambios } : f)))
  }
  const editarMes = (f: FilaAnual, m: string, v: string) => editar(f.key, { meses: { ...f.meses, [m]: v } })

  // Completa con el monto mensual los meses vacíos (hasta el mes actual).
  const mesesPasados = MESES_ANIO.filter((m) => `${anio}-${m}` <= `${anioHoy}-${mesHoy}`)
  function completar(f: FilaAnual) {
    const meses = { ...f.meses }
    for (const m of mesesPasados) if (!f.fijos[m] && !(meses[m] ?? '').trim()) meses[m] = f.canon
    editar(f.key, { meses })
  }

  function agregar() {
    setFilas((p) => [...p!, { key: `n${Date.now()}`, id: null, alquilerId: null, ubicacion: '', propiedad: '', nombre: '', canon: '', meses: {}, fijos: {} }])
  }
  function quitar(f: FilaAnual) {
    if (f.id && !confirm(`¿Quitar a ${f.nombre || f.propiedad || 'esta fila'} de ${anio}? Se borra al guardar.`)) return
    setFilas((p) => p!.filter((x) => x.key !== f.key))
    if (f.id) setBorradas((p) => [...p, f.id!])
  }
  function leerPegado() {
    setError('')
    const r = leerPlanillaPegada(texto)
    if (r.error) return setError(r.error)
    const s = sumarPegadas(filas!, r.filas, `p${Date.now()}`)
    setFilas(s.filas)
    setMensaje(`${s.nuevas} filas nuevas${s.actualizadas ? `, ${s.actualizadas} actualizadas` : ''}${s.aContrato ? `, ${s.aContrato} reconocidas en su fila con contrato` : ''}. Revisá y tocá "Guardar cambios".`)
    setTexto('')
    setPegando(false)
  }
  // Lista de inquilinos de otro año para copiar a este (sin sus pagos):
  // sirve para llenar años viejos, de cuando no había contrato.
  async function verOtroAnio(origen: string) {
    setError('')
    setMensaje('')
    setTraer({ origen, lista: null, elegidos: [] })
    try {
      const actuales = filas!
      const clave = (f: FilaAnual) => norm(`${f.ubicacion}|${f.propiedad}|${f.nombre}`)
      const lista = (await leerAnio(origen)).filas.filter(
        (f) => !actuales.some((x) => (f.alquilerId && x.alquilerId === f.alquilerId) || clave(x) === clave(f)) && !contratoParecido(f, actuales)
      )
      setTraer((t) => (t?.origen === origen ? { origen, lista, elegidos: lista.map((f) => f.key) } : t))
    } catch (err: any) {
      setTraer(null)
      setError(err.message || 'No se pudo leer ese año.')
    }
  }
  function agregarElegidos() {
    const elegidos = traer!.lista!.filter((f) => traer!.elegidos.includes(f.key))
    const s = sumarPegadas(filas!, elegidos.map(({ ubicacion, propiedad, nombre, canon }) => ({ ubicacion, propiedad, nombre, canon, meses: {} })), `c${Date.now()}`)
    setFilas(s.filas)
    setMensaje(`${s.nuevas} inquilinos agregados a ${anio}, con los meses vacíos. Corregí el monto mensual si era otro, tocá "Completar" para llenar sus meses y después "Guardar cambios".`)
    setTraer(null)
  }

  async function guardar() {
    setError('')
    setMensaje('')
    for (const { fila: f, cambios } of pendientes) {
      const quien = f.nombre || f.propiedad || 'una fila nueva'
      if (!f.alquilerId && !f.nombre.trim() && !f.propiedad.trim()) return setError('Hay una fila sin nombre ni propiedad: completala o quitala.')
      if ('canon' in cambios && cambios.canon === undefined) return setError(`${quien}: el monto mensual no es un número.`)
      const mal = Object.keys(cambios.meses || {}).find((m) => cambios.meses[m] === undefined)
      if (mal) return setError(`${quien}: lo escrito en ${mesCortoDe(mal)} no es un número.`)
    }
    setGuardando(true)
    try {
      const token = await obtenerToken()
      const d = await fetch('/api/planilla-anual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ anio, borrar: borradas, guardar: pendientes.map(({ fila, cambios }) => ({ id: fila.id, alquilerId: fila.alquilerId, ...cambios })) }),
      }).then((r) => r.json())
      if (d.error) throw new Error(d.error)
      await cargar(anio)
      setMensaje('✓ Guardado.')
    } catch (err: any) {
      setError(err.message || 'No se pudo guardar.')
    } finally {
      setGuardando(false)
    }
  }

  // Se puede registrar un cobro hasta el mes que viene (pago adelantado).
  const siguiente = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 1)
  const mesSiguiente = `${siguiente.getFullYear()}-${String(siguiente.getMonth() + 1).padStart(2, '0')}`
  const cobrable = (mes: string) => mes <= mesSiguiente
  const alquilerVentana = ventana && alquileres.find((a) => a.id === ventana.alquilerId)

  // ---- Balance del año
  const lista = filas || []
  const cobrado = MESES_ANIO.map((m) => redondear(lista.reduce((s, f) => s + (pagadoEn(f, m) || 0), 0)))
  const delAnio = movimientos.filter((m) => m.propiedadId || m.alquilerId || m.deudaId)
  const gastos = MESES_ANIO.map((mm) => redondear(delAnio.filter((m) => m.tipo === 'gasto' && String(m.fecha || '').startsWith(`${anio}-${mm}`)).reduce((s, m) => s + Number(m.monto || 0), 0)))
  const suma = (l: number[]) => redondear(l.reduce((s, n) => s + n, 0))
  // Alquileres cargados sin elegir inquilino: no se sabe de qué fila son.
  const sinInquilino = redondear(movimientos.filter((m) => m.tipo === 'ingreso' && m.categoria === 'Alquiler' && !alquileres.some((a) => a.id === m.alquilerId) && mesDeCobro(m).startsWith(anio)).reduce((s, m) => s + Number(m.monto || 0), 0))
  const porUbicacion = new Map<string, { nombre: string; total: number }>()
  for (const f of lista) {
    const k = norm(f.ubicacion)
    const u = porUbicacion.get(k) || { nombre: f.ubicacion.trim() || 'Sin ubicación', total: 0 }
    u.total = redondear(u.total + totalFila(f))
    porUbicacion.set(k, u)
  }

  function exportar() {
    const enc = ['Ubicación', 'Propiedad', 'Nombre', 'Mensual', ...MESES_ANIO.map(mesCortoDe), `Total ${anio}`]
    const cuerpo = lista.map((f) => [f.ubicacion, f.propiedad, f.nombre, montoEscrito(f.canon) ?? '', ...MESES_ANIO.map((m) => pagadoEn(f, m) ?? ''), totalFila(f)])
    const pie = (t: string, l: number[]) => [t, '', '', '', ...l, suma(l)]
    descargarArchivo(`alquileres-${anio}.csv`, aCSV([enc, ...cuerpo, pie('Cobrado', cobrado), pie('Gastos', gastos), pie('Queda', cobrado.map((c, i) => redondear(c - gastos[i])))]))
  }

  // Enter baja a la celda de abajo, como en una planilla.
  function bajar(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const col = e.currentTarget.dataset.col
    const celdas = Array.from(document.querySelectorAll<HTMLInputElement>(`input[data-col="${col}"]`))
    const sig = celdas[celdas.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)]
    sig?.focus()
    sig?.select()
  }

  const th = 'px-1 py-2 font-semibold whitespace-nowrap sticky top-0 z-20 bg-ink'
  const inp = 'w-full px-1 py-1 rounded border font-body text-xs text-ink'
  const color = (f: FilaAnual, campo: (x: FilaAnual) => string) => (campo(f) !== (original.filter((x) => x.key === f.key).map(campo)[0] ?? '') ? 'border-ocre bg-[#FFF3C4]' : 'border-line bg-white')
  const anios = Array.from({ length: 16 }, (_, i) => String(Number(anioHoy) + 1 - i))
  const botonSec = 'min-h-[38px] px-3 rounded-lg border border-line bg-white font-body text-xs text-ink'

  return (
    <PaginaProtegida ancho>
      <SolapasPlanilla activa="anual" />
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <div className="font-display text-xl font-bold text-ink">Alquileres del año</div>
            <select
              aria-label="Año"
              value={anio}
              onChange={(e) => {
                if (cantCambios && !confirm('Hay cambios sin guardar. ¿Cambiar de año y perderlos?')) return
                setMensaje('')
                setTraer(null)
                setAnio(e.target.value)
              }}
              className="px-2 py-1 rounded border border-line bg-white font-body text-sm font-semibold text-ink"
            >
              {anios.map((a) => <option key={a}>{a}</option>)}
            </select>
          </div>
          <div className="font-body text-xs text-inksoft max-w-2xl">
            Escribí lo que pagó cada uno en cada mes, tenga o no contrato. Vacío = sin dato; 0 = no pagó. Nada se guarda hasta tocar "Guardar cambios".
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={exportar} disabled={!filas} className={botonSec}>Descargar Excel (CSV)</button>
          <button onClick={guardar} disabled={!cantCambios || guardando} className="min-h-[38px] px-4 rounded-lg bg-verde text-white font-body text-sm font-semibold disabled:opacity-50">
            {guardando ? 'Guardando...' : `Guardar cambios${cantCambios ? ` (${cantCambios})` : ''}`}
          </button>
        </div>
      </div>

      {error && <div role="alert" className="border border-rojo bg-rojosoft rounded-lg px-3 py-2 mb-3 font-body text-xs text-rojo">{error}</div>}
      {mensaje && <div role="status" className="border border-verde bg-verdesoft rounded-lg px-3 py-2 mb-3 font-body text-xs text-verde">{mensaje}</div>}
      {!filas && !error && <div className="font-body text-sm text-inksoft">Cargando...</div>}

      {filas && (
        <>
          <div className="grid grid-cols-3 gap-3 mb-3 max-w-2xl">
            {[
              { t: `Cobrado en ${anio}`, v: suma(cobrado), c: 'text-verde' },
              { t: 'Gastos de los inmuebles', v: suma(gastos), c: 'text-rojo' },
              { t: 'Queda', v: redondear(suma(cobrado) - suma(gastos)), c: suma(cobrado) >= suma(gastos) ? 'text-verde' : 'text-rojo' },
            ].map((x) => (
              <div key={x.t} className="bg-white border border-line rounded-xl px-3 py-2">
                <div className="font-body text-[11px] text-inksoft">{x.t}</div>
                <div className={`font-display text-lg font-bold ${x.c}`}>{formatoBs(x.v)}</div>
              </div>
            ))}
          </div>

          <div className="overflow-auto max-h-[85vh] border border-line rounded-xl bg-panel">
            <table className="border-collapse font-body text-xs min-w-full">
              <thead>
                <tr className="text-white text-left">
                  <th className={`${th} min-w-[104px]`}>Ubicación</th>
                  <th className={`${th} min-w-[92px]`}>Propiedad</th>
                  <th className={`${th} left-0 !z-30 min-w-[122px]`}>Nombre</th>
                  <th className={`${th} min-w-[56px] text-right`}>Mensual</th>
                  {MESES_ANIO.map((m) => <th key={m} className={`${th} min-w-[54px] text-center ${`${anio}-${m}` === `${anioHoy}-${mesHoy}` ? '!bg-[#2F4A3C]' : ''}`}>{mesCortoDe(m)}</th>)}
                  <th className={`${th} min-w-[68px] text-right`}>Total</th>
                  <th className={`${th} min-w-[66px]`} />
                </tr>
              </thead>
              <tbody>
                {filas.length === 0 && (
                  <tr><td colSpan={18} className="px-3 py-6 text-center text-inksoft">Todavía no hay nada en {anio}. Agregá inquilinos, pegá tu planilla o traé los de otro año: no hace falta que tengan contrato.</td></tr>
                )}
                {filas.map((f, i) => {
                  const fondo = i % 2 ? 'bg-panelalt' : 'bg-white'
                  const doble = !f.alquilerId && f.nombre ? contratoParecido(f, filas) : null
                  const quien = f.nombre || f.propiedad || 'fila nueva'
                  return (
                    <tr key={f.key} className={`${fondo} border-t border-line`}>
                      {CAMPOS.map((c) => (
                        <td key={c} className={`px-1 py-1 ${c === 'nombre' ? `sticky left-0 z-10 ${fondo}` : ''}`}>
                          {f.alquilerId ? (
                            <div className={`px-1 text-ink max-w-[150px] ${c === 'nombre' ? 'font-semibold' : ''}`}>
                              {f[c] || '—'}
                              {c === 'nombre' && f.contrato && (
                                <button type="button" onClick={() => setViendo(f)} aria-label={`Ver contrato de ${quien}`} title="Ver el contrato: fechas, monto y documento" className="block text-left text-[10px] font-normal text-verde whitespace-nowrap">
                                  <span className="text-inksoft">{fechaCorta(f.contrato.desde)} a {f.contrato.hasta ? fechaCorta(f.contrato.hasta) : 'sin fin'}</span>
                                  <span className="block font-semibold underline">con contrato · ver</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <input data-col={c} onKeyDown={bajar} aria-label={`${{ ubicacion: 'Ubicación', propiedad: 'Propiedad', nombre: 'Nombre' }[c]} de ${quien}`} title={f[c]} value={f[c]} onChange={(e) => editar(f.key, { [c]: e.target.value })} className={`${inp} ${color(f, (x) => x[c])}`} />
                          )}
                          {c === 'nombre' && doble && <div className="text-[10px] text-rojo">¿Es {doble.nombre}? Ya tiene su fila</div>}
                        </td>
                      ))}
                      <td className="px-1 py-1 text-right">
                        {f.alquilerId ? (
                          <button type="button" onClick={() => setVentana({ tipo: 'monto', alquilerId: f.alquilerId!, mes: '' })} aria-label={`Cambiar monto de ${quien}`} title="Cambiar el monto mensual" className="w-full px-1 py-1 rounded border border-line bg-white text-right text-ink underline">
                            {num(Number(f.canon) || 0)}
                          </button>
                        ) : <input data-col="canon" onKeyDown={bajar} inputMode="decimal" aria-label={`Mensual de ${quien}`} value={f.canon} onChange={(e) => editar(f.key, { canon: e.target.value })} className={`${inp} text-right ${color(f, (x) => x.canon)}`} />}
                      </td>
                      {MESES_ANIO.map((m) => {
                        const fijo = f.fijos[m]
                        if (fijo) {
                          const futuro = `${anio}-${m}` > `${anioHoy}-${mesHoy}`
                          const c = fijo.pagado > 0 && fijo.pagado >= fijo.corresponde - 0.009 ? 'bg-[#E8F3EC] text-verde' : fijo.pagado > 0 ? 'bg-[#FBF4E4] text-ink' : futuro ? 'text-inksoft' : 'bg-[#FBEDEA] text-rojo'
                          return (
                            <td key={m} className="px-0.5 py-1">
                              {cobrable(`${anio}-${m}`) && fijo.pagado < fijo.corresponde - 0.009 ? (
                                <button type="button" onClick={() => setVentana({ tipo: 'cobro', alquilerId: f.alquilerId!, mes: `${anio}-${m}` })} aria-label={`Cargar cobro de ${mesCortoDe(m)} de ${quien}`} title={`Corresponden ${formatoBs(fijo.corresponde)}. Tocá para cargar lo que pagó.`} className={`block w-full rounded border border-line px-1 py-1 text-right underline ${c}`}>
                                  {fijo.pagado > 0 ? num(fijo.pagado) : futuro ? '·' : '0'}
                                </button>
                              ) : fijo.pagado > 0 ? (
                                <button type="button" onClick={() => setVentana({ tipo: 'corregir', alquilerId: f.alquilerId!, mes: `${anio}-${m}` })} aria-label={`Corregir cobro de ${mesCortoDe(m)} de ${quien}`} title="Cobrado. Tocá para corregir o borrar el pago." className={`block w-full rounded border border-line px-1 py-1 text-right underline ${c}`}>
                                  {num(fijo.pagado)}
                                </button>
                              ) : (
                                <div title={`Corresponden ${formatoBs(fijo.corresponde)}.`} className={`rounded px-1 py-1 text-right ${c}`}>
                                  {futuro ? '·' : '0'}
                                </div>
                              )}
                            </td>
                          )
                        }
                        const v = f.meses[m] ?? ''
                        return (
                          <td key={m} className="px-0.5 py-1">
                            <input
                              data-col={m}
                              onKeyDown={bajar}
                              inputMode="decimal"
                              aria-label={`${mesCortoDe(m)} de ${quien}`}
                              value={v}
                              onChange={(e) => editarMes(f, m, e.target.value)}
                              className={`${inp} text-right ${montoEscrito(v) === undefined ? 'border-rojo bg-rojosoft' : color(f, (x) => x.meses[m] ?? '')} ${montoEscrito(v) === 0 ? '!text-rojo' : ''}`}
                            />
                          </td>
                        )
                      })}
                      <td className="px-1 py-1 text-right font-semibold text-ink whitespace-nowrap">{num(totalFila(f))}</td>
                      <td className="px-1 py-1 text-[11px] whitespace-nowrap">
                        {(montoEscrito(f.canon) || 0) > 0 && mesesPasados.some((m) => !f.fijos[m] && !(f.meses[m] ?? '').trim()) && (
                          <button onClick={() => completar(f)} title="Llena los meses vacíos, hasta el actual, con el monto mensual" className="block text-verde underline">Completar</button>
                        )}
                        {!f.alquilerId && <button onClick={() => quitar(f)} className="block text-rojo underline">Quitar</button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                {[
                  { t: `Cobrado (${filas.length})`, l: cobrado },
                  { t: 'Gastos', l: gastos },
                  { t: 'Queda', l: cobrado.map((c, i) => redondear(c - gastos[i])) },
                ].map((r) => (
                  <tr key={r.t} className="bg-ink text-white font-semibold">
                    <td colSpan={2} />
                    <td className="px-2 py-1.5 sticky left-0 z-10 bg-ink">{r.t}</td>
                    <td />
                    {r.l.map((n, i) => <td key={i} className="px-1 py-1.5 text-right whitespace-nowrap">{n ? num(n) : '—'}</td>)}
                    <td className="px-1 py-1.5 text-right whitespace-nowrap">{num(suma(r.l))}</td>
                    <td />
                  </tr>
                ))}
              </tfoot>
            </table>
          </div>

          <div className="flex gap-2 flex-wrap mt-3">
            <button onClick={agregar} className="min-h-[38px] px-3 rounded-lg border border-verde bg-white font-body text-xs text-verde font-semibold">+ Agregar inquilino</button>
            <button onClick={() => setPegando((v) => !v)} className={botonSec}>{pegando ? 'Cerrar' : 'Pegar desde Google Sheets o Excel'}</button>
            <button onClick={() => (traer ? setTraer(null) : verOtroAnio(anio < anioHoy ? anioHoy : String(Number(anio) - 1)))} className={botonSec}>{traer ? 'Cerrar lista' : 'Traer inquilinos de otro año'}</button>
          </div>
          {traer && (
            <div className="mt-2 bg-panel border border-line rounded-xl p-3 max-w-xl font-body text-xs text-ink">
              <label className="flex items-center gap-2 mb-2">
                Copiar a <b>{anio}</b> los inquilinos de
                <select value={traer.origen} onChange={(e) => verOtroAnio(e.target.value)} className="px-2 py-1 rounded border border-line bg-white">
                  {anios.filter((a) => a !== anio).map((a) => <option key={a}>{a}</option>)}
                </select>
              </label>
              {!traer.lista && <div className="text-inksoft">Buscando...</div>}
              {traer.lista?.length === 0 && <div className="text-inksoft">No hay inquilinos de {traer.origen} que falten en {anio}.</div>}
              {!!traer.lista?.length && (
                <>
                  <div className="text-[11px] text-inksoft mb-1">Destildá a los que no estaban en {anio}. Se copian los datos y el monto mensual, no los pagos.</div>
                  {traer.lista.map((f) => (
                    <label key={f.key} className="flex items-center gap-2 py-1 border-t border-line">
                      <input
                        type="checkbox"
                        checked={traer.elegidos.includes(f.key)}
                        onChange={(e) => setTraer({ ...traer, elegidos: e.target.checked ? [...traer.elegidos, f.key] : traer.elegidos.filter((k) => k !== f.key) })}
                      />
                      <span className="flex-1"><b>{f.nombre || '—'}</b> <span className="text-inksoft">{[f.ubicacion, f.propiedad].filter(Boolean).join(' — ')}</span></span>
                      <span>{num(montoEscrito(f.canon) || 0)}</span>
                    </label>
                  ))}
                  <button onClick={agregarElegidos} disabled={!traer.elegidos.length} className="mt-2 px-3 py-1.5 rounded-lg bg-ink text-white text-xs font-semibold disabled:opacity-50">Agregar {traer.elegidos.length} a {anio}</button>
                </>
              )}
            </div>
          )}
          {pegando && (
            <div className="mt-2 bg-panel border border-line rounded-xl p-3">
              <div className="font-body text-[11px] text-inksoft mb-1">
                Copiá la tabla con su fila de títulos (ubicación, propiedad, nombre, monto mensual, enero, febrero...) y pegala acá. Va a quedar en <b>{anio}</b>. Si la columna "año" tiene montos, se toma como el monto mensual.
              </div>
              <textarea aria-label="Tabla copiada" value={texto} onChange={(e) => setTexto(e.target.value)} rows={5} className="w-full px-3 py-2 rounded-lg border border-line font-body text-xs" />
              <button onClick={leerPegado} disabled={!texto.trim()} className="mt-1 px-3 py-1.5 rounded-lg bg-ink text-white font-body text-xs font-semibold disabled:opacity-50">Agregar a la planilla</button>
            </div>
          )}

          {porUbicacion.size > 0 && (
            <div className="mt-5 max-w-sm bg-white border border-line rounded-xl px-4 py-3 font-body text-xs">
              <div className="font-semibold text-ink mb-1">Cobrado por ubicación en {anio}</div>
              <div className="grid grid-cols-[1fr_auto] gap-y-1">
                {[...porUbicacion.entries()].map(([k, u]) => (
                  <Fragment key={k}>
                    <span className="text-inksoft">{u.nombre}</span>
                    <span className="text-right font-semibold text-ink">{formatoBs(u.total)}</span>
                  </Fragment>
                ))}
              </div>
            </div>
          )}

          <div className="font-body text-[11px] text-inksoft mt-4 leading-relaxed max-w-3xl">
            <b>Con contrato:</b> aparecen solos. Tocá el monto mensual para cambiarlo desde el mes que elijas, y un mes con color para cargar o corregir lo que pagó: eso se guarda en el momento y el cobro sí suma en el Balance. Los meses anteriores al contrato se escriben directo.{' '}
            <b>Gastos:</b> son los de "Ingresos y gastos" que tienen una propiedad elegida.{' '}
            <b>Ojo:</b> lo que escribís en las celdas blancas no se suma al Balance mensual ni al Dashboard.
            {sinInquilino > 0 && <> En "Ingresos y gastos" hay {formatoBs(sinInquilino)} de alquileres de {anio} sin inquilino asociado: no están sumados acá, así que si faltan, escribilos en su fila.</>}
          </div>
        </>
      )}
      {ventana && alquilerVentana && (
        <div className="fixed inset-0 z-50 bg-black/60 p-3 flex items-center justify-center" onKeyDown={(e) => e.key === 'Escape' && setVentana(null)}>
          <div role="dialog" aria-modal="true" aria-label={tituloVentana[ventana.tipo]} className="bg-white rounded-xl w-full max-w-[560px] max-h-full overflow-auto p-4">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="font-body text-sm font-semibold text-ink">{tituloVentana[ventana.tipo]} · {alquilerVentana.inquilinoNombre}</div>
              <button type="button" autoFocus={ventana.tipo === 'cobro'} onClick={() => setVentana(null)} aria-label="Cerrar ventana" className="px-2 font-body text-sm text-inksoft">✕</button>
            </div>
            {ventana.tipo === 'monto' ? (
              <CambiarMonto alquiler={alquilerVentana} mesInicial={ventana.mes} movimientos={movimientos} onListo={contratoActualizado} onCancelar={() => setVentana(null)} />
            ) : ventana.tipo === 'corregir' ? (
              <CorregirCobro alquiler={alquilerVentana} mes={ventana.mes} movimientos={movimientos} onListo={contratoActualizado} onCambiarMensual={() => setVentana({ ...ventana, tipo: 'monto' })} onCancelar={() => setVentana(null)} />
            ) : (
              <>
                {movimientos.some((m) => esCobroDeAlquiler(m, ventana.alquilerId) && mesDeCobro(m) === ventana.mes) && (
                  <button type="button" onClick={() => setVentana({ ...ventana, tipo: 'corregir' })} className="mb-3 font-body text-xs text-ink underline">Corregir o borrar lo que ya está cargado en este mes</button>
                )}
                <RegistrarCobro alquilerIdInicial={ventana.alquilerId} mesInicial={ventana.mes} bloquearAlquiler onListo={contratoActualizado} onCancelar={() => setVentana(null)} />
              </>
            )}
          </div>
        </div>
      )}
      {viendo?.contrato && (
        <VisorContrato
          url={viendo.contrato.url}
          titulo={`${viendo.nombre} — ${viendo.propiedad}`}
          onCerrar={() => setViendo(null)}
          detalle={
            <dl className="m-0 flex flex-wrap gap-x-6 gap-y-2 font-body text-sm text-ink">
              {[
                ['Desde', fechaCorta(viendo.contrato.desde)],
                ['Hasta', viendo.contrato.hasta ? fechaCorta(viendo.contrato.hasta) : 'Sin fecha de fin'],
                ['Monto por mes', montoContrato(viendo.contrato.tramos)],
                ['Paga', `del 1 al ${viendo.contrato.diaCobro}`],
                ['Estado', viendo.contrato.estado.charAt(0).toUpperCase() + viendo.contrato.estado.slice(1)],
              ].map(([t, v]) => (
                <div key={t}>
                  <dt className="text-[11px] text-inksoft">{t}</dt>
                  <dd className="m-0 font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
          }
        />
      )}
    </PaginaProtegida>
  )
}
