import React, { useState } from 'react'

export function Card(props: {
  title?: string
  children: React.ReactNode
  className?: string
  bodyClassName?: string
  /** 更小的卡片内边距与标题下边距，用于表单密集区 */
  compact?: boolean
  /** 标题可点收起/展开（仅当有 title 时生效） */
  collapsible?: boolean
  /** collapsible 时是否默认展开；默认 true */
  defaultOpen?: boolean
}) {
  const pad = props.compact ? 'px-4 py-2.5' : 'px-5 py-[18px]'
  const titleMb = props.compact ? 'mb-1.5' : 'mb-3'
  /** compact 只收紧内边距；标题与默认卡片同级（text-il-card-title），避免同页区块标题字号漂移 */
  const titleCls = 'text-il-card-title font-semibold text-text'
  const [open, setOpen] = useState(props.defaultOpen !== false)

  const body = props.bodyClassName ? (
    <div className={props.bodyClassName}>{props.children}</div>
  ) : (
    props.children
  )

  if (props.collapsible && props.title) {
    return (
      <div
        className={['mb-4 rounded-[10px] border border-border-light bg-white', pad, props.className]
          .filter(Boolean)
          .join(' ')}
      >
        <details
          open={open}
          onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
        >
          {/* 使用浏览器原生 summary 箭头，与页内「已知类型 / 未涵盖 / 浏览器选文件」等 details 一致 */}
          <summary className={['cursor-pointer select-none', titleCls].join(' ')}>{props.title}</summary>
          {open ? <div className={titleMb === 'mb-1.5' ? 'mt-1.5' : 'mt-3'}>{body}</div> : null}
        </details>
      </div>
    )
  }

  return (
    <div
      className={['mb-4 rounded-[10px] border border-border-light bg-white', pad, props.className]
        .filter(Boolean)
        .join(' ')}
    >
      {props.title ? (
        <div className={['flex shrink-0 items-center gap-1', titleMb, titleCls].join(' ')}>{props.title}</div>
      ) : null}
      {body}
    </div>
  )
}
