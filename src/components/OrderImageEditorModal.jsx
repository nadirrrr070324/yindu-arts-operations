import { useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  ChevronsLeft,
  ChevronsRight,
  GripVertical,
  ImagePlus,
  Loader2,
  Save,
  Star,
  Trash2,
} from 'lucide-react'
import { apiDeleteOrderImage, apiUpdateOrder, apiUploadOrderImages, resolveMediaUrl } from '../lib/api.js'
import { useStore } from '../lib/store.jsx'
import { Badge, ConfirmDialog, Field, Modal, btnGhost, btnPrimary, btnSmall } from './ui.jsx'

export function getOrderPositionedImage(order) {
  const cfg = order?.image_config || {}
  const modelPhotos = (order?.model_photos || []).map(resolveMediaUrl).filter(Boolean)
  const customImgs = (cfg.custom_images || []).map((c) => resolveMediaUrl(c?.url)).filter(Boolean)
  const ordered = (cfg.ordered_urls || []).map(resolveMediaUrl).filter(Boolean)
  const all = [...new Set([...(cfg.primary_image_url ? [resolveMediaUrl(cfg.primary_image_url)] : []), ...ordered, ...modelPhotos, ...customImgs])]
  return {
    url: all[0] || (order?.model_image_url ? resolveMediaUrl(order.model_image_url) : '') || (order?.model?.photos?.[0] || ''),
    all,
    widthPx: Math.max(36, Math.min(220, Number(cfg.width_px) || 56)),
    heightPx: Math.max(36, Math.min(220, Number(cfg.height_px) || 44)),
    alignH: cfg.align_h || 'center',
    alignV: cfg.align_v || 'center',
    offsetX: Number(cfg.offset_x) || 0,
    offsetY: Number(cfg.offset_y) || 0,
  }
}

