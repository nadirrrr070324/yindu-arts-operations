import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  GripVertical,
  ImagePlus,
  Loader2,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react'
import {
  apiGetCustomFields,
  apiSaveCustomFieldOrder,
  apiSaveCustomFields,
  apiSaveCustomFieldWidths,
  apiUpdateCustomFieldCell,
  apiUploadCustomFieldImage,
  resolveMediaUrl,
} from '../lib/api.js'
import { useStore } from '../lib/store.jsx'
import { Badge, ConfirmDialog, Field, Modal, btnGhost, btnPrimary, btnSmall, inputCls } from './ui.jsx'

export const DYNAMIC_COLUMN_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'quantity', label: 'Quantity' },
  { value: 'currency', label: 'Price / Currency (₹)' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'image', label: 'Image' },
  { value: 'remarks', label: 'Remarks' },
  { value: 'multiline', label: 'Multi-line Text' },
]

export function makeColKey(label, existingKeys = new Set()) {
  const base =
    String(label || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || `col_${Date.now()}`
  if (!existingKeys.has(base)) return base
  let i = 2
  while (existingKeys.has(`${base}_${i}`)) i += 1
  return `${base}_${i}`
}

export function useModuleColumns(moduleKey) {
  const { backend, showToast } = useStore()
  const isOnline = backend?.status === 'online'
  const [columns, setColumns] = useState([])
  const [widths, setWidths] = useState({})
  const [columnOrder, setColumnOrder] = useState([])
  const [loading, setLoading] = useState(false)

  const reload = useCallback(async () => {
    if (!isOnline || !moduleKey) return
    setLoading(true)
    try {
      const res = await apiGetCustomFields(moduleKey)
      setColumns(Array.isArray(res?.columns) ? res.columns : [])
      setWidths(res?.widths && typeof res.widths === 'object' ? res.widths : {})
      setColumnOrder(Array.isArray(res?.column_order) ? res.column_order : [])
    } catch {
      /* keep current */
    } finally {
      setLoading(false)
    }
  }, [isOnline, moduleKey])

  useEffect(() => {
    reload()
  }, [reload])

  const saveColumns = useCallback(
    async (nextCols, extra = {}) => {
      try {
        const res = await apiSaveCustomFields(moduleKey, nextCols, extra)
        setColumns(Array.isArray(res?.columns) ? res.columns : [])
        if (res?.widths && typeof res.widths === 'object') setWidths(res.widths)
        if (Array.isArray(res?.column_order)) setColumnOrder(res.column_order)
        showToast('Columns saved permanently')
        return res
      } catch (err) {
        showToast(err?.message || 'Could not save columns.')
        throw err
      }
    },
    [moduleKey, showToast],
  )

  const saveWidth = useCallback(
    async (colKey, widthPx) => {
      const clamped = Math.max(72, Math.min(700, Math.round(Number(widthPx) || 140)))
      setWidths((prev) => ({ ...prev, [colKey]: clamped }))
      setColumns((prev) => prev.map((c) => (c.key === colKey ? { ...c, width: clamped } : c)))
      if (!isOnline) return
      try {
        await apiSaveCustomFieldWidths(moduleKey, { [colKey]: clamped })
      } catch {
        /* ignore transient resize error */
      }
    },
    [isOnline, moduleKey],
  )

  const saveOrder = useCallback(
    async (nextOrder) => {
      setColumnOrder(nextOrder)
      if (!isOnline) return
      try {
        await apiSaveCustomFieldOrder(moduleKey, nextOrder)
        showToast('Column order saved')
      } catch (err) {
        showToast(err?.message || 'Could not save column order.')
      }
    },
    [isOnline, moduleKey, showToast],
  )

  const updateCell = useCallback(
    async (recordId, key, value) => {
      if (!isOnline || recordId == null || recordId === '') return null
      try {
        return await apiUpdateCustomFieldCell(moduleKey, recordId, key, value)
      } catch (err) {
        showToast(err?.message || 'Could not save cell value.')
        throw err
      }
    },
    [isOnline, moduleKey, showToast],
  )

  const uploadImage = useCallback(
    async (file) => {
      const res = await apiUploadCustomFieldImage(moduleKey, file)
      return res?.url || ''
    },
    [moduleKey],
  )

  const widthOf = useCallback(
    (colKey, fallback = 140) => {
      if (widths?.[colKey]) return widths[colKey]
      const col = columns.find((c) => c.key === colKey)
      return col?.width || fallback
    },
    [widths, columns],
  )

  return {
    columns,
    widths,
    columnOrder,
    loading,
    reload,
    saveColumns,
    saveWidth,
    saveOrder,
    updateCell,
    uploadImage,
    widthOf,
    setColumns,
    setWidths,
    setColumnOrder,
  }
}

export function ResizableTh({
  colKey,
  width,
  onResize,
  draggable = false,
  onDragStart,
  onDragOver,
  onDrop,
  className = '',
  children,
}) {
  const startXRef = useRef(0)
  const startWRef = useRef(0)
  const [liveW, setLiveW] = useState(width || null)

  useEffect(() => {
    setLiveW(width || null)
  }, [width])

  const beginResize = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const th = e.currentTarget.parentElement
    startXRef.current = e.clientX
    startWRef.current = th ? th.getBoundingClientRect().width : (width || 140)
    const onMove = (ev) => {
      const next = Math.max(72, Math.min(700, Math.round(startWRef.current + (ev.clientX - startXRef.current))))
      setLiveW(next)
    }
    const onUp = (ev) => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      const finalW = Math.max(72, Math.min(700, Math.round(startWRef.current + (ev.clientX - startXRef.current))))
      setLiveW(finalW)
      onResize?.(colKey, finalW)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <th
      scope="col"
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      style={liveW ? { width: `${liveW}px`, minWidth: `${liveW}px` } : undefined}
      className={`group relative select-none ${draggable ? 'cursor-grab active:cursor-grabbing' : ''} ${className}`}
    >
      {children}
      {onResize && (
        <span
          role="separator"
          aria-orientation="vertical"
          title="Drag to resize column width"
          onMouseDown={beginResize}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-0 right-0 top-0 z-10 w-2 cursor-col-resize hover:bg-orange-400/60"
        />
      )}
    </th>
  )
}

