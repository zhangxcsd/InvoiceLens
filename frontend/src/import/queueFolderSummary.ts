import type { PickedExcel } from '../components/UploadZone'
import { queueExcelName, queueExcelSize } from '../components/UploadZone'

/** 格式预检页「大文件」参考阈值（MB），与单文件上限相同时合并为一行文案 */
export const QUEUE_LARGE_FILE_REFERENCE_MB = 50

export function formatQueueByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export type QueueFileSizeSummary = {
  fileCount: number
  totalBytes: number
  largest: { name: string; bytes: number } | null
  /** 单文件 ≥ QUEUE_LARGE_FILE_REFERENCE_MB */
  largeAtReferenceMbCount: number
  /** 单文件 ≥ uploadCapMb（导入/预检单文件上限） */
  overUploadCapCount: number
}

export function summarizeQueueFileSizes(
  queue: PickedExcel[],
  uploadCapMb: number,
): QueueFileSizeSummary {
  const refBytes = QUEUE_LARGE_FILE_REFERENCE_MB * 1024 * 1024
  const capMb = Math.max(1, Math.floor(Number(uploadCapMb)) || 1)
  const capBytes = capMb * 1024 * 1024

  let totalBytes = 0
  let largeAtReferenceMbCount = 0
  let overUploadCapCount = 0
  let largest: { name: string; bytes: number } | null = null

  for (const row of queue) {
    const bytes = queueExcelSize(row)
    if (!Number.isFinite(bytes) || bytes < 0) continue
    totalBytes += bytes
    if (bytes >= refBytes) largeAtReferenceMbCount += 1
    if (bytes >= capBytes) overUploadCapCount += 1
    const name = queueExcelName(row) || '—'
    if (!largest || bytes > largest.bytes) largest = { name, bytes }
  }

  return {
    fileCount: queue.length,
    totalBytes,
    largest,
    largeAtReferenceMbCount,
    overUploadCapCount,
  }
}

/** 从 webkitRelativePath 取所选文件夹（虚拟根）名称 */
export function folderRootFromPathLabel(pathLabel: string | undefined): string | null {
  const p = (pathLabel ?? '').trim().replace(/\\/g, '/')
  if (!p) return null
  const parts = p.split('/').filter(Boolean)
  if (parts.length < 2) return null
  return parts[0] ?? null
}

export function summarizeQueueFolderSources(queue: PickedExcel[]): {
  roots: string[]
  withRelativePath: number
} {
  const roots = new Set<string>()
  let withRelativePath = 0
  for (const row of queue) {
    const rel = (row.pathLabel ?? '').trim()
    if (rel.includes('/') || rel.includes('\\')) withRelativePath += 1
    const root = folderRootFromPathLabel(row.pathLabel)
    if (root) roots.add(root)
  }
  return {
    roots: [...roots].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    withRelativePath,
  }
}

/** 规范化路径分隔符，去掉末尾斜杠（保留 Windows 盘符如 D:） */
export function normalizePathSlashes(path: string): string {
  let p = String(path || '')
    .trim()
    .replace(/\\/g, '/')
  while (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1)
  return p
}

/** 取文件所在目录（去掉文件名） */
export function parentDirFromAbsolutePath(absolutePath: string): string | null {
  const p = normalizePathSlashes(absolutePath)
  if (!p) return null
  const parts = p.split('/').filter(Boolean)
  if (parts.length >= 2) return parts.slice(0, -1).join('/')
  if (parts.length === 1) return parts[0]!
  return null
}

/**
 * 多条路径的最长公共前缀（按路径段对齐）。
 * 例：D:/a/b/c 与 D:/a/b/d → D:/a/b
 */
export function commonPathPrefix(paths: string[]): string | null {
  const normalized = paths.map(normalizePathSlashes).filter(Boolean)
  if (normalized.length === 0) return null
  const partsList = normalized.map((p) => p.split('/').filter(Boolean))
  let prefix = partsList[0]!
  for (let i = 1; i < partsList.length; i++) {
    const parts = partsList[i]!
    let j = 0
    while (j < prefix.length && j < parts.length && prefix[j] === parts[j]) j += 1
    prefix = prefix.slice(0, j)
    if (prefix.length === 0) return null
  }
  const joined = prefix.join('/')
  if (normalized[0]!.startsWith('/')) return `/${joined}`
  return joined
}

export type PathDirectFolderSummary = {
  /** 公共父路径（或唯一父目录） */
  commonRoot: string
  /** 去重后的直接父目录数 */
  leafFolderCount: number
}

/** 本机绝对路径队列：汇总来源为公共父路径 + 子目录数，避免罗列每个明细文件夹 */
export function summarizePathDirectFolderSources(queue: PickedExcel[]): PathDirectFolderSummary | null {
  const leafDirs = new Set<string>()
  for (const row of queue) {
    const dir = parentDirFromAbsolutePath(row.absolutePath ?? '')
    if (dir) leafDirs.add(dir)
  }
  if (leafDirs.size === 0) return null
  const list = [...leafDirs]
  const commonRoot = commonPathPrefix(list) || list[0]!
  return {
    commonRoot,
    leafFolderCount: list.length,
  }
}
