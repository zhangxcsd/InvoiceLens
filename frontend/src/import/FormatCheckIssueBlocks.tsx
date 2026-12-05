import { useMemo, useState } from 'react'
import { queueExcelName, type PickedExcel } from '../components/UploadZone'
import { zhCN as t } from '../copy/zh-CN'
import {
  flattenFormatCheckIssues,
  summarizeStructureIssueCounts,
  type FormatCheckIssueRow,
} from './aggregateFormatCheckIssuesByType'
import { OpenLocalExcelName } from './OpenLocalExcelName'
import { openLocalExcelFile } from './openLocalExcel'

function fileNameFromOpenKey(key: string): string {
  return key.startsWith('download:') ? key.slice('download:'.length) : key
}

function structureCountLabel(sheetRows: number, fileLevel: number): string {
  if (sheetRows > 0 && fileLevel > 0) {
    return t.importUpload.formatCheckCountSheetAndFile
      .replace(/\{sheet\}/g, String(sheetRows))
      .replace(/\{file\}/g, String(fileLevel))
      .replace(/\{total\}/g, String(sheetRows + fileLevel))
  }
  if (sheetRows > 0) {
    return t.importUpload.formatCheckCountSheetOnly.replace(/\{sheet\}/g, String(sheetRows))
  }
  if (fileLevel > 0) {
    return t.importUpload.formatCheckCountFileOnly.replace(/\{file\}/g, String(fileLevel))
  }
  return t.importUpload.formatCheckCountSheetOnly.replace(/\{sheet\}/g, '0')
}