export function DynamicCellInput({
  column,
  value,
  disabled = false,
  onSave,
  onUploadImage,
}) {
  const type = String(column?.type || 'text').toLowerCase()
  const [draft, setDraft] = useState(value ?? '')
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef(null)

  useEffect(() => {
    setDraft(value ?? '')
  }, [value])

  if (type === 'checkbox') {
    const checked = value === true || value === 1 || value === '1' || value === 'true' || value === 'Yes' || value === 'yes'
    return (
      <label className="inline-flex cursor-pointer items-center justify-center">
        <input
          type="checkbox"
          disabled={disabled}
          checked={checked}
          onChange={(e) => onSave?.(e.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
        />
      </label>
    )
  }

  if (type === 'image') {
    const imgUrl = value ? resolveMediaUrl(String(value)) : ''
    return (
      <div className="flex items-center gap-1.5">
        {imgUrl ? (
          <div className="relative">
            <a href={imgUrl} target="_blank" rel="noreferrer">
              <img src={imgUrl} alt={column.label} loading="lazy" className="h-10 w-11 rounded-lg bg-slate-50 object-contain ring-1 ring-slate-200" />
            </a>
            {!disabled && (
              <button
                type="button"
                title="Clear image"
                onClick={() => onSave?.('')}
                className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-800 text-white hover:bg-rose-600"
              >
                <X size={9} />
              </button>
            )}
          </div>
        ) : (
          <span className="text-[10.5px] text-slate-400">—</span>
        )}
        {!disabled && onUploadImage && (
          <>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              title="Upload image"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-orange-300 hover:text-orange-600"
            >
              {uploading ? <Loader2 size={11} className="animate-spin" /> : <ImagePlus size={12} />}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                setUploading(true)
                try {
                  const url = await onUploadImage(f)
                  if (url) onSave?.(url)
                } finally {
                  setUploading(false)
                }
              }}
            />
          </>
        )}
      </div>
    )
  }

  if (type === 'dropdown' || type === 'select') {
    const opts = Array.isArray(column.options) ? column.options : []
    return (
      <select
        disabled={disabled}
        className="inp !h-8 w-full !text-[11.5px]"
        value={String(draft ?? '')}
        onChange={(e) => {
          setDraft(e.target.value)
          onSave?.(e.target.value)
        }}
      >
        <option value="">—</option>
        {opts.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
        {draft && !opts.includes(String(draft)) && <option value={String(draft)}>{String(draft)}</option>}
      </select>
    )
  }

  if (type === 'multiline' || type === 'remarks') {
    return (
      <textarea
        rows={1}
        disabled={disabled}
        className="inp !min-h-[32px] w-full !py-1 !text-[11.5px]"
        value={String(draft ?? '')}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (String(draft ?? '') !== String(value ?? '')) onSave?.(draft)
        }}
        placeholder={column.label}
      />
    )
  }

  const inputType = type === 'date' ? 'date' : (type === 'number' || type === 'quantity' || type === 'currency') ? 'number' : 'text'
  return (
    <input
      type={inputType}
      step={inputType === 'number' ? 'any' : undefined}
      disabled={disabled}
      className={`inp !h-8 w-full !text-[11.5px] ${inputType === 'number' ? 'font-mono' : ''}`}
      value={String(draft ?? '')}
      onChange={(e) => {
        setDraft(e.target.value)
        if (inputType === 'date') onSave?.(e.target.value)
      }}
      onBlur={() => {
        if (inputType !== 'date' && String(draft ?? '') !== String(value ?? '')) onSave?.(draft)
      }}
      placeholder={column.label}
    />
  )
}

