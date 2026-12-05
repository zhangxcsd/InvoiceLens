import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card } from '../components/Card'
import { PrototypePageHeader } from '../components/PrototypePageHeader'
import { fetchInvoiceToAuditedEnterprise, type InvoiceToAuditedEnterpriseRow } from '../config/localApi'
import { zhCN as t } from '../copy/zh-CN'
import type { NavKey } from '../types'
import {
  DIM_TABLE_BASE,
  DIM_TABLE_PAGE_SIZE_OPTIONS,
  DIM_TABLE_TH_STICKY,
} from './dimDataTableShared'
import { DimTablePagination } from './DimTablePagination'
import { navToSubjectLibrary } from './subjectLibraryNav'

export function InvoiceToAuditedEnterprisePage(props: { onNav?: (k: NavKey) => void }) {
  const ui = t.invoiceToAuditedEnterpriseUi
  const tableUi = t.dimDataTableUi
  const [statYear, setStatYear] = useState(() => String(new Date().getFullYear()))
  const [statYears, setStatYears] = useState<string[]>([String(new Date().getFullYear())])
  const [minInvoiceCount, setMinInvoiceCount] = useState(10)
  const [rows, setRows] = useState<InvoiceToAuditedEnterpriseRow[]>([])
  const [summary, setSummary] = useState<{ total: number; in_registry: number; not_in_registry: number } | null>(
    null,
  )
  const [caliberHint, setCaliberHint] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [registryFilter, setRegistryFilter] = useState('全部')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(DIM_TABLE_PAGE_SIZE_OPTIONS[1])

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    const res = await fetchInvoiceToAuditedEnterprise({ statYear, minInvoiceCount })
    if (!res.ok) {
      setLoadError(res.error?.message ?? '加载失败')
      setRows([])
      setSummary(null)
      setLoading(false)
      return
    }
    const years = res.stat_years?.length ? res.stat_years : [String(new Date().getFullYear())]
    setStatYears(years)
    if (res.selected_stat_year && !statYear) {
      setStatYear(res.selected_stat_year)
    } else if (res.selected_stat_year && years.includes(statYear)) {
      // keep user selection
    } else if (res.selected_stat_year) {
      setStatYear(res.selected_stat_year)
    }
    if (typeof res.min_invoice_count === 'number') {
      setMinInvoiceCount(res.min_invoice_count)
    }
    setCaliberHint(res.caliber_hint ?? '')
    setRows(res.rows ?? [])
    setSummary(res.summary ?? null)
    setLoading(false)
  }, [statYear, minInvoiceCount])

  useEffect(() => {
    void load()
  }, [load])

  const filteredRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return rows.filter((row) => {
      if (registryFilter === '已在台账' && !row.inAuditedRegistry) return false
      if (registryFilter === '未在台账' && row.inAuditedRegistry) return false
      if (!kw) return true
      const hay = `${row.enterpriseName} ${row.taxpayerId} ${row.registryName}`.toLowerCase()
      return hay.includes(kw)
    })
  }, [keyword, registryFilter, rows])

  useEffect(() => {
    setPage(1)
  }, [registryFilter, keyword, rows])

  const filteredTotal = filteredRows.length
  const totalPages = Math.max(1, Math.ceil(Math.max(filteredTotal, 1) / pageSize))
  const effectivePage = Math.min(page, totalPages)
  const pagedRows = useMemo(() => {
    const start = (effectivePage - 1) * pageSize
    return filteredRows.slice(start, start + pageSize)
  }, [effectivePage, filteredRows, pageSize])

  const getRegistryClass = (inRegistry: boolean) =>
    inRegistry
      ? 'border-[#c5ebd8] bg-[#ecfbf2] text-[#157347]'
      : 'border-[#ffe0b2] bg-[#fff8ef] text-[#a16207]'

  const hasBaseData = rows.length > 0
  const emptyMessage = loading
    ? tableUi.tableLoading
    : loadError || (hasBaseData ? ui.emptyByFilter : ui.emptyByData)
  const colSpan = props.onNav ? 9 : 8

  return (
    <div className="flex h-full min-h-0 w-full flex-col px-5 py-6">
      <div className="shrink-0">
        <PrototypePageHeader
          title={ui.pageTitle}
          description={ui.pageDesc}
          note={ui.pageNote}
          noteTone="compact"
          badgeText={ui.prototypeBadge || undefined}
        />
        {loadError ? <p className="-mt-3 mb-5 text-il-meta text-red-600">{loadError}</p> : null}
        {caliberHint ? <p className="-mt-2 mb-5 text-il-meta text-text-3">{caliberHint}</p> : null}

        <div className="mb-5 grid grid-cols-1 gap-3 lg:grid-cols-4">
          {[
            { label: ui.kpiTotal, value: summary?.total ?? rows.length },
            {
              label: ui.kpiInRegistry,
              value: summary?.in_registry ?? rows.filter((r) => r.inAuditedRegistry).length,
            },
            {
              label: ui.kpiNotInRegistry,
              value: summary?.not_in_registry ?? rows.filter((r) => !r.inAuditedRegistry).length,
            },
            { label: ui.kpiMinCount, value: minInvoiceCount },
          ].map((item) => (
            <div key={item.label} className="rounded-[10px] border border-border-light bg-white px-3 py-3 shadow-sm">
              <div className="text-il-label text-text-3">{item.label}</div>
              <div className="mt-1 text-[20px] font-bold tabular-nums text-text">{item.value}</div>
            </div>
          ))}
        </div>
      </div>

      <Card
        title={ui.tableTitle}
        className="!mb-0 flex min-h-0 flex-1 flex-col overflow-hidden"
        bodyClassName="flex min-h-0 flex-1 flex-col pt-0"
      >
        <div className="mb-3 shrink-0 grid gap-3 md:grid-cols-4">
          <label className="text-il-label text-text-2">
            {ui.statYearLabel}
            <select
              className="mt-1 w-full rounded-sm border border-border bg-white px-2.5 py-1.5 text-il-page-desc text-text outline-none focus:border-accent"
              value={statYear}
              onChange={(e) => setStatYear(e.target.value)}
            >
              {statYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="text-il-label text-text-2">
            {ui.registryFilterLabel}
            <select
              className="mt-1 w-full rounded-sm border border-border bg-white px-2.5 py-1.5 text-il-page-desc text-text outline-none focus:border-accent"
              value={registryFilter}
              onChange={(e) => setRegistryFilter(e.target.value)}
            >
              <option value="全部">全部</option>
              <option value="已在台账">已在台账</option>
              <option value="未在台账">未在台账</option>
            </select>
          </label>
          <label className="text-il-label text-text-2 md:col-span-2">
            {ui.keywordLabel}
            <input
              className="mt-1 w-full rounded-sm border border-border bg-white px-2.5 py-1.5 text-il-page-desc text-text outline-none focus:border-accent"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={ui.keywordPlaceholder}
            />
          </label>
        </div>
        {ui.tableHint ? <p className="mb-3 shrink-0 text-il-meta text-text-3">{ui.tableHint}</p> : null}

        <div className="min-h-0 flex-1 overflow-auto rounded-sm border border-border-light">
          <table className={`${DIM_TABLE_BASE} min-w-[1200px]`}>
            <thead>
              <tr className="text-left text-il-label text-text-3">
                <th className={DIM_TABLE_TH_STICKY}>{ui.colName}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colCode}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colInvoiceCount}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colSellerRole}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colBuyerRole}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colRegistryStatus}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colRegistryName}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colStateCapitalStatus}</th>
                {props.onNav ? <th className={DIM_TABLE_TH_STICKY}>{ui.colActions}</th> : null}
              </tr>
            </thead>
            <tbody className="text-text-2">
              {pagedRows.length > 0 ? (
                pagedRows.map((row, idx) => (
                  <tr
                    key={row.taxpayerId || `${row.enterpriseName}-${idx}`}
                    className="border-b border-border-light last:border-b-0"
                  >
                    <td className="px-3 py-2.5 font-medium text-text">{row.enterpriseName || '—'}</td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-text">{row.taxpayerId || '—'}</td>
                    <td className="px-3 py-2.5 tabular-nums">{row.invoiceCount}</td>
                    <td className="px-3 py-2.5">{row.hasSellerRole ? ui.roleYes : ui.roleNo}</td>
                    <td className="px-3 py-2.5">{row.hasBuyerRole ? ui.roleYes : ui.roleNo}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={[
                          'inline-flex rounded-full border px-2 py-0.5 text-il-meta font-medium',
                          getRegistryClass(row.inAuditedRegistry),
                        ].join(' ')}
                      >
                        {row.inAuditedRegistry ? ui.registryYes : ui.registryNo}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">{row.registryName?.trim() ? row.registryName : '—'}</td>
                    <td className="px-3 py-2.5">{row.inAuditedRegistry ? row.stateCapitalStatus : '—'}</td>
                    {props.onNav ? (
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            className="text-il-label text-accent hover:underline"
                            onClick={() => navToSubjectLibrary(props.onNav!, row.taxpayerId || row.enterpriseName)}
                          >
                            {ui.actionSubjectLibrary}
                          </button>
                          {row.inAuditedRegistry ? (
                            <button
                              type="button"
                              className="text-il-label text-accent hover:underline"
                              onClick={() => props.onNav?.('dim_audited_registry')}
                            >
                              {ui.actionRegistry}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="text-il-label text-accent hover:underline"
                              onClick={() => props.onNav?.('dim_audited_registry')}
                            >
                              {ui.actionAddRegistry}
                            </button>
                          )}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="px-3 py-6 text-center text-text-3" colSpan={colSpan}>
                    {emptyMessage}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {filteredTotal > 0 ? (
          <DimTablePagination
            total={filteredTotal}
            page={effectivePage}
            pageSize={pageSize}
            loading={loading}
            ui={{
              tablePagedTotalHint: ui.filterTotalHint,
              tablePageSizeLabel: tableUi.tablePageSizeLabel,
              tablePagePrev: tableUi.tablePagePrev,
              tablePageNext: tableUi.tablePageNext,
              tablePageOf: tableUi.tablePageOf,
            }}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size)
              setPage(1)
            }}
          />
        ) : (
          <div className="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border-light pt-2">
            <div className="text-il-meta text-text-3">
              {ui.filterTotalHint.replace('{total}', '0')}
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
