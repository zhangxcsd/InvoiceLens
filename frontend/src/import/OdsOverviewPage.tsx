import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card } from '../components/Card'
import { zhCN as t } from '../copy/zh-CN'
import {
  fetchOdsInventoryOverview,
  postOdsOpenDir,
  type OdsInventoryKpi,
  type OdsInventoryReconcile,
  type OdsInventorySessionRow,
  type OdsInventoryStorage,
  type OdsInventoryTableTypeRow,
} from '../config/localApi'
import { navigateWithQuery } from '../utils/navHelpers'
import type { NavKey } from '../types'

function formatLoadTime(iso: string): string {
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

function formatInt(n: number): string {
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString('zh-CN')
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function KpiCell(props: {
  label: string
  value: string
  hint?: string
  onClick?: () => void
  title?: string
}) {
  const clickable = typeof props.onClick === 'function'
  const className = [
    'min-w-[6.5rem] flex-1 rounded border border-border-light bg-surface px-3 py-2 text-left',
    clickable
      ? 'cursor-pointer transition-colors hover:border-accent/50 hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30'
      : '',
  ]
    .filter(Boolean)
    .join(' ')

  const body = (
    <>
      <div className="text-il-meta text-text-3">{props.label}</div>
      <div
        className={`mt-0.5 text-il-card-title font-semibold tabular-nums ${
          clickable ? 'text-accent' : 'text-text'
        }`}
      >
        {props.value}
      </div>
      {props.hint ? <div className="mt-0.5 text-il-meta text-text-3">{props.hint}</div> : null}
    </>
  )

  if (clickable) {
    return (
      <button type="button" className={className} title={props.title} onClick={props.onClick}>
        {body}
      </button>
    )
  }

  return (
    <div className={className} title={props.title}>
      {body}
    </div>
  )
}

export function OdsOverviewPage(props: { onNav: (k: NavKey) => void }) {
  const ui = t.odsOverviewUi
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [odsDir, setOdsDir] = useState('')
  const [kpi, setKpi] = useState<OdsInventoryKpi | null>(null)
  const [tableTypes, setTableTypes] = useState<OdsInventoryTableTypeRow[]>([])
  const [sessions, setSessions] = useState<OdsInventorySessionRow[]>([])
  const [storage, setStorage] = useState<OdsInventoryStorage | null>(null)
  const [reconcile, setReconcile] = useState<OdsInventoryReconcile | null>(null)
  const [selectedTableType, setSelectedTableType] = useState<string | null>(null)
  const [expandedDeltaKey, setExpandedDeltaKey] = useState<string | null>(null)
  const [odsDirOpenState, setOdsDirOpenState] = useState<'idle' | 'busy' | 'fail'>('idle')
  const [odsDirOpenError, setOdsDirOpenError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const seqRef = useRef(0)
  const tableTypesSectionRef = useRef<HTMLDivElement | null>(null)
  const sessionsSectionRef = useRef<HTMLDivElement | null>(null)
  const highlightTimerRef = useRef<number | null>(null)
  const openResetTimerRef = useRef<number | null>(null)

  const load = useCallback(async () => {
    const mySeq = ++seqRef.current
    if (abortRef.current) {
      try {
        abortRef.current.abort()
      } catch {
        // ignore
      }
    }
    const ac = new AbortController()
    abortRef.current = ac
    setBusy(true)
    setError(null)
    try {
      const r = await fetchOdsInventoryOverview(ac.signal, 500)
      if (mySeq !== seqRef.current) return
      if (r.ods_dir_hint) setOdsDir(r.ods_dir_hint)
      if (!r.ok) {
        setKpi(null)
        setTableTypes([])
        setSessions([])
        setStorage(null)
        setReconcile(null)
        setError(r.error?.message || r.error?.detail || ui.loadError)
        return
      }
      setKpi(r.kpi ?? null)
      setTableTypes(r.table_types)
      setSessions(r.sessions)
      setStorage(r.storage ?? null)
      setReconcile(r.reconcile ?? null)
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return
      if (mySeq !== seqRef.current) return
      setError(e instanceof Error ? e.message : ui.loadError)
    } finally {
      if (mySeq === seqRef.current) setBusy(false)
    }
  }, [ui.loadError])

  useEffect(() => {
    void load()
    return () => {
      if (abortRef.current) {
        try {
          abortRef.current.abort()
        } catch {
          // ignore
        }
      }
      if (highlightTimerRef.current != null) {
        window.clearTimeout(highlightTimerRef.current)
      }
      if (openResetTimerRef.current != null) {
        window.clearTimeout(openResetTimerRef.current)
      }
    }
  }, [load])

  const scrollToSection = useCallback((el: HTMLElement | null) => {
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    el.classList.add('ring-2', 'ring-accent/35', 'ring-offset-2', 'ring-offset-bg')
    if (highlightTimerRef.current != null) {
      window.clearTimeout(highlightTimerRef.current)
    }
    highlightTimerRef.current = window.setTimeout(() => {
      el.classList.remove('ring-2', 'ring-accent/35', 'ring-offset-2', 'ring-offset-bg')
      highlightTimerRef.current = null
    }, 1400)
  }, [])

  const openOdsDirInExplorer = useCallback(async () => {
    if (!odsDir || odsDirOpenState === 'busy') return
    setOdsDirOpenState('busy')
    setOdsDirOpenError(null)
    try {
      const r = await postOdsOpenDir()
      if (!r.ok) {
        setOdsDirOpenState('fail')
        setOdsDirOpenError(r.error?.message || ui.odsDirOpenFailed)
        if (openResetTimerRef.current != null) {
          window.clearTimeout(openResetTimerRef.current)
        }
        openResetTimerRef.current = window.setTimeout(() => {
          setOdsDirOpenState('idle')
          openResetTimerRef.current = null
        }, 2400)
        return
      }
      setOdsDirOpenState('idle')
    } catch (e) {
      setOdsDirOpenState('fail')
      setOdsDirOpenError(e instanceof Error ? e.message : ui.odsDirOpenFailed)
      if (openResetTimerRef.current != null) {
        window.clearTimeout(openResetTimerRef.current)
      }
      openResetTimerRef.current = window.setTimeout(() => {
        setOdsDirOpenState('idle')
        openResetTimerRef.current = null
      }, 2400)
    }
  }, [odsDir, odsDirOpenState, ui.odsDirOpenFailed])

  const filteredSessions = useMemo(() => {
    if (!selectedTableType) return sessions
    return sessions.filter((s) => {
      const map = s.paths_by_table_type
      // 有拆分字段时按本表路径过滤；旧后端无该字段时回退 table_types
      if (map && Object.keys(map).length > 0) {
        return Number(map[selectedTableType] ?? 0) > 0
      }
      return s.table_types.includes(selectedTableType)
    })
  }, [sessions, selectedTableType])

  const selectTableType = (tableType: string) => {
    setSelectedTableType((prev) => (prev === tableType ? null : tableType))
  }

  const formatSessionPathsCell = (s: OdsInventorySessionRow): string => {
    if (!selectedTableType) return formatInt(s.parquet_path_count)
    const map = s.paths_by_table_type
    const hasBreakdown = map && Object.keys(map).length > 0
    if (!hasBreakdown) {
      // 缺拆分时不要显示成「本表 0」，避免误读为统计错误
      return `— / ${formatInt(s.parquet_path_count)}`
    }
    if (!(selectedTableType in map)) {
      return `— / ${formatInt(s.parquet_path_count)}`
    }
    return `${formatInt(Number(map[selectedTableType] ?? 0))} / ${formatInt(s.parquet_path_count)}`
  }

  const openSessionPreview = (s: OdsInventorySessionRow) => {
    navigateWithQuery(props.onNav, 'import_wizard_preview', {
      batch_id: s.batch_id,
      session_id: s.session_id || undefined,
    })
  }

  const openSessionLedger = (s: OdsInventorySessionRow) => {
    navigateWithQuery(props.onNav, 'import_wizard_history', {
      batch_id: s.batch_id,
    })
  }

  const sessionRowKey = (s: OdsInventorySessionRow) => `${s.batch_id}::${s.session_id}`

  const formatRowsDeltaHint = (s: OdsInventorySessionRow): string => {
    const delta = Math.max(0, Number(s.rows_delta) || 0)
    if (delta <= 0) return ui.colRowsDeltaTitle
    const dropped = Math.max(0, Number(s.rows_dropped) || 0)
    const summary = Math.max(0, Number(s.rows_skipped_summary) || 0)
    const samples = Math.max(0, Number(s.reject_sample_count) || s.reject_row_samples?.length || 0)
    if (dropped > 0 && summary > 0) {
      return ui.rowsDeltaHintMixed
        .replace('{drop}', formatInt(dropped))
        .replace('{summary}', formatInt(summary))
    }
    if (dropped > 0 && samples > 0) {
      return ui.rowsDeltaHintReject.replace('{n}', formatInt(dropped))
    }
    if (summary > 0 && summary >= delta && samples <= 0) {
      return ui.rowsDeltaHintSummary.replace('{n}', formatInt(summary))
    }
    if (samples <= 0) {
      return ui.rowsDeltaHintNoSample.replace('{n}', formatInt(delta))
    }
    return ui.rowsDeltaHintGeneric.replace('{n}', formatInt(delta))
  }

  const toggleDeltaExpand = (s: OdsInventorySessionRow) => {
    const key = sessionRowKey(s)
    setExpandedDeltaKey((prev) => (prev === key ? null : key))
  }

  const reconcileIssues = useMemo(() => {
    if (!reconcile) return 0
    return (
      Number(reconcile.report_landed_missing_log || 0) +
      Number(reconcile.log_paths_missing_on_disk || 0) +
      Number(reconcile.disk_batch_dirs_not_in_log || 0)
    )
  }, [reconcile])

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-[22px]">
      <div className="mb-1 flex min-h-0 shrink-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-il-page-title font-semibold text-text">{ui.pageTitle}</h2>
          <p className="mt-1 max-w-4xl text-il-page-desc leading-relaxed text-text-2">{ui.pageBody}</p>
          {error ? (
            <div className="mt-2 rounded border border-warn/40 bg-warn/10 px-3 py-2 text-il-meta text-warn">
              {ui.loadErrorTitle}：{error}
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent disabled:opacity-60"
            disabled={busy}
            onClick={() => void load()}
          >
            {busy ? ui.refreshing : ui.refresh}
          </button>
          <button
            type="button"
            className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent"
            onClick={() => props.onNav('import_wizard_preview')}
          >
            {ui.linkDataPreview}
          </button>
          <button
            type="button"
            className="rounded-[7px] border border-border bg-white px-3 py-1.5 text-il-btn text-text-2 hover:border-accent hover:text-accent"
            onClick={() => props.onNav('import_wizard_history')}
          >
            {ui.linkImportLedger}
          </button>
        </div>
      </div>

      <Card title={ui.kpiTitle} compact>
        {kpi ? (
          <div className="flex flex-wrap gap-2">
            <KpiCell
              label={ui.kpiBatches}
              value={formatInt(kpi.batch_count)}
              title={ui.kpiGoSessionsTitle}
              onClick={() => scrollToSection(sessionsSectionRef.current)}
            />
            <KpiCell
              label={ui.kpiSessions}
              value={formatInt(kpi.session_count)}
              hint={ui.kpiSessionsWithPq.replace('{n}', formatInt(kpi.sessions_with_parquet))}
              title={ui.kpiGoSessionsTitle}
              onClick={() => scrollToSection(sessionsSectionRef.current)}
            />
            <KpiCell
              label={ui.kpiTableTypes}
              value={formatInt(kpi.table_type_count)}
              title={ui.kpiGoTableTypesTitle}
              onClick={() => scrollToSection(tableTypesSectionRef.current)}
            />
            <KpiCell label={ui.kpiTotalRows} value={formatInt(kpi.total_rows)} />
            <KpiCell label={ui.kpiRowsWritten} value={formatInt(kpi.rows_written)} />
            <KpiCell label={ui.kpiFiles} value={formatInt(kpi.file_count)} />
            <KpiCell
              label={ui.kpiLatest}
              value={formatLoadTime(kpi.latest_load_time)}
              title={ui.kpiGoSessionsTitle}
              onClick={() => scrollToSection(sessionsSectionRef.current)}
            />
          </div>
        ) : (
          <p className="text-il-meta text-text-3">{busy ? ui.loading : ui.emptyKpi}</p>
        )}
        <div className="mt-2 flex flex-wrap items-start gap-x-2 gap-y-1 text-il-meta text-text-3">
          <span className="shrink-0">{ui.odsDirLabel}：</span>
          <span className="min-w-0 break-all">{odsDir || ui.odsDirUnknown}</span>
          {odsDir ? (
            <button
              type="button"
              className="shrink-0 text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-60 disabled:no-underline"
              disabled={odsDirOpenState === 'busy'}
              onClick={() => void openOdsDirInExplorer()}
            >
              {odsDirOpenState === 'busy'
                ? ui.odsDirOpening
                : odsDirOpenState === 'fail'
                  ? ui.odsDirOpenFailed
                  : ui.odsDirOpenExplorer}
            </button>
          ) : null}
        </div>
        {odsDirOpenError ? (
          <p className="mt-1 text-il-meta text-warn">{odsDirOpenError}</p>
        ) : null}
        {kpi?.truncated ? (
          <p className="mt-1 text-il-meta text-warn">
            {ui.truncatedHint
              .replace('{scanned}', formatInt(kpi.scanned_sessions))
              .replace('{limit}', formatInt(kpi.scan_limit))}
          </p>
        ) : null}
      </Card>

      <Card title={ui.storageTitle} compact>
        <p className="mb-2 text-il-meta text-text-3">{ui.storageHint}</p>
        {storage ? (
          <div className="flex flex-wrap gap-2">
            <KpiCell
              label={ui.kpiDiskBytes}
              value={storage.total_bytes_label || formatBytes(storage.total_bytes)}
              hint={
                storage.exists
                  ? ui.storageManifests.replace('{n}', formatInt(storage.manifest_file_count))
                  : ui.storageMissingDir
              }
            />
            <KpiCell label={ui.kpiDiskParquet} value={formatInt(storage.parquet_file_count)} />
            <KpiCell label={ui.kpiBatches} value={formatInt(storage.batch_dir_count)} />
          </div>
        ) : (
          <p className="text-il-meta text-text-3">{busy ? ui.loading : ui.storageMissingDir}</p>
        )}
        {storage?.truncated ? <p className="mt-2 text-il-meta text-warn">{ui.storageScanTruncated}</p> : null}
        {storage?.error?.message ? (
          <p className="mt-2 text-il-meta text-warn">
            {ui.storageError}：{storage.error.message}
            {storage.error.detail ? `（${storage.error.detail}）` : ''}
          </p>
        ) : null}
        {reconcile ? (
          <div className="mt-3 space-y-1.5 text-il-meta">
            {reconcileIssues === 0 ? (
              <p className="text-text-3">{ui.reconcileOk}</p>
            ) : (
              <>
                {reconcile.report_landed_missing_log > 0 ? (
                  <p className="text-warn">
                    {ui.reconcileReportMissingLog.replace('{n}', formatInt(reconcile.report_landed_missing_log))}
                  </p>
                ) : null}
                {reconcile.log_paths_missing_on_disk > 0 ? (
                  <p className="text-warn">
                    {ui.reconcileLogMissingDisk.replace('{n}', formatInt(reconcile.log_paths_missing_on_disk))}
                  </p>
                ) : null}
                {reconcile.disk_batch_dirs_not_in_log > 0 ? (
                  <p className="text-warn">
                    {ui.reconcileOrphanDisk.replace('{n}', formatInt(reconcile.disk_batch_dirs_not_in_log))}
                  </p>
                ) : null}
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={() => props.onNav('import_wizard_history')}
                >
                  {ui.reconcileOpenLedger}
                </button>
              </>
            )}
            {reconcile.error?.message ? (
              <p className="text-warn">
                {reconcile.error.message}
                {reconcile.error.detail ? `（${reconcile.error.detail}）` : ''}
              </p>
            ) : null}
          </div>
        ) : null}
      </Card>

      <div ref={tableTypesSectionRef} className="rounded-[10px] scroll-mt-3">
      <Card title={ui.tableTypesTitle} compact>
        <p className="mb-2 text-il-meta text-text-3">{ui.tableTypesHint}</p>
        {tableTypes.length === 0 ? (
          <p className="text-il-meta text-text-3">{busy ? ui.loading : ui.emptyTableTypes}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] border-collapse text-il-meta">
              <thead>
                <tr className="border-b border-border-light text-left text-text-3">
                  <th className="px-2 py-1.5 font-medium">{ui.colTitle}</th>
                  <th className="px-2 py-1.5 font-medium">{ui.colTableType}</th>
                  <th
                    className="px-2 py-1.5 font-medium tabular-nums"
                    title={ui.colTablePathsTitle}
                  >
                    {ui.colTablePaths}
                  </th>
                  <th className="px-2 py-1.5 font-medium tabular-nums">{ui.colBatches}</th>
                  <th className="px-2 py-1.5 font-medium tabular-nums">{ui.colSessions}</th>
                </tr>
              </thead>
              <tbody>
                {tableTypes.map((row) => {
                  const selected = selectedTableType === row.table_type
                  return (
                    <tr
                      key={row.table_type}
                      className={`cursor-pointer border-b border-border-light/80 text-text-2 hover:bg-surface ${
                        selected ? 'bg-accent/5 text-text' : ''
                      }`}
                      onClick={() => selectTableType(row.table_type)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          selectTableType(row.table_type)
                        }
                      }}
                      tabIndex={0}
                      aria-selected={selected}
                    >
                      <td className="px-2 py-1.5 text-text">{row.title}</td>
                      <td className="px-2 py-1.5 font-mono text-[12px]">{row.table_type}</td>
                      <td className="px-2 py-1.5 tabular-nums">{formatInt(row.parquet_path_count)}</td>
                      <td className="px-2 py-1.5 tabular-nums">{formatInt(row.batch_count)}</td>
                      <td className="px-2 py-1.5 tabular-nums">{formatInt(row.session_count)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      </div>

      <div ref={sessionsSectionRef} className="rounded-[10px] scroll-mt-3">
        <Card title={ui.sessionsTitle} compact>
          <p className="mb-2 text-il-meta text-text-3">{ui.sessionsHint}</p>
          <div className="mb-2 min-h-[3.25rem]">
            {selectedTableType ? (
              <div className="space-y-1 rounded border border-accent/25 bg-accent/5 px-2.5 py-1.5 text-il-meta">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-text-2">
                    {ui.filterTableTypeChip.replace('{type}', selectedTableType)}
                    <span className="ml-1 tabular-nums text-text-3">
                      （{formatInt(filteredSessions.length)} / {formatInt(sessions.length)}）
                    </span>
                  </span>
                  <button
                    type="button"
                    className="text-accent hover:underline"
                    onClick={() => setSelectedTableType(null)}
                  >
                    {ui.filterClear}
                  </button>
                </div>
                <p className="text-text-3">{ui.filterPathsHint}</p>
              </div>
            ) : (
              <p className="px-0.5 py-1.5 text-il-meta text-text-3">{ui.filterIdleHint}</p>
            )}
          </div>
          {sessions.length === 0 ? (
            <p className="text-il-meta text-text-3">{busy ? ui.loading : ui.emptySessions}</p>
          ) : filteredSessions.length === 0 ? (
            <p className="text-il-meta text-text-3">{ui.filterEmptySessions}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] border-collapse text-il-meta">
                <thead>
                  <tr className="border-b border-border-light text-left text-text-3">
                    <th className="px-2 py-1.5 font-medium">{ui.colSessionId}</th>
                    <th className="px-2 py-1.5 font-medium">{ui.colBatchId}</th>
                    <th className="px-2 py-1.5 font-medium">{ui.colLoadTime}</th>
                    <th
                      className="min-w-[7.5rem] px-2 py-1.5 font-medium tabular-nums"
                      title={
                        selectedTableType ? ui.colSessionPathsFilteredTitle : ui.colSessionPathsTitle
                      }
                    >
                      {ui.colSessionPaths}
                    </th>
                    <th className="px-2 py-1.5 font-medium tabular-nums">{ui.colRows}</th>
                    <th className="px-2 py-1.5 font-medium tabular-nums">{ui.colRowsWritten}</th>
                    <th
                      className="px-2 py-1.5 font-medium tabular-nums"
                      title={ui.colRowsDeltaTitle}
                    >
                      {ui.colRowsDelta}
                    </th>
                    <th className="px-2 py-1.5 font-medium tabular-nums">{ui.colFiles}</th>
                    <th
                      className="px-2 py-1.5 font-medium tabular-nums"
                      title={ui.colTableTypesTitle}
                    >
                      {ui.colTableTypes}
                    </th>
                    <th className="px-2 py-1.5 font-medium">{ui.colAction}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSessions.map((s) => {
                    const rowKey = sessionRowKey(s)
                    const delta = Math.max(0, Number(s.rows_delta) || 0)
                    const deltaHint = formatRowsDeltaHint(s)
                    const expanded = expandedDeltaKey === rowKey
                    const samples = Array.isArray(s.reject_row_samples) ? s.reject_row_samples : []
                    const sampleCount = Math.max(
                      0,
                      Number(s.reject_sample_count) || samples.length || 0,
                    )
                    const summaryOnly =
                      delta > 0 &&
                      sampleCount <= 0 &&
                      Number(s.rows_skipped_summary) > 0 &&
                      Number(s.rows_skipped_summary) >= delta
                    return (
                      <Fragment key={rowKey}>
                        <tr className="border-b border-border-light/80 text-text-2">
                          <td
                            className="max-w-[16rem] truncate px-2 py-1.5 font-mono text-[12px] text-text"
                            title={s.session_id}
                          >
                            {s.session_id || '—'}
                          </td>
                          <td
                            className="max-w-[12rem] truncate px-2 py-1.5 font-mono text-[12px]"
                            title={s.batch_id}
                          >
                            {s.batch_id}
                          </td>
                          <td className="whitespace-nowrap px-2 py-1.5">
                            {formatLoadTime(s.load_time)}
                          </td>
                          <td
                            className="min-w-[7.5rem] px-2 py-1.5 tabular-nums"
                            title={
                              selectedTableType
                                ? ui.colSessionPathsFilteredTitle
                                : ui.colSessionPathsTitle
                            }
                          >
                            {formatSessionPathsCell(s)}
                          </td>
                          <td className="px-2 py-1.5 tabular-nums">{formatInt(s.total_rows)}</td>
                          <td className="px-2 py-1.5 tabular-nums">{formatInt(s.rows_written)}</td>
                          <td className="px-2 py-1.5 tabular-nums" title={deltaHint}>
                            {delta > 0 ? (
                              <button
                                type="button"
                                className="text-warn hover:underline"
                                title={deltaHint}
                                aria-expanded={expanded}
                                onClick={() => toggleDeltaExpand(s)}
                              >
                                {formatInt(delta)}
                                <span className="ml-1 font-normal">
                                  {expanded ? ui.rowsDeltaCollapse : ui.rowsDeltaExpand}
                                </span>
                              </button>
                            ) : (
                              <span className="text-text-3">{ui.rowsDeltaNone}</span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 tabular-nums">{formatInt(s.file_count)}</td>
                          <td
                            className="px-2 py-1.5 tabular-nums"
                            title={s.table_types.join(', ')}
                          >
                            {formatInt(s.table_type_count)}
                          </td>
                          <td className="px-2 py-1.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <button
                                type="button"
                                className="text-accent hover:underline disabled:cursor-not-allowed disabled:text-text-3 disabled:no-underline"
                                disabled={!s.session_id}
                                onClick={() => openSessionPreview(s)}
                              >
                                {ui.openPreview}
                              </button>
                              <button
                                type="button"
                                className="text-accent hover:underline"
                                onClick={() => openSessionLedger(s)}
                              >
                                {ui.openLedger}
                              </button>
                            </div>
                          </td>
                        </tr>
                        {expanded ? (
                          <tr className="border-b border-border-light/80 bg-warn/5">
                            <td colSpan={10} className="px-2 py-2">
                              <div className="space-y-1.5 text-il-meta text-text-2">
                                <div className="font-medium text-text">{ui.rowsDeltaPanelTitle}</div>
                                <p className="text-text-3">{deltaHint}</p>
                                {samples.length > 0 ? (
                                  <div className="overflow-x-auto">
                                    <table className="w-full min-w-[28rem] border-collapse">
                                      <thead>
                                        <tr className="border-b border-border-light text-left text-text-3">
                                          <th className="px-1.5 py-1 font-medium">
                                            {ui.rowsDeltaSampleSeq}
                                          </th>
                                          <th className="px-1.5 py-1 font-medium">
                                            {ui.rowsDeltaSampleSheet}
                                          </th>
                                          <th className="px-1.5 py-1 font-medium">
                                            {ui.rowsDeltaSampleField}
                                          </th>
                                          <th className="px-1.5 py-1 font-medium">
                                            {ui.rowsDeltaSampleReason}
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {samples.map((sample, idx) => (
                                          <tr
                                            key={`${rowKey}::sample::${idx}`}
                                            className="border-b border-border-light/60"
                                          >
                                            <td className="px-1.5 py-1 tabular-nums">
                                              {sample.seq_no == null || sample.seq_no === ''
                                                ? '—'
                                                : String(sample.seq_no)}
                                            </td>
                                            <td className="px-1.5 py-1">{sample.sheet || '—'}</td>
                                            <td className="px-1.5 py-1 font-mono text-[12px]">
                                              {sample.field || '—'}
                                            </td>
                                            <td className="px-1.5 py-1">{sample.reason || '—'}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                    {sampleCount > samples.length ? (
                                      <p className="mt-1 text-text-3">{ui.rowsDeltaMoreSamples}</p>
                                    ) : null}
                                  </div>
                                ) : summaryOnly ? (
                                  <p className="text-text-3">{ui.rowsDeltaSummaryOnlyBody}</p>
                                ) : (
                                  <p className="text-text-3">{ui.rowsDeltaNoSampleBody}</p>
                                )}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