export default function OrderImageEditorModal({ order, onSaved, onMovedToBin, onClose }) {
  const { showToast } = useStore()
  const cfg = order?.image_config || {}
  const modelPhotos = (order?.model_photos || order?.model?.photos || []).map(resolveMediaUrl).filter(Boolean)
  const customImgs = (cfg.custom_images || []).map((c, idx) => ({ ...c, url: resolveMediaUrl(c?.url), _customIdx: idx })).filter((c) => c.url)

  const initialUrls = (() => {
    const base = [
      ...(cfg.primary_image_url ? [resolveMediaUrl(cfg.primary_image_url)] : []),
      ...(cfg.ordered_urls || []).map(resolveMediaUrl),
      ...modelPhotos,
      ...customImgs.map((c) => c.url),
    ].filter(Boolean)
    return [...new Set(base)]
  })()

  const [urls, setUrls] = useState(initialUrls)
  const [widthPx, setWidthPx] = useState(Math.max(36, Math.min(240, Number(cfg.width_px) || 88)))
  const [heightPx, setHeightPx] = useState(Math.max(36, Math.min(240, Number(cfg.height_px) || 72)))
  const [alignH, setAlignH] = useState(cfg.align_h || 'center')
  const [alignV, setAlignV] = useState(cfg.align_v || 'center')
  const [offsetX, setOffsetX] = useState(Number(cfg.offset_x) || 0)
  const [offsetY, setOffsetY] = useState(Number(cfg.offset_y) || 0)
  const [dragIdx, setDragIdx] = useState(-1)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [confirmDelCustomIdx, setConfirmDelCustomIdx] = useState(-1)
  const fileRef = useRef(null)

  const move = (from, to) => {
    if (from === to || from < 0 || to < 0 || to >= urls.length) return
    const next = [...urls]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setUrls(next)
  }

  const handleUpload = async (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    if (!files.length) return
    setUploading(true)
    try {
      const res = await apiUploadOrderImages(order.orderCode || order.id, files)
      const added = (res?.order?.image_config?.custom_images || []).map((c) => resolveMediaUrl(c.url)).filter(Boolean)
      setUrls((prev) => [...new Set([...prev, ...added])])
      onSaved?.(res.order)
      showToast(`Uploaded ${files.length} image(s) to ${order.orderCode || order.id}`)
    } catch (err) {
      showToast(err?.message || 'Could not upload order image.')
    } finally {
      setUploading(false)
    }
  }

  const handleDeleteCustom = async () => {
    if (confirmDelCustomIdx < 0) return
    try {
      const removedUrl = customImgs.find((c) => c._customIdx === confirmDelCustomIdx)?.url
      const res = await apiDeleteOrderImage(order.orderCode || order.id, confirmDelCustomIdx)
      setUrls((prev) => prev.filter((u) => u !== removedUrl))
      onSaved?.(res.order)
      onMovedToBin?.()
      showToast('Order image moved to Order Management Recycle Bin')
    } catch (err) {
      showToast(err?.message || 'Could not remove image.')
    } finally {
      setConfirmDelCustomIdx(-1)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const nextCfg = {
        ...cfg,
        primary_image_url: urls[0] || '',
        ordered_urls: urls,
        width_px: widthPx,
        height_px: heightPx,
        align_h: alignH,
        align_v: alignV,
        offset_x: offsetX,
        offset_y: offsetY,
      }
      const res = await apiUpdateOrder(order.orderCode || order.id, { image_config: nextCfg })
      onSaved?.(res.order)
      showToast('Image position, order & size saved to database')
      onClose()
    } catch (err) {
      showToast(err?.message || 'Could not save image positioning.')
    } finally {
      setSaving(false)
    }
  }

  const justifyCls = alignH === 'left' ? 'justify-start' : alignH === 'right' ? 'justify-end' : 'justify-center'
  const itemsCls = alignV === 'top' ? 'items-start' : alignV === 'bottom' ? 'items-end' : 'items-center'

  return (
    <>
      <Modal
        wide
        title={`Image Positioning & Gallery · ${order.orderCode || order.id}`}
        sub="Drag to reorder images, move first/last, set primary image, upload additional images, resize, and adjust alignment & position (mirrored in Excel export)."
        onClose={onClose}
      >
        <div className="space-y-5">
          {/* Live Preview Cell */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Live Cell Preview</span>
              <span className="font-mono text-[11px] text-slate-500">{widthPx}×{heightPx}px · {alignH}/{alignV} · x:{offsetX}px y:{offsetY}px</span>
            </div>
            <div className={`relative flex h-44 w-full overflow-hidden rounded-xl border-2 border-dashed border-slate-300 bg-white p-2 ${justifyCls} ${itemsCls}`}>
              {urls[0] ? (
                <img
                  src={urls[0]}
                  alt="Primary order preview"
                  style={{
                    width: `${widthPx}px`,
                    height: `${heightPx}px`,
                    transform: `translate(${offsetX}px, ${offsetY}px)`,
                  }}
                  className="rounded-lg bg-slate-50 object-contain ring-1 ring-slate-200 transition-all"
                />
              ) : (
                <span className="text-[12px] text-slate-400">No image selected yet</span>
              )}
            </div>
          </div>

          {/* Position, Size & Alignment Controls */}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={`Image Width (${widthPx}px)`}>
              <input type="range" min="36" max="240" value={widthPx} onChange={(e) => setWidthPx(Number(e.target.value))} className="w-full accent-orange-600" />
            </Field>
            <Field label={`Image Height (${heightPx}px)`}>
              <input type="range" min="36" max="240" value={heightPx} onChange={(e) => setHeightPx(Number(e.target.value))} className="w-full accent-orange-600" />
            </Field>
            <Field label="Nudge Position (Left / Right / Up / Down)">
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" className={btnSmall} onClick={() => setOffsetX((x) => Math.max(-80, x - 6))} title="Move Left"><ArrowLeft size={12} /></button>
                <button type="button" className={btnSmall} onClick={() => setOffsetX((x) => Math.min(80, x + 6))} title="Move Right"><ArrowRight size={12} /></button>
                <button type="button" className={btnSmall} onClick={() => setOffsetY((y) => Math.max(-60, y - 6))} title="Move Up"><ArrowUp size={12} /></button>
                <button type="button" className={btnSmall} onClick={() => setOffsetY((y) => Math.min(60, y + 6))} title="Move Down"><ArrowDown size={12} /></button>
                <button type="button" className={btnSmall} onClick={() => { setOffsetX(0); setOffsetY(0) }}>Reset</button>
              </div>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Horizontal Alignment">
              <div className="inline-flex gap-1 rounded-xl bg-slate-100 p-1">
                {['left', 'center', 'right'].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setAlignH(h)}
                    className={`rounded-lg px-3 py-1.5 text-[11.5px] font-semibold capitalize transition ${alignH === h ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Vertical Alignment">
              <div className="inline-flex gap-1 rounded-xl bg-slate-100 p-1">
                {['top', 'center', 'bottom'].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAlignV(v)}
                    className={`rounded-lg px-3 py-1.5 text-[11.5px] font-semibold capitalize transition ${alignV === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </Field>
          </div>

          {/* Image Sequence & Gallery Management */}
          <div className="space-y-2.5 border-t border-slate-200 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[12px] font-bold text-slate-900">Order Images ({urls.length}) — drag to reorder</div>
                <div className="text-[11px] text-slate-500">First image (#1) appears as the Primary image in Order Management and Excel exports.</div>
              </div>
              <button type="button" disabled={uploading} className={btnSmall} onClick={() => fileRef.current?.click()}>
                {uploading ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={12} />} Upload Order Images
              </button>
              <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={handleUpload} />
            </div>

            {urls.length ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
                {urls.map((u, idx) => {
                  const customMatch = customImgs.find((c) => c.url === u)
                  return (
                    <div
                      key={`${u}-${idx}`}
                      draggable
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIdx >= 0 && dragIdx !== idx) move(dragIdx, idx)
                        setDragIdx(-1)
                      }}
                      className={`rounded-xl border p-2.5 transition ${idx === 0 ? 'border-orange-400 bg-orange-50/40' : 'border-slate-200 bg-white'}`}
                    >
                      <div className="flex items-center justify-between gap-1 pb-1.5">
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-slate-700">
                          <GripVertical size={12} className="cursor-grab text-slate-400" /> #{idx + 1}
                          {idx === 0 && <Badge tone="clay">Primary</Badge>}
                        </span>
                        {customMatch && (
                          <button
                            type="button"
                            onClick={() => setConfirmDelCustomIdx(customMatch._customIdx)}
                            className="text-slate-400 hover:text-rose-600"
                            title="Move image to Recycle Bin"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                      <img src={u} alt="" className="h-24 w-full rounded-lg bg-slate-50 object-contain ring-1 ring-slate-200" />
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
                        <div className="flex gap-0.5">
                          <button type="button" disabled={idx === 0} onClick={() => move(idx, 0)} title="Move to First" className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white disabled:opacity-35"><ChevronsLeft size={11} /></button>
                          <button type="button" disabled={idx === 0} onClick={() => move(idx, idx - 1)} title="Move Left" className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white disabled:opacity-35"><ArrowLeft size={11} /></button>
                          <button type="button" disabled={idx === urls.length - 1} onClick={() => move(idx, idx + 1)} title="Move Right" className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white disabled:opacity-35"><ArrowRight size={11} /></button>
                          <button type="button" disabled={idx === urls.length - 1} onClick={() => move(idx, urls.length - 1)} title="Move to Last" className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white disabled:opacity-35"><ChevronsRight size={11} /></button>
                        </div>
                        {idx > 0 && (
                          <button type="button" onClick={() => move(idx, 0)} className="inline-flex h-6 items-center gap-0.5 rounded border border-orange-200 bg-orange-50 px-1.5 text-[10px] font-semibold text-orange-700 hover:bg-orange-100">
                            <Star size={10} /> Primary
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-[12px] text-slate-500">
                No images attached to this order yet. Upload images above or link a model from Model Library.
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
            <button type="button" disabled={saving} className={btnPrimary} onClick={handleSave}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save Image Position
            </button>
          </div>
        </div>
      </Modal>

      {confirmDelCustomIdx >= 0 && (
        <ConfirmDialog
          title="Move order image to Recycle Bin?"
          message="This uploaded image will be moved to the Order Management Recycle Bin and can be restored within 30 days."
          confirmLabel="Move to Recycle Bin"
          onConfirm={handleDeleteCustom}
          onClose={() => setConfirmDelCustomIdx(-1)}
        />
      )}
    </>
  )
}
