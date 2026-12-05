import { useEffect, useRef } from 'react'

/** 队列行路径：默认省略；聚焦/悬停后可横向滚动继续查看（不只依赖 title 悬停）。 */
export function QueuePathCell(props: {
  pathText: string
  placeholder: string
  missingHint: string
  dense?: boolean
  className?: string
}) {
  const path = props.pathText.trim()
  const hasPath = path.length > 0
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (!el || !hasPath) return
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      el.scrollLeft += e.deltaY
      e.preventDefault()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [hasPath, path])

  if (!hasPath) {
    return (
      <div
        className={[
          'min-w-0 truncate text-left text-text-3',
          props.dense ? 'text-[10px]' : 'text-[11px]',
          props.className,
        ]
          .filter(Boolean)
          .join(' ')}
        title={props.missingHint}
      >
        {props.placeholder}
      </div>
    )
  }

  return (
    <div
      ref={scrollRef}
      tabIndex={0}
      aria-label={path}
      title={path}
      className={[
        'min-w-0 max-w-full cursor-text rounded-sm text-left text-text-2 outline-none',
        'overflow-x-hidden whitespace-nowrap text-ellipsis',
        'hover:overflow-x-auto hover:text-clip',
        'focus:overflow-x-auto focus:text-clip focus:ring-1 focus:ring-accent/35 focus:ring-offset-0',
        props.dense ? 'text-[10px]' : 'text-[11px]',
        props.className,
      ]
        .filter(Boolean)
        .join(' ')}
      onKeyDown={(e) => {
        const el = e.currentTarget
        if (el.scrollWidth <= el.clientWidth) return
        if (e.key === 'ArrowRight') {
          el.scrollLeft += 48
          e.preventDefault()
        } else if (e.key === 'ArrowLeft') {
          el.scrollLeft -= 48
          e.preventDefault()
        } else if (e.key === 'Home') {
          el.scrollLeft = 0
          e.preventDefault()
        } else if (e.key === 'End') {
          el.scrollLeft = el.scrollWidth
          e.preventDefault()
        }
      }}
    >
      {path}
    </div>
  )
}
