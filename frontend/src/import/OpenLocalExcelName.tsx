import { zhCN as t } from '../copy/zh-CN'
import { localExcelOpenKey } from './openLocalExcel'

/** 队列/覆盖分析中的文件名：有本机路径可点开，仅浏览器 File 时可下载。 */
export function OpenLocalExcelName(props: {
  fileName: string
  absolutePath?: string
  file?: File | null
  openingKey: string | null
  onOpen: (key: string, absolutePath?: string, file?: File) => void
  className?: string
  /** 可点时是否截断单行（队列列表） */
  truncate?: boolean
}) {
  const { fileName, absolutePath, file, openingKey, onOpen, className, truncate } = props
  const resolvedAbs = (absolutePath ?? '').trim()
  const canOpenLocal = Boolean(resolvedAbs)
  const canDownload = !canOpenLocal && Boolean(file)
  const openable = canOpenLocal || canDownload
  const busyKey = localExcelOpenKey(resolvedAbs, fileName)
  const busy = openingKey === busyKey

  if (!openable) {
    return (
      <span
        className={['font-medium text-text', truncate ? 'truncate' : '[overflow-wrap:anywhere]', className]
          .filter(Boolean)
          .join(' ')}
        title={fileName}
      >
        {fileName}
      </span>
    )
  }

  return (
    <button
      type="button"
      disabled={busy}
      title={
        canOpenLocal
          ? `${t.importUpload.sheetCoverageOpenFileTitle}\n${resolvedAbs}`
          : t.importUpload.sheetCoverageOpenFileDownloadTitle
      }
      className={[
        'border-0 bg-transparent p-0 text-left font-medium text-accent hover:underline disabled:cursor-wait disabled:opacity-70',
        truncate ? 'block max-w-full truncate' : '[overflow-wrap:anywhere]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={(e) => {
        // 单击不打开，避免长列表误触；保留焦点/悬停提示
        e.preventDefault()
      }}
      onDoubleClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (busy) return
        onOpen(busyKey, resolvedAbs || undefined, file || undefined)
      }}
    >
      {busy ? t.importUpload.sheetCoverageOpenFileOpening : fileName}
    </button>
  )
}
