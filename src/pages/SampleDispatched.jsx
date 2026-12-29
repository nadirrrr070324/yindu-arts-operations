import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, Columns3, Download, History, ImagePlus, Loader2, Pencil, Plus, RotateCcw, Save, Search, Trash2, Upload } from 'lucide-react'
import {
  apiCreateSample,
  apiDeleteSample,
  apiDeleteSampleExtraImage,
  apiDownloadSamplesExport,
  apiFetchRecycleBin,
  apiFetchRemarksBatch,
  apiFetchSamples,
  apiReorderSampleImages,
  apiUpdateSample,
  apiUploadSampleExtraImages,
  apiUploadSampleImage,
} from '../lib/api.js'
import { useUnsavedChanges } from '../lib/navigation.jsx'
import { fmtDate, fmtDateTime, todayISO, useStore } from '../lib/store.jsx'
import { AddColumnButton, DynamicCellInput, DynamicColumnManagerModal, DynamicFormFields, ResizableTh, useModuleColumns } from '../components/DynamicColumns.jsx'
import { ModelSelector } from '../components/ModelPicker.jsx'
import RecycleBinPanel from '../components/RecycleBinPanel.jsx'
import { RemarksButton, RemarksModal } from '../components/RemarksPanel.jsx'
import { Badge, ConfirmDialog, EmptyState, Field, Modal, PageHeader, StatCard, btnGhost, btnPrimary, btnSmall, inputCls } from '../components/ui.jsx'

const emptyForm = (userName = '') => ({
  id: null,
  sample_code: '',
  model_no: '',
  model_image_url: '',
  factory_name: '',
  sample_sent_by: userName || '',
  sample_sending_date: todayISO(),
  sent_sample_image_url: '',
  sample_returning_date: '',
  receiving_factory_name: '',
  sample_received_by: '',
  remark_1: '',
  remark_2: '',
  extra_cols: {},
})

