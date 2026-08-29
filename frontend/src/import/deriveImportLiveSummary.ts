import type { ImportEvent, ImportStage } from './eventTypes'

/** 无心跳超过该秒数则提示可能卡住 */
export const IMPORT_STALL_THRESHOLD_SEC = 75

export type ImportLiveSummary = {
  running: boolean
  elapsedSec: number
  lastActiveSecAgo: number | null
  stalled: boolean
  fileName?: string
  sheet?: string
  stage?: ImportStage | string
  stageLabel?: string
  rowsProcessed?: number
  rowsTotal?: number
  rowsWritten?: number
  progressLine?: string
  filesDone?: number
  filesTotal?: number
}

function parseEventTs(ts: string): number | null {
  if (!ts) return null
  const normalized = ts.includes('T') ? ts : ts.replace(' ', 'T')
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function stageLabelZh(stage: string | undefined): string | undefined {
  if (!stage) return undefined
  const map: Record<string, string> = {
    read_excel: '读取 Excel',
    column_preflight: '列预检',
    format_check: '格式校验',
    write_ods: '写入 ODS',
    post_dwd: 'DWD 构建',
  }
  return map[stage] ?? stage
}

function absorbProgressPayload(
  payload: Record<string, unknown>,
  into: Partial<ImportLiveSummary>,
): void {
  if (typeof payload.file_name === 'string') into.fileName = payload.file_name
  if (typeof payload.sheet === 'string') into.sheet = payload.sheet
  if (typeof payload.stage === 'string') {
    into.stage = payload.stage
    into.stageLabel = stageLabelZh(payload.stage)
  }
  if (typeof payload.rows_processed === 'number') into.rowsProcessed = payload.rows_processed
  if (typeof payload.rows_total === 'number') into.rowsTotal = payload.rows_total
  if (typeof payload.rows_written === 'number') into.rowsWritten = payload.rows_written
  if (typeof payload.files_done === 'number') into.filesDone = payload.files_done
  if (typeof payload.files_total === 'number') into.filesTotal = payload.files_total
}

function formatProgressLine(summary: Partial<ImportLiveSummary>): string | undefined {
  const parts: string[] = []
  if (summary.fileName) parts.push(summary.fileName)
  if (summary.sheet) parts.push(summary.sheet)
  if (summary.stageLabel) parts.push(summary.stageLabel)
  const rowPart: string[] = []
  if (summary.rowsProcessed != null) {
    rowPart.push(
      summary.rowsTotal != null
        ? `已处理 ${summary.rowsProcessed}/${summary.rowsTotal} 行`
        : `已处理 ${summary.rowsProcessed} 行`,
    )
  }
  if (summary.rowsWritten != null) {
    rowPart.push(`已写入 ${summary.rowsWritten} 行`)
  }
  if (rowPart.length) parts.push(rowPart.join(' · '))
  if (summary.filesDone != null && summary.filesTotal != null) {
    parts.push(`文件 ${summary.filesDone}/${summary.filesTotal}`)
  }
  return parts.length ? parts.join(' · ') : undefined
}

export function deriveImportLiveSummary(
  events: ImportEvent[],
  opts: { startedAtMs: number; nowMs: number; finished: boolean },
): ImportLiveSummary {
  let lastActiveMs: number | null = null
  const acc: Partial<ImportLiveSummary> = {}

  for (const ev of events) {
    const tsMs = parseEventTs(ev.ts)
    if (tsMs != null) lastActiveMs = tsMs

    if (ev.type === 'session_start') {
      acc.filesTotal = ev.payload.total_files
    }
    if (ev.type === 'file_start') {
      acc.fileName = ev.payload.file_name
      acc.filesTotal = ev.payload.total_files
    }
    if (ev.type === 'file_result' && ev.payload.file_index != null) {
      acc.filesDone = ev.payload.file_index
    }
    if (ev.type === 'sheet_stage') {
      absorbProgressPayload(ev.payload as Record<string, unknown>, acc)
      if (ev.payload.state === 'running') {
        const msg = ev.payload.message
        if (msg && !acc.progressLine) acc.progressLine = msg
      }
    }
    if (ev.type === 'import_heartbeat' || ev.type === 'import_progress') {
      absorbProgressPayload(ev.payload as Record<string, unknown>, acc)
    }
  }

  const elapsedSec = Math.max(0, Math.floor((opts.nowMs - opts.startedAtMs) / 1000))
  let lastActiveSecAgo: number | null = null
  if (lastActiveMs != null) {
    lastActiveSecAgo = Math.max(0, Math.floor((opts.nowMs - lastActiveMs) / 1000))
  }
  const running = !opts.finished
  const stalled =
    running && lastActiveSecAgo != null && lastActiveSecAgo >= IMPORT_STALL_THRESHOLD_SEC

  const progressLine = formatProgressLine(acc) ?? acc.progressLine

  return {
    running,
    elapsedSec,
    lastActiveSecAgo,
    stalled,
    fileName: acc.fileName,
    sheet: acc.sheet,
    stage: acc.stage,
    stageLabel: acc.stageLabel,
    rowsProcessed: acc.rowsProcessed,
    rowsTotal: acc.rowsTotal,
    rowsWritten: acc.rowsWritten,
    progressLine,
    filesDone: acc.filesDone,
    filesTotal: acc.filesTotal,
  }
}

export function formatElapsedZh(totalSec: number): string {
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  if (m <= 0) return `${s}秒`
  return `${m}分${s}秒`
}
