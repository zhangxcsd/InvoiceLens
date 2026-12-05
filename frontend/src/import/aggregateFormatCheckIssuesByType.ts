import { sheetNameMatchesTarget } from './formatPrecheckInvoice'

/** 三列表中的一行：类型 key · 工作表 · 未识别描述 */
export type FormatCheckIssueRow = {
  /** sheet_mapping 命中的类型 key；未命中时为空字符串（展示为「未归类」） */
  typeKey: string
  fileName: string
  sheetName: string
  /** 未识别描述（缺字段 / 序号 / YAML 未覆盖等） */
  description: string
}

export type FlattenedFormatCheckIssues = {
  rows: FormatCheckIssueRow[]
  /** 无法归到具体工作表的文件级问题（缺必要表、无法解析等） */
  fileLevel: string[]
}

const SHEET_ISSUE_RE = /^(.+?) · 「([^」]+)」：(.+)$/

/**
 * 物理表名 → 最具体的已知类型 key（最长命中；并列时按中文排序取首个）。
 * 无命中返回空字符串——禁止用物理表名冒充类型 key。
 */
export function resolveSheetTypeKey(
  sheetName: string,
  knownSheetKeys: readonly string[],
): string {
  const hits = knownSheetKeys.filter((k) => sheetNameMatchesTarget(sheetName, k))
  if (hits.length === 0) return ''
  hits.sort((a, b) => b.length - a.length || a.localeCompare(b, 'zh-CN'))
  return hits[0]!
}

/**
 * 将格式预检扁平文案解析为三列行，并按类型 key → 文件名 → 工作表名排序，
 * 便于同类型相邻浏览；不做按 sheet 分组。
 */
export function flattenFormatCheckIssues(
  issues: readonly string[],
  knownSheetKeys: readonly string[] = [],
): FlattenedFormatCheckIssues {
  const rows: FormatCheckIssueRow[] = []
  const fileLevel: string[] = []

  for (const raw of issues) {
    const issue = String(raw ?? '').trim()
    if (!issue) continue
    const m = issue.match(SHEET_ISSUE_RE)
    if (!m) {
      fileLevel.push(issue)
      continue
    }
    const fileName = m[1]!.trim()
    const sheetName = m[2]!.trim()
    const description = m[3]!.trim()
    rows.push({
      typeKey: resolveSheetTypeKey(sheetName, knownSheetKeys),
      fileName,
      sheetName,
      description,
    })
  }

  rows.sort((a, b) => {
    const ak = a.typeKey || '\uffff'
    const bk = b.typeKey || '\uffff'
    return (
      ak.localeCompare(bk, 'zh-CN') ||
      a.fileName.localeCompare(b.fileName, 'zh-CN') ||
      a.sheetName.localeCompare(b.sheetName, 'zh-CN') ||
      a.description.localeCompare(b.description, 'zh-CN')
    )
  })

  return { rows, fileLevel }
}

/** 顶部失败摘要用：把结构问题拆成「工作表明细 / 文件级」，避免总数与表内序号对不上。 */
export function summarizeStructureIssueCounts(issues: readonly string[]): {
  sheetRows: number
  fileLevel: number
  total: number
} {
  const { rows, fileLevel } = flattenFormatCheckIssues(issues)
  return {
    sheetRows: rows.length,
    fileLevel: fileLevel.length,
    total: rows.length + fileLevel.length,
  }
}
