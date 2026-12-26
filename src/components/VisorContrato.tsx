'use client'

import { useEffect, useState } from 'react'

// Muestra el contrato firmado (PDF o foto) en una ventana sobre la
// pantalla, sin salir de la página, y permite descargarlo.
//
// El archivo se baja primero al navegador porque está en otro dominio
// (Supabase o ImgBB): con un enlace directo el botón "Descargar" lo
// abriría en vez de guardarlo. Si no se puede bajar, queda el enlace para
// abrirlo en otra pestaña.

const EXTENSIONES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

function nombreDeArchivo(titulo: string, tipo: string) {
  const limpio = titulo
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `contrato-${limpio || 'alquiler'}.${EXTENSIONES[tipo] || 'pdf'}`
}

// `detalle` va arriba del documento (ej. fechas y monto). Sin `url` se
// muestra solo el detalle, con el aviso de que falta subir el archivo.
export function VisorContrato({ url, titulo, detalle, onCerrar }: { url: string; titulo: string; detalle?: React.ReactNode; onCerrar: () => void }) {
  const [archivo, setArchivo] = useState<{ src: string; tipo: string } | null>(null)
  const [fallo, setFallo] = useState(false)

  useEffect(() => {
    let vigente = true
    let src = ''
    setArchivo(null)
    setFallo(false)
    if (!url) return
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status))
        return r.blob()
      })
      .then((b) => {
        if (!vigente) return
        const tipo = b.type.split(';')[0]
        if (!EXTENSIONES[tipo]) throw new Error(`Tipo no esperado: ${tipo}`)
        src = URL.createObjectURL(b)
        setArchivo({ src, tipo })
      })
      .catch(() => vigente && setFallo(true))
    return () => {
      vigente = false
      if (src) URL.revokeObjectURL(src)
    }
  }, [url])

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar()
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [onCerrar])

  const boton = 'min-h-[36px] px-3 inline-flex items-center rounded-lg font-body text-xs font-semibold'

  return (
    <div className="fixed inset-0 z-50 bg-black/60 p-3 flex items-center justify-center print:hidden" onClick={onCerrar}>
      <div role="dialog" aria-modal="true" aria-label={`Contrato de ${titulo}`} onClick={(e) => e.stopPropagation()} className={`bg-white rounded-xl w-full max-w-[1000px] ${url ? 'h-full' : ''} flex flex-col overflow-hidden`}>
        <div className="flex items-center gap-2 flex-wrap px-3 py-2 border-b border-line">
          <div className="font-body text-sm font-semibold text-ink flex-1 min-w-[10rem]">Contrato · {titulo}</div>
          {archivo && (
            <a href={archivo.src} download={nombreDeArchivo(titulo, archivo.tipo)} className={`${boton} bg-verde text-white`}>
              Descargar
            </a>
          )}
          {url && (
            <a href={url} target="_blank" rel="noreferrer" className={`${boton} border border-line text-ink`}>
              Abrir en otra pestaña
            </a>
          )}
          <button type="button" autoFocus onClick={onCerrar} className={`${boton} border border-line text-ink`}>
            Cerrar
          </button>
        </div>
        {detalle && <div className="px-3 py-2 border-b border-line">{detalle}</div>}
        <div className="flex-1 min-h-0 overflow-auto bg-panelalt">
          {!url && (
            <div className="p-4 font-body text-sm text-inksoft">
              Todavía no se subió el archivo del contrato. Se sube en <a href="/alquileres" target="_blank" className="underline text-ink">Alquileres</a>, con "Subir contrato firmado".
            </div>
          )}
          {url && !archivo && !fallo && <div className="p-6 font-body text-sm text-inksoft">Cargando contrato...</div>}
          {fallo && <div className="p-6 font-body text-sm text-rojo">No se pudo mostrar el contrato acá. Probá con "Abrir en otra pestaña".</div>}
          {archivo?.tipo === 'application/pdf' && <iframe src={archivo.src} title={`Contrato de ${titulo}`} className="w-full h-full border-0" />}
          {archivo && archivo.tipo !== 'application/pdf' && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={archivo.src} alt={`Contrato de ${titulo}`} className="max-w-full mx-auto" />
          )}
        </div>
      </div>
    </div>
  )
}
