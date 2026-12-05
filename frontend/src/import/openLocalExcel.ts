import { postOpenLocalFile } from '../config/localApi'
import { zhCN as t } from '../copy/zh-CN'

/** 用本机默认程序打开 Excel；无绝对路径时若有浏览器 File 则触发下载。 */
export async function openLocalExcelFile(opts: {
  absolutePath?: string
  file?: File
  fileName?: string
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const abs = (opts.absolutePath ?? '').trim()
  if (abs) {
    try {
      const r = await postOpenLocalFile({ path: abs })
      if (!r.ok) {
        return {
          ok: false,
          message: t.importUpload.sheetCoverageOpenFileFailed.replace(
            /\{reason\}/g,
            r.error?.message || r.error?.detail || '未知错误',
          ),
        }
      }
      return { ok: true }
    } catch (e) {
      return {
        ok: false,
        message: t.importUpload.sheetCoverageOpenFileFailed.replace(
          /\{reason\}/g,
          e instanceof Error ? e.message : String(e),
        ),
      }
    }
  }

  if (opts.file) {
    const url = URL.createObjectURL(opts.file)
    try {
      const a = document.createElement('a')
      a.href = url
      a.download = opts.fileName || opts.file.name || 'workbook.xlsx'
      a.rel = 'noopener'
      document.body.appendChild(a)
      a.click()
      a.remove()
    } finally {
      URL.revokeObjectURL(url)
    }
    return { ok: true }
  }

  return {
    ok: false,
    message: t.importUpload.sheetCoverageOpenFileFailed.replace(
      /\{reason\}/g,
      t.importUpload.sheetCoverageOpenFileNeedPath,
    ),
  }
}

export function localExcelOpenKey(absolutePath?: string, fileName?: string): string {
  const abs = (absolutePath ?? '').trim()
  if (abs) return abs
  return `download:${(fileName ?? '').trim() || 'file'}`
}
