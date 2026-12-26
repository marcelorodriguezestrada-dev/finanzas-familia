// Planilla anual de alquileres: cuánto pagó cada inquilino en cada mes
// del año, tenga o no contrato cargado. Código puro (sin React ni
// Firebase).
//
// - Filas libres: se escriben a mano (ubicación, espacio, nombre, monto).
// - Filas de contrato: salen solas de los alquileres. Los meses con plan
//   de pago muestran lo cobrado en la planilla de cobros y no se editan
//   acá (así un cobro nunca se cuenta dos veces); los demás meses (ej.
//   los anteriores al contrato) se completan a mano.

import { parsearTabla, leerMonto } from './importarGastos'
import { estadoCuotas, esCobroDeAlquiler, mesDeCobro } from './cobros'
import { redondear, esquemaDeAlquiler } from './esquemaPago'
import { norm } from './planilla'

export const MESES_ANIO = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']
const CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
export const mesCortoDe = (mm: string) => CORTOS[Number(mm) - 1]

export type DatosContratoFila = {
  desde: string
  hasta: string // '' = sin fecha de fin
  tramos: { monto: number; meses: number | null }[]
  diaCobro: number
  estado: string
  url: string // '' = no se subió el archivo
}

export type FilaAnual = {
  key: string
  id: string | null // documento guardado
  alquilerId: string | null
  ubicacion: string
  propiedad: string
  nombre: string
  canon: string
  // Lo escrito a mano. '' o ausente = sin dato; '0' = no pagó.
  meses: Record<string, string>
  // Meses que salen de la planilla de cobros (solo filas de contrato).
  fijos: Record<string, { pagado: number; corresponde: number }>
  contrato?: DatosContratoFila
}

// Monto escrito por una persona: "" -> null (sin dato), "0" -> 0,
// "1.300" -> 1300. undefined = no se entiende.
export function montoEscrito(v: string | undefined): number | null | undefined {
  const s = String(v ?? '').trim()
  if (!s) return null
  if (/^(bs|\$)?\s*0+([.,]0+)?$/i.test(s)) return 0
  if (!/^(bs|\$)?\s*[\d.,]+$/i.test(s)) return undefined
  return leerMonto(s) ?? undefined
}

export function pagadoEn(f: FilaAnual, mm: string): number | null {
  if (f.fijos[mm]) return f.fijos[mm].pagado
  return montoEscrito(f.meses[mm]) ?? null
}

export const totalFila = (f: FilaAnual) => redondear(MESES_ANIO.reduce((s, m) => s + (pagadoEn(f, m) || 0), 0))

const aTexto = (meses: any) => Object.fromEntries(Object.entries(meses || {}).map(([k, v]) => [k, String(v)]))

// Arma las filas del año: contratos que tocan ese año + filas guardadas.
export function armarFilas(anio: string, d: { guardadas: any[]; alquileres: any[]; propiedades: any[]; unidades: any[]; movimientos: any[] }): FilaAnual[] {
  const nombre = (lista: any[], id: string) => lista.find((x) => x.id === id)?.nombre || ''
  const filas: FilaAnual[] = []
  for (const a of d.alquileres) {
    const guardada = d.guardadas.find((g) => g.alquilerId === a.id)
    const cobros = d.movimientos.filter((m) => esCobroDeAlquiler(m, a.id) && mesDeCobro(m).startsWith(anio))
    const cuotas = estadoCuotas(a, d.movimientos, { hasta: `${anio}-12` }).filter((c) => c.mes.startsWith(anio))
    if (!guardada && !cobros.length && !cuotas.length) continue
    const fijos: FilaAnual['fijos'] = {}
    for (const mm of MESES_ANIO) {
      const pagado = redondear(cobros.filter((m) => mesDeCobro(m) === `${anio}-${mm}`).reduce((s, m) => s + Number(m.monto || 0), 0))
      const cuota = cuotas.find((c) => c.mes === `${anio}-${mm}`)
      const aMano = guardada?.meses?.[mm] !== undefined
      // Lo cobrado manda; una cuota sin cobro no tapa un dato cargado a mano.
      if (pagado > 0 || (cuota && !aMano)) fijos[mm] = { pagado, corresponde: cuota?.monto || 0 }
    }
    filas.push({
      key: `a-${a.id}`, id: guardada?.id || null, alquilerId: a.id,
      ubicacion: nombre(d.propiedades, a.propiedadId), propiedad: nombre(d.unidades, a.unidadId), nombre: a.inquilinoNombre || '',
      canon: String(cuotas[cuotas.length - 1]?.montoMensual || a.montoMensual || ''),
      meses: aTexto(guardada?.meses), fijos,
      contrato: {
        desde: a.fechaInicio || '', hasta: a.fechaFin || '', diaCobro: Number(a.diaCobro) || 1, estado: a.estado || 'activo',
        tramos: esquemaDeAlquiler(a)?.tramos || [],
        url: /^https?:\/\//.test(a.contratoUrl || '') ? a.contratoUrl : '',
      },
    })
  }
  for (const g of d.guardadas) {
    if (g.alquilerId && d.alquileres.some((a) => a.id === g.alquilerId)) continue
    // Si se borró el alquiler, la fila sigue como libre con lo que tenía.
    filas.push({ key: g.id, id: g.id, alquilerId: null, ubicacion: g.ubicacion || '', propiedad: g.propiedad || '', nombre: g.nombre || '', canon: g.canon ? String(g.canon) : '', meses: aTexto(g.meses), fijos: {} })
  }
  return filas.sort((x, y) => norm(`${x.ubicacion} ${x.propiedad} ${x.nombre}`).localeCompare(norm(`${y.ubicacion} ${y.propiedad} ${y.nombre}`)))
}

