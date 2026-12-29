import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpDown, ClipboardList, Download, GripVertical, Image as ImageIcon, Loader2, PackageCheck, Pencil, Plus, RotateCcw, Search, Shirt, Trash2, Truck, X } from 'lucide-react'
import {
  apiDeleteDispatch,
  apiDownloadDispatchesExport,
  apiDownloadOrdersExport,
  apiFetchRecycleBin,
  apiFetchRemarksBatch,
  apiUpdateDispatch,
} from '../lib/api.js'
import { exportRowsToExcel } from '../lib/excel.js'
import { ORDER_UNITS, dispatchedQty, fmtDate, fmtINR, orderStatus, orderUnit, todayISO, useStore } from '../lib/store.jsx'
import { AddColumnButton, DynamicCellInput, DynamicColumnManagerModal, DynamicFormFields, ResizableTh, useModuleColumns } from '../components/DynamicColumns.jsx'
import { ModelSelector } from '../components/ModelPicker.jsx'
import OrderImageEditorModal, { getOrderPositionedImage } from '../components/OrderImageEditorModal.jsx'
import RecycleBinPanel from '../components/RecycleBinPanel.jsx'
import { RemarksButton, RemarksModal } from '../components/RemarksPanel.jsx'
import { Badge, ConfirmDialog, EmptyState, Field, Modal, PageHeader, StatCard, btnGhost, btnPrimary, btnSmall, inputCls, statusTone } from '../components/ui.jsx'

const ORDER_STATUSES = ['All', 'Pending', 'Partially dispatched', 'Completed']

const UNIT_LABELS = {
  pcs: 'Pieces (pcs)',
  pairs: 'Pairs',
  meters: 'Meters',
  sets: 'Sets',
}

const emptyOrderForm = () => ({
  modelNo: '',
  item: '',
  customer: '',
  location: '',
  requiredQty: '',
  unit: 'pcs',
  orderDate: todayISO(),
  dispatchDate: '',
  deliveryDate: '',
  notes: '',
})

function parsePositiveQty(raw) {
  const cleaned = String(raw ?? '').replace(/,/g, '').trim()
  if (!cleaned || !/^\d+(\.\d+)?$/.test(cleaned)) return NaN
  const n = Number(cleaned)
  return Number.isFinite(n) && n > 0 ? n : NaN
}

function fmtQty(value, unit = 'pcs') {
  const n = Number(value || 0)
  const formatted = Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toLocaleString('en-IN', { maximumFractionDigits: 4 })
  return `${formatted} ${unit || 'pcs'}`
}