function IssueRowsTable(props: {
  rows: FormatCheckIssueRow[]
  tone: 'danger' | 'warn'
  resolveFile: (fileName: string) => { absolutePath?: string; file?: File }
  openingKey: string | null
  onOpen: (key: string, absolutePath?: string, file?: File) => void
}) {
  const { rows, tone, resolveFile, openingKey, onOpen } = props
  if (rows.length === 0) return null

  const headBorder = tone === 'danger' ? 'border-danger/20' : 'border-[#e8dcb0]/80'
  const rowBorder = tone === 'danger' ? 'border-danger/15' : 'border-[#e8dcb0]/60'

  return (
    <div className="max-h-72 overflow-auto rounded-[7px] border border-border-light bg-white/80">
      <table className="w-full min-w-[36rem] border-collapse text-left text-il-meta leading-snug">
        <thead className="sticky top-0 z-[1] bg-[#fafafa]">
          <tr className={`border-b ${headBorder}`}>
            <th className="w-8 whitespace-nowrap px-2 py-1.5 text-right font-semibold text-text-3">
              {t.importUpload.formatCheckColIndex}
            </th>
            <th className="whitespace-nowrap px-2.5 py-1.5 font-semibold text-text">
              {t.importUpload.formatCheckColTypeKey}
            </th>
            <th className="whitespace-nowrap px-2.5 py-1.5 font-semibold text-text">
              {t.importUpload.formatCheckColSheet}
            </th>
            <th className="px-2.5 py-1.5 font-semibold text-text">
              {t.importUpload.formatCheckColDescription}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const resolved = resolveFile(row.fileName)
            return (
              <tr
                key={`${row.typeKey}-${row.fileName}-${row.sheetName}-${i}`}
                className={`border-b ${rowBorder} last:border-b-0`}
              >
                <td className="align-top whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-text-3">
                  {i + 1}
                </td>
                <td className="align-top whitespace-nowrap px-2.5 py-1.5 text-text">
                  {row.typeKey ? (
                    row.typeKey
                  ) : (
                    <span className="text-text-3">{t.importUpload.formatCheckTypeUnclassified}</span>
                  )}
                </td>
                <td className="align-top px-2.5 py-1.5 text-text-2">
                  <OpenLocalExcelName
                    fileName={row.fileName}
                    absolutePath={resolved.absolutePath}
                    file={resolved.file}
                    openingKey={openingKey}
                    onOpen={onOpen}
                  />
                  <span className="text-text-3"> · </span>
                  <span className="break-all">{row.sheetName}</span>
                </td>
                <td className="align-top px-2.5 py-1.5 text-text-2">{row.description}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function FileLevelList(props: { items: string[]; tone: 'danger' | 'warn' }) {
  const { items, tone } = props
  if (items.length === 0) return null
  const border = tone === 'danger' ? 'border-danger/20' : 'border-[#e8dcb0]/80'
  return (
    <div className={`mt-2 border-t ${border} pt-2`}>
      <div className="mb-1 text-il-meta font-medium text-text">
        {t.importUpload.formatCheckFileLevelIssuesWithCount.replace(
          /\{count\}/g,
          String(items.length),
        )}
      </div>
      <ul className="max-h-28 space-y-1 overflow-y-auto text-il-meta leading-relaxed text-text-2">
        {items.map((x, i) => (
          <li key={`file-level-${i}`} className="flex gap-2">
            <span className="w-6 shrink-0 text-right tabular-nums text-text-3">{i + 1}</span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{x}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function FormatCheckIssueBlocks(props: {
  browserIssues: string[]
  yamlIssues: string[]
  /** sheet_mapping 类型 key，用于解析类型列；未命中显示「未归类」 */
  knownSheetKeys?: readonly string[]
  /** 当前导入/预检队列，用于按文件名解析本机路径并双击打开 */
  queue?: readonly PickedExcel[]
}) {
  const { browserIssues, yamlIssues, knownSheetKeys = [], queue = [] } = props
  const [openingKey, setOpeningKey] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)

  const structureAgg = useMemo(
    () => flattenFormatCheckIssues(browserIssues, knownSheetKeys),
    [browserIssues, knownSheetKeys],
  )
  const yamlAgg = useMemo(
    () => flattenFormatCheckIssues(yamlIssues, knownSheetKeys),
    [yamlIssues, knownSheetKeys],
  )

  const resolveFile = (fileName: string) => {
    const row =
      queue.find((r) => queueExcelName(r) === fileName) ||
      queue.find((r) => (r.absolutePath ?? '').replace(/\\/g, '/').endsWith(`/${fileName}`))
    return {
      absolutePath: (row?.absolutePath ?? '').trim() || undefined,
      file: row?.file,
    }
  }

  const openExcel = async (key: string, absolutePath?: string, file?: File) => {
    if (openingKey) return
    setOpeningKey(key)
    setOpenError(null)
    try {
      const r = await openLocalExcelFile({
        absolutePath,
        file,
        fileName: file?.name || fileNameFromOpenKey(key),
      })
      if (!r.ok) setOpenError(r.message)
    } finally {
      setOpeningKey(null)
    }
  }

  if (browserIssues.length === 0 && yamlIssues.length === 0) return null

  return (
    <div className="mb-4 shrink-0 space-y-3">
      {openError ? (
        <div className="rounded-md border border-danger/30 bg-[#fff8f8] px-3 py-2 text-il-meta text-danger">
          {openError}
        </div>
      ) : null}

      {browserIssues.length > 0 ? (
        <div className="rounded-[8px] border border-danger/35 bg-[#fff8f8] p-3">
          <div className="mb-1 text-il-btn font-semibold text-danger">
            {t.importUpload.formatCheckBlockStructure}
          </div>
          <p className="mb-2 text-il-meta text-text-3">{t.importUpload.formatCheckBlockStructureHint}</p>
          <IssueRowsTable
            rows={structureAgg.rows}
            tone="danger"
            resolveFile={resolveFile}
            openingKey={openingKey}
            onOpen={(key, abs, file) => void openExcel(key, abs, file)}
          />
          <FileLevelList items={structureAgg.fileLevel} tone="danger" />
        </div>
      ) : null}

      {yamlIssues.length > 0 ? (
        <div className="rounded-[8px] border border-[#d4b84a]/55 bg-[#fffdf6] p-3">
          <div className="mb-1 text-il-btn font-semibold text-[#7a5f00]">
            {t.importUpload.formatCheckBlockYaml}
          </div>
          <p className="mb-2 text-il-meta text-text-3">{t.importUpload.formatCheckBlockYamlHint}</p>
          <IssueRowsTable
            rows={yamlAgg.rows}
            tone="warn"
            resolveFile={resolveFile}
            openingKey={openingKey}
            onOpen={(key, abs, file) => void openExcel(key, abs, file)}
          />
          <FileLevelList items={yamlAgg.fileLevel} tone="warn" />
          <div className="mt-2 border-t border-[#e8dcb0]/80 pt-2 text-il-meta text-text-3">
            {t.importUpload.formatCheckYamlHelp}
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** 供 App 顶部失败摘要复用，与明细表口径一致 */
export function formatStructureIssueCountLabel(issues: readonly string[]): string {
  const { sheetRows, fileLevel } = summarizeStructureIssueCounts(issues)
  return structureCountLabel(sheetRows, fileLevel)
}
