import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card } from '../components/Card'
import { PrototypePageHeader } from '../components/PrototypePageHeader'
import { zhCN as t } from '../copy/zh-CN'
import {
  fetchImportReport,
  fetchImportReportList,
  type ImportReportListItem,
} from '../config/localApi'
import { navigateWithQuery, openUrlInNewTab, readNavQueryParams } from '../utils/navHelpers'
import type { NavKey } from '../types'

function formatWrittenAt(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19).replace('T', ' ')
  const y = d.getFullYear()
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const da = String(d.getDate()).padStart(2, '0')
  const h = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${y}-${mo}-${da} ${h}:${mi}`
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function resultLabel(result: unknown): string {
  const r = String(result || '').toLowerCase()
  if (r === 'success' || r === 'ok' || r === 'passed') return t.importLedgerUi.resultSuccess
  if (r === 'failed' || r === 'fail' || r === 'error') return t.importLedgerUi.resultFailed
  if (r === 'skipped' || r === 'skip') return t.importLedgerUi.resultSkipped
  return String(result || '—')
}

function itemKey(it: ImportReportListItem): string {
  return `${it.import_batch_id}::${it.import_session_id}`
}

function lifecycleStatus(it: ImportReportListItem | Record<string, unknown> | null | undefined): 'landed' | 'deleted' {
  const raw =
    it && typeof it === 'object'
      ? String(
          ('ods_lifecycle_status' in it && it.ods_lifecycle_status) ||
            (typeof (it as { ods_lifecycle?: { status?: unknown } }).ods_lifecycle === 'object' &&
              (it as { ods_lifecycle?: { status?: unknown } }).ods_lifecycle?.status) ||
            '',
        )
          .trim()
          .toLowerCase()
      : ''
  return raw === 'deleted' ? 'deleted' : 'landed'
}

type LifecycleFilter = 'all' | 'landed' | 'deleted'

export function ImportLedgerPage(props: { onNav: (k: NavKey) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reportsDir, setReportsDir] = useState('')
  const [items, setItems] = useState<ImportReportListItem[]>([])
  const [total, setTotal] = useState(0)
  const [limit, setLimit] = useState(100)
  const [truncated, setTruncated] = useState(false)
  const [selectedKey, setSelectedKey] = useState('')
  const [q, setQ] = useState(() => {
    try {
      return String(readNavQueryParams().batch_id || '').trim()
    } catch {
      return ''
    }
  })
  const [lifecycleFilter, setLifecycleFilter] = useState<LifecycleFilter>(() => {
    try {
      // 从 ODS 概览带 batch_id 深链时放宽生命周期，避免「已删除」会话被默认隐藏
      return String(readNavQueryParams().batch_id || '').trim() ? 'all' : 'landed'
    } catch {
      return 'landed'
    }
  })

  const [detailBusy, setDetailBusy] = useState(false)
  const [detailErr, setDetailErr] = useState<string | null>(null)
  const [detailReport, setDetailReport] = useState<Record<string, unknown> | null>(null)
  const [detailJsonPath, setDetailJsonPath] = useState<string | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const detailAbortRef = useRef<AbortController | null>(null)
  const seqRef = useRef(0)

  const reload = useCallback(async () => {
    const my = ++seqRef.current
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setBusy(true)
    setError(null)
    try {
      const r = await fetchImportReportList({ limit: 120, signal: ac.signal })
      if (my !== seqRef.current) return
      if (!r.ok) {
        setItems([])
        setTotal(0)
        setError(r.error?.message ?? t.importLedgerUi.listLoadError)
        return
      }
      setReportsDir(r.reports_dir ?? '')
      setItems(r.items ?? [])
      setTotal(Number(r.total ?? 0))
      setLimit(Number(r.limit ?? 120))
      setTruncated(Boolean(r.truncated))
    } finally {
      if (my !== seqRef.current) return
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void reload()
    return () => abortRef.current?.abort()
  }, [reload])

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase()
    return items.filter((it) => {
      const life = lifecycleStatus(it)
      if (lifecycleFilter === 'landed' && life !== 'landed') return false
      if (lifecycleFilter === 'deleted' && life !== 'deleted') return false
      if (!qq) return true
      const hay = [
        it.import_batch_id,
        it.import_session_id,
        ...(it.source_file_names || []),
        it.relative_json || '',
        life,
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(qq)
    })
  }, [items, q, lifecycleFilter])

  useEffect(() => {
    if (filtered.length === 0) {
      setSelectedKey('')
      return
    }
    if (!selectedKey || !filtered.some((it) => itemKey(it) === selectedKey)) {
      setSelectedKey(itemKey(filtered[0]!))
    }
  }, [filtered, selectedKey])

  const current = useMemo(
    () => filtered.find((it) => itemKey(it) === selectedKey) ?? null,
    [filtered, selectedKey],
  )

  useEffect(() => {
    detailAbortRef.current?.abort()
    setDetailReport(null)
    setDetailJsonPath(null)
    setDetailErr(null)
    if (!current) return
    const ac = new AbortController()
    detailAbortRef.current = ac
    setDetailBusy(true)
    void fetchImportReport({
      batchId: current.import_batch_id,
      sessionId: current.import_session_id,
      signal: ac.signal,
    }).then((res) => {
      if (ac.signal.aborted) return
      setDetailBusy(false)
      if (!res.ok || !res.report) {
        setDetailReport(null)
        setDetailErr(res.error?.message ?? t.importLedgerUi.detailError)
        return
      }
      setDetailReport(res.report)
      setDetailJsonPath(res.json_path ?? current.json_path ?? null)
    })
    return () => ac.abort()
  }, [current])

  const openPreview = () => {
    if (!current) return
    navigateWithQuery(props.onNav, 'import_wizard_preview', {
      batch_id: current.import_batch_id,
      session_id: current.import_session_id,
    })
  }

  const openPreviewNewTab = () => {
    if (!current) return
    const url = new URL(window.location.href)
    url.searchParams.set('nav', 'import_wizard_preview')
    url.searchParams.set('batch_id', current.import_batch_id)
    url.searchParams.set('session_id', current.import_session_id)
    openUrlInNewTab(url.toString())
  }

  const downloadJson = () => {
    if (!detailReport || !current) {
      window.alert(t.importLedgerUi.downloadJsonFailed)
      return
    }
    const blob = new Blob([JSON.stringify(detailReport, null, 2)], {
      type: 'application/json;charset=utf-8',
    })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `InvoiceLens_导入报告_${current.import_batch_id}_${current.import_session_id}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const detailFiles = useMemo(() => {
    const files = detailReport?.files
    return Array.isArray(files) ? files.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []
  }, [detailReport])

  const detailSources = useMemo(() => {
    const sources = detailReport?.source_files
    return Array.isArray(sources)
      ? sources.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      : []
  }, [detailReport])

  const detailRejects = useMemo(() => {
    const samples = detailReport?.reject_row_samples
    return Array.isArray(samples)
      ? samples.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').slice(0, 40)
      : []
  }, [detailReport])

  const currentDeleted = lifecycleStatus(current) === 'deleted' || lifecycleStatus(detailReport) === 'deleted'
  const detailLife =
    detailReport?.ods_lifecycle && typeof detailReport.ods_lifecycle === 'object'
      ? (detailReport.ods_lifecycle as { deleted_at?: string; delete_scope?: string })
      : null
  const deletedAt = String(current?.ods_deleted_at || detailLife?.deleted_at || '').trim()
  const deleteScope = String(current?.ods_delete_scope || detailLife?.delete_scope || '')
    .trim()
    .toLowerCase()
  const deleteScopeLabel =
    deleteScope === 'batch'
      ? t.importLedgerUi.lifecycleScopeBatch
      : deleteScope === 'session'
        ? t.importLedgerUi.lifecycleScopeSession
        : deleteScope || ''

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-[22px]">
      <div className="shrink-0">
        <PrototypePageHeader
          title={t.importLedgerUi.pageTitle}
          description={t.importLedgerUi.pageBody}
          showExpandableNote={false}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void reload()}
                className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent disabled:opacity-50"
              >
                {busy ? t.importLedgerUi.refreshing : t.importLedgerUi.refresh}
              </button>
              <button
                type="button"
                onClick={() => props.onNav('import_wizard_preview')}
                className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent"
              >
                {t.importLedgerUi.ctaOdsPreview}
              </button>
              <button
                type="button"
                onClick={() => props.onNav('import_history')}
                className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent"
              >
                {t.importLedgerUi.ctaBatchOps}
              </button>
              <button
                type="button"
                onClick={() => props.onNav('import_wizard_upload')}
                className="rounded-[7px] bg-accent px-4 py-1.5 text-il-btn font-medium text-white hover:bg-accent-mid"
              >
                {t.importLedgerUi.ctaUpload}
              </button>
            </div>
          }
        />
        {reportsDir ? (
          <p className="-mt-3 mb-4 break-all font-mono text-il-meta leading-relaxed text-text-3">
            <span>{t.importLedgerUi.kpiSource}：</span>
            {reportsDir}
          </p>
        ) : null}
        {error ? (
          <p
            className={[
              'w-full rounded-[7px] border border-danger/30 bg-[#fff5f5] px-3 py-2 text-il-meta text-danger',
              reportsDir ? 'mb-4' : '-mt-3 mb-4',
            ].join(' ')}
          >
            {t.importLedgerUi.listLoadErrorTitle}：{error}
          </p>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <Card
          title={items.length === 0 ? t.importLedgerUi.emptyCardTitle : t.importLedgerUi.listCardTitle}
          className="shrink-0"
        >
          <p className="text-il-page-desc text-text-3">
            {items.length === 0
              ? t.importLedgerUi.emptyBody
              : t.importLedgerUi.totalHint.replace('{n}', '0')}
          </p>
        </Card>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Card
            title={t.importLedgerUi.listCardTitle}
            className="min-h-0"
            bodyClassName="min-h-0 flex flex-col overflow-hidden !p-0"
          >
            <div className="shrink-0 border-b border-border-light px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t.importLedgerUi.searchPlaceholder}
                  className="min-w-[12rem] flex-1 rounded-[7px] border border-border bg-[#fafbfc] px-2.5 py-1.5 text-il-input text-text outline-none focus:border-accent sm:max-w-md"
                />
                <label className="flex items-center gap-1.5 text-il-meta text-text-2">
                  <span className="whitespace-nowrap">{t.importLedgerUi.filterLifecycleLabel}</span>
                  <select
                    value={lifecycleFilter}
                    onChange={(e) => setLifecycleFilter(e.target.value as LifecycleFilter)}
                    className={
                      lifecycleFilter === 'landed'
                        ? 'rounded-[7px] border border-accent bg-accent px-2.5 py-1.5 text-il-input font-medium text-white outline-none focus:border-accent-mid'
                        : 'rounded-[7px] border border-border bg-white px-2.5 py-1.5 text-il-input text-text outline-none focus:border-accent'
                    }
                  >
                    <option value="all">{t.importLedgerUi.filterAll}</option>
                    <option value="landed">{t.importLedgerUi.filterLanded}</option>
                    <option value="deleted">{t.importLedgerUi.filterDeleted}</option>
                  </select>
                </label>
                <span className="text-il-meta text-text-3">
                  {t.importLedgerUi.totalHint.replace('{n}', String(filtered.length))}
                  {truncated
                    ? ` ${t.importLedgerUi.truncatedHint.replace('{limit}', String(limit)).replace('{n}', String(total))}`
                    : ''}
                </span>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-max min-w-full border-collapse text-left text-[12px]">
                <thead className="sticky top-0 z-[1] bg-[#f5f8fc] text-text-2 shadow-sm">
                  <tr>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 pl-4 font-medium">
                      {t.importLedgerUi.colTime}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium">
                      {t.importLedgerUi.colLifecycle}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium">
                      {t.importLedgerUi.colBatch}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium">
                      {t.importLedgerUi.colFiles}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium">
                      {t.importLedgerUi.colSuccess}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium">
                      {t.importLedgerUi.colFailed}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium">
                      {t.importLedgerUi.colSkipped}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 pr-4 font-medium">
                      {t.importLedgerUi.colSize}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((it) => {
                    const key = itemKey(it)
                    const active = key === selectedKey
                    const deleted = lifecycleStatus(it) === 'deleted'
                    return (
                      <tr
                        key={key}
                        className={`cursor-pointer border-b border-border-light ${
                          active ? 'bg-accent/10' : 'hover:bg-[#f8fafc]'
                        }`}
                        onClick={() => setSelectedKey(key)}
                      >
                        <td className="whitespace-nowrap px-2.5 py-2 pl-4 text-text">
                          {formatWrittenAt(it.written_at)}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2">
                          <span
                            className={
                              deleted
                                ? 'rounded px-1.5 py-0.5 text-[11px] text-danger bg-[#fff5f5]'
                                : 'rounded px-1.5 py-0.5 text-[11px] text-green bg-[#f0faf4]'
                            }
                          >
                            {deleted ? t.importLedgerUi.lifecycleDeleted : t.importLedgerUi.lifecycleLanded}
                          </span>
                        </td>
                        <td className="max-w-[10rem] truncate px-2.5 py-2 font-mono text-[11px] text-text-2" title={it.import_batch_id}>
                          {it.import_batch_id}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2 text-text-2">{it.source_file_count}</td>
                        <td className="whitespace-nowrap px-2.5 py-2 text-green">{it.success_files}</td>
                        <td className="whitespace-nowrap px-2.5 py-2 text-danger">{it.failed_files}</td>
                        <td className="whitespace-nowrap px-2.5 py-2 text-text-3">{it.skipped_files}</td>
                        <td className="whitespace-nowrap px-2.5 py-2 pr-4 text-text-3">
                          {formatBytes(it.source_total_bytes)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card
            title={t.importLedgerUi.detailCardTitle}
            className="min-h-0"
            bodyClassName="min-h-0 overflow-auto"
          >
            {!current ? (
              <p className="text-il-page-desc text-text-3">{t.importLedgerUi.detailEmpty}</p>
            ) : (
              <div className="space-y-4">
                {currentDeleted ? (
                  <p className="rounded-[7px] border border-danger/25 bg-[#fff8f6] px-3 py-2 text-il-meta text-danger">
                    {t.importLedgerUi.deletedBanner}
                  </p>
                ) : null}
                <div className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-3">
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiWrittenAt}</div>
                    <div className="mt-0.5 text-text">{formatWrittenAt(current.written_at)}</div>
                  </div>
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiLifecycle}</div>
                    <div className="mt-0.5 text-text">
                      {currentDeleted ? t.importLedgerUi.lifecycleDeleted : t.importLedgerUi.lifecycleLanded}
                    </div>
                  </div>
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiBatch}</div>
                    <div className="mt-0.5 break-all font-mono text-[11px] text-text">{current.import_batch_id}</div>
                  </div>
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiSession}</div>
                    <div className="mt-0.5 break-all font-mono text-[11px] text-text">{current.import_session_id}</div>
                  </div>
                  {deletedAt ? (
                    <div>
                      <div className="text-il-meta text-text-3">{t.importLedgerUi.lifecycleDeletedAt}</div>
                      <div className="mt-0.5 text-text">{formatWrittenAt(deletedAt)}</div>
                    </div>
                  ) : null}
                  {deleteScopeLabel ? (
                    <div>
                      <div className="text-il-meta text-text-3">{t.importLedgerUi.lifecycleDeleteScope}</div>
                      <div className="mt-0.5 text-text-2">{deleteScopeLabel}</div>
                    </div>
                  ) : null}
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiSuccess}</div>
                    <div className="mt-0.5 text-green">{current.success_files}</div>
                  </div>
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiFailed}</div>
                    <div className="mt-0.5 text-danger">{current.failed_files}</div>
                  </div>
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiSkipped}</div>
                    <div className="mt-0.5 text-text-2">{current.skipped_files}</div>
                  </div>
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiRejects}</div>
                    <div className="mt-0.5 text-text-2">{current.reject_sample_count}</div>
                  </div>
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.kpiForce}</div>
                    <div className="mt-0.5 text-text-2">
                      {current.force_reimport ? t.importLedgerUi.kpiForceYes : t.importLedgerUi.kpiForceNo}
                    </div>
                  </div>
                  <div>
                    <div className="text-il-meta text-text-3">{t.importLedgerUi.colSize}</div>
                    <div className="mt-0.5 text-text-2">{formatBytes(current.source_total_bytes)}</div>
                  </div>
                </div>

                {(detailJsonPath || current.relative_json) && (
                  <p className="break-all font-mono text-[11px] text-text-3">
                    <span className="text-il-meta">{t.importLedgerUi.pathLabel}：</span>
                    {detailJsonPath || current.relative_json}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={downloadJson}
                    disabled={!detailReport}
                    className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent disabled:opacity-50"
                  >
                    {t.importLedgerUi.downloadJson}
                  </button>
                  <button
                    type="button"
                    title={
                      currentDeleted
                        ? t.importLedgerUi.gotoPreviewDeletedHint
                        : t.importLedgerUi.gotoPreviewHint
                    }
                    onClick={openPreview}
                    className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent"
                  >
                    {t.importLedgerUi.gotoPreview}
                  </button>
                  <button
                    type="button"
                    title={
                      currentDeleted
                        ? t.importLedgerUi.gotoPreviewDeletedHint
                        : t.importLedgerUi.gotoPreviewHint
                    }
                    onClick={openPreviewNewTab}
                    className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent"
                  >
                    {t.importLedgerUi.gotoPreviewNewTab}
                  </button>
                </div>

                {detailBusy ? (
                  <p className="text-il-meta text-text-3">{t.importLedgerUi.detailLoading}</p>
                ) : null}
                {detailErr ? (
                  <p className="rounded-[7px] border border-danger/30 bg-[#fff5f5] px-3 py-2 text-il-meta text-danger">
                    {detailErr}
                  </p>
                ) : null}

                {detailSources.length > 0 ? (
                  <div>
                    <div className="mb-1.5 text-il-meta font-medium text-text-2">{t.importLedgerUi.sourceFilesTitle}</div>
                    <ul className="space-y-1">
                      {detailSources.map((src, i) => {
                        const path = String(src.absolute_path || src.path_label || src.file_name || '—')
                        return (
                          <li key={`${path}-${i}`} className="break-all font-mono text-[11px] text-text-3">
                            {path}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ) : current.source_file_names?.length ? (
                  <div>
                    <div className="mb-1.5 text-il-meta font-medium text-text-2">{t.importLedgerUi.sourceFilesTitle}</div>
                    <ul className="space-y-1">
                      {current.source_file_names.map((name) => (
                        <li key={name} className="text-[12px] text-text-2">
                          {name}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {detailFiles.length > 0 ? (
                  <div>
                    <div className="mb-1.5 text-il-meta font-medium text-text-2">{t.importLedgerUi.fileResultsTitle}</div>
                    <div className="overflow-auto rounded-[7px] border border-border-light">
                      <table className="w-full border-collapse text-left text-[12px]">
                        <thead className="bg-[#f5f8fc] text-text-2">
                          <tr>
                            <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                              {t.importLedgerUi.colFileName}
                            </th>
                            <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                              {t.importLedgerUi.colResult}
                            </th>
                            <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                              {t.importLedgerUi.colReason}
                            </th>
                            <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                              {t.importLedgerUi.colRowsWritten}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {detailFiles.map((f, i) => (
                            <tr key={`${String(f.file_name)}-${i}`} className="border-b border-border-light last:border-0">
                              <td className="max-w-[14rem] truncate px-2.5 py-1.5 text-text" title={String(f.file_name || '')}>
                                {String(f.file_name || '—')}
                              </td>
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-text-2">{resultLabel(f.result)}</td>
                              <td className="max-w-[12rem] truncate px-2.5 py-1.5 text-text-3" title={String(f.reason || '')}>
                                {String(f.reason || '—')}
                              </td>
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-text-3">
                                {f.rows_written_ods == null ? '—' : String(f.rows_written_ods)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}

                {detailRejects.length > 0 ? (
                  <div>
                    <div className="mb-1.5 text-il-meta font-medium text-text-2">{t.importLedgerUi.rejectSamplesTitle}</div>
                    <div className="overflow-auto rounded-[7px] border border-border-light">
                      <table className="w-full border-collapse text-left text-[12px]">
                        <thead className="bg-[#f5f8fc] text-text-2">
                          <tr>
                            <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                              {t.importLedgerUi.colRejectSeq}
                            </th>
                            <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                              {t.importLedgerUi.colRejectSheet}
                            </th>
                            <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                              {t.importLedgerUi.colRejectField}
                            </th>
                            <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                              {t.importLedgerUi.colRejectReason}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {detailRejects.map((r, i) => (
                            <tr key={i} className="border-b border-border-light last:border-0">
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-text-2">{String(r.seq_no ?? '—')}</td>
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-text-2">{String(r.sheet ?? '—')}</td>
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-text-2">{String(r.field ?? '—')}</td>
                              <td className="max-w-[14rem] truncate px-2.5 py-1.5 text-text-3" title={String(r.reason || '')}>
                                {String(r.reason || '—')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
