import { NextRequest, NextResponse } from 'next/server'
import { FieldValue } from 'firebase-admin/firestore'
import { getDb, requerirUsuarioAprobado } from '@/lib/firebaseAdmin'
import { espacioDe, enEspacio, esDelEspacio } from '@/lib/espacioServidor'

export const dynamic = 'force-dynamic'

const ANIO = /^20\d{2}$/
const MES = /^(0[1-9]|1[0-2])$/

// GET ?anio=2026 — filas cargadas a mano en la planilla anual.
export async function GET(req: NextRequest) {
  const chequeo = await requerirUsuarioAprobado(req)
  if ('error' in chequeo) return NextResponse.json({ error: chequeo.error }, { status: chequeo.status })
  const esp = espacioDe(req, chequeo)
  const anio = req.nextUrl.searchParams.get('anio') || ''
  if (!ANIO.test(anio)) return NextResponse.json({ error: 'Año no válido.' }, { status: 400 })
  try {
    const snap = await getDb().collection('planillaAnual').where('anio', '==', anio).get()
    return NextResponse.json({ filas: enEspacio(snap.docs.map((d) => ({ id: d.id, ...d.data() })) as any[], esp) })
  } catch (err: any) {
    console.error('GET /api/planilla-anual', err)
    return NextResponse.json({ error: err?.message || 'No se pudo leer la planilla.' }, { status: 500 })
  }
}

// POST { anio, guardar: [{ id?, alquilerId?, ubicacion?, propiedad?,
// nombre?, canon?, meses?: { '01': 500 | null } }], borrar: [id] }
// Solo se mandan los campos y meses que cambiaron: así dos personas
// pueden completar meses distintos sin pisarse. null borra el mes.
// Se guarda todo junto o nada.
export async function POST(req: NextRequest) {
  const chequeo = await requerirUsuarioAprobado(req)
  if ('error' in chequeo) return NextResponse.json({ error: chequeo.error }, { status: chequeo.status })
  const esp = espacioDe(req, chequeo)
  const error = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status })
  try {
    const body = await req.json()
    const anio = String(body.anio || '')
    const guardar: any[] = Array.isArray(body.guardar) ? body.guardar : []
    const borrar: string[] = Array.isArray(body.borrar) ? body.borrar.map(String) : []
    if (!ANIO.test(anio)) return error('Año no válido.')
    if (guardar.length + borrar.length > 400) return error('Son demasiadas filas juntas: guardá en partes.')

    const db = getDb()
    const col = db.collection('planillaAnual')
    const batch = db.batch()
    const ahora = new Date().toISOString()

    for (const id of borrar) {
      const doc = await col.doc(id).get()
      if (!doc.exists) continue
      if (!esDelEspacio(doc.data(), esp)) return error('Esa fila no es de este espacio.', 404)
      batch.delete(doc.ref)
    }

    for (const f of guardar) {
      const cambios: Record<string, any> = { espacio: esp.id, anio, actualizadoPor: chequeo.perfil.nombre, actualizadoEn: ahora }
      let ref = col.doc()
      if (f.alquilerId) {
        // Una sola fila por contrato y año.
        const alq = await db.collection('alquileres').doc(String(f.alquilerId)).get()
        if (!alq.exists || !esDelEspacio(alq.data(), esp)) return error('Ese alquiler no existe.', 404)
        ref = col.doc(`${esp.id}__${anio}__${alq.id}`)
        cambios.alquilerId = alq.id
        cambios.nombre = alq.data()!.inquilinoNombre || ''
      } else if (f.id) {
        const doc = await col.doc(String(f.id)).get()
        if (!doc.exists || !esDelEspacio(doc.data(), esp) || doc.data()!.anio !== anio) return error('Otra persona borró una de las filas. Recargá la página.', 409)
        ref = doc.ref
      } else {
        cambios.creadoEn = ahora
      }
      for (const campo of ['ubicacion', 'propiedad', 'nombre']) {
        if (f[campo] !== undefined && !f.alquilerId) cambios[campo] = String(f[campo] || '').trim().slice(0, 120)
      }
      if (f.canon !== undefined && !f.alquilerId) {
        const c = f.canon === null ? null : Number(f.canon)
        if (c !== null && !(c >= 0 && c < 1e9)) return error('Monto mensual no válido.')
        cambios.canon = c
      }
      const meses: Record<string, any> = {}
      for (const [m, v] of Object.entries(f.meses || {})) {
        const n = Number(v)
        if (!MES.test(m) || (v !== null && !(n >= 0 && n < 1e9))) return error('Hay un monto no válido.')
        meses[m] = v === null ? FieldValue.delete() : Math.round(n * 100) / 100
      }
      if (Object.keys(meses).length) cambios.meses = meses
      batch.set(ref, cambios, { merge: true })
    }
    await batch.commit()
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    console.error('POST /api/planilla-anual', err)
    return NextResponse.json({ error: err?.message || 'No se pudo guardar la planilla.' }, { status: 500 })
  }
}
