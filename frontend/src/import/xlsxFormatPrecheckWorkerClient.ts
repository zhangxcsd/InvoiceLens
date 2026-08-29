import type {
  XlsxPrecheckWorkerRequest,
  XlsxPrecheckWorkerResponse,
} from './xlsxFormatPrecheckWorkerTypes'

/**
 * 在独立 Worker 中解析 .xlsx 表名与目标表表头。
 * - 将 File 交给 Worker，由 Worker 自行 arrayBuffer + 解析（主线程不读大文件）
 * - 每次调用结束后 terminate Worker，避免多文件连续检测时 Worker 堆残留
 */
export async function parseXlsxHeadersInWorker(
  file: File,
  targetKeys: string[],
  options?: {
    onReadFile?: () => void
    onParseWorkbook?: () => void
  },
): Promise<XlsxPrecheckWorkerResponse> {
  options?.onReadFile?.()
  // 读文件在 Worker 内进行；此处仅提示 UI「即将后台读取/解析」
  options?.onParseWorkbook?.()

  const worker = new Worker(new URL('./xlsxFormatPrecheck.worker.ts', import.meta.url), {
    type: 'module',
  })

  try {
    const result = await new Promise<XlsxPrecheckWorkerResponse>((resolve, reject) => {
      const onMessage = (ev: MessageEvent<XlsxPrecheckWorkerResponse>) => {
        cleanup()
        resolve(ev.data)
      }
      const onError = (err: ErrorEvent) => {
        cleanup()
        reject(new Error(err.message || 'Worker 解析失败'))
      }
      const cleanup = () => {
        worker.removeEventListener('message', onMessage)
        worker.removeEventListener('error', onError)
      }
      worker.addEventListener('message', onMessage)
      worker.addEventListener('error', onError)

      const req: XlsxPrecheckWorkerRequest = { file, targetKeys }
      // File 可结构化克隆到 Worker；不在主线程 arrayBuffer
      worker.postMessage(req)
    })
    return result
  } finally {
    worker.terminate()
  }
}
