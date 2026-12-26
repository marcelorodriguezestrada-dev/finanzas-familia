import { NextRequest, NextResponse } from 'next/server'
import { getDb, requerirUsuarioAprobado } from '@/lib/firebaseAdmin'
import { cuotaDelMes, formatoBs, redondear } from '@/lib/esquemaPago'
import { espacioDe, docDelEspacio } from '@/lib/espacioServidor'
import { mesDeCobro, esCobroDeAlquiler } from '@/lib/cobros'
import { recalcularAlertaCobro } from '@/lib/alertasServidor'

export const dynamic = 'force-dynamic'

// PATCH { monto, fecha, explicacion? } — corrige un cobro de alquiler ya
// registrado, con las mismas reglas que al cargarlo: no puede pasarse de
// la cuota y, si queda parcial, pide la explicación y deja la alerta.
// El mes que paga no cambia aunque cambie la fecha.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const chequeo = await requerirUsuarioAprobado(req)
  if ('error' in chequeo) return NextResponse.json({ error: chequeo.error }, { status: chequeo.status })
  const esp = espacioDe(req, chequeo)
  const error = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status })

  try {
    const doc = await docDelEspacio('movimientos', params.id, esp)
    const cobro = doc?.data()
    if (!doc || !cobro?.alquilerId || !esCobroDeAlquiler(cobro, cobro.alquilerId)) return error('No se encontró ese cobro.', 404)
    const alqDoc = await docDelEspacio('alquileres', cobro.alquilerId, esp)
    if (!alqDoc) return error('Ese alquiler no existe.', 404)

    const body = await req.json()
    const monto = redondear(Number(body.monto))
    if (!(monto > 0)) return error('El monto tiene que ser mayor a cero. Si no pagó, borrá el cobro.')
    const fecha = String(body.fecha || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return error('Fecha no válida.')

    const mes = mesDeCobro(cobro)
    const cuota = cuotaDelMes(alqDoc.data() as any, mes)
    const db = getDb()
    const otros = (await db.collection('movimientos').where('alquilerId', '==', cobro.alquilerId).get()).docs
      .filter((d) => d.id !== params.id)
      .map((d) => d.data())
      .filter((m) => esCobroDeAlquiler(m, cobro.alquilerId) && mesDeCobro(m) === mes)
      .reduce((s, m) => s + Number(m.monto || 0), 0)

    // Sin cuota (mes fuera del contrato) no hay con qué comparar.
    const saldo = cuota ? redondear(cuota.monto - otros - monto) : 0
    if (saldo < -0.009) return error(`Según el contrato, para ${cuota!.etiqueta.toLowerCase()} corresponden ${formatoBs(cuota!.monto)}. Si el alquiler subió, cambiá primero el monto mensual.`)
    const parcial = saldo > 0.009
    const explicacion = String(body.explicacion || '').trim().slice(0, 1000)
    if (parcial && explicacion.length < 5) return error('Queda como pago parcial: escribí la explicación.')

    const base = String(cobro.descripcion || '').replace(/ · (pago parcial \(faltan [^)]*\)|completa el saldo)$/, '')
    await doc.ref.set(
      {
        monto,
        fecha,
        mesCuota: mes,
        parcial,
        saldoCuota: Math.max(0, saldo),
        descripcion: `${base}${parcial ? ` · pago parcial (faltan ${formatoBs(saldo)})` : otros > 0 ? ' · completa el saldo' : ''}`,
        ...(explicacion ? { nota: explicacion } : {}),
        corregidoPor: chequeo.perfil.nombre,
        corregidoEn: new Date().toISOString(),
        montoAnterior: cobro.monto,
      },
      { merge: true }
    )
    await recalcularAlertaCobro(cobro.alquilerId, mes, {
      crear: parcial,
      explicacion: explicacion ? { fecha, monto, texto: explicacion, porNombre: chequeo.perfil.nombre, movimientoId: params.id } : undefined,
    })
    return NextResponse.json({ ok: true, saldo: Math.max(0, saldo) })
  } catch (err: any) {
    console.error('PATCH /api/cobrar-alquiler/[id]', err)
    return error(err?.message || 'No se pudo corregir el cobro.', 500)
  }
}
