import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card } from '../components/Card'
import { PrototypePageHeader } from '../components/PrototypePageHeader'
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

  const reconcileIssueTexts = useMemo(() => {
    if (!reconcile || reconcileIssues === 0) return [] as string[]
    const items: string[] = []
    if (reconcile.report_landed_missing_log > 0) {
      items.push(
        ui.reconcileReportMissingLog.replace(
          '{n}',
          formatInt(reconcile.report_landed_missing_log),
        ),
      )
    }
    if (reconcile.log_paths_missing_on_disk > 0) {
      items.push(
        ui.reconcileLogMissingDisk.replace(
          '{n}',
          formatInt(reconcile.log_paths_missing_on_disk),
        ),
      )
    }
    if (reconcile.disk_batch_dirs_not_in_log > 0) {
      items.push(
        ui.reconcileOrphanDisk.replace('{n}', formatInt(reconcile.disk_batch_dirs_not_in_log)),
      )
    }
    return items
  }, [reconcile, reconcileIssues, ui])

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden p-[22px]">
      <div className="shrink-0">
        <PrototypePageHeader
          title={ui.pageTitle}
          description={ui.pageBody}
          showExpandableNote={false}
          actions={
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
          }
        />
        {error ? (
          <div className="-mt-3 rounded border border-warn/40 bg-warn/10 px-3 py-2 text-il-meta text-warn">
            {ui.loadErrorTitle}：{error}
          </div>
        ) : null}
      </div>

      {kpi ? (
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-[8px] border border-border-light bg-white px-3 py-2 text-il-page-desc leading-relaxed text-text-2">
          <span>
            <span className="text-text-3">{ui.kpiSummaryRowsIn}</span>{' '}
            <span className="font-semibold tabular-nums text-text">{formatInt(kpi.total_rows)}</span>
          </span>
          <span className="text-border-light" aria-hidden>
            |
          </span>
          <span>
            <span className="text-text-3">{ui.kpiSummaryRowsOut}</span>{' '}
            <span className="font-semibold tabular-nums text-text">{formatInt(kpi.rows_written)}</span>
          </span>
          <span className="text-border-light" aria-hidden>
            |
          </span>
          <button
            type="button"
            className="text-left hover:underline"
            title={ui.kpiGoSessionsTitle}
            onClick={() => scrollToSection(sessionsSectionRef.current)}
          >
            <span className="text-text-3">{ui.kpiSummaryLatest}</span>{' '}
            <span className="font-semibold text-accent">{formatLoadTime(kpi.latest_load_time)}</span>
          </button>
          <span className="text-border-light" aria-hidden>
            |
          </span>
          <span
            className="min-w-0 flex-1 truncate font-mono text-il-meta text-text"
            title={odsDir || undefined}
          >
            <span className="text-text-3">{ui.kpiSummaryPath}</span> {odsDir || ui.odsDirUnknown}
          </span>
          {odsDir ? (
            <button
              type="button"
              className="shrink-0 text-il-meta text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-60 disabled:no-underline"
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
      ) : (
        <div className="shrink-0 rounded-[8px] border border-border-light bg-white px-3 py-2 text-il-page-desc text-text-3">
          {busy ? ui.loading : ui.emptyKpi}
        </div>
      )}
      {odsDirOpenError ? (
        <p className="shrink-0 text-il-meta text-warn">{odsDirOpenError}</p>
      ) : null}
      {kpi?.truncated ? (
        <p className="shrink-0 text-il-meta text-warn">
          {ui.truncatedHint
            .replace('{scanned}', formatInt(kpi.scanned_sessions))
            .replace('{limit}', formatInt(kpi.scan_limit))}
        </p>
      ) : null}

      {storage ? (
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-[8px] border border-border-light bg-white px-3 py-2 text-il-page-desc leading-relaxed text-text-2">
          <span title={storage.exists ? undefined : ui.storageMissingDir}>
            <span className="text-text-3">{ui.kpiSummaryDiskBytes}</span>{' '}
            <span className="font-semibold tabular-nums text-text">
              {storage.total_bytes_label || formatBytes(storage.total_bytes)}
            </span>
            {storage.exists ? (
              <span className="text-text-3">
                {' '}
                · {ui.storageManifests.replace('{n}', formatInt(storage.manifest_file_count))}
              </span>
            ) : null}
          </span>
          <span className="text-border-light" aria-hidden>
            |
          </span>
          <span>
            <span className="text-text-3">{ui.kpiSummaryDiskFiles}</span>{' '}
            <span className="font-semibold tabular-nums text-text">
              {formatInt(storage.parquet_file_count)}
            </span>
          </span>
          <span className="text-border-light" aria-hidden>
            |
          </span>
          <span>
            <span className="text-text-3">{ui.kpiSummaryDiskBatches}</span>{' '}
            <span className="font-semibold tabular-nums text-text">
              {formatInt(storage.batch_dir_count)}
            </span>
          </span>
          {reconcile ? (
            <>
              <span className="text-border-light" aria-hidden>
                |
              </span>
              {reconcileIssues === 0 ? (
                <span className="text-text-3">{ui.kpiSummaryReconcileOk}</span>
              ) : (
                <>
                  <span className="min-w-0 text-warn">
                    {reconcileIssueTexts.join('；')}
                  </span>
                  <button
                    type="button"
                    className="shrink-0 text-il-meta text-accent hover:underline"
                    onClick={() => props.onNav('import_wizard_history')}
                  >
                    {ui.reconcileOpenLedger}
                  </button>
                </>
              )}
              {reconcile.error?.message ? (
                <span className="min-w-0 text-warn">
                  {reconcile.error.message}
                  {reconcile.error.detail ? `（${reconcile.error.detail}）` : ''}
                </span>
              ) : null}
            </>
          ) : null}
        </div>
      ) : (
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-[8px] border border-border-light bg-white px-3 py-2 text-il-page-desc leading-relaxed text-text-2">
          <span className="text-text-3">{busy ? ui.loading : ui.storageMissingDir}</span>
          {reconcile ? (
            <>
              <span className="text-border-light" aria-hidden>
                |
              </span>
              {reconcileIssues === 0 ? (
                <span className="text-text-3">{ui.kpiSummaryReconcileOk}</span>
              ) : (
                <>
                  <span className="min-w-0 text-warn">
                    {reconcileIssueTexts.join('；')}
                  </span>
                  <button
                    type="button"
                    className="shrink-0 text-il-meta text-accent hover:underline"
                    onClick={() => props.onNav('import_wizard_history')}
                  >
                    {ui.reconcileOpenLedger}
                  </button>
                </>
              )}
            </>
          ) : null}
        </div>
      )}
      {storage?.truncated ? (
        <p className="shrink-0 text-il-meta text-warn">{ui.storageScanTruncated}</p>
      ) : null}
      {storage?.error?.message ? (
        <p className="shrink-0 text-il-meta text-warn">
          {ui.storageError}：{storage.error.message}
          {storage.error.detail ? `（${storage.error.detail}）` : ''}
        </p>
      ) : null}

      <div
        ref={sessionsSectionRef}
        className="flex min-h-0 min-w-0 flex-1 flex-col rounded-[10px] scroll-mt-3"
      >
        <Card
          title={ui.sessionsTitle}
          compact
          className="!mb-0 !pb-0 flex min-h-[200px] min-w-0 flex-1 flex-col overflow-hidden"
          bodyClassName="flex min-h-0 flex-1 flex-col !p-0"
        >
          {/* 条件区固定；仅下方表格区滚动（对齐 ODS 数据管理） */}
          <div className="shrink-0 space-y-1.5 border-b border-border-light px-4 pb-2.5">
            <p className="text-il-meta text-text-3">
              {selectedTableType ? ui.sessionsHintFiltered : ui.sessionsHint}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="shrink-0 text-il-meta text-text-3">{ui.filterTableTypeLabel}</span>
              <div
                className="flex min-w-0 flex-wrap items-center gap-1.5"
                role="group"
                aria-label={ui.filterTableTypeLabel}
              >
                <button
                  type="button"
                  aria-pressed={selectedTableType == null}
                  title={ui.filterAllTitle}
                  className={[
                    'inline-flex shrink-0 items-center gap-1 rounded-[7px] border px-2.5 py-1 text-il-input transition-colors',
                    selectedTableType == null
                      ? 'border-accent/50 bg-accent/5 text-accent'
                      : 'border-border bg-white text-text-2 hover:border-accent hover:text-accent',
                  ].join(' ')}
                  onClick={() => setSelectedTableType(null)}
                >
                  <span>{ui.filterAll}</span>
                  <span className="tabular-nums text-text-3">{formatInt(sessions.length)}</span>
                </button>
                {tableTypes.map((row) => {
                  const selected = selectedTableType === row.table_type
                  const countLabel = formatInt(Number(row.session_count) || 0)
                  return (
                    <button
                      key={row.table_type}
                      type="button"
                      aria-pressed={selected}
                      title={
                        selected
                          ? `${row.table_type} · ${ui.filterSelectedHint}`
                          : row.table_type
                      }
                      className={[
                        'inline-flex max-w-[14rem] shrink-0 items-center gap-1 rounded-[7px] border px-2.5 py-1 text-il-input transition-colors',
                        selected
                          ? 'border-accent/50 bg-accent/5 text-accent'
                          : 'border-border bg-white text-text-2 hover:border-accent hover:text-accent',
                      ].join(' ')}
                      onClick={() => selectTableType(row.table_type)}
                    >
                      <span className="min-w-0 truncate">{row.title}</span>
                      <span className="shrink-0 tabular-nums text-text-3">{countLabel}</span>
                    </button>
                  )
                })}
              </div>
            </div>
            {tableTypes.length === 0 ? (
              <p className="text-il-meta text-text-3">
                {busy ? ui.loading : ui.emptyTableTypes}
              </p>
            ) : null}
          </div>
          {sessions.length === 0 ? (
            <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-10 text-center text-il-page-desc text-text-3">
              {busy ? ui.loading : ui.emptySessions}
            </div>
          ) : filteredSessions.length === 0 ? (
            <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-10 text-center text-il-page-desc text-text-3">
              {ui.filterEmptySessions}
            </div>
          ) : (
            <div className="min-h-0 w-full flex-1 overflow-auto">
              <table className="w-max min-w-full border-collapse text-left text-il-page-desc">
                <thead className="sticky top-0 z-[1] bg-[#f5f8fc] text-text-2 shadow-sm">
                  <tr>
                    <th
                      className="w-10 whitespace-nowrap border-b border-border-light px-2.5 py-2 text-center font-medium tabular-nums first:pl-4 last:pr-4"
                      title={ui.colRowNoTitle}
                    >
                      {ui.colRowNo}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium first:pl-4 last:pr-4">
                      {ui.colSessionId}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium first:pl-4 last:pr-4">
                      {ui.colBatchId}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium first:pl-4 last:pr-4">
                      {ui.colLoadTime}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium tabular-nums first:pl-4 last:pr-4">
                      {ui.colRows}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium tabular-nums first:pl-4 last:pr-4">
                      {ui.colRowsWritten}
                    </th>
                    <th
                      className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium tabular-nums first:pl-4 last:pr-4"
                      title={ui.colRowsDeltaTitle}
                    >
                      {ui.colRowsDelta}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium tabular-nums first:pl-4 last:pr-4">
                      {ui.colFiles}
                    </th>
                    <th
                      className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium tabular-nums first:pl-4 last:pr-4"
                      title={ui.colTableTypesTitle}
                    >
                      {ui.colTableTypes}
                    </th>
                    <th className="whitespace-nowrap border-b border-border-light px-2.5 py-2 font-medium first:pl-4 last:pr-4">
                      {ui.colAction}
                    </th>
                  </tr>
                </thead>
                <tbody className="text-text">
                  {filteredSessions.map((s, rowIndex) => {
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
                        <tr className="border-b border-border-light/80 hover:bg-[#fafbfc]">
                          <td className="w-10 whitespace-nowrap px-2.5 py-2 text-center tabular-nums text-text-3 first:pl-4 last:pr-4">
                            {rowIndex + 1}
                          </td>
                          <td
                            className="max-w-[16rem] truncate px-2.5 py-2 first:pl-4 last:pr-4"
                            title={s.session_id}
                          >
                            {s.session_id || '—'}
                          </td>
                          <td
                            className="max-w-[12rem] truncate px-2.5 py-2 first:pl-4 last:pr-4"
                            title={s.batch_id}
                          >
                            {s.batch_id}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 first:pl-4 last:pr-4">
                            {formatLoadTime(s.load_time)}
                          </td>
                          <td className="px-2.5 py-2 tabular-nums first:pl-4 last:pr-4">
                            {formatInt(s.total_rows)}
                          </td>
                          <td className="px-2.5 py-2 tabular-nums first:pl-4 last:pr-4">
                            {formatInt(s.rows_written)}
                          </td>
                          <td
                            className="px-2.5 py-2 tabular-nums first:pl-4 last:pr-4"
                            title={deltaHint}
                          >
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
                          <td className="px-2.5 py-2 tabular-nums first:pl-4 last:pr-4">
                            {formatInt(s.file_count)}
                          </td>
                          <td
                            className="px-2.5 py-2 tabular-nums first:pl-4 last:pr-4"
                            title={s.table_types.join(', ')}
                          >
                            {formatInt(s.table_type_count)}
                          </td>
                          <td className="px-2.5 py-2 first:pl-4 last:pr-4">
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
                            <td colSpan={11} className="px-2.5 py-2 first:pl-4 last:pr-4">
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
                                            <td className="px-1.5 py-1 text-il-meta">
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