// ¿El nombre corto ("willy") es el del contrato ("WILLY ALEMAN VARGAS")?
function mismaPersona(corto: string, largo: string) {
  const c = norm(corto).split(' ').filter(Boolean)
  const l = norm(largo).split(' ')
  return c.length > 0 && c.every((p) => p.length >= 3 && l.includes(p))
}
const mismaUbicacion = (a: string, b: string) => !norm(a) || !norm(b) || norm(a) === norm(b)

// Contrato que parece ser el de una fila libre (para no duplicar).
export function contratoParecido(f: { ubicacion: string; nombre: string }, filas: FilaAnual[]): FilaAnual | null {
  const c = filas.filter((x) => x.alquilerId && mismaUbicacion(f.ubicacion, x.ubicacion) && mismaPersona(f.nombre, x.nombre))
  return c.length === 1 ? c[0] : null
}

type Pegada = { ubicacion: string; propiedad: string; nombre: string; canon: string; meses: Record<string, string> }

// Lee la tabla copiada de Sheets/Excel con su fila de títulos.
export function leerPlanillaPegada(texto: string): { filas: Pegada[]; error?: string } {
  const t = parsearTabla(texto)
  const enc = (t[0] || []).map(norm)
  const buscar = (...claves: string[]) => enc.findIndex((h) => claves.some((k) => h.startsWith(k)))
  const iUbi = buscar('ubic', 'casa', 'lugar', 'direc')
  const iProp = buscar('propiedad', 'depart', 'depto', 'unidad', 'espacio', 'inmueble')
  const iNom = buscar('nom', 'inquilin')
  let iCanon = buscar('canon', 'monto', 'mensual', 'alquiler', 'precio')
  const iAnio = enc.findIndex((h) => h === 'ano' || h === 'anio')
  const iMeses = CORTOS.map((c) => enc.findIndex((h) => h.startsWith(c) || (c === 'sep' && h.startsWith('set'))))
  if (iNom < 0 && iProp < 0) return { filas: [], error: 'No encontré la fila de títulos. Copiá también la primera fila (ubicación, propiedad, nombre, enero, febrero...).' }
  const datos = t.slice(1).filter((f) => [iUbi, iProp, iNom].some((i) => i >= 0 && String(f[i] ?? '').trim()))
  // En la planilla de la familia la columna "año" trae el monto mensual.
  // Si de verdad es el año (todas las filas iguales, 2015-2100), se ignora.
  if (iCanon < 0 && iAnio >= 0) {
    const v = datos.map((f) => leerMonto(f[iAnio])).filter((x): x is number => x !== null)
    const esAnio = v.length > 0 && v.every((x) => x === v[0] && x >= 2015 && x <= 2100)
    if (!esAnio) iCanon = iAnio
  }
  const celda = (f: string[], i: number) => (i >= 0 ? String(f[i] ?? '').trim() : '')
  const limpio = (v: string) => {
    const n = montoEscrito(v)
    return n === null || n === undefined ? '' : String(n)
  }
  const filas = datos.map((f) => {
    const meses: Record<string, string> = {}
    iMeses.forEach((i, k) => {
      const v = limpio(celda(f, i))
      if (v) meses[MESES_ANIO[k]] = v
    })
    return { ubicacion: celda(f, iUbi), propiedad: celda(f, iProp), nombre: celda(f, iNom), canon: limpio(celda(f, iCanon)), meses }
  })
  return filas.length ? { filas } : { filas: [], error: 'No encontré filas con datos debajo de los títulos.' }
}

// Suma lo pegado a las filas que ya están: si es alguien con contrato va a
// su fila; si la fila libre ya existe se actualiza; si no, se agrega.
export function sumarPegadas(filas: FilaAnual[], pegadas: Pegada[], prefijo: string) {
  const out = filas.map((f) => ({ ...f, meses: { ...f.meses } }))
  let aContrato = 0
  let nuevas = 0
  let actualizadas = 0
  pegadas.forEach((p, i) => {
    const clave = norm(`${p.ubicacion}|${p.propiedad}|${p.nombre}`)
    const libre = out.find((f) => !f.alquilerId && norm(`${f.ubicacion}|${f.propiedad}|${f.nombre}`) === clave)
    const destino = libre || contratoParecido(p, out)
    if (destino) {
      for (const [m, v] of Object.entries(p.meses)) if (!destino.fijos[m]) destino.meses[m] = v
      if (destino.alquilerId) aContrato++
      else {
        if (p.canon) destino.canon = p.canon
        actualizadas++
      }
    } else {
      out.push({ key: `${prefijo}-${i}`, id: null, alquilerId: null, ...p, fijos: {} })
      nuevas++
    }
  })
  return { filas: out, aContrato, nuevas, actualizadas }
}
