/** 格式预检 Worker 与主线程共用的消息类型（独立文件，避免主线程 import Worker 脚本） */

export type XlsxPrecheckWorkerRequest = {
  /** 由 Worker 自行 arrayBuffer，避免主线程读大文件卡死 */
  file: File
  targetKeys: string[]
}

export type XlsxPrecheckWorkerResponse =
  | {
      ok: true
      sheetNames: string[]
      /** 命中目标的工作表 → 首行表头单元格 */
      headersBySheet: Record<string, unknown[]>
      unreadableSheets: string[]
    }
  | { ok: false; error: string }
