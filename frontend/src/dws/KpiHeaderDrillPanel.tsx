import { useCallback, useEffect, useState } from 'react'
import {
  fetchKpiHeaderList,
  kpiHeaderExportUrl,
  type KpiHeaderDrillRow,
  type KpiHeaderSlice,
} from '../config/localApi'
import { zhCN as t } from '../copy/zh-CN'
import { formatDwsAmount } from './useDwsFilters'

type Mode = 'red' | 'quality'

type Filters = {
  statYear: string
  entityId?: string
  statMonth?: string
  dateFrom?: string
  dateTo?: string
}

type Props = {
  open: boolean
  onClose: () => void
  mode: Mode
  cardCount: number
  filters: Filters
}

function fill(tpl: string, vars: Record<string, string | number>) {
  let out = tpl
  for (const [key, value] of Object.entries(vars)) {
    out = out.replace(`{${key}}`, String(value))
  }
  return out
}

function invoiceNo(row: KpiHeaderDrillRow) {
  return row.sdfphm || row.fphm || row.fpdm || '—'
}

export function KpiHeaderDrillPanel({ open, onClose, mode, cardCount, filters }: Props) {
  const ui = t.kpiHeaderDrillUi
  const pagUi = t.dimDataTableUi
  const [tab, setTab] = useState<'unbalanced' | 'orphan_red'>('unbalanced')
  const [rows, setRows] = useState<KpiHeaderDrillRow[]>([])
  const [roleHit, setRoleHit] = useState(0)
  const [distinctCnt, setDistinctCnt] = useState(0)
  const [unbalancedHit, setUnbalancedHit] = useState<number | null>(null)
  const [orphanHit, setOrphanHit] = useState<number | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const pageSize = 50
  const slice: KpiHeaderSlice = mode === 'red' ? 'red' : tab

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!open || !filters.statYear.trim()) return
      setLoading(true)
      setFetched(false)
      setErr(null)
      try {
        const res = await fetchKpiHeaderList(
          {
            statYear: filters.statYear,
            entityId: filters.entityId,
            statMonth: filters.statMonth,
            dateFrom: filters.dateFrom,
            dateTo: filters.dateTo,
            slice,
            limit: pageSize,
            offset: (page - 1) * pageSize,
          },
          signal,
        )
        if (signal?.aborted || res.aborted) return
        if (!res.ok) {
          setErr(res.error?.message ?? ui.loadFailed)
          setRows([])
          setRoleHit(0)
          setDistinctCnt(0)
          setFetched(true)
          return
        }
        setRows(res.rows ?? [])
        setRoleHit(res.role_hit_cnt ?? res.total ?? 0)
        setDistinctCnt(res.distinct_invoice_cnt ?? 0)
        if (res.unbalanced_role_hit_cnt != null) setUnbalancedHit(res.unbalanced_role_hit_cnt)
        if (res.orphan_role_hit_cnt != null) setOrphanHit(res.orphan_role_hit_cnt)
        setFetched(true)
      } finally {
        setLoading(false)
      }
    },
    [
      filters.dateFrom,
      filters.dateTo,
      filters.entityId,
      filters.statMonth,
      filters.statYear,
      open,
      page,
      slice,
      ui.loadFailed,
    ],
  )

  useEffect(() => {
    if (open) return
    setFetched(false)
    setPage(1)
    setTab('unbalanced')
  }, [open])

  useEffect(() => {
    if (!open) return
    const ac = new AbortController()
    void load(ac.signal)
    return () => ac.abort()
  }, [load, open])

  if (!open) return null

  const totalPages = Math.max(1, Math.ceil(roleHit / pageSize))
  const exportUrl = kpiHeaderExportUrl({
    statYear: filters.statYear,
    entityId: filters.entityId,
    statMonth: filters.statMonth,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    slice,
  })
  const qualitySum =
    unbalancedHit != null && orphanHit != null ? unbalancedHit + orphanHit : null
  const comparable = mode === 'red' ? roleHit : qualitySum
  const stale = fetched && !loading && comparable != null && comparable !== cardCount
  const title = mode === 'red' ? ui.redTitle : ui.qualityTitle

  const statusText = (row: KpiHeaderDrillRow) => {
    if (slice === 'unbalanced') return row.is_balanced || '—'
    if (slice === 'orphan_red') return ui.statusOrphan
    const parts = [row.fpzt || '正常']
    if (row.is_orphan_red) parts.push(ui.statusOrphan)
    return parts.join(' · ')
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" role="presentation" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-[960px] flex-col bg-white shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-border-light px-5 py-4">
          <div>
            <h2 className="text-[16px] font-semibold text-text">{title}</h2>
            <p className="mt-0.5 text-il-meta text-text-3">
              {!fetched
                ? pagUi.tableLoading
                : fill(ui.countHint, { card: cardCount, hits: roleHit, distinct: distinctCnt })}
            </p>
            {mode === 'quality' && qualitySum != null ? (
              <p className="mt-0.5 text-il-meta text-text-3">{fill(ui.qualitySumHint, { sum: qualitySum })}</p>
            ) : null}
            <p className="mt-0.5 text-il-meta text-text-3">{ui.doubleCountHint}</p>
            {stale ? <p className="mt-0.5 text-il-meta text-amber-800">{ui.staleHint}</p> : null}
            {err ? <p className="mt-0.5 text-il-meta text-red-600">{err}</p> : null}
          </div>
          <div className="flex items-center gap-2">
            <a
              href={exportUrl}
              className="rounded-sm border border-border bg-white px-2.5 py-1 text-il-btn text-text-2 hover:border-accent hover:text-accent"
              download
            >
              {ui.exportCsv}
            </a>
            <button
              type="button"
              className="rounded-sm border border-border px-2.5 py-1 text-il-btn text-text-2 hover:border-accent"
              onClick={onClose}
            >
              {ui.closeBtn}
            </button>
          </div>
        </div>

        {mode === 'quality' ? (
          <div className="flex gap-2 px-5 pt-3">
            {(
              [
                ['unbalanced', ui.tabUnbalanced, unbalancedHit],
                ['orphan_red', ui.tabOrphan, orphanHit],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                className={[
                  'rounded border px-2 py-1 text-il-meta',
                  tab === key ? 'border-accent bg-accent/5 text-accent' : 'border-border-light text-text-3',
                ].join(' ')}
                onClick={() => {
                  setPage(1)
                  setTab(key)
                }}
              >
                {count != null ? `${label} ${count}` : label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="flex-1 overflow-auto px-5 py-3">
          <div className="overflow-x-auto rounded-sm border border-border-light">
            <table className="w-full min-w-[880px] border-collapse text-il-page-desc">
              <thead>
                <tr className="border-b border-border-light bg-[#fafbfd] text-left text-il-label text-text-3">
                  <th className="px-2 py-2 font-medium">{ui.colRole}</th>
                  <th className="px-2 py-2 font-medium">{ui.colInvoiceNo}</th>
                  <th className="px-2 py-2 font-medium">{ui.colDate}</th>
                  <th className="px-2 py-2 font-medium">{ui.colSeller}</th>
                  <th className="px-2 py-2 font-medium">{ui.colBuyer}</th>
                  <th className="px-2 py-2 font-medium">{ui.colNet}</th>
                  <th className="px-2 py-2 font-medium">{ui.colStatus}</th>
                </tr>
              </thead>
              <tbody className="text-text-2">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-il-meta text-text-3">
                      {pagUi.tableLoading}
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-il-meta text-text-3">
                      {ui.emptyRows}
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr
                      key={`${row.role_type}-${row.header_uuid}`}
                      className="border-b border-border-light last:border-b-0"
                    >
                      <td className="px-2 py-2">{row.role_type || '—'}</td>
                      <td className="px-2 py-2 font-mono text-il-meta">{invoiceNo(row)}</td>
                      <td className="px-2 py-2">{row.kprq || '—'}</td>
                      <td className="px-2 py-2">
                        <div className="max-w-[140px] truncate" title={row.xfmc}>
                          {row.xfmc || '—'}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <div className="max-w-[140px] truncate" title={row.gfmc}>
                          {row.gfmc || '—'}
                        </div>
                      </td>
                      <td className="px-2 py-2 tabular-nums">{formatDwsAmount(row.net_jshj)}</td>
                      <td className="px-2 py-2">{statusText(row)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border-light px-5 py-3 text-il-meta text-text-3">
          <span>{fill(ui.pageHint, { page, total: totalPages })}</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              className="rounded-sm border border-border px-2 py-1 disabled:opacity-50"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {pagUi.tablePagePrev}
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              className="rounded-sm border border-border px-2 py-1 disabled:opacity-50"
              onClick={() => setPage((p) => p + 1)}
            >
              {pagUi.tablePageNext}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
