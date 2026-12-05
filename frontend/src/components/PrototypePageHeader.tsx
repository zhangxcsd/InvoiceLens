import type { ReactNode } from 'react'
import { useState } from 'react'

/** plain / compact：页顶与折叠说明统一为注释档（il-meta）；callout：浅蓝提示条 */
export type PrototypePageHeaderBodyTone = 'plain' | 'callout' | 'compact'

const DEFAULT_EXPAND_LABEL = '查看更多说明'
const DEFAULT_COLLAPSE_LABEL = '收起说明'

type PrototypePageHeaderProps = {
  title: string
  /**
   * 页顶常驻短说明。若同时提供 note 且开启折叠：description 常驻，仅 note 可展开。
   * 若只有 description 且开启折叠：整段收入「查看更多说明」。
   */
  description?: string
  descriptionTone?: PrototypePageHeaderBodyTone
  /** 可折叠补充说明；有 description 时不与之合并 */
  note?: string
  /** 展开后正文的展示样式；默认 compact */
  noteTone?: PrototypePageHeaderBodyTone
  /** 不传或空字符串则不展示角标（如主体库等已接后端数据的页面） */
  badgeText?: string
  expandLabel?: string
  collapseLabel?: string
  actions?: ReactNode
  /** 为 false 时不折叠，description 常驻展示（默认 true） */
  showExpandableNote?: boolean
}

function renderBody(text: string, t: PrototypePageHeaderBodyTone): ReactNode {
  // 说明注释满宽铺开，避免 max-w 造成右侧留白与提前断行（见 docs/frontend-typography.md §7.2）
  const widthCls = 'w-full max-w-none'

  if (t === 'callout') {
    return (
      <div
        className={[
          'mt-2 rounded-sm border border-[#c8dff7] bg-[#f0f7ff] px-2.5 py-1.5 text-il-meta leading-snug text-accent-mid',
          widthCls,
        ].join(' ')}
      >
        {text}
      </div>
    )
  }
  // plain 与 compact 同为注释档：字号/字色一致，仅语义别名保留兼容
  return (
    <p className={['mt-2 text-il-meta leading-relaxed text-text-3', widthCls].join(' ')}>
      {text}
    </p>
  )
}

export function PrototypePageHeader(props: PrototypePageHeaderProps) {
  const [showTips, setShowTips] = useState(false)
  const collapsible = props.showExpandableNote !== false
  const expand = (props.expandLabel ?? '').trim() || DEFAULT_EXPAND_LABEL
  const collapse = (props.collapseLabel ?? '').trim() || DEFAULT_COLLAPSE_LABEL

  const desc = (props.description ?? '').trim()
  const noteRaw = (props.note ?? '').trim()
  const noteTone = props.noteTone ?? 'compact'
  // 同时有 description + note：常驻短说明，只折叠 note；仅有其中一项时仍整段可折叠
  const staticDesc = !collapsible ? desc : noteRaw && desc ? desc : ''
  const collapsibleText = collapsible ? (noteRaw || desc) : ''
  const staticTone = props.descriptionTone ?? 'plain'
  const showToggle = collapsible && collapsibleText.length > 0

  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-il-page-title font-semibold text-text">{props.title}</h1>
          {props.badgeText ? (
            <span className="rounded border border-[#c8dff7] bg-[#f0f7ff] px-2 py-0.5 text-il-soon font-semibold text-accent">
              {props.badgeText}
            </span>
          ) : null}
          {showToggle ? (
            <button
              type="button"
              className="text-il-meta text-accent hover:underline"
              onClick={() => setShowTips((v) => !v)}
              aria-expanded={showTips}
            >
              {showTips ? collapse : expand}
            </button>
          ) : null}
        </div>
        {props.actions ? <div className="flex shrink-0 items-center gap-2">{props.actions}</div> : null}
      </div>
      {staticDesc ? renderBody(staticDesc, staticTone) : null}
      {showTips && collapsibleText ? renderBody(collapsibleText, noteTone) : null}
    </div>
  )
}
