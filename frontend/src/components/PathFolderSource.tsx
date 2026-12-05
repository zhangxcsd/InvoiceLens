import { useState } from 'react'
import { zhCN } from '../copy/zh-CN'
import {
  postImportPickFolder,
  postImportScanDirectory,
  type ScannedExcelFile,
} from '../config/localApi'
import type { PickedExcel } from './UploadZone'

const t = zhCN

export type PathFolderSourceProps = {
  disabled?: boolean
  onFiles: (files: PickedExcel[]) => void
  onStatus?: (message: string | null) => void
}

function scannedToPicked(files: ScannedExcelFile[]): PickedExcel[] {
  return files.map((f) => ({
    absolutePath: f.path,
    pathLabel: f.path_label || f.path,
    sizeBytes: f.size_bytes,
  }))
}

/**
 * 本机路径选源：系统对话框选目录，或粘贴绝对路径后扫描。
 * 仅把路径交给本地 API，不把 Excel 再上传一份。
 */
export function PathFolderSource(props: PathFolderSourceProps) {
  const { disabled, onFiles, onStatus } = props
  const [pathInput, setPathInput] = useState('')
  const [busy, setBusy] = useState(false)

  const applyScan = async (rootDir: string) => {
    const root = rootDir.trim()
    if (!root) {
      onStatus?.(t.importUpload.pathSourceNeedPath)
      return
    }
    setBusy(true)
    onStatus?.(t.importUpload.pathSourceScanning)
    try {
      const res = await postImportScanDirectory({ rootDir: root, recursive: true })
      if (!res.ok) {
        onStatus?.(res.error?.message || t.importUpload.pathSourceScanFailed)
        return
      }
      const picked = scannedToPicked(res.files ?? [])
      if (picked.length === 0) {
        onStatus?.(
          t.importUpload.pathSourceEmpty.replace(/\{folder\}/g, res.root_dir || root),
        )
        onFiles([])
        return
      }
      onFiles(picked)
      onStatus?.(
        t.importUpload.pathSourceScanned
          .replace(/\{folder\}/g, res.root_dir || root)
          .replace(/\{count\}/g, String(picked.length)),
      )
      setPathInput(res.root_dir || root)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      onStatus?.(`${t.importUpload.pathSourceScanFailed}：${msg}`)
    } finally {
      setBusy(false)
    }
  }

  const onPickFolder = async () => {
    if (disabled || busy) return
    setBusy(true)
    onStatus?.(t.importUpload.pathSourcePicking)
    try {
      const res = await postImportPickFolder()
      if (res.cancelled) {
        onStatus?.(null)
        return
      }
      if (!res.ok || !res.path) {
        onStatus?.(res.error?.message || t.importUpload.pathSourcePickFailed)
        return
      }
      setPathInput(res.path)
      await applyScan(res.path)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      onStatus?.(`${t.importUpload.pathSourcePickFailed}：${msg}`)
      setBusy(false)
    }
  }

  const onScanClick = () => {
    if (disabled || busy) return
    void applyScan(pathInput)
  }

  return (
    <div className="rounded-lg border border-border bg-[#f8fafc] px-3.5 py-3">
      <div className="mb-1.5 text-il-section font-semibold text-text">{t.importUpload.pathSourceTitle}</div>
      <p className="mb-2.5 w-full text-il-meta leading-relaxed text-text-3">{t.importUpload.pathSourceDesc}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="rounded-md border border-accent bg-white px-3 py-1.5 text-il-meta font-medium text-accent disabled:opacity-50"
          disabled={disabled || busy}
          onClick={() => void onPickFolder()}
        >
          {busy ? t.importUpload.pathSourceBusy : t.importUpload.pathSourcePickFolder}
        </button>
        <input
          type="text"
          className="min-w-[220px] flex-1 rounded-md border border-border bg-white px-2.5 py-1.5 text-il-meta text-text outline-none focus:border-accent"
          placeholder={t.importUpload.pathSourcePlaceholder}
          value={pathInput}
          disabled={disabled || busy}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onScanClick()
          }}
        />
        <button
          type="button"
          className="rounded-md border border-border bg-white px-3 py-1.5 text-il-meta text-text-2 disabled:opacity-50"
          disabled={disabled || busy || !pathInput.trim()}
          onClick={onScanClick}
        >
          {t.importUpload.pathSourceScan}
        </button>
      </div>
    </div>
  )
}
