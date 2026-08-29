import type { PickedExcel } from '../components/UploadZone'

/**
 * 历史能力：从「格式预检」页带入「数据导入」的队列与检测状态（产品已弱化，UI 不再触发）。
 * `targetSheetKeys` 为**已通过格式检测**的 Sheet 范围；上传页仅允许在该集合内**缩小**勾选，不得扩大，避免未检测的 Sheet 进入导入。
 */
export type ImportWizardHandoff = {
  queue: PickedExcel[]
  targetSheetKeys: string[]
  maxUploadMb: number
}