export default function Orders({ tab, setTab, go }) {
  const { db, backend, addOrder, updateOrder, deleteOrder, addDispatch, refreshOrders, can, currentUser, showToast } = useStore()
  const writable = can('orders:write')
  const dispatchWritable = can('dispatch:write') || writable
  const canReadBin = can('recycle_bin:read') || writable || can('dispatch:write')
  const orderCols = useModuleColumns('orders')
  const dispatchCols = useModuleColumns('dispatches')
  const [orderColModalOpen, setOrderColModalOpen] = useState(false)
  const [dispatchColModalOpen, setDispatchColModalOpen] = useState(false)
  const [imageEditorOrder, setImageEditorOrder] = useState(null)
  const [headerDragKey, setHeaderDragKey] = useState('')
  const [sortBy, setSortBy] = useState('')
  const [sortDir, setSortDir] = useState('asc')
  const [dispSortBy, setDispSortBy] = useState('')
  const [dispSortDir, setDispSortDir] = useState('asc')
  const [binCount, setBinCount] = useState(0)
  const [editingDispatch, setEditingDispatch] = useState(null)
  const [confirmDeleteDispatch, setConfirmDeleteDispatch] = useState(null)
  const [dispSearch, setDispSearch] = useState('')
  const [showOrder, setShowOrder] = useState(false)
  const [editingOrderId, setEditingOrderId] = useState('')
  const [dispatchFor, setDispatchFor] = useState(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState('')
  const [remarkTarget, setRemarkTarget] = useState(null)
  const [remarkCounts, setRemarkCounts] = useState({})
  const [dispRemarkCounts, setDispRemarkCounts] = useState({})
  const [exporting, setExporting] = useState(false)
  const [dForm, setDForm] = useState({ orderId: '', qty: '', date: todayISO(), note: '', extra_cols: {} })
  const [dError, setDError] = useState('')
  const [oForm, setOForm] = useState(() => ({ ...emptyOrderForm(), extra_cols: {} }))
  const [oError, setOError] = useState('')
  const [oModelPreview, setOModelPreview] = useState(null)
  const [submittingOrder, setSubmittingOrder] = useState(false)
  const [submittingDispatch, setSubmittingDispatch] = useState(false)
  const orderLockRef = useRef(false)
  const dispatchLockRef = useRef(false)
  const autoFilledItemRef = useRef('')
  const [filterOrder, setFilterOrder] = useState('All')
  const [orderSearch, setOrderSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('All')

  useEffect(() => {
    if (backend?.status !== 'online' || !canReadBin) return
    apiFetchRecycleBin({ status: 'deleted', binScope: 'order_management', limit: 1 })
      .then((res) => setBinCount(res?.stats?.deleted_count ?? 0))
      .catch(() => {})
  }, [backend?.status, canReadBin])

  const enriched = useMemo(
    () =>
      db.orders
        .map((o) => {
          const done = dispatchedQty(o.id, db.dispatches)
          const unit = orderUnit(o)
          return {
            ...o,
            unit,
            done,
            pending: Math.max(0, Number((Number(o.requiredQty) - done).toFixed(4))),
            status: orderStatus(o, db.dispatches),
            model: db.models.find((m) => m.modelNo === o.modelNo),
          }
        })
        .sort((a, b) => (b.orderDate || '').localeCompare(a.orderDate || '')),
    [db],
  )

  const hasMixedUnits = useMemo(() => new Set(enriched.map((o) => o.unit)).size > 1, [enriched])
  const commonUnit = useMemo(() => (hasMixedUnits ? 'units' : enriched[0]?.unit || 'pcs'), [enriched, hasMixedUnits])

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase()
    const base = enriched.filter((o) => {
      if (statusFilter !== 'All' && o.status !== statusFilter) return false
      if (q) {
        const extraStr = Object.values(o.extra_cols || {}).join(' ')
        if (!`${o.id} ${o.modelNo} ${o.item || ''} ${o.customer || ''} ${o.location || ''} ${o.notes || ''} ${o.remarks || ''} ${o.unit} ${extraStr}`.toLowerCase().includes(q)) {
          return false
        }
      }
      return true
    })
    if (!sortBy) return base
    const mult = sortDir === 'desc' ? -1 : 1
    return [...base].sort((a, b) => {
      const va = sortBy.startsWith('ext:') ? (a.extra_cols?.[sortBy.slice(4)] ?? '') : (a[sortBy] ?? '')
      const vb = sortBy.startsWith('ext:') ? (b.extra_cols?.[sortBy.slice(4)] ?? '') : (b[sortBy] ?? '')
      const na = Number(va)
      const nb = Number(vb)
      if (va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * mult
      return String(va).localeCompare(String(vb)) * mult
    })
  }, [enriched, orderSearch, statusFilter, sortBy, sortDir])

  const baseOrderCols = useMemo(
    () => [
      { key: 'order_code', label: 'Order', builtin: true },
      { key: 'image', label: 'Model Image', builtin: true },
      { key: 'model_no', label: 'Model', builtin: true },
      { key: 'customer', label: 'Customer', builtin: true },
      { key: 'order_date', label: 'Dates', builtin: true },
      { key: 'required_qty', label: 'Required', builtin: true },
      { key: 'dispatched_qty', label: 'Dispatched', builtin: true },
      { key: 'pending_qty', label: 'Pending', builtin: true },
      { key: 'progress', label: 'Progress', builtin: true },
      { key: 'status', label: 'Status', builtin: true },
      ...orderCols.columns.map((c) => ({ ...c, builtin: false })),
    ],
    [orderCols.columns],
  )

  const orderedOrderCols = useMemo(() => {
    const order = orderCols.columnOrder || []
    if (!order.length) return baseOrderCols
    const pos = new Map(order.map((k, i) => [k, i]))
    return [...baseOrderCols].sort((a, b) => (pos.has(a.key) ? pos.get(a.key) : 999) - (pos.has(b.key) ? pos.get(b.key) : 999))
  }, [baseOrderCols, orderCols.columnOrder])

  const handleReorderOrderCol = (fromKey, toKey) => {
    if (!fromKey || !toKey || fromKey === toKey) return
    const keys = orderedOrderCols.map((c) => c.key)
    const fi = keys.indexOf(fromKey)
    const ti = keys.indexOf(toKey)
    if (fi < 0 || ti < 0) return
    const [moved] = keys.splice(fi, 1)
    keys.splice(ti, 0, moved)
    orderCols.saveOrder(keys)
  }

  const toggleOrderSort = (key) => {
    if (sortBy === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortBy(key); setSortDir('asc') }
  }

  const toggleDispSort = (key) => {
    if (dispSortBy === key) setDispSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setDispSortBy(key); setDispSortDir('asc') }
  }

  useEffect(() => {
    if (backend?.status !== 'online') return
    if (db.orders.length) {
      apiFetchRemarksBatch('order', db.orders.map((o) => o.id))
        .then((b) => setRemarkCounts(b.counts || {}))
        .catch(() => {})
    }
    const dispIds = db.dispatches.map((d) => d.apiId).filter(Boolean)
    if (dispIds.length) {
      apiFetchRemarksBatch('dispatch', dispIds)
        .then((b) => setDispRemarkCounts(b.counts || {}))
        .catch(() => {})
    }
  }, [backend?.status, db.orders, db.dispatches])

  const totals = useMemo(
    () => ({
      required: enriched.reduce((s, o) => s + Number(o.requiredQty || 0), 0),
      done: enriched.reduce((s, o) => s + o.done, 0),
      pending: enriched.reduce((s, o) => s + o.pending, 0),
      completed: enriched.filter((o) => o.status === 'Completed').length,
    }),
    [enriched],
  )

  const editingOrder = useMemo(
    () => (editingOrderId ? enriched.find((o) => o.id === editingOrderId) || null : null),
    [editingOrderId, enriched],
  )

  const openCreateOrder = () => {
    setEditingOrderId('')
    setOForm({ ...emptyOrderForm(), extra_cols: {} })
    setOError('')
    setOModelPreview(null)
    autoFilledItemRef.current = ''
    setShowOrder(true)
  }

  const openEditOrder = (order) => {
    if (!order) return
    setEditingOrderId(order.id)
    setOForm({
      modelNo: order.modelNo || '',
      item: order.item || '',
      customer: order.customer || '',
      location: order.location || '',
      requiredQty: order.requiredQty != null ? String(order.requiredQty) : '',
      unit: order.unit || 'pcs',
      orderDate: order.orderDate || todayISO(),
      dispatchDate: order.dispatchDate || '',
      deliveryDate: order.deliveryDate || '',
      notes: order.notes || '',
      extra_cols: { ...(order.extra_cols || {}) },
    })
    setOError('')
    setOModelPreview(order.model ? { model: order.model } : null)
    autoFilledItemRef.current = order.item || ''
    setShowOrder(true)
  }

  const closeOrderModal = () => {
    if (submittingOrder) return
    setShowOrder(false)
    setEditingOrderId('')
    setOError('')
  }

  const openDispatch = (orderId = '') => {
    const o = enriched.find((x) => x.id === orderId)
    setDForm({ orderId, qty: '', date: todayISO(), note: '', extra_cols: {} })
    setDError('')
    setDispatchFor(o ? orderId : '')
  }

  const submitDispatch = async (e) => {
    e.preventDefault()
    if (dispatchLockRef.current) return
    if (!dForm.orderId) {
      setDError('Select an order first.')
      return
    }
    const qtyVal = parsePositiveQty(dForm.qty)
    if (!Number.isFinite(qtyVal)) {
      setDError('Enter a valid quantity greater than zero.')
      return
    }
    dispatchLockRef.current = true
    setSubmittingDispatch(true)
    setDError('')
    try {
      const err = await addDispatch(dForm.orderId, qtyVal, dForm.date || todayISO(), dForm.note, dForm.extra_cols || {})
      if (err) setDError(err)
      else setDispatchFor(null)
    } finally {
      dispatchLockRef.current = false
      setSubmittingDispatch(false)
    }
  }

  const submitOrder = async (e) => {
    e.preventDefault()
    if (orderLockRef.current) return
    const modelNo = oForm.modelNo.trim()
    if (!modelNo) {
      setOError('Select or enter a model number.')
      return
    }
    const qtyVal = parsePositiveQty(oForm.requiredQty)
    if (!Number.isFinite(qtyVal)) {
      setOError('Enter a valid positive number for Required quantity.')
      return
    }
    if (editingOrder && qtyVal + 1e-6 < editingOrder.done) {
      setOError(`Required quantity cannot be less than already dispatched (${fmtQty(editingOrder.done, oForm.unit)}).`)
      return
    }
    const payload = {
      ...oForm,
      modelNo,
      requiredQty: qtyVal,
      unit: oForm.unit || 'pcs',
      orderDate: oForm.orderDate || todayISO(),
      dispatchDate: oForm.dispatchDate || '',
      deliveryDate: oForm.deliveryDate || '',
    }
    orderLockRef.current = true
    setSubmittingOrder(true)
    setOError('')
    try {
      if (editingOrderId) {
        await updateOrder(editingOrderId, payload)
      } else {
        await addOrder(payload)
      }
      setShowOrder(false)
      setEditingOrderId('')
      setOForm({ ...emptyOrderForm(), extra_cols: {} })
      setOModelPreview(null)
      autoFilledItemRef.current = ''
    } catch (err) {
      const msg = err?.message || (editingOrderId ? 'Could not update order.' : 'Could not create order.')
      setOError(msg)
      showToast(msg)
    } finally {
      orderLockRef.current = false
      setSubmittingOrder(false)
    }
  }

  const activeDispatchOrder = enriched.find((o) => o.id === dForm.orderId)

  const dispatchRows = useMemo(() => {
    const q = dispSearch.trim().toLowerCase()
    const base = db.dispatches
      .filter((d) => filterOrder === 'All' || d.orderId === filterOrder)
      .map((d) => ({ ...d, order: db.orders.find((o) => o.id === d.orderId) }))
      .filter((d) => {
        if (!q) return true
        const extraStr = Object.values(d.extra_cols || {}).join(' ')
        return `${d.id} ${d.orderId} ${d.order?.modelNo || ''} ${d.order?.item || ''} ${d.by || ''} ${d.note || ''} ${extraStr}`.toLowerCase().includes(q)
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    if (!dispSortBy) return base
    const mult = dispSortDir === 'desc' ? -1 : 1
    return [...base].sort((a, b) => {
      const va = dispSortBy.startsWith('ext:') ? (a.extra_cols?.[dispSortBy.slice(4)] ?? '') : (a[dispSortBy] ?? '')
      const vb = dispSortBy.startsWith('ext:') ? (b.extra_cols?.[dispSortBy.slice(4)] ?? '') : (b[dispSortBy] ?? '')
      const na = Number(va)
      const nb = Number(vb)
      if (va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * mult
      return String(va).localeCompare(String(vb)) * mult
    })
  }, [db, filterOrder, dispSearch, dispSortBy, dispSortDir])

  const exportFiltered = async () => {
    if (exporting) return
    setExporting(true)
    try {
      if (backend?.status === 'online') {
        if (tab === 'dispatch') {
          await apiDownloadDispatchesExport({ orderCode: filterOrder, includeImages: true })
        } else {
          await apiDownloadOrdersExport({ q: orderSearch.trim() || undefined, status: statusFilter !== 'All' ? statusFilter : undefined, includeImages: true })
        }
        showToast('Exported with embedded model images')
        return
      }
      if (tab === 'dispatch') {
        exportRowsToExcel(
          dispatchRows.map((d) => ({
            'Dispatch Date': d.date,
            Order: d.orderId,
            'Model No': d.order?.modelNo || '',
            Item: d.order?.item || '',
            Qty: d.qty,
            Unit: orderUnit(d.order),
            'Recorded By': d.by || '',
            Note: d.note || '',
          })),
          'Material Dispatches',
          'yindu-dispatches.xlsx',
        )
      } else {
        exportRowsToExcel(
          filteredOrders.map((o) => ({
            Order: o.id,
            'Model No': o.modelNo,
            Item: o.item,
            Customer: o.customer,
            Location: o.location,
            'Order Date': o.orderDate,
            'Delivery Date': o.deliveryDate || '',
            Required: o.requiredQty,
            Unit: o.unit,
            Dispatched: o.done,
            Pending: o.pending,
            Status: o.status,
            Remarks: o.remarks || o.notes || '',
          })),
          'Orders',
          'yindu-orders.xlsx',
        )
      }
    } catch (err) {
      showToast(err?.message || 'Export failed.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Production · Material Dispatch"
        title={tab === 'dispatch' ? 'Client Dispatch Register' : 'Orders & Client Dispatches'}
        sub="Required vs dispatched quantities are tracked live across pcs, pairs, meters, and sets — click Edit to update details or add the delivery date later, and click Dispatch to record sent quantities."
        actions={
          <>
            <button type="button" className={btnGhost} onClick={exportFiltered}>
              <Download size={14} /> Export {tab === 'dispatch' ? 'Dispatches' : 'Filtered'}
            </button>
            {tab === 'orders' && writable && (
              <AddColumnButton count={orderCols.columns.length} onClick={() => setOrderColModalOpen(true)} />
            )}
            {tab === 'dispatch' && dispatchWritable && (
              <AddColumnButton count={dispatchCols.columns.length} onClick={() => setDispatchColModalOpen(true)} />
            )}
            {dispatchWritable && (
              <button type="button" className={btnGhost} onClick={() => openDispatch('')}>
                <Truck size={14} /> Record dispatch
              </button>
            )}
            {writable && (
              <button type="button" className={btnPrimary} onClick={openCreateOrder}>
                <Plus size={15} /> Create Order
              </button>
            )}
          </>
        }
      />

      <div className="mb-6 flex w-full flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm sm:inline-flex sm:w-auto" role="tablist" aria-label="Orders or dispatch">
        {[
          ['orders', `Orders (${enriched.length})`, Shirt],
          ['dispatch', `Order Dispatches (${db.dispatches.length})`, Truck],
        ].map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[12px] font-semibold transition ${
              tab === k
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
        {canReadBin && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'recycle'}
            onClick={() => setTab('recycle')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[12px] font-semibold transition ${
              tab === 'recycle' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:text-rose-700'
            }`}
          >
            <Trash2 size={14} /> Order Management Recycle Bin
            {binCount > 0 && (
              <span className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${tab === 'recycle' ? 'bg-white/25 text-white' : 'bg-rose-100 text-rose-700'}`}>
                {binCount}
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          onClick={() => go('order-tracing')}
          className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[12px] font-semibold text-orange-700 transition hover:bg-orange-50"
        >
          <ClipboardList size={14} /> Order Tracing &amp; Follow-Up →
        </button>
      </div>

      <section className="mb-6 grid grid-cols-1 gap-3.5 min-[360px]:grid-cols-2 xl:grid-cols-4 xl:gap-4">
        <StatCard
          label="Required quantity"
          value={totals.required.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
          hint={hasMixedUnits ? 'Combined across mixed units' : `Total ${commonUnit} across all orders`}
          icon={Shirt}
          accent="clay"
          index={1}
        />
        <StatCard
          label="Dispatched"
          value={totals.done.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
          hint={`${db.dispatches.length} dispatch record(s)`}
          icon={Truck}
          accent="sage"
          index={2}
        />
        <StatCard
          label="Pending quantity"
          value={totals.pending.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
          hint={hasMixedUnits ? 'Remaining across mixed units' : `Remaining ${commonUnit} to dispatch`}
          icon={PackageCheck}
          accent="gold"
          index={3}
        />
        <StatCard label="Completed orders" value={`${totals.completed} / ${enriched.length}`} hint={currentUser ? `Signed in as ${currentUser.name}` : ''} icon={PackageCheck} accent="blue" index={4} />
      </section>

      {tab === 'recycle' ? (
        <RecycleBinPanel
          binScope="order_management"
          title="Order Management Recycle Bin"
          onCountChange={setBinCount}
          onRestored={() => refreshOrders()}
        />
      ) : tab === 'orders' ? (
        enriched.length ? (
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
              <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Filter orders by status">
                {ORDER_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === st}
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-lg px-3 py-1.5 text-[11.5px] font-semibold transition ${
                      statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <div className="flex h-9 w-full items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 focus-within:border-orange-500 focus-within:bg-white focus-within:ring-4 focus-within:ring-orange-500/15 sm:w-[270px]">
                <Search size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search orders"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Search order, model, or customer…"
                  className="w-full border-0 bg-transparent p-0 text-[12.5px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-0"
                />
                {orderSearch && (
                  <button type="button" aria-label="Clear order search" onClick={() => setOrderSearch('')} className="text-slate-400 hover:text-slate-700">
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5 text-[11.5px] text-slate-600 sm:px-6">
              <span>
                <strong className="font-semibold text-slate-800">Required</strong> = ordered qty ·{' '}
                <strong className="font-semibold text-emerald-700">Dispatched</strong> = sent so far ·{' '}
                <strong className="font-semibold text-amber-700">Pending</strong> = remaining
              </span>
              {writable && (
                <span>
                  Click <strong className="font-semibold text-slate-800">Edit</strong> to update details/delivery date, or{' '}
                  <strong className="font-semibold text-orange-700">Dispatch</strong> to record sent qty.
                </span>
              )}
            </div>

            {filteredOrders.length ? (
              <>
                <div className="divide-y divide-slate-200 md:hidden">
                  {filteredOrders.map((o) => {
                    const pct = o.requiredQty ? Math.round((o.done / o.requiredQty) * 100) : 0
                    return (
                      <article key={o.id} className="p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3">
                            {o.model ? (
                              <img src={o.model.photos[0]} alt="" className="h-12 w-14 shrink-0 rounded-lg bg-slate-50 object-contain p-0.5 ring-1 ring-slate-200" />
                            ) : (
                              <span className="flex h-12 w-14 shrink-0 items-center justify-center rounded-lg bg-slate-100 font-mono text-[9px] text-slate-500">
                                no photo
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="font-mono text-[11px] font-bold text-orange-600">{o.id} · {o.modelNo}</div>
                              <div className="truncate text-[13px] font-semibold text-slate-900">{o.customer || o.item || '—'}</div>
                              <div className="truncate text-[11px] text-slate-500">
                                {fmtDate(o.orderDate)}
                                {o.deliveryDate ? ` · Due ${fmtDate(o.deliveryDate)}` : ' · Delivery TBD'}
                                {o.location ? ` · ${o.location}` : ''}
                              </div>
                            </div>
                          </div>
                          <Badge tone={statusTone(o.status)} dot>{o.status}</Badge>
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2 text-[11.5px]">
                          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono tabular-nums">
                            <span>Req: <strong>{fmtQty(o.requiredQty, o.unit)}</strong></span>
                            <span className="text-emerald-700">Sent: <strong>{fmtQty(o.done, o.unit)}</strong></span>
                            <span className="text-amber-700">Pend: <strong>{fmtQty(o.pending, o.unit)}</strong></span>
                          </div>
                          <span className="font-mono text-[11px] font-bold text-slate-600 tabular-nums">{pct}%</span>
                        </div>
                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${o.status === 'Completed' ? 'bg-emerald-500' : 'bg-orange-500'}`}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>

                        <div className="mt-3 flex flex-wrap justify-end gap-1.5">
                          <RemarksButton count={remarkCounts[String(o.id)] || 0} onClick={() => setRemarkTarget(o)} />
                          {o.model && (
                            <button type="button" className={btnSmall} onClick={() => go('model-detail', { modelNo: o.modelNo })}>
                              Model
                            </button>
                          )}
                          {writable && (
                            <button type="button" className={btnSmall} onClick={() => openEditOrder(o)}>
                              <Pencil size={12} /> Edit
                            </button>
                          )}
                          {writable && o.pending > 0 && (
                            <button
                              type="button"
                              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-2.5 text-[11.5px] font-semibold text-orange-700 transition hover:bg-orange-100"
                              onClick={() => openDispatch(o.id)}
                            >
                              <Truck size={12} /> Dispatch
                            </button>
                          )}
                          {writable && (
                            <button
                              type="button"
                              aria-label={`Delete ${o.id}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                              onClick={() => setConfirmDeleteId(o.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>
                <div className="table-wrapper hidden md:block" tabIndex={0} role="region" aria-label="Production orders table">
                <table className="tbl min-w-[1040px]">
                  <thead>
                    <tr>
                      {orderedOrderCols.map((col) => (
                        <ResizableTh
                          key={col.key}
                          colKey={col.key}
                          width={orderCols.widthOf(col.key, col.key === 'image' ? 105 : col.key === 'progress' ? 140 : 135)}
                          onResize={writable ? orderCols.saveWidth : undefined}
                          draggable={writable}
                          onDragStart={() => setHeaderDragKey(col.key)}
                          onDragOver={(e) => { if (writable) e.preventDefault() }}
                          onDrop={() => {
                            if (headerDragKey && headerDragKey !== col.key) handleReorderOrderCol(headerDragKey, col.key)
                            setHeaderDragKey('')
                          }}
                        >
                          <div className="flex items-center gap-1">
                            {writable && <GripVertical size={11} className="shrink-0 text-slate-300" />}
                            {col.key !== 'image' && col.key !== 'progress' ? (
                              <button
                                type="button"
                                onClick={() => toggleOrderSort(col.builtin ? col.key : `ext:${col.key}`)}
                                className="inline-flex items-center gap-1 truncate hover:text-orange-700"
                              >
                                <span className="truncate">{col.label}</span>
                                <ArrowUpDown size={11} className={sortBy === (col.builtin ? col.key : `ext:${col.key}`) ? 'shrink-0 text-orange-600' : 'shrink-0 text-slate-400'} />
                              </button>
                            ) : (
                              <span className="truncate">{col.label}</span>
                            )}
                          </div>
                        </ResizableTh>
                      ))}
                      <th scope="col" className="sticky right-0 z-10 bg-slate-50 !text-right shadow-[-8px_0_12px_-10px_rgba(15,23,42,0.12)]">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOrders.map((o) => {
                      const pct = o.requiredQty ? Math.round((o.done / o.requiredQty) * 100) : 0
                      const posImg = getOrderPositionedImage(o)
                      const justifyCls = posImg.alignH === 'left' ? 'justify-start' : posImg.alignH === 'right' ? 'justify-end' : 'justify-center'
                      const itemsCls = posImg.alignV === 'top' ? 'items-start' : posImg.alignV === 'bottom' ? 'items-end' : 'items-center'
                      return (
                        <tr key={o.id} className="group">
                          {orderedOrderCols.map((col) => {
                            if (col.key === 'order_code') {
                              return (
                                <td key={col.key}>
                                  <span className="font-mono text-[11.5px] font-bold text-orange-600">{o.id}</span>
                                  {o.notes && <span className="mt-0.5 block max-w-[160px] truncate text-[11px] text-slate-500">{o.notes}</span>}
                                </td>
                              )
                            }
                            if (col.key === 'image') {
                              return (
                                <td key={col.key}>
                                  <div className={`flex min-h-[52px] ${justifyCls} ${itemsCls}`}>
                                    {posImg.url ? (
                                      <button
                                        type="button"
                                        title={writable ? 'Click to position, resize, align, or reorder order images' : 'Preview image'}
                                        onClick={() => writable && setImageEditorOrder(o)}
                                        className="relative overflow-hidden rounded-lg bg-slate-50 ring-1 ring-slate-200 transition hover:ring-orange-400"
                                        style={{
                                          width: `${Math.min(180, posImg.widthPx)}px`,
                                          height: `${Math.min(140, posImg.heightPx)}px`,
                                          transform: `translate(${posImg.offsetX}px, ${posImg.offsetY}px)`,
                                        }}
                                      >
                                        <img src={posImg.url} alt="" className="h-full w-full object-contain" />
                                        {posImg.all.length > 1 && (
                                          <span className="absolute bottom-0.5 right-0.5 rounded bg-slate-900/75 px-1 font-mono text-[9px] font-bold text-white">
                                            +{posImg.all.length - 1}
                                          </span>
                                        )}
                                      </button>
                                    ) : writable ? (
                                      <button
                                        type="button"
                                        onClick={() => setImageEditorOrder(o)}
                                        className="inline-flex h-10 items-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2 text-[10px] font-semibold text-slate-500 hover:border-orange-400 hover:text-orange-600"
                                      >
                                        <ImageIcon size={12} /> Position
                                      </button>
                                    ) : (
                                      <span className="text-[10px] text-slate-400">—</span>
                                    )}
                                  </div>
                                </td>
                              )
                            }
                            if (col.key === 'model_no') {
                              return (
                                <td key={col.key}>
                                  <span className="block font-mono text-[11.5px] font-bold text-slate-900">{o.modelNo}</span>
                                  <span className="block max-w-[180px] truncate text-[11.5px] text-slate-600">{o.item}</span>
                                </td>
                              )
                            }
                            if (col.key === 'customer') {
                              return (
                                <td key={col.key}>
                                  <div className="whitespace-nowrap text-[12.5px] font-semibold text-slate-900">{o.customer || '—'}</div>
                                  {o.location && <div className="text-[11px] text-slate-500">{o.location}</div>}
                                </td>
                              )
                            }
                            if (col.key === 'order_date') {
                              return (
                                <td key={col.key} className="whitespace-nowrap text-[12px] text-slate-600">
                                  <div>{fmtDate(o.orderDate)}</div>
                                  <div className={`text-[10.5px] ${o.deliveryDate ? 'text-slate-500' : 'text-amber-700'}`}>
                                    {o.deliveryDate ? `Due ${fmtDate(o.deliveryDate)}` : 'Delivery TBD'}
                                  </div>
                                </td>
                              )
                            }
                            if (col.key === 'required_qty') {
                              return <td key={col.key} className="whitespace-nowrap font-mono text-[12px] font-medium tabular-nums">{fmtQty(o.requiredQty, o.unit)}</td>
                            }
                            if (col.key === 'dispatched_qty') {
                              return <td key={col.key} className="whitespace-nowrap font-mono text-[12px] font-bold text-emerald-600 tabular-nums">{fmtQty(o.done, o.unit)}</td>
                            }
                            if (col.key === 'pending_qty') {
                              return <td key={col.key} className="whitespace-nowrap font-mono text-[12px] font-bold text-amber-700 tabular-nums">{fmtQty(o.pending, o.unit)}</td>
                            }
                            if (col.key === 'progress') {
                              return (
                                <td key={col.key}>
                                  <div className="flex items-center gap-2">
                                    <div className="h-2 w-[90px] overflow-hidden rounded-full bg-slate-200">
                                      <div
                                        className={`h-full rounded-full transition-all duration-300 ${o.status === 'Completed' ? 'bg-emerald-500' : 'bg-orange-500'}`}
                                        style={{ width: `${Math.min(100, pct)}%` }}
                                      />
                                    </div>
                                    <span className="font-mono text-[11px] font-bold text-slate-600 tabular-nums">{pct}%</span>
                                  </div>
                                </td>
                              )
                            }
                            if (col.key === 'status') {
                              return (
                                <td key={col.key}>
                                  <Badge tone={statusTone(o.status)} dot>
                                    {o.status}
                                  </Badge>
                                </td>
                              )
                            }
                            // Custom column
                            return (
                              <td key={col.key}>
                                <DynamicCellInput
                                  column={col}
                                  value={o.extra_cols?.[col.key] ?? ''}
                                  disabled={!writable}
                                  onSave={async (v) => {
                                    await orderCols.updateCell(o.apiId || o.id, col.key, v)
                                    await refreshOrders()
                                  }}
                                  onUploadImage={orderCols.uploadImage}
                                />
                              </td>
                            )
                          })}
                          <td className="sticky right-0 bg-white shadow-[-8px_0_12px_-10px_rgba(15,23,42,0.12)] group-hover:bg-slate-50">
                            <div className="flex justify-end gap-1.5">
                              {writable && (
                                <button type="button" className={btnSmall} title="Position, align, resize & reorder order images" onClick={() => setImageEditorOrder(o)}>
                                  <ImageIcon size={12} />
                                </button>
                              )}
                              <RemarksButton count={remarkCounts[String(o.id)] || 0} onClick={() => setRemarkTarget({ entityType: 'order', entityId: o.id, label: `${o.id} · ${o.modelNo}` })} />
                              {writable && (
                                <button
                                  type="button"
                                  className={btnSmall}
                                  title="Edit order details, unit, quantity, or delivery date"
                                  onClick={() => openEditOrder(o)}
                                >
                                  <Pencil size={12} /> Edit
                                </button>
                              )}
                              {writable && o.pending > 0 && (
                                <button
                                  type="button"
                                  title="Record sent / remaining quantity"
                                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-2.5 text-[11.5px] font-semibold text-orange-700 transition hover:bg-orange-100"
                                  onClick={() => openDispatch(o.id)}
                                >
                                  <Truck size={12} /> Dispatch
                                </button>
                              )}
                              {o.model && (
                                <button type="button" className={btnSmall} onClick={() => go('model-detail', { modelNo: o.modelNo })}>
                                  Model
                                </button>
                              )}
                              {writable && (
                                <button
                                  type="button"
                                  aria-label={`Delete ${o.id}`}
                                  title={`Delete ${o.id}`}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                                  onClick={() => setConfirmDeleteId(o.id)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              </>
            ) : (
              <div className="px-6 py-12 text-center">
                <p className="text-[13.5px] font-semibold text-slate-900">No matching orders</p>
                <p className="mt-1 text-[12px] text-slate-500">Try clearing your search or status filter.</p>
                <button
                  type="button"
                  className={`${btnSmall} mt-3`}
                  onClick={() => {
                    setOrderSearch('')
                    setStatusFilter('All')
                  }}
                >
                  <RotateCcw size={12} /> Reset filters
                </button>
              </div>
            )}
          </section>
        ) : (
          <EmptyState
            icon={Shirt}
            title="No production orders yet"
            sub="Create your first order, or import a workbook with the “also create production orders” option in Excel Manager."
            action={
              writable && (
                <button type="button" className={btnPrimary} onClick={openCreateOrder}>
                  <Plus size={14} /> New order
                </button>
              )
            }
          />
        )
      ) : (
        <section className="panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-4 pt-5 sm:px-6">
            <div>
              <h2 className="font-display text-[19px] text-slate-900">Order Dispatch Register</h2>
              <p className="mt-0.5 text-[12px] text-slate-500">Independent custom columns for dispatch tracking. Every dispatch updates its order’s sent quantity immediately.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  className="inp !h-9 !w-48 !pl-8 !text-[12px]"
                  value={dispSearch}
                  onChange={(e) => setDispSearch(e.target.value)}
                  placeholder="Search dispatches…"
                />
              </div>
              <select
                className="inp w-full sm:!w-[210px]"
                value={filterOrder}
                onChange={(e) => setFilterOrder(e.target.value)}
                aria-label="Filter dispatches by order"
              >
                <option value="All">All orders</option>
                {db.orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.id} · {o.modelNo}
                  </option>
                ))}
              </select>
              {dispatchWritable && (
                <AddColumnButton count={dispatchCols.columns.length} onClick={() => setDispatchColModalOpen(true)} />
              )}
            </div>
          </div>
          {dispatchRows.length ? (
            <>
              <div className="divide-y divide-slate-200 border-t border-slate-200 md:hidden">
                {dispatchRows.map((d) => (
                  <article key={d.id} className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] font-bold text-orange-600">{d.orderId}</span>
                      <Badge tone="sage" dot>{fmtQty(d.qty, orderUnit(d.order))}</Badge>
                    </div>
                    <div className="mt-1 text-[13px] font-semibold text-slate-900">
                      <span className="font-mono">{d.order?.modelNo || '—'}</span>
                      {d.order?.item ? <span className="font-normal text-slate-600"> · {d.order.item}</span> : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-500">
                      <span>{fmtDate(d.date)} · {d.by || '—'}</span>
                      {d.note && <span className="truncate">{d.note}</span>}
                    </div>
                  </article>
                ))}
              </div>
              <div className="table-wrapper hidden border-t border-slate-200 md:block" tabIndex={0} role="region" aria-label="Material dispatches table">
              <table className="tbl min-w-[920px]">
                <thead>
                  <tr>
                    <th scope="col">
                      <button type="button" onClick={() => toggleDispSort('date')} className="inline-flex items-center gap-1 hover:text-orange-700">
                        Dispatch date <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th scope="col">Order</th>
                    <th scope="col">Model</th>
                    <th scope="col">
                      <button type="button" onClick={() => toggleDispSort('qty')} className="inline-flex items-center gap-1 hover:text-orange-700">
                        Qty dispatched <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th scope="col">Recorded by</th>
                    <th scope="col">Note / Remarks</th>
                    {dispatchCols.columns.map((c) => (
                      <ResizableTh
                        key={c.key}
                        colKey={c.key}
                        width={dispatchCols.widthOf(c.key, 145)}
                        onResize={dispatchWritable ? dispatchCols.saveWidth : undefined}
                      >
                        <button type="button" onClick={() => toggleDispSort(`ext:${c.key}`)} className="inline-flex items-center gap-1 hover:text-orange-700">
                          <span>{c.label}</span>
                          <ArrowUpDown size={11} className={dispSortBy === `ext:${c.key}` ? 'text-orange-600' : 'text-slate-400'} />
                        </button>
                      </ResizableTh>
                    ))}
                    <th scope="col" className="!text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {dispatchRows.map((d) => (
                    <tr key={d.id}>
                      <td className="whitespace-nowrap text-slate-600">{fmtDate(d.date)}</td>
                      <td className="font-mono text-[11.5px] font-bold text-orange-600">{d.orderId}</td>
                      <td>
                        <span className="font-mono text-[11.5px] font-bold text-slate-900">{d.order?.modelNo || '—'}</span>
                        <span className="block max-w-[200px] truncate text-[11.5px] text-slate-500">{d.order?.item || ''}</span>
                      </td>
                      <td>
                        <Badge tone="sage" dot>
                          {fmtQty(d.qty, orderUnit(d.order))}
                        </Badge>
                      </td>
                      <td className="font-medium text-slate-800">{d.by || '—'}</td>
                      <td className="max-w-[240px] truncate text-slate-600">{d.note || '—'}</td>
                      {dispatchCols.columns.map((c) => (
                        <td key={c.key}>
                          <DynamicCellInput
                            column={c}
                            value={d.extra_cols?.[c.key] ?? ''}
                            disabled={!dispatchWritable}
                            onSave={async (v) => {
                              await dispatchCols.updateCell(d.apiId || d.id, c.key, v)
                              await refreshOrders()
                            }}
                            onUploadImage={dispatchCols.uploadImage}
                          />
                        </td>
                      ))}
                      <td className="!text-right">
                        <span className="inline-flex items-center gap-1">
                          {d.apiId && (
                            <RemarksButton
                              count={dispRemarkCounts[String(d.apiId)] || 0}
                              onClick={() => setRemarkTarget({ entityType: 'dispatch', entityId: d.apiId, label: `${d.id} · ${d.orderId}` })}
                            />
                          )}
                          {dispatchWritable && d.apiId && (
                            <>
                              <button type="button" className={btnSmall} onClick={() => setEditingDispatch({ id: d.apiId, code: d.id, qty: String(d.qty), date: d.date || todayISO(), note: d.note || '', extra_cols: { ...(d.extra_cols || {}) } })}>
                                <Pencil size={11} />
                              </button>
                              <button type="button" className={`${btnSmall} hover:!border-rose-300 hover:!bg-rose-50 hover:!text-rose-700`} onClick={() => setConfirmDeleteDispatch(d)}>
                                <Trash2 size={11} />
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
            </>
          ) : (
            <EmptyState
              icon={Truck}
              title="No dispatches recorded"
              sub="Record a dispatch against an order to start tracking dispatched vs pending quantities."
            />
          )}
        </section>
      )}

      {showOrder && (
        <Modal
          title={editingOrderId ? `Edit order ${editingOrderId}` : 'Create production order'}
          sub={
            editingOrderId
              ? 'Update quantity, unit, customer, notes, or add the delivery date once confirmed with the factory.'
              : 'Select a model by number or AI Image Search to auto-populate details. Delivery date can be added later.'
          }
          onClose={closeOrderModal}
        >
          <form noValidate onSubmit={submitOrder} className="grid gap-4 sm:grid-cols-2">
            <Field label="Model selection (Auto-fill & AI Photo Search) *" className="sm:col-span-2">
              <ModelSelector
                value={oForm.modelNo}
                onChange={(val) => {
                  setOForm((p) => ({ ...p, modelNo: val }))
                  if (oError) setOError('')
                }}
                onSelectModel={(m) => {
                  if (!m) return
                  setOError('')
                  setOForm((p) => {
                    const keepCustomItem = p.item.trim() && p.item.trim() !== autoFilledItemRef.current
                    const nextItem = keepCustomItem ? p.item : (m.name || p.item)
                    if (!keepCustomItem) autoFilledItemRef.current = m.name || ''
                    return { ...p, modelNo: m.modelNo, item: nextItem }
                  })
                }}
                onSelectContext={(ctx) => {
                  const m = ctx?.model
                  setOModelPreview(ctx || null)
                  if (m) {
                    setOForm((p) => {
                      const keepCustomItem = p.item.trim() && p.item.trim() !== autoFilledItemRef.current
                      const nextItem = keepCustomItem ? p.item : (m.name || p.item)
                      if (!keepCustomItem) autoFilledItemRef.current = m.name || ''
                      return {
                        ...p,
                        modelNo: m.modelNo,
                        item: nextItem,
                        customer: p.customer || ctx.orders?.[0]?.customer || '',
                      }
                    })
                  }
                }}
                placeholder="Type model no, name, or click AI Photo…"
              />
            </Field>
            {oModelPreview?.model && (
              <div className="sm:col-span-2 flex items-center gap-3 rounded-xl border border-orange-200 bg-orange-50/50 p-2.5 text-[12px]">
                <img
                  src={oModelPreview.model.thumbPhotos?.[0] || oModelPreview.model.photos?.[0]}
                  alt=""
                  className="h-12 w-12 rounded-lg bg-white object-contain p-0.5 ring-1 ring-slate-200"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900">
                    {oModelPreview.model.modelNo} · {oModelPreview.model.name}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Cost: {fmtINR(oModelPreview.latest_costing?.cost_per_piece ?? oModelPreview.model.cost)} · BOM items:{' '}
                    {oModelPreview.material_requirements?.length || 0}
                  </div>
                </div>
              </div>
            )}
            <Field label="Item / Design Name" className="sm:col-span-2">
              <input
                className={inputCls}
                value={oForm.item}
                onChange={(e) => {
                  setOForm((p) => ({ ...p, item: e.target.value }))
                }}
                placeholder="Auto-filled from model if left blank"
              />
            </Field>
            <Field
              label="Required quantity *"
              hint={editingOrder && editingOrder.done > 0 ? `Already dispatched: ${fmtQty(editingOrder.done, editingOrder.unit)}` : undefined}
            >
              <input
                type="text"
                inputMode="decimal"
                className={inputCls}
                placeholder="e.g. 100 or 12.5"
                value={oForm.requiredQty}
                onChange={(e) => {
                  setOForm((p) => ({ ...p, requiredQty: e.target.value }))
                  if (oError) setOError('')
                }}
              />
            </Field>
            <Field label="Unit *">
              <select
                className={inputCls}
                value={oForm.unit}
                onChange={(e) => setOForm((p) => ({ ...p, unit: e.target.value }))}
              >
                {ORDER_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {UNIT_LABELS[u] || u}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Customer / party">
              <input className={inputCls} value={oForm.customer} onChange={(e) => setOForm((p) => ({ ...p, customer: e.target.value }))} />
            </Field>
            <Field label="Location">
              <input className={inputCls} value={oForm.location} onChange={(e) => setOForm((p) => ({ ...p, location: e.target.value }))} />
            </Field>
            <Field label="Order date">
              <input type="date" className={inputCls} value={oForm.orderDate} onChange={(e) => setOForm((p) => ({ ...p, orderDate: e.target.value }))} />
            </Field>
            <Field label="Material dispatch date (optional)">
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  className={inputCls}
                  value={oForm.dispatchDate}
                  onChange={(e) => setOForm((p) => ({ ...p, dispatchDate: e.target.value }))}
                />
                {oForm.dispatchDate && (
                  <button
                    type="button"
                    aria-label="Clear material dispatch date"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-400 hover:bg-slate-50 hover:text-slate-700"
                    onClick={() => setOForm((p) => ({ ...p, dispatchDate: '' }))}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </Field>
            <Field label="Est. / Conf. delivery date (optional)" hint="Can be added later via Edit after consulting the factory.">
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  className={inputCls}
                  value={oForm.deliveryDate}
                  onChange={(e) => setOForm((p) => ({ ...p, deliveryDate: e.target.value }))}
                />
                {oForm.deliveryDate && (
                  <button
                    type="button"
                    aria-label="Clear delivery date"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-400 hover:bg-slate-50 hover:text-slate-700"
                    onClick={() => setOForm((p) => ({ ...p, deliveryDate: '' }))}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </Field>
            <Field label="Remarks / Notes" hint="Saved to historical remarks trail without overwriting previous notes.">
              <input className={inputCls} value={oForm.notes} onChange={(e) => setOForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Enter order remarks…" />
            </Field>
            <DynamicFormFields
              columns={orderCols.columns}
              values={oForm.extra_cols || {}}
              onChange={(k, v) => setOForm((p) => ({ ...p, extra_cols: { ...(p.extra_cols || {}), [k]: v } }))}
              onUploadImage={orderCols.uploadImage}
            />
            {oError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] font-medium text-rose-700 sm:col-span-2">
                {oError}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2 sm:col-span-2">
              <button type="button" disabled={submittingOrder} className={btnGhost} onClick={closeOrderModal}>
                Cancel
              </button>
              <button type="submit" disabled={submittingOrder} className={btnPrimary}>
                {submittingOrder && <Loader2 size={14} className="animate-spin" />}
                {submittingOrder
                  ? editingOrderId
                    ? 'Saving…'
                    : 'Creating…'
                  : editingOrderId
                    ? 'Save changes'
                    : 'Create order'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {dispatchFor !== null && (
        <Modal
          title="Record material dispatch"
          sub={
            activeDispatchOrder
              ? `${activeDispatchOrder.id} · ${activeDispatchOrder.modelNo} · ${fmtQty(activeDispatchOrder.pending, activeDispatchOrder.unit)} pending`
              : 'Choose the order being dispatched against.'
          }
          onClose={() => { if (!submittingDispatch) setDispatchFor(null) }}
        >
          <form noValidate onSubmit={submitDispatch} className="grid gap-4 sm:grid-cols-2">
            <Field label="Order *" className="sm:col-span-2">
              <select
                autoFocus
                className={inputCls}
                value={dForm.orderId}
                onChange={(e) => {
                  setDForm({ ...dForm, orderId: e.target.value })
                  if (dError) setDError('')
                }}
              >
                <option value="">Select order…</option>
                {enriched
                  .filter((o) => o.pending > 0)
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.id} · {o.modelNo} ({o.customer || o.item}) — {fmtQty(o.pending, o.unit)} pending
                    </option>
                  ))}
              </select>
            </Field>

            {activeDispatchOrder && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12px] sm:col-span-2">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Order progress</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {fmtQty(activeDispatchOrder.done, activeDispatchOrder.unit)} / {fmtQty(activeDispatchOrder.requiredQty, activeDispatchOrder.unit)} dispatched
                  </span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{
                      width: `${Math.min(100, Math.round((activeDispatchOrder.done / Math.max(1, activeDispatchOrder.requiredQty)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <Field
              label={`Quantity dispatched (${activeDispatchOrder?.unit || 'units'})${activeDispatchOrder ? ` — max ${activeDispatchOrder.pending}` : ''}`}
            >
              <input
                type="text"
                inputMode="decimal"
                className={inputCls}
                placeholder="e.g. 25"
                value={dForm.qty}
                onChange={(e) => {
                  setDForm({ ...dForm, qty: e.target.value })
                  if (dError) setDError('')
                }}
              />
            </Field>
            <Field label="Dispatch date">
              <input type="date" className={inputCls} value={dForm.date} onChange={(e) => setDForm({ ...dForm, date: e.target.value })} />
            </Field>
            <Field label="Remarks / Note (courier, vehicle, carton…)" className="sm:col-span-2">
              <input className={inputCls} value={dForm.note} onChange={(e) => setDForm({ ...dForm, note: e.target.value })} />
            </Field>
            <DynamicFormFields
              columns={dispatchCols.columns}
              values={dForm.extra_cols || {}}
              onChange={(k, v) => setDForm((p) => ({ ...p, extra_cols: { ...(p.extra_cols || {}), [k]: v } }))}
              onUploadImage={dispatchCols.uploadImage}
            />
            {dError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] font-medium text-rose-700 sm:col-span-2">
                {dError}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2 sm:col-span-2">
              <button type="button" disabled={submittingDispatch} className={btnGhost} onClick={() => setDispatchFor(null)}>
                Cancel
              </button>
              <button type="submit" disabled={submittingDispatch} className={btnPrimary}>
                {submittingDispatch ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />}
                {submittingDispatch ? 'Recording…' : 'Record dispatch'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <RemarksModal
        open={Boolean(remarkTarget)}
        onClose={() => {
          const prev = remarkTarget
          setRemarkTarget(null)
          if (prev?.entityType === 'order' && prev.entityId) {
            apiFetchRemarksBatch('order', [prev.entityId]).then((b) => setRemarkCounts((p) => ({ ...p, ...(b.counts || {}) }))).catch(() => {})
          }
          if (prev?.entityType === 'dispatch' && prev.entityId) {
            apiFetchRemarksBatch('dispatch', [prev.entityId]).then((b) => setDispRemarkCounts((p) => ({ ...p, ...(b.counts || {}) }))).catch(() => {})
          }
        }}
        entityType={remarkTarget?.entityType || 'order'}
        entityId={remarkTarget?.entityId}
        entityLabel={remarkTarget?.label || ''}
        defaultType={remarkTarget?.entityType === 'dispatch' ? 'dispatch' : 'update'}
        allowedTypes={['general', 'update', 'follow_up', 'dispatch']}
        title={remarkTarget ? `Remarks · ${remarkTarget.label || remarkTarget.entityId}` : ''}
      />

      <DynamicColumnManagerModal
        open={orderColModalOpen}
        title="Custom Columns · Order Management"
        sub="Independent unlimited columns for Order Management (separate from Order Dispatch & Order Tracing). Drag chips below to reposition the Model Image column too."
        columns={orderCols.columns}
        allTableColumns={orderedOrderCols.map((c) => ({ key: c.key, label: c.label }))}
        onSave={orderCols.saveColumns}
        onSaveOrder={orderCols.saveOrder}
        onClose={() => setOrderColModalOpen(false)}
      />

      <DynamicColumnManagerModal
        open={dispatchColModalOpen}
        title="Custom Columns · Order Dispatch"
        sub="Independent unlimited columns for Order Dispatch (separate from Order Management & Order Tracing)."
        columns={dispatchCols.columns}
        onSave={dispatchCols.saveColumns}
        onClose={() => setDispatchColModalOpen(false)}
      />

      {imageEditorOrder && (
        <OrderImageEditorModal
          order={imageEditorOrder}
          onSaved={() => refreshOrders()}
          onMovedToBin={() => setBinCount((c) => c + 1)}
          onClose={() => setImageEditorOrder(null)}
        />
      )}

      {editingDispatch && (
        <Modal title={`Edit Dispatch · ${editingDispatch.code}`} onClose={() => setEditingDispatch(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              await apiUpdateDispatch(editingDispatch.id, {
                qty: Number(editingDispatch.qty),
                dispatch_date: editingDispatch.date,
                note: editingDispatch.note,
                extra_cols: editingDispatch.extra_cols,
              })
              await refreshOrders()
              setEditingDispatch(null)
              showToast('Dispatch record updated')
            }}
            className="grid gap-3.5 sm:grid-cols-2"
          >
            <Field label="Quantity *">
              <input required type="number" step="any" min="0.01" className={`${inputCls} font-mono`} value={editingDispatch.qty} onChange={(e) => setEditingDispatch({ ...editingDispatch, qty: e.target.value })} />
            </Field>
            <Field label="Dispatch Date *">
              <input required type="date" className={inputCls} value={editingDispatch.date} onChange={(e) => setEditingDispatch({ ...editingDispatch, date: e.target.value })} />
            </Field>
            <Field label="Note / Remarks" className="sm:col-span-2">
              <input className={inputCls} value={editingDispatch.note} onChange={(e) => setEditingDispatch({ ...editingDispatch, note: e.target.value })} />
            </Field>
            <DynamicFormFields
              columns={dispatchCols.columns}
              values={editingDispatch.extra_cols || {}}
              onChange={(k, v) => setEditingDispatch((p) => ({ ...p, extra_cols: { ...(p.extra_cols || {}), [k]: v } }))}
              onUploadImage={dispatchCols.uploadImage}
            />
            <div className="sm:col-span-2 flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" className={btnGhost} onClick={() => setEditingDispatch(null)}>Cancel</button>
              <button type="submit" className={btnPrimary}>Save Dispatch</button>
            </div>
          </form>
        </Modal>
      )}

      {confirmDeleteDispatch && (
        <ConfirmDialog
          title={`Move dispatch ${confirmDeleteDispatch.id} to Recycle Bin?`}
          message={`Move this dispatch record for ${confirmDeleteDispatch.orderId} to the Order Management Recycle Bin? You can restore it within 30 days.`}
          confirmLabel="Move to Recycle Bin"
          onConfirm={async () => {
            await apiDeleteDispatch(confirmDeleteDispatch.apiId)
            setConfirmDeleteDispatch(null)
            setBinCount((c) => c + 1)
            await refreshOrders()
            showToast('Dispatch moved to Order Management Recycle Bin')
          }}
          onClose={() => setConfirmDeleteDispatch(null)}
        />
      )}

      {confirmDeleteId && (
        <ConfirmDialog
          title={`Move order ${confirmDeleteId} to Recycle Bin?`}
          message={`Move order ${confirmDeleteId} and its dispatch records to the Order Management Recycle Bin? You can restore them within 30 days.`}
          confirmLabel="Move to Recycle Bin"
          onConfirm={async () => {
            await deleteOrder(confirmDeleteId)
            setBinCount((c) => c + 1)
          }}
          onClose={() => setConfirmDeleteId('')}
        />
      )}
    </>
  )
}