export function DynamicFormFields({ columns = [], values = {}, onChange, onUploadImage }) {
  const [uploadingKey, setUploadingKey] = useState('')
  if (!columns.length) return null
  return (
    <>
      {columns.map((c) => {
        const type = String(c.type || 'text').toLowerCase()
        const val = values?.[c.key] ?? ''
        if (type === 'checkbox') {
          const checked = val === true || val === 1 || val === '1' || val === 'true' || val === 'Yes'
          return (
            <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[12.5px] font-medium text-slate-800">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => onChange(c.key, e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-orange-600"
              />
              {c.label}
            </label>
          )
        }
        if (type === 'dropdown' || type === 'select') {
          const opts = Array.isArray(c.options) ? c.options : []
          return (
            <Field key={c.key} label={c.label}>
              <select className={inputCls} value={String(val)} onChange={(e) => onChange(c.key, e.target.value)}>
                <option value="">Select…</option>
                {opts.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </Field>
          )
        }
        if (type === 'image') {
          const imgUrl = val ? resolveMediaUrl(String(val)) : ''
          return (
            <Field key={c.key} label={c.label}>
              <div className="flex items-center gap-2">
                {imgUrl && <img src={imgUrl} alt={c.label} className="h-10 w-12 rounded-lg bg-slate-50 object-contain ring-1 ring-slate-200" />}
                <label className={`${btnSmall} cursor-pointer`}>
                  {uploadingKey === c.key ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={12} />}
                  {imgUrl ? 'Change' : 'Upload Image'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (!f || !onUploadImage) return
                      setUploadingKey(c.key)
                      try {
                        const url = await onUploadImage(f)
                        if (url) onChange(c.key, url)
                      } finally {
                        setUploadingKey('')
                      }
                    }}
                  />
                </label>
                {imgUrl && (
                  <button type="button" className={btnSmall} onClick={() => onChange(c.key, '')}>
                    <X size={12} />
                  </button>
                )}
              </div>
            </Field>
          )
        }
        if (type === 'multiline' || type === 'remarks') {
          return (
            <Field key={c.key} label={c.label}>
              <textarea rows={2} className={inputCls} value={String(val)} onChange={(e) => onChange(c.key, e.target.value)} />
            </Field>
          )
        }
        const inputType = type === 'date' ? 'date' : (type === 'number' || type === 'quantity' || type === 'currency') ? 'number' : 'text'
        return (
          <Field key={c.key} label={c.label}>
            <input
              type={inputType}
              step={inputType === 'number' ? 'any' : undefined}
              className={`${inputCls} ${inputType === 'number' ? 'font-mono' : ''}`}
              value={String(val)}
              onChange={(e) => onChange(c.key, e.target.value)}
            />
          </Field>
        )
      })}
    </>
  )
}

