import {
  isPathDirectQueue,
  queueExcelName,
  queueExcelSize,
  type PickedExcel,
} from '../components/UploadZone'
import { postFormatPrecheck } from '../config/localApi'
import {
  runInvoiceXlsxFormatPrecheck,
  yieldToUi,
  type FieldMappingConfig,
  type FormatPrecheckPhase,
} from './formatPrecheckInvoice'
import { peekOfficeExcelKind } from './importQueueUtils'

export type FormatValidationResult = {
  browserIssues: string[]
  yamlIssues: string[]
}

/** 队列级格式检测阶段（含文件切换） */
export type FormatQueuePhase = FormatPrecheckPhase | 'file_start' | 'peek_header' | 'local_api'

/**
 * 与上传页「格式检测」一致。
 * - 本机路径队列：全部交本地 API `/api/format-precheck`（不上传、不解析到浏览器）
 * - 浏览器 File 队列：仍走 Worker + 可选 header-coverage（兼容旧入口）
 * 仅在调用方显式触发时执行（不自动开检）。
 */
export async function validateImportQueueFormat(params: {
  queue: PickedExcel[]
  targetSheetKeys: string[]
  fieldMappingConfig: FieldMappingConfig
  maxUploadMb: number
  /** 开始处理某一文件时回调（index 从 0 起） */
  onFileStart?: (index: number, total: number, fileName: string, fileSize: number) => void
  /** 单文件内部阶段变化 */
  onPhase?: (phase: FormatQueuePhase, fileName: string) => void
  /** 每处理完队列中的一个文件后回调（done 为已完成个数，含校验失败但已读过的项） */
  onProgress?: (done: number, total: number) => void
}): Promise<FormatValidationResult> {
  const {
    queue,
    targetSheetKeys,
    fieldMappingConfig,
    maxUploadMb,
    onFileStart,
    onPhase,
    onProgress,
  } = params

  if (isPathDirectQueue(queue)) {
    return validateImportQueueFormatByPath({
      queue,
      targetSheetKeys,
      maxUploadMb,
      onFileStart,
      onPhase,
      onProgress,
    })
  }

  const browserIssues: string[] = []
  const yamlIssues: string[] = []

  if (targetSheetKeys.length === 0) {
    browserIssues.push('请至少勾选一个目标 Sheet')
  }

  const total = queue.length
  for (let i = 0; i < total; i++) {
    const row = queue[i]!
    try {
      const f = row.file
      if (!f) {
        browserIssues.push(`${queueExcelName(row) || '未知文件'}：缺少可检测的文件内容`)
        continue
      }
      onFileStart?.(i, total, f.name, f.size)
      onPhase?.('file_start', f.name)
      await yieldToUi()

      const lower = f.name.toLowerCase()
      if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
        browserIssues.push(`${f.name}：仅支持 .xlsx / .xls`)
        continue
      }
      if (f.size === 0) {
        browserIssues.push(`${f.name}：文件为空`)
        continue
      }
      const maxBytes = maxUploadMb * 1024 * 1024
      if (f.size > maxBytes) {
        browserIssues.push(`${f.name}：单文件超过 ${maxUploadMb}MB`)
        continue
      }
      onPhase?.('peek_header', f.name)
      await yieldToUi()
      const kind = await peekOfficeExcelKind(f)
      if (lower.endsWith('.xlsx') && kind !== 'xlsx') {
        browserIssues.push(`${f.name}：文件头与 .xlsx 不符`)
        continue
      }
      if (lower.endsWith('.xls') && kind !== 'xls') {
        browserIssues.push(`${f.name}：文件头与 .xls 不符`)
        continue
      }

      if (targetSheetKeys.length > 0 && lower.endsWith('.xlsx') && kind === 'xlsx') {
        const pre = await runInvoiceXlsxFormatPrecheck(f, targetSheetKeys, fieldMappingConfig, {
          maxUploadMb,
          onPhase: (phase) => onPhase?.(phase, f.name),
        })
        browserIssues.push(...pre.browserIssues)
        yamlIssues.push(...pre.yamlCoverageIssues)
      }
    } finally {
      onProgress?.(i + 1, total)
      await yieldToUi()
      await yieldToUi()
    }
  }

  return { browserIssues, yamlIssues }
}

/** 本机路径直读：逐文件调本地 API，便于 UI 进度；点击「格式检测」后才调用。 */
async function validateImportQueueFormatByPath(params: {
  queue: PickedExcel[]
  targetSheetKeys: string[]
  maxUploadMb: number
  onFileStart?: (index: number, total: number, fileName: string, fileSize: number) => void
  onPhase?: (phase: FormatQueuePhase, fileName: string) => void
  onProgress?: (done: number, total: number) => void
}): Promise<FormatValidationResult> {
  const { queue, targetSheetKeys, maxUploadMb, onFileStart, onPhase, onProgress } = params
  const browserIssues: string[] = []
  const yamlIssues: string[] = []

  if (targetSheetKeys.length === 0) {
    browserIssues.push('请至少勾选一个目标 Sheet')
    return { browserIssues, yamlIssues }
  }

  const total = queue.length
  for (let i = 0; i < total; i++) {
    const row = queue[i]!
    const name = queueExcelName(row)
    const size = queueExcelSize(row)
    const abs = (row.absolutePath ?? '').trim()
    try {
      onFileStart?.(i, total, name, size)
      onPhase?.('file_start', name)
      await yieldToUi()
      onPhase?.('local_api', name)
      await yieldToUi()

      if (!abs) {
        browserIssues.push(`${name || '未知文件'}：缺少本机绝对路径`)
        continue
      }

      const res = await postFormatPrecheck({
        paths: [abs],
        targetSheetKeys,
        maxUploadMb,
      })
      if (!res.ok) {
        browserIssues.push(
          `${name}：本机格式检测失败：${res.error?.message || '未知错误'}`,
        )
        continue
      }
      browserIssues.push(...(res.browser_issues || res.structure_issues || []))
      yamlIssues.push(...(res.yaml_issues || []))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      browserIssues.push(`${name}：本机格式检测异常：${msg}`)
    } finally {
      onProgress?.(i + 1, total)
      await yieldToUi()
    }
  }

  return { browserIssues, yamlIssues }
}
