import { useEffect, useMemo, useState } from 'react'
import { Card } from '../components/Card'
import { queueExcelName, queueExcelSize, type PickedExcel } from '../components/UploadZone'
import { zhCN as t } from '../copy/zh-CN'
import {
  aggregateSheetCoverage,
  aggregateSheetCoverageByPath,
  type AggregatedSheetCoverage,
} from './sheetCoverageScan'
import { isPathDirectQueue } from '../components/UploadZone'
import { OpenLocalExcelName } from './OpenLocalExcelName'
import { openLocalExcelFile } from './openLocalExcel'

export function SheetCoveragePanel(props: {
  queue: PickedExcel[]
  knownSheetKeys: string[]
  disabled?: boolean
}) {
  const { queue, knownSheetKeys, disabled } = props
  const [scanning, setScanning] = useState(false)
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<AggregatedSheetCoverage | null>(null)
  const [scanError, setScanError] = useState<string | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [openingKey, setOpeningKey] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)
  const pathMode = isPathDirectQueue(queue)

  const queueSig = queue
    .map((r) => `${r.absolutePath ?? ''}|${queueExcelName(r)}:${queueExcelSize(r)}`)
    .join('\u0001')
  const keysSig = useMemo(() => knownSheetKeys.map((k) => String(k).trim()).join('\u0001'), [knownSheetKeys])

  useEffect(() => {
    setResult(null)
    setScanError(null)
    setOpenError(null)
    setOpeningKey(null)
  }, [queueSig, keysSig])

  const runScan = async () => {
    if (queue.length === 0 || disabled || scanning) return
    const usePathApi = pathMode || queue.every((r) => Boolean((r.absolutePath ?? '').trim()))
    if (!usePathApi && queue.some((r) => !r.file)) {
      setScanError(t.importUpload.sheetCoverageNeedPathOrFile)
      return
    }
    const total = queue.length
    setScanning(true)
    setScanError(null)
    setOpenError(null)
    setScanProgress({ done: 0, total })
    try {
      const agg = usePathApi
        ? await aggregateSheetCoverageByPath(queue, knownSheetKeys, (done, tot) => {
            setScanProgress({ done, total: tot })
          })
        : await aggregateSheetCoverage(queue, knownSheetKeys, (done, tot) => {
            setScanProgress({ done, total: tot })
          })
      setResult(agg)
    } catch (e) {
      setScanError(e instanceof Error ? e.message : String(e))
      setResult(null)
    } finally {
      setScanning(false)
      setScanProgress(null)
    }
  }

  const openExcel = async (key: string, absolutePath?: string, file?: File) => {
    if (openingKey) return
    setOpeningKey(key)
    setOpenError(null)
    try {
      const r = await openLocalExcelFile({ absolutePath, file, fileName: key })
      if (!r.ok) setOpenError(r.message)
    } finally {
      setOpeningKey(null)
    }
  }

  const keysWithHits = useMemo(() => {
    if (!result) return [] as string[]
    const keys = knownSheetKeys.map((k) => String(k).trim()).filter(Boolean)
    return keys.filter((k) => (result.globalHitsByKey[k] ?? []).length > 0)
  }, [result, keysSig, knownSheetKeys])

  const byTypeTitle =
    result && keysWithHits.length > 0
      ? t.importUpload.sheetCoverageByTypeWithCount.replace(/\{count\}/g, String(keysWithHits.length))
      : t.importUpload.sheetCoverageByType

  const unmatchedTitle =
    result && result.globalUnmatched.length > 0
      ? t.importUpload.sheetCoverageUnmappedWithCount.replace(
          /\{count\}/g,
          String(result.globalUnmatched.length),
        )
      : t.importUpload.sheetCoverageUnmapped

  const showOpenHint =
    Boolean(result) &&
    (pathMode ||
      queue.some((r) => Boolean((r.absolutePath ?? '').trim()) || Boolean(r.file)))

  const resolveFileForName = (fileName: string, absolutePath?: string) => {
    const abs = (absolutePath ?? '').trim()
    const row =
      queue.find((r) => (r.absolutePath ?? '').trim() === abs && abs.length > 0) ||
      queue.find((r) => queueExcelName(r) === fileName)
    return row?.file
  }

  return (
    <Card title={t.importUpload.sheetCoverageCardTitle} className="mb-4 shrink-0">
      <div className="mb-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <p className="m-0 text-il-meta leading-snug text-text-3">{t.importUpload.sheetCoverageCardDesc}</p>
          <button
            type="button"
            className="border-0 bg-transparent p-0 text-il-meta font-medium text-accent hover:underline"
            aria-expanded={helpOpen}
            onClick={() => setHelpOpen((v) => !v)}
          >
            {t.importUpload.sheetCoverageCardHelpLabel}
          </button>
        </div>
        {helpOpen ? (
          <div className="mt-1.5 w-full rounded-md border border-border-light bg-[#fafbfc] px-2.5 py-2 text-il-meta leading-relaxed text-text-3">
            {t.importUpload.sheetCoverageCardHelp}
          </div>
        ) : null}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={queue.length === 0 || disabled || scanning}
          className={[
            'rounded-[7px] border border-accent bg-white px-3 py-1.5 text-il-btn font-medium text-accent hover:bg-[#f0f7ff] disabled:cursor-not-allowed disabled:opacity-60',
            scanning ? 'tabular-nums' : '',
          ].join(' ')}
          onClick={() => void runScan()}
        >
          {scanning && scanProgress
            ? t.importUpload.sheetCoverageScanningWithProgress
                .replace(/\{done\}/g, String(scanProgress.done))
                .replace(/\{total\}/g, String(scanProgress.total))
            : t.importUpload.sheetCoverageScanButton}
        </button>
        {queue.length === 0 ? (
          <span className="text-il-meta text-text-3">{t.importUpload.sheetCoverageNeedQueue}</span>
        ) : pathMode ? (
          <span className="text-il-meta text-text-3">{t.importUpload.sheetCoveragePathQueueHint}</span>
        ) : null}
      </div>

      {scanError ? (
        <div className="mb-3 rounded-md border border-danger/30 bg-[#fff8f8] px-3 py-2 text-il-meta text-danger">
          {scanError}
        </div>
      ) : null}

      {openError ? (
        <div className="mb-3 rounded-md border border-danger/30 bg-[#fff8f8] px-3 py-2 text-il-meta text-danger">
          {openError}
        </div>
      ) : null}

      {result ? (
        <div className="space-y-3">
          <details open className="rounded-[8px] border border-border-light bg-white">
            <summary className="cursor-pointer select-none px-3 py-2 text-il-btn font-semibold text-text">
              {byTypeTitle}
            </summary>
            <div className="border-t border-border-light px-3 py-2">
              <div className="max-h-[min(40vh,320px)] overflow-auto rounded-[8px] border border-border-light">
                <table className="w-full min-w-[520px] border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 z-[1] bg-[#f5f8fc] text-text-2">
                    <tr>
                      <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                        {t.importUpload.sheetCoverageColType}
                      </th>
                      <th className="border-b border-border-light px-2.5 py-1.5 font-medium">
                        {t.importUpload.sheetCoverageColActual}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="text-text-2">
                    {keysWithHits.length === 0 ? (
                      <tr>
                        <td className="px-2.5 py-3 text-text-3" colSpan={2}>
                          {t.importUpload.sheetCoverageByTypeEmpty}
                        </td>
                      </tr>
                    ) : (
                      keysWithHits.map((k) => {
                        const names = result.globalHitsByKey[k] ?? []
                        return (
                          <tr key={k} className="border-b border-border-light/80 last:border-b-0">
                            <td className="align-top whitespace-nowrap px-2.5 py-1.5 font-medium text-text">{k}</td>
                            <td className="px-2.5 py-1.5">
                              <div className="flex flex-wrap gap-1">
                                {names.map((n) => (
                                  <span
                                    key={`${k}-${n}`}
                                    className="rounded border border-border-light bg-[#f7fafc] px-1.5 py-0.5 leading-snug [overflow-wrap:anywhere]"
                                  >
                                    {n}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <p className="mt-1.5 text-il-meta text-text-3">{t.importUpload.sheetCoverageMultiMatchHint}</p>
            </div>
          </details>

          <div>
            {result.globalUnmatched.length === 0 ? (
              <>
                <div className="mb-1.5 text-il-btn font-semibold text-text">{t.importUpload.sheetCoverageUnmapped}</div>
                <div className="rounded-md border border-[#c8dff7] bg-[#f0f7ff] px-3 py-2 text-il-meta text-accent-mid">
                  {t.importUpload.sheetCoverageAllMapped}
                </div>
              </>
            ) : (
              <details open className="rounded-[8px] border border-[#d4b84a]/45 bg-[#fffdf6]">
                <summary className="cursor-pointer select-none px-3 py-2 text-il-btn font-semibold text-text">
                  {unmatchedTitle}
                </summary>
                <div className="max-h-[min(28vh,220px)] overflow-auto border-t border-[#d4b84a]/30 px-3 py-2">
                  <p className="mb-1.5 text-il-meta text-[#7a5f00]">{t.importUpload.sheetCoverageUnmappedHint}</p>
                  {showOpenHint ? (
                    <p className="mb-1.5 text-il-meta text-text-3">
                      {pathMode
                        ? t.importUpload.sheetCoverageOpenFileHint
                        : t.importUpload.sheetCoverageOpenFileNeedPath}
                    </p>
                  ) : null}
                  <ul className="space-y-1 text-il-meta [overflow-wrap:anywhere] text-text-2">
                    {result.globalUnmatched.map((row, i) => (
                      <li key={`${row.file}-${row.sheet}-${i}`} className="flex gap-2">
                        <span className="w-6 shrink-0 text-right tabular-nums text-text-3">
                          {i + 1}
                        </span>
                        <span className="min-w-0">
                          <OpenLocalExcelName
                            fileName={row.file}
                            absolutePath={row.absolutePath}
                            file={resolveFileForName(row.file, row.absolutePath)}
                            openingKey={openingKey}
                            onOpen={(key, abs, file) => void openExcel(key, abs, file)}
                          />
                          <span className="text-text-3"> · </span>
                          <span>{row.sheet}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            )}
          </div>

          <details className="rounded-md border border-border-light bg-[#fafbfc] px-3 py-2">
            <summary className="cursor-pointer select-none text-il-btn font-semibold text-text">
              {t.importUpload.sheetCoveragePerFileDetail}
            </summary>
            <p className="mt-2 text-il-meta leading-relaxed text-text-3">
              {t.importUpload.sheetCoveragePerFileDetailIntro}
            </p>
            {showOpenHint ? (
              <p className="mt-1 text-il-meta text-text-3">
                {pathMode
                  ? t.importUpload.sheetCoverageOpenFileHint
                  : t.importUpload.sheetCoverageOpenFileNeedPath}
              </p>
            ) : null}
            <div className="mt-3 max-h-[min(42vh,320px)] overflow-y-auto pr-1">
              <ul className="space-y-3 text-il-meta text-text-2">
                {result.perFile.map((d) => (
                  <li
                    key={`${d.absolutePath || d.fileName}`}
                    className="border-b border-border-light/80 pb-2 last:border-b-0"
                  >
                    <OpenLocalExcelName
                      fileName={d.fileName}
                      absolutePath={d.absolutePath}
                      file={resolveFileForName(d.fileName, d.absolutePath)}
                      openingKey={openingKey}
                      onOpen={(key, abs, file) => void openExcel(key, abs, file)}
                    />
                    {!d.ok ? (
                      <div className="mt-1 text-danger">{d.error ?? '—'}</div>
                    ) : (
                      <>
                        <div className="mt-1 text-text-3">
                          {t.importUpload.sheetCoverageSheetsInBook}：{d.allSheetNames.join('、') || '—'}
                        </div>
                        {d.unmatchedInFile.length > 0 ? (
                          <div className="mt-1 text-[#8a6d00]">
                            {t.importUpload.sheetCoverageUnmatchedInThisFile}：{d.unmatchedInFile.join('、')}
                          </div>
                        ) : null}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </details>
        </div>
      ) : null}
    </Card>
  )
}