export default function SampleDispatched({ go }) {
  const { backend, currentUser, can, showToast } = useStore()
  const isOnline = backend?.status === 'online'
  const canWrite = can('samples:write')
  const canReadBin = can('recycle_bin:read') || canWrite
  const sampleCols = useModuleColumns('sample_dispatches')
  const customCols = sampleCols.columns

  const [modeTab, setModeTab] = useState('records') // records | recycle
  const [binCount, setBinCount] = useState(0)
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState(() => emptyForm(currentUser?.name || ''))
  const [pendingSampleFiles, setPendingSampleFiles] = useState([])
  const [pendingSamplePreviews, setPendingSamplePreviews] = useState([])
  const [dirty, setDirty] = useState(false)
  const [q, setQ] = useState('')
  const [factoryFilter, setFactoryFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [sortBy, setSortBy] = useState('')
  const [sortDir, setSortDir] = useState('asc')
  const [historyTarget, setHistoryTarget] = useState(null)
  const [remarkTarget, setRemarkTarget] = useState(null)
  const [remarkCounts, setRemarkCounts] = useState({})
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [colModalOpen, setColModalOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const sampleFileRef = useRef(null)

  useUnsavedChanges(formOpen && dirty, 'Sample Dispatched Form')

  useEffect(() => {
    if (!isOnline || !canReadBin) return
    apiFetchRecycleBin({ status: 'deleted', binScope: 'sample_dispatch', limit: 1 })
      .then((res) => setBinCount(res?.stats?.deleted_count ?? 0))
      .catch(() => {})
  }, [isOnline, canReadBin])

  const loadData = useCallback(async () => {
    if (!isOnline) return
    setLoading(true)
    try {
      const res = await apiFetchSamples({
        q: q.trim() || undefined,
        factoryName: factoryFilter.trim() || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
      })
      const list = res.items || []
      setItems(list)
      if (res.custom_columns) sampleCols.setColumns(res.custom_columns)
      if (res.custom_widths) sampleCols.setWidths(res.custom_widths)
      if (res.column_order) sampleCols.setColumnOrder(res.column_order)
      if (list.length) {
        apiFetchRemarksBatch('sample_dispatch', list.map((x) => x.id))
          .then((b) => setRemarkCounts(b.counts || {}))
          .catch(() => {})
      } else {
        setRemarkCounts({})
      }
    } catch (err) {
      showToast(err?.message || 'Could not load sample dispatches.')
    } finally {
      setLoading(false)
    }
  }, [isOnline, q, factoryFilter, fromDate, toDate, showToast]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = setTimeout(loadData, 150)
    return () => clearTimeout(t)
  }, [loadData])

  const sortedItems = useMemo(() => {
    if (!sortBy) return items
    const mult = sortDir === 'desc' ? -1 : 1
    return [...items].sort((a, b) => {
      const va = sortBy.startsWith('ext:') ? (a.extra_cols?.[sortBy.slice(4)] ?? '') : (a[sortBy] ?? '')
      const vb = sortBy.startsWith('ext:') ? (b.extra_cols?.[sortBy.slice(4)] ?? '') : (b[sortBy] ?? '')
      const na = Number(va)
      const nb = Number(vb)
      if (va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * mult
      return String(va).localeCompare(String(vb)) * mult
    })
  }, [items, sortBy, sortDir])

  const toggleSort = (key) => {
    if (sortBy === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortBy(key); setSortDir('asc') }
  }

  const stats = useMemo(() => {
    const returned = items.filter((i) => Boolean(i.sample_returning_date)).length
    const out = items.length - returned
    const factories = new Set(items.map((i) => i.factory_name).filter(Boolean)).size
    return { total: items.length, out, returned, factories }
  }, [items])

  const openNew = () => {
    setForm(emptyForm(currentUser?.name || ''))
    setPendingSampleFiles([])
    setPendingSamplePreviews([])
    setDirty(false)
    setFormOpen(true)
  }

  const openEdit = (row) => {
    setForm({
      ...emptyForm(currentUser?.name || ''),
      ...row,
      extra_cols: { ...(row.extra_cols || {}) },
      extra_images: Array.isArray(row.extra_images) ? [...row.extra_images] : [],
    })
    setPendingSampleFiles([])
    setPendingSamplePreviews([])
    setDirty(false)
    setFormOpen(true)
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (!canWrite) return
    setSaving(true)
    try {
      let saved
      if (form.id) {
        const res = await apiUpdateSample(form.id, form)
        saved = res.sample
      } else {
        const res = await apiCreateSample(form)
        saved = res.sample
      }
      if (pendingSampleFiles.length && saved?.id) {
        const imgRes = pendingSampleFiles.length === 1 && !saved.sent_sample_image_url
          ? await apiUploadSampleImage(saved.id, pendingSampleFiles[0])
          : await apiUploadSampleExtraImages(saved.id, pendingSampleFiles)
        saved = imgRes.sample
      }
      setDirty(false)
      setFormOpen(false)
      setPendingSampleFiles([])
      setPendingSamplePreviews([])
      await loadData()
      showToast(form.id ? `Updated ${saved.sample_code}` : `Saved ${saved.sample_code}`)
    } catch (err) {
      showToast(err?.message || 'Could not save sample dispatch.')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveInlineCustom = async (sampleId, colKey, val) => {
    setItems((prev) => prev.map((r) => (r.id === sampleId ? { ...r, extra_cols: { ...(r.extra_cols || {}), [colKey]: val } } : r)))
    try {
      await sampleCols.updateCell(sampleId, colKey, val)
    } catch {
      loadData()
    }
  }

  const handleMoveSampleImage = async (row, fromIdx, toIdx) => {
    const allUrls = [
      ...(row.sent_sample_image_url ? [row.sent_sample_image_url] : []),
      ...(row.extra_images || []).map((x) => x.url).filter(Boolean),
    ]
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || toIdx >= allUrls.length) return
    const [moved] = allUrls.splice(fromIdx, 1)
    allUrls.splice(toIdx, 0, moved)
    try {
      const res = await apiReorderSampleImages(row.id, allUrls)
      setForm((p) => (p.id === row.id ? { ...p, ...res.sample } : p))
      await loadData()
      showToast('Sample image order saved')
    } catch (err) {
      showToast(err?.message || 'Could not reorder sample images.')
    }
  }

  const exportExcel = async () => {
    setExporting(true)
    try {
      await apiDownloadSamplesExport({
        q: q.trim() || undefined,
        factoryName: factoryFilter.trim() || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        includeImages: true,
      })
      showToast('Exported Sample Dispatched Details with embedded photos')
    } catch (err) {
      showToast(err?.message || 'Could not export sample dispatches.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Sample Department"
        title="Sample Dispatched Details"
        sub="Track sample sending and returning dates, factories, sample photographs, remarks, custom columns, and complete update history."
        actions={
          <>
            <button type="button" className={btnGhost} disabled={!items.length || exporting} onClick={exportExcel}>
              {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Export Excel (with Images)
            </button>
            {canWrite && (
              <AddColumnButton count={customCols.length} onClick={() => setColModalOpen(true)} />
            )}
            {canWrite && (
              <button type="button" className={btnPrimary} onClick={openNew}>
                <Plus size={15} /> Add Sample Record
              </button>
            )}
          </>
        }
      />

      <div className="mb-5 inline-flex flex-wrap gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={modeTab === 'records'}
          onClick={() => setModeTab('records')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[12.5px] font-semibold transition ${modeTab === 'records' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
        >
          <Upload size={14} /> Sample Dispatched Records ({items.length})
        </button>
        {canReadBin && (
          <button
            type="button"
            role="tab"
            aria-selected={modeTab === 'recycle'}
            onClick={() => setModeTab('recycle')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[12.5px] font-semibold transition ${modeTab === 'recycle' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:text-rose-700'}`}
          >
            <Trash2 size={14} /> Sample Dispatch Recycle Bin
            {binCount > 0 && (
              <span className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${modeTab === 'recycle' ? 'bg-white/25 text-white' : 'bg-rose-100 text-rose-700'}`}>
                {binCount}
              </span>
            )}
          </button>
        )}
      </div>

      {modeTab === 'recycle' ? (
        <RecycleBinPanel
          binScope="sample_dispatch"
          title="Sample Dispatched Details Recycle Bin"
          onCountChange={setBinCount}
          onRestored={loadData}
        />
      ) : (
        <>

      <section className="mb-6 grid grid-cols-1 gap-3.5 min-[360px]:grid-cols-2 xl:grid-cols-4 xl:gap-4">
        <StatCard label="Total Sample Records" value={stats.total} hint="Saved in database" icon={Upload} accent="clay" />
        <StatCard label="Samples Out" value={stats.out} hint="Awaiting return" icon={History} accent="gold" />
        <StatCard label="Samples Returned" value={stats.returned} hint="Return date recorded" icon={Save} accent="sage" />
        <StatCard label="Factories" value={stats.factories} hint="Active sample partners" icon={Columns3} accent="blue" />
      </section>

      <section className="panel mb-5 flex flex-wrap items-center gap-2.5 p-3.5 sm:p-4">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            className="inp !h-9 w-full !pl-9 !text-[12.5px]"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search model no, factory, sent/received by, remarks…"
          />
        </div>
        <input
          className="inp !h-9 !w-44 !text-[12px]"
          value={factoryFilter}
          onChange={(e) => setFactoryFilter(e.target.value)}
          placeholder="Filter factory…"
        />
        <input type="date" className="inp !h-9 !w-auto !text-[12px]" value={fromDate} onChange={(e) => setFromDate(e.target.value)} title="Sending from date" />
        <input type="date" className="inp !h-9 !w-auto !text-[12px]" value={toDate} onChange={(e) => setToDate(e.target.value)} title="Sending to date" />
        {(q || factoryFilter || fromDate || toDate) && (
          <button type="button" className={btnSmall} onClick={() => { setQ(''); setFactoryFilter(''); setFromDate(''); setToDate('') }}>
            <RotateCcw size={12} /> Clear
          </button>
        )}
        {loading && <Loader2 size={14} className="animate-spin text-orange-600" />}
      </section>

      <section className="panel overflow-hidden">
        {items.length ? (
          <div className="table-wrapper" tabIndex={0}>
            <table className="tbl min-w-[1380px]">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Model Number</th>
                  <th>Model Image</th>
                  <th>Factory Name</th>
                  <th>Sample Sent By</th>
                  <th>Sending Date</th>
                  <th>Sent Sample Image</th>
                  <th>Returning Date</th>
                  <th>Receiving Factory</th>
                  <th>Received By</th>
                  <th>Remark 1</th>
                  <th>Remark 2</th>
                  {customCols.map((c) => (
                    <ResizableTh
                      key={c.key}
                      colKey={c.key}
                      width={sampleCols.widthOf(c.key, 150)}
                      onResize={canWrite ? sampleCols.saveWidth : undefined}
                    >
                      <button type="button" onClick={() => toggleSort(`ext:${c.key}`)} className="inline-flex items-center gap-1 hover:text-orange-700">
                        <span>{c.label}</span>
                        <ArrowUpDown size={11} className={sortBy === `ext:${c.key}` ? 'text-orange-600' : 'text-slate-400'} />
                      </button>
                    </ResizableTh>
                  ))}
                  <th className="!text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedItems.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono text-[11px] font-bold text-slate-900">{r.sample_code}</td>
                    <td>
                      <button type="button" onClick={() => r.model_no && go('model-detail', { modelNo: r.model_no })} className="font-mono text-[12px] font-bold text-orange-700 hover:underline">
                        {r.model_no || '—'}
                      </button>
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        {(r.model_photos?.length ? r.model_photos : (r.model_image_url ? [r.model_image_url] : [])).slice(0, 3).map((u, pi) => (
                          <img key={pi} src={u} alt={r.model_no} loading="lazy" className="h-11 w-12 shrink-0 rounded-lg bg-slate-50 object-contain ring-1 ring-slate-200" />
                        ))}
                        {!(r.model_photos?.length || r.model_image_url) && '—'}
                      </div>
                    </td>
                    <td className="font-medium text-slate-900">{r.factory_name || '—'}</td>
                    <td>{r.sample_sent_by || '—'}</td>
                    <td className="whitespace-nowrap font-mono text-[11.5px]">{fmtDate(r.sample_sending_date)}</td>
                    <td>
                      <div className="flex items-center gap-1">
                        {r.sent_sample_image_url && (
                          <a href={r.sent_sample_image_url} target="_blank" rel="noreferrer">
                            <img src={r.sent_sample_image_url} alt="Sent sample" loading="lazy" className="h-11 w-12 rounded-lg bg-slate-50 object-cover ring-1 ring-slate-200" />
                          </a>
                        )}
                        {(r.extra_images || []).slice(0, 2).map((ei, idx) => (
                          <a key={idx} href={ei.url} target="_blank" rel="noreferrer">
                            <img src={ei.url} alt="" loading="lazy" className="h-11 w-11 rounded-lg bg-slate-50 object-cover ring-1 ring-slate-200" />
                          </a>
                        ))}
                        {!r.sent_sample_image_url && !(r.extra_images || []).length && '—'}
                      </div>
                    </td>
                    <td className="whitespace-nowrap font-mono text-[11.5px]">
                      {r.sample_returning_date ? (
                        <Badge tone="sage">{fmtDate(r.sample_returning_date)}</Badge>
                      ) : (
                        <Badge tone="gold">Out</Badge>
                      )}
                    </td>
                    <td>{r.receiving_factory_name || '—'}</td>
                    <td>{r.sample_received_by || '—'}</td>
                    <td className="max-w-[160px] truncate">{r.remark_1 || '—'}</td>
                    <td className="max-w-[160px] truncate">{r.remark_2 || '—'}</td>
                    {customCols.map((c) => (
                      <td key={c.key}>
                        <DynamicCellInput
                          column={c}
                          value={r.extra_cols?.[c.key] ?? ''}
                          disabled={!canWrite}
                          onSave={(v) => handleSaveInlineCustom(r.id, c.key, v)}
                          onUploadImage={sampleCols.uploadImage}
                        />
                      </td>
                    ))}
                    <td className="!text-right">
                      <span className="inline-flex items-center gap-1">
                        <RemarksButton
                          count={remarkCounts[String(r.id)] || 0}
                          title="Sample sending, returning & historical remarks"
                          onClick={() => setRemarkTarget(r)}
                        />
                        <button type="button" className={btnSmall} onClick={() => setHistoryTarget(r)} title="History">
                          <History size={12} />
                        </button>
                        {canWrite && (
                          <>
                            <button type="button" className={btnSmall} onClick={() => openEdit(r)}>
                              <Pencil size={12} /> Edit
                            </button>
                            <button
                              type="button"
                              className={`${btnSmall} hover:!border-rose-300 hover:!bg-rose-50 hover:!text-rose-700`}
                              onClick={() => setConfirmDelete(r)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={Upload}
            title="No sample dispatch records yet"
            sub="Click Add Sample Record to select a model (or use AI Image Search), upload a sample photo, and track sending & returning dates."
            action={canWrite && <button type="button" className={btnPrimary} onClick={openNew}><Plus size={14} /> Add Sample Record</button>}
          />
        )}
      </section>
      </>
      )}

      {formOpen && (
        <Modal
          wide
          title={form.id ? `Edit Sample ${form.sample_code}` : 'Add Sample Dispatched Record'}
          sub="Select a model by number or AI Image Search to auto-fill its model number and photo."
          onClose={() => setFormOpen(false)}
        >
          <form onSubmit={handleSave} className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Model Number (Auto-fill & AI Image Search)" className="sm:col-span-2">
              <ModelSelector
                value={form.model_no}
                onChange={(val) => { setDirty(true); setForm((p) => ({ ...p, model_no: val })) }}
                onSelectContext={(ctx) => {
                  const m = ctx?.model
                  setDirty(true)
                  if (m) {
                    setForm((p) => ({
                      ...p,
                      model_no: m.modelNo,
                      model_image_url: m.thumbPhotos?.[0] || m.photos?.[0] || '',
                    }))
                  }
                }}
              />
            </Field>

            {form.model_image_url && (
              <div className="sm:col-span-2 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <img src={form.model_image_url} alt={form.model_no} className="h-14 w-16 rounded-lg bg-white object-contain ring-1 ring-slate-200" />
                <div className="text-[12px]">
                  <div className="font-mono font-bold text-orange-700">{form.model_no}</div>
                  <div className="text-slate-500">Model image auto-populated from catalogue</div>
                </div>
              </div>
            )}

            <Field label="Factory Name *">
              <input required className={inputCls} value={form.factory_name} onChange={(e) => { setDirty(true); setForm({ ...form, factory_name: e.target.value }) }} />
            </Field>
            <Field label="Sample Sent By">
              <input className={inputCls} value={form.sample_sent_by} onChange={(e) => { setDirty(true); setForm({ ...form, sample_sent_by: e.target.value }) }} />
            </Field>
            <Field label="Sample Sending Date">
              <input type="date" className={inputCls} value={form.sample_sending_date} onChange={(e) => { setDirty(true); setForm({ ...form, sample_sending_date: e.target.value }) }} />
            </Field>
            <Field label="Sample Returning Date">
              <input type="date" className={inputCls} value={form.sample_returning_date} onChange={(e) => { setDirty(true); setForm({ ...form, sample_returning_date: e.target.value }) }} />
            </Field>
            <Field label="Receiving Factory Name">
              <input className={inputCls} value={form.receiving_factory_name} onChange={(e) => { setDirty(true); setForm({ ...form, receiving_factory_name: e.target.value }) }} />
            </Field>
            <Field label="Sample Received By">
              <input className={inputCls} value={form.sample_received_by} onChange={(e) => { setDirty(true); setForm({ ...form, sample_received_by: e.target.value }) }} />
            </Field>

            <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="lbl !mb-0">Sent Sample Photographs (Multiple supported)</span>
                <button type="button" className={btnSmall} onClick={() => sampleFileRef.current?.click()}>
                  <ImagePlus size={13} /> Upload Sample Photo(s)
                </button>
                <input
                  ref={sampleFileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = [...(e.target.files || [])]
                    e.target.value = ''
                    if (!files.length) return
                    setDirty(true)
                    setPendingSampleFiles((p) => [...p, ...files])
                    setPendingSamplePreviews((p) => [...p, ...files.map((f) => URL.createObjectURL(f))])
                  }}
                />
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2.5">
                {[
                  ...(form.sent_sample_image_url ? [{ url: form.sent_sample_image_url, isPrimary: true }] : []),
                  ...(form.extra_images || []).map((ei, idx) => ({ url: ei.url, extraIdx: idx })),
                ].map((im, idx, arr) => (
                  <div key={`${im.url}-${idx}`} className="relative rounded-lg border border-slate-200 bg-white p-1">
                    <img src={im.url} alt="" className="h-20 w-20 rounded object-cover" />
                    <div className="mt-1 flex items-center justify-between gap-0.5">
                      <button type="button" disabled={idx === 0} onClick={() => handleMoveSampleImage(form, idx, idx - 1)} className="rounded border px-1 py-0.5 text-[10px] disabled:opacity-30"><ArrowLeft size={10} /></button>
                      <button type="button" disabled={idx === arr.length - 1} onClick={() => handleMoveSampleImage(form, idx, idx + 1)} className="rounded border px-1 py-0.5 text-[10px] disabled:opacity-30"><ArrowRight size={10} /></button>
                      {!im.isPrimary && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await apiDeleteSampleExtraImage(form.id, im.extraIdx)
                            setForm((p) => ({ ...p, ...res.sample }))
                            setBinCount((c) => c + 1)
                            await loadData()
                            showToast('Sample image moved to Sample Dispatch Recycle Bin')
                          }}
                          className="rounded border border-rose-200 px-1 py-0.5 text-rose-600"
                        >
                          <Trash2 size={10} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {pendingSamplePreviews.map((pv, i) => (
                  <div key={`pending-${i}`} className="relative rounded-lg border border-dashed border-orange-300 bg-orange-50 p-1">
                    <img src={pv} alt="Pending" className="h-20 w-20 rounded object-cover" />
                    <span className="mt-1 block text-center text-[9.5px] font-semibold text-orange-700">New</span>
                  </div>
                ))}
              </div>
            </div>

            <Field label="Remark 1 (Sample Sending)">
              <input className={inputCls} value={form.remark_1} onChange={(e) => { setDirty(true); setForm({ ...form, remark_1: e.target.value }) }} placeholder="Preserved in remarks history" />
            </Field>
            <Field label="Remark 2 (Sample Returning)">
              <input className={inputCls} value={form.remark_2} onChange={(e) => { setDirty(true); setForm({ ...form, remark_2: e.target.value }) }} placeholder="Preserved in remarks history" />
            </Field>

            <DynamicFormFields
              columns={customCols}
              values={form.extra_cols || {}}
              onChange={(k, v) => {
                setDirty(true)
                setForm((p) => ({ ...p, extra_cols: { ...(p.extra_cols || {}), [k]: v } }))
              }}
              onUploadImage={sampleCols.uploadImage}
            />

            <div className="sm:col-span-2 flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" className={btnGhost} onClick={() => setFormOpen(false)}>Cancel</button>
              <button type="submit" disabled={saving} className={btnPrimary}>
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                {saving ? 'Saving…' : form.id ? 'Update Sample Record' : 'Save Sample Record'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {historyTarget && (
        <Modal title={`History · ${historyTarget.sample_code}`} sub={`Model ${historyTarget.model_no || '—'} · Sending & returning log`} onClose={() => setHistoryTarget(null)}>
          <ol className="max-h-80 space-y-2.5 overflow-y-auto border-l-2 border-slate-200 pl-4">
            {(historyTarget.history || []).map((h, i) => (
              <li key={i} className="relative text-[12px]">
                <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-orange-500" />
                <div className="font-semibold text-slate-900">{h.event} <span className="font-normal text-slate-500">by {h.byName} · {fmtDateTime(h.at)}</span></div>
                {h.summary && <div className="text-slate-600">{h.summary}</div>}
              </li>
            ))}
          </ol>
        </Modal>
      )}

      <RemarksModal
        open={Boolean(remarkTarget)}
        onClose={() => {
          const prev = remarkTarget
          setRemarkTarget(null)
          if (prev?.id) {
            apiFetchRemarksBatch('sample_dispatch', [prev.id]).then((b) => setRemarkCounts((p) => ({ ...p, ...(b.counts || {}) }))).catch(() => {})
          }
        }}
        entityType="sample_dispatch"
        entityId={remarkTarget?.id}
        entityLabel={remarkTarget ? `${remarkTarget.sample_code} · ${remarkTarget.model_no}` : ''}
        defaultType="sample_sending"
        allowedTypes={['sample_sending', 'sample_returning', 'general', 'update']}
        title={remarkTarget ? `Sample Remarks · ${remarkTarget.sample_code}` : ''}
      />

      <DynamicColumnManagerModal
        open={colModalOpen}
        title="Custom Columns · Sample Dispatched Details"
        sub="Independent unlimited columns for Sample Dispatched Details. Deleted columns move to the Sample Dispatch Recycle Bin."
        columns={customCols}
        onSave={sampleCols.saveColumns}
        onClose={() => setColModalOpen(false)}
      />

      {confirmDelete && (
        <ConfirmDialog
          title={`Move sample ${confirmDelete.sample_code} to Recycle Bin?`}
          message={`Move sample dispatch record for ${confirmDelete.model_no || 'this item'} to the Sample Dispatched Details Recycle Bin? You can restore it with its photos within 30 days.`}
          confirmLabel="Move to Recycle Bin"
          onConfirm={async () => {
            await apiDeleteSample(confirmDelete.id)
            setConfirmDelete(null)
            setBinCount((c) => c + 1)
            await loadData()
            showToast('Sample record moved to Sample Dispatch Recycle Bin')
          }}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </>
  )
}
