import { useMemo } from 'react'
import type { PickedExcel } from '../components/UploadZone'
import { zhCN as t } from '../copy/zh-CN'
import {
  formatQueueByteSize,
  QUEUE_LARGE_FILE_REFERENCE_MB,
  summarizeQueueFileSizes,
} from './queueFolderSummary'

export function FormatCheckQueueSizeSummary(props: {
  queue: PickedExcel[]
  maxUploadMb: number
}) {
  const summary = useMemo(
    () => summarizeQueueFileSizes(props.queue, props.maxUploadMb),
    [props.queue, props.maxUploadMb],
  )
  const capMb = Math.max(1, Math.floor(Number(props.maxUploadMb)) || 1)
  const sameThreshold = capMb === QUEUE_LARGE_FILE_REFERENCE_MB

  if (props.queue.length === 0) return null

  const mainLine = t.importUpload.formatCheckQueueSizeMain
    .replace('{count}', String(summary.fileCount))
    .replace('{total}', formatQueueByteSize(summary.totalBytes))

  const largestLine =
    summary.largest != null
      ? t.importUpload.formatCheckQueueSizeLargest
          .replace('{name}', summary.largest.name)
          .replace('{size}', formatQueueByteSize(summary.largest.bytes))
      : null

  const largeUnifiedLine = sameThreshold
    ? t.importUpload.formatCheckQueueLargeUnified
        .replace('{mb}', String(QUEUE_LARGE_FILE_REFERENCE_MB))
        .replace('{count}', String(summary.largeAtReferenceMbCount))
    : null

  const largeAt50Line = !sameThreshold
    ? t.importUpload.formatCheckQueueLargeAt50
        .replace('{count}', String(summary.largeAtReferenceMbCount))
    : null

  const overCapLine =
    !sameThreshold && capMb !== QUEUE_LARGE_FILE_REFERENCE_MB
      ? t.importUpload.formatCheckQueueOverUploadCap
          .replace('{mb}', String(capMb))
          .replace('{count}', String(summary.overUploadCapCount))
      : null

  const warnLarge =
    summary.largeAtReferenceMbCount > 0 || summary.overUploadCapCount > 0

  return (
    <div
      className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[7px] border border-border-light bg-[#f7fafc] px-2.5 py-1.5 text-il-meta leading-snug text-text-2"
      role="status"
    >
      <span>{mainLine}</span>
      {largestLine ? (
        <>
          <span className="text-text-3" aria-hidden>
            ·
          </span>
          <span className="min-w-0 truncate" title={summary.largest?.name}>
            {largestLine}
          </span>
        </>
      ) : null}
      {largeUnifiedLine ? (
        <>
          <span className="text-text-3" aria-hidden>
            ·
          </span>
          <span className={warnLarge ? 'font-medium text-warn' : 'text-text-3'}>{largeUnifiedLine}</span>
        </>
      ) : null}
      {largeAt50Line ? (
        <>
          <span className="text-text-3" aria-hidden>
            ·
          </span>
          <span className={summary.largeAtReferenceMbCount > 0 ? 'font-medium text-warn' : 'text-text-3'}>
            {largeAt50Line}
          </span>
        </>
      ) : null}
      {overCapLine ? (
        <>
          <span className="text-text-3" aria-hidden>
            ·
          </span>
          <span className={summary.overUploadCapCount > 0 ? 'font-medium text-danger' : 'text-text-3'}>
            {overCapLine}
          </span>
        </>
      ) : null}
    </div>
  )
}