export function DynamicColumnManagerModal({
  open,
  title = 'Manage Custom Columns',
  sub = 'Add unlimited unique columns, choose types, edit dropdown options, drag to reorder, resize widths, or delete (moves to Recycle Bin).',
  columns = [],
  onSave,
  onClose,
  allTableColumns = null,
  onSaveOrder = null,
}) {
  const { showToast } = useStore()
  const [drafts, setDrafts] = useState([])
  const [newLabel, setNewLabel] = useState('')
  const [newType, setNewType] = useState('text')
  const [newOptions, setNewOptions] = useState('')
  const [newWidth, setNewWidth] = useState('')
  const [dragIdx, setDragIdx] = useState(-1)
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState(-1)
  const [orderDraft, setOrderDraft] = useState([])
  const [orderDragIdx, setOrderDragIdx] = useState(-1)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setDrafts(columns.map((c) => ({ ...c, optionsText: Array.isArray(c.options) ? c.options.join(', ') : '' })))
      setOrderDraft(Array.isArray(allTableColumns) ? [...allTableColumns] : [])
      setNewLabel('')
      setNewOptions('')
      setNewWidth('')
    }
  }, [open, columns, allTableColumns])

  if (!open) return null

  const addDraft = (e) => {
    e.preventDefault()
    const clean = newLabel.trim()
    if (!clean) return
    if (drafts.some((c) => c.label.trim().toLowerCase() === clean.toLowerCase())) {
      showToast(`Column "${clean}" already exists in this module.`)
      return
    }
    const existingKeys = new Set(drafts.map((c) => c.key))
    const key = makeColKey(clean, existingKeys)
    const opts = newType === 'dropdown' ? newOptions.split(',').map((s) => s.trim()).filter(Boolean) : []
    const next = [
      ...drafts,
      {
        key,
        label: clean,
        type: newType,
        options: opts,
        optionsText: opts.join(', '),
        ...(Number(newWidth) > 0 ? { width: Math.max(72, Math.min(700, Number(newWidth))) } : {}),
      },
    ]
    setDrafts(next)
    if (orderDraft.length) {
      setOrderDraft((prev) => [...prev, { key, label: clean }])
    }
    setNewLabel('')
    setNewOptions('')
    setNewWidth('')
  }

  const moveDraft = (from, to) => {
    if (from === to || from < 0 || to < 0 || to >= drafts.length) return
    const next = [...drafts]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setDrafts(next)
  }

  const moveOrderDraft = (from, to) => {
    if (from === to || from < 0 || to < 0 || to >= orderDraft.length) return
    const next = [...orderDraft]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setOrderDraft(next)
  }

  const handleSaveAll = async () => {
    // Validate unique names
    const seen = new Set()
    for (const d of drafts) {
      const lbl = String(d.label || '').trim()
      if (!lbl) return showToast('Column names cannot be empty.')
      const low = lbl.toLowerCase()
      if (seen.has(low)) return showToast(`Duplicate column name "${lbl}". Each column must have a unique name.`)
      seen.add(low)
    }
    const payloadCols = drafts.map((d) => {
      const out = {
        key: d.key,
        label: String(d.label).trim(),
        type: d.type || 'text',
      }
      if (out.type === 'dropdown') {
        const opts = String(d.optionsText || '').split(',').map((s) => s.trim()).filter(Boolean)
        if (opts.length) out.options = opts
      }
      if (Number(d.width) > 0) out.width = Math.max(72, Math.min(700, Math.round(Number(d.width))))
      return out
    })
    setSaving(true)
    try {
      await onSave(payloadCols)
      if (onSaveOrder && orderDraft.length) {
        await onSaveOrder(orderDraft.map((x) => x.key))
      }
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Modal wide title={title} sub={sub} onClose={onClose}>
        <div className="space-y-4">
          <form onSubmit={addDraft} className="grid gap-2.5 rounded-2xl border border-orange-200 bg-orange-50/50 p-3.5 sm:grid-cols-12 sm:items-end">
            <Field label="Column Name *" className="sm:col-span-4">
              <input required className={`${inputCls} !h-9 !bg-white`} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="e.g. Tracking ID, Buyer PO, Urgent…" />
            </Field>
            <Field label="Field Type" className="sm:col-span-3">
              <select className={`${inputCls} !h-9 !bg-white`} value={newType} onChange={(e) => setNewType(e.target.value)}>
                {DYNAMIC_COLUMN_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
            <Field label="Width (px)" className="sm:col-span-2">
              <input type="number" min="72" max="700" className={`${inputCls} !h-9 !bg-white font-mono`} value={newWidth} onChange={(e) => setNewWidth(e.target.value)} placeholder="Auto" />
            </Field>
            <div className="sm:col-span-3">
              <button type="submit" className={`${btnPrimary} w-full justify-center`} style={{ height: 36 }}>
                <Plus size={14} /> Add Column
              </button>
            </div>
            {newType === 'dropdown' && (
              <Field label="Dropdown Options (comma-separated)" className="sm:col-span-12">
                <input className={`${inputCls} !h-9 !bg-white`} value={newOptions} onChange={(e) => setNewOptions(e.target.value)} placeholder="e.g. High, Medium, Low" />
              </Field>
            )}
          </form>

          <div className="max-h-[40vh] space-y-2 overflow-y-auto pr-1">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <span>Custom Columns ({drafts.length}) — drag handle to reorder</span>
              <span>Independent for this module</span>
            </div>
            {drafts.map((c, idx) => (
              <div
                key={c.key}
                draggable
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIdx >= 0 && dragIdx !== idx) moveDraft(dragIdx, idx)
                  setDragIdx(-1)
                }}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px]"
              >
                <span className="cursor-grab text-slate-400 hover:text-slate-700" title="Drag to reorder">
                  <GripVertical size={14} />
                </span>
                <div className="flex gap-1">
                  <button type="button" disabled={idx === 0} onClick={() => moveDraft(idx, idx - 1)} className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white disabled:opacity-35"><ArrowUp size={12} /></button>
                  <button type="button" disabled={idx === drafts.length - 1} onClick={() => moveDraft(idx, idx + 1)} className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white disabled:opacity-35"><ArrowDown size={12} /></button>
                </div>
                <input
                  className="inp !h-8 min-w-[140px] flex-1 !bg-white !text-[12px]"
                  value={c.label}
                  onChange={(e) => setDrafts((p) => p.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
                  placeholder="Column name"
                />
                <select
                  className="inp !h-8 !w-auto !bg-white !text-[12px]"
                  value={c.type || 'text'}
                  onChange={(e) => setDrafts((p) => p.map((x, i) => (i === idx ? { ...x, type: e.target.value } : x)))}
                >
                  {DYNAMIC_COLUMN_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
                <input
                  type="number"
                  min="72"
                  max="700"
                  title="Width (px)"
                  placeholder="px"
                  className="inp !h-8 !w-20 !bg-white font-mono !text-[11.5px]"
                  value={c.width || ''}
                  onChange={(e) => setDrafts((p) => p.map((x, i) => (i === idx ? { ...x, width: e.target.value } : x)))}
                />
                <button
                  type="button"
                  onClick={() => setConfirmDeleteIdx(idx)}
                  className={`${btnSmall} hover:!border-rose-300 hover:!bg-rose-50 hover:!text-rose-700`}
                  title="Delete column (confirmation required)"
                >
                  <Trash2 size={12} />
                </button>
                {c.type === 'dropdown' && (
                  <input
                    className="inp !h-8 w-full !bg-white !text-[11.5px]"
                    value={c.optionsText || ''}
                    onChange={(e) => setDrafts((p) => p.map((x, i) => (i === idx ? { ...x, optionsText: e.target.value } : x)))}
                    placeholder="Dropdown options separated by commas (e.g. Option A, Option B)"
                  />
                )}
              </div>
            ))}
            {!drafts.length && <p className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-[12px] text-slate-500">No custom columns added yet. Use the form above to add unlimited columns.</p>}
          </div>

          {onSaveOrder && orderDraft.length > 0 && (
            <div className="space-y-2 border-t border-slate-200 pt-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Table Column Position Order (drag chips to move columns incl. Image column)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {orderDraft.map((col, idx) => (
                  <div
                    key={col.key}
                    draggable
                    onDragStart={() => setOrderDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (orderDragIdx >= 0 && orderDragIdx !== idx) moveOrderDraft(orderDragIdx, idx)
                      setOrderDragIdx(-1)
                    }}
                    className="inline-flex cursor-grab items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] font-medium text-slate-800 shadow-sm active:cursor-grabbing"
                  >
                    <GripVertical size={11} className="text-slate-400" />
                    <span>{col.label}</span>
                    {col.key === 'image' && <Badge tone="clay">image</Badge>}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
            <button type="button" disabled={saving} className={btnPrimary} onClick={handleSaveAll}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save Columns
            </button>
          </div>
        </div>
      </Modal>

      {confirmDeleteIdx >= 0 && drafts[confirmDeleteIdx] && (
        <ConfirmDialog
          title={`Delete column "${drafts[confirmDeleteIdx].label}"?`}
          message="This column and its stored values will be moved to this module's Recycle Bin when you click Save Columns. You can restore it within 30 days."
          confirmLabel="Remove Column"
          onConfirm={() => {
            const removedKey = drafts[confirmDeleteIdx].key
            setDrafts((p) => p.filter((_, i) => i !== confirmDeleteIdx))
            setOrderDraft((p) => p.filter((x) => x.key !== removedKey))
            setConfirmDeleteIdx(-1)
          }}
          onClose={() => setConfirmDeleteIdx(-1)}
        />
      )}
    </>
  )
}

export function AddColumnButton({ count = 0, onClick, label = 'Add Column' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3 text-[12px] font-semibold text-orange-700 transition hover:bg-orange-100"
    >
      <Plus size={13} />
      <span>{label}</span>
      {count > 0 && (
        <span className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-orange-700">{count}</span>
      )}
    </button>
  )
}
