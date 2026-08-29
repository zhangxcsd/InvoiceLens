/// <reference lib="webworker" />
/**
 * 格式预检：在 Worker 中读取文件并解析 .xlsx，避免主线程长时间阻塞触发浏览器「页面无响应」。
 * 仅返回表名 + 目标表首行表头；读完后丢弃 ArrayBuffer 引用。
 */

import type { XlsxPrecheckWorkerRequest, XlsxPrecheckWorkerResponse } from './xlsxFormatPrecheckWorkerTypes'

function normalizeColName(s: unknown): string {
  if (s == null) return ''
  return String(s).trim().replace(/\s+/g, '')
}

function sheetNameMatchesTarget(sheetName: string, targetKey: string): boolean {
  const n = normalizeColName(sheetName)
  const kn = normalizeColName(targetKey)
  return Boolean(kn && n.includes(kn))
}

function resolveWorksheet(
  sheets: Record<string, import('xlsx').WorkSheet> | undefined,
  sheetName: string,
): import('xlsx').WorkSheet | null {
  if (!sheets) return null
  const direct = sheets[sheetName]
  if (direct) return direct
  const target = normalizeColName(sheetName)
  if (!target) return null
  for (const key of Object.keys(sheets)) {
    if (normalizeColName(key) === target) return sheets[key] ?? null
  }
  return null
}

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope

ctx.onmessage = async (ev: MessageEvent<XlsxPrecheckWorkerRequest>) => {
  const { file, targetKeys } = ev.data ?? ({} as XlsxPrecheckWorkerRequest)
  let buffer: ArrayBuffer | null = null
  try {
    if (!file || typeof (file as File).arrayBuffer !== 'function') {
      const fail: XlsxPrecheckWorkerResponse = { ok: false, error: '缺少文件' }
      ctx.postMessage(fail)
      return
    }

    // 在 Worker 内读入，主线程不持有大缓冲
    buffer = await file.arrayBuffer()

    const XLSX = await import('xlsx')
    let sheetNames: string[] = []
    try {
      const slim = XLSX.read(buffer, { type: 'array', bookSheets: true })
      sheetNames = [...(slim.SheetNames ?? [])]
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const fail: XlsxPrecheckWorkerResponse = { ok: false, error: `无法读取工作表列表（${msg}）` }
      ctx.postMessage(fail)
      return
    }

    const toInspect = sheetNames.filter((sn) =>
      (targetKeys ?? []).some((k) => sheetNameMatchesTarget(sn, k)),
    )
    const headersBySheet: Record<string, unknown[]> = {}
    const unreadableSheets: string[] = []

    for (const name of toInspect) {
      try {
        const partial = XLSX.read(buffer, { type: 'array', sheets: name, sheetRows: 8 })
        const ws = resolveWorksheet(partial.Sheets, name)
        if (!ws) {
          unreadableSheets.push(name)
          continue
        }
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as unknown[][]
        headersBySheet[name] = [...(rows[0] ?? [])]
      } catch {
        unreadableSheets.push(name)
      }
    }

    // 尽早丢掉大缓冲引用，便于 Worker 内 GC
    buffer = null

    const ok: XlsxPrecheckWorkerResponse = {
      ok: true,
      sheetNames,
      headersBySheet,
      unreadableSheets,
    }
    ctx.postMessage(ok)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const fail: XlsxPrecheckWorkerResponse = { ok: false, error: msg }
    ctx.postMessage(fail)
  } finally {
    buffer = null
  }
}

export {}
