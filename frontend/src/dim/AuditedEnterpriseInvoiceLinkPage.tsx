import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card } from '../components/Card'
import { PrototypePageHeader } from '../components/PrototypePageHeader'
import { fetchAuditedEnterpriseInvoiceLink, type AuditedEnterpriseInvoiceLinkRow } from '../config/localApi'
import { zhCN as t } from '../copy/zh-CN'
import { DWD_DIM_EXTRA_FOCUS_TASKS, navToDwdDimWithTask } from '../dwd/dwdDimNav'
import type { NavKey } from '../types'
import {
  DIM_TABLE_BASE,
  DIM_TABLE_PAGE_SIZE_OPTIONS,
  DIM_TABLE_TH_STICKY,
} from './dimDataTableShared'
import { DimTablePagination } from './DimTablePagination'
import { navToSubjectLibrary } from './subjectLibraryNav'

export function AuditedEnterpriseInvoiceLinkPage(props: { onNav?: (k: NavKey) => void }) {
  const ui = t.auditedEnterpriseInvoiceLinkUi
  const tableUi = t.dimDataTableUi
  const [snapshotYear, setSnapshotYear] = useState('2026')
  const [snapshotYears, setSnapshotYears] = useState<string[]>(['2026'])
  const [rows, setRows] = useState<AuditedEnterpriseInvoiceLinkRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reasonFilter, setReasonFilter] = useState('全部')
  const [statusFilter, setStatusFilter] = useState('全部')
  const [capitalFilter, setCapitalFilter] = useState('全部')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(DIM_TABLE_PAGE_SIZE_OPTIONS[1])

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    const res = await fetchAuditedEnterpriseInvoiceLink({ snapshotYear })
    if (!res.ok) {
      setLoadError(res.error?.message ?? '加载失败')
      setRows([])
      setLoading(false)
      return
    }
    const years = res.snapshot_years?.length ? res.snapshot_years : ['2026']
    setSnapshotYears(years)
    if (!years.includes(snapshotYear)) {
      setSnapshotYear(res.selected_year ?? years[0])
    }
    setRows(res.rows ?? [])
    setLoading(false)
  }, [snapshotYear])

  useEffect(() => {
    void load()
  }, [load])

  const reasonOptions = useMemo(() => {
    const set = new Set<string>()
    for (const row of rows) {
      const reason = row.pendingReason?.trim()
      if (reason) set.add(reason)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [rows])

  const filteredRows = useMemo(
    () =>
      rows.filter((row) => {
        if (statusFilter !== '全部' && row.matchStatus !== statusFilter) return false
        if (capitalFilter !== '全部' && row.stateCapitalStatus !== capitalFilter) return false
        if (reasonFilter !== '全部' && row.pendingReason !== reasonFilter) return false
        return true
      }),
    [capitalFilter, reasonFilter, rows, statusFilter],
  )

  useEffect(() => {
    setPage(1)
  }, [reasonFilter, statusFilter, capitalFilter, rows])

  const filteredTotal = filteredRows.length
  const totalPages = Math.max(1, Math.ceil(Math.max(filteredTotal, 1) / pageSize))
  const effectivePage = Math.min(page, totalPages)
  const pagedRows = useMemo(() => {
    const start = (effectivePage - 1) * pageSize
    return filteredRows.slice(start, start + pageSize)
  }, [effectivePage, filteredRows, pageSize])

  const getStatusClass = (status: string) => {
    if (status === '已匹配') return 'border-[#c5ebd8] bg-[#ecfbf2] text-[#157347]'
    if (status === '名称兜底匹配') return 'border-[#c8dff7] bg-[#f0f7ff] text-accent'
    return 'border-[#ffe0b2] bg-[#fff8ef] text-[#a16207]'
  }

  const hasBaseData = rows.length > 0
  const emptyMessage = loading
    ? tableUi.tableLoading
    : loadError || (hasBaseData ? ui.emptyByFilter : ui.emptyByData)

  const canNavigate = (status: string) => status === '已匹配' || status === '名称兜底匹配'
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

        <div className="mb-5 grid grid-cols-1 gap-3 lg:grid-cols-4">
          {[
            { label: ui.kpiMatched, value: rows.filter((r) => r.matchStatus === '已匹配').length },
            { label: ui.kpiFallback, value: rows.filter((r) => r.matchStatus === '名称兜底匹配').length },
            { label: ui.kpiPending, value: rows.filter((r) => r.matchStatus === '待匹配').length },
            { label: ui.kpiUnmaintained, value: rows.filter((r) => r.stateCapitalStatus === '未维护').length },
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
            {ui.snapshotYearLabel}
            <select
              className="mt-1 w-full rounded-sm border border-border bg-white px-2.5 py-1.5 text-il-page-desc text-text outline-none focus:border-accent"
              value={snapshotYear}
              onChange={(e) => setSnapshotYear(e.target.value)}
            >
              {snapshotYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="text-il-label text-text-2">
            {ui.statusFilterLabel}
            <select
              className="mt-1 w-full rounded-sm border border-border bg-white px-2.5 py-1.5 text-il-page-desc text-text outline-none focus:border-accent"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="全部">全部</option>
              <option value="已匹配">已匹配</option>
              <option value="名称兜底匹配">名称兜底匹配</option>
              <option value="待匹配">待匹配</option>
            </select>
          </label>
          <label className="text-il-label text-text-2">
            {ui.reasonFilterLabel}
            <select
              className="mt-1 w-full rounded-sm border border-border bg-white px-2.5 py-1.5 text-il-page-desc text-text outline-none focus:border-accent"
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value)}
            >
              <option value="全部">全部</option>
              {reasonOptions.map((reason) => (
                <option key={reason} value={reason}>
                  {reason}
                </option>
              ))}
            </select>
          </label>
          <label className="text-il-label text-text-2">
            {ui.stateCapitalFilterLabel}
            <select
              className="mt-1 w-full rounded-sm border border-border bg-white px-2.5 py-1.5 text-il-page-desc text-text outline-none focus:border-accent"
              value={capitalFilter}
              onChange={(e) => setCapitalFilter(e.target.value)}
            >
              <option value="全部">全部</option>
              <option value="国资">国资</option>
              <option value="非国资">非国资</option>
              <option value="未维护">未维护</option>
            </select>
          </label>
        </div>
        {ui.tableHint ? <p className="mb-3 shrink-0 text-il-meta text-text-3">{ui.tableHint}</p> : null}

        <div className="min-h-0 flex-1 overflow-auto rounded-sm border border-border-light">
          <table className={`${DIM_TABLE_BASE} min-w-[1320px]`}>
            <thead>
              <tr className="text-left text-il-label text-text-3">
                <th className={DIM_TABLE_TH_STICKY}>{ui.colName}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colCode}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colEntityId}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colStateCapitalStatus}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colMatchKey}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colLinkedTaxpayerId}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colPendingReason}</th>
                <th className={DIM_TABLE_TH_STICKY}>{ui.colMatchStatus}</th>
                {props.onNav ? <th className={DIM_TABLE_TH_STICKY}>{ui.colActions}</th> : null}
              </tr>
            </thead>
            <tbody className="text-text-2">
              {pagedRows.length > 0 ? (
                pagedRows.map((row) => {
                  const subjectKw = row.linkedTaxpayerId !== '-' ? row.linkedTaxpayerId : row.code || row.name
                  const navReady = props.onNav && canNavigate(row.matchStatus)
                  return (
                    <tr key={`${row.name}_${row.code}`} className="border-b border-border-light last:border-b-0">
                      <td className="px-3 py-2.5 font-medium text-text">{row.name}</td>
                      <td className="px-3 py-2.5 font-mono text-[12px] text-text">{row.code || '—'}</td>
                      <td className="px-3 py-2.5 font-mono text-[12px] text-text">{row.code || '—'}</td>
                      <td className="px-3 py-2.5">{row.stateCapitalStatus}</td>
                      <td className="px-3 py-2.5">{row.matchKey}</td>
                      <td className="px-3 py-2.5 font-mono text-[12px] text-text">{row.linkedTaxpayerId}</td>
                      <td className="px-3 py-2.5">{row.pendingReason?.trim() ? row.pendingReason : '—'}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={[
                            'inline-flex rounded-full border px-2 py-0.5 text-il-meta font-medium',
                            getStatusClass(row.matchStatus),
                          ].join(' ')}
                        >
                          {row.matchStatus}
                        </span>
                      </td>
                      {props.onNav ? (
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              className="text-il-label text-accent hover:underline disabled:text-text-3 disabled:no-underline"
                              disabled={!navReady}
                              onClick={() => navToSubjectLibrary(props.onNav!, subjectKw)}
                            >
                              {ui.actionSubjectLibrary}
                            </button>
                            <button
                              type="button"
                              className="text-il-label text-accent hover:underline disabled:text-text-3 disabled:no-underline"
                              disabled={!navReady}
                              onClick={() => props.onNav?.('dim_audit_related_library')}
                            >
                              {ui.actionCoverage}
                            </button>
                            <button
                              type="button"
                              className="text-il-label text-accent hover:underline"
                              onClick={() =>
                                navToDwdDimWithTask(props.onNav!, DWD_DIM_EXTRA_FOCUS_TASKS.enterpriseMappingCheck)
                              }
                            >
                              {ui.actionDwdMapping}
                            </button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  )
                })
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
            <div className="text-il-meta text-text-3">{ui.filterTotalHint.replace('{total}', '0')}</div>
          </div>
        )}
      </Card>
    </div>
  )
}
