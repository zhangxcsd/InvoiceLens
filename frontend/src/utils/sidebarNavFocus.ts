/**
 * 侧栏焦点态（叶子选中 / 文件夹分支 / 展开中）统一解析。
 * 增删功能组时只改 BRANCH_NAVS + 菜单挂载；焦点样式走本文件，避免各入口手写一套。
 */

export type SidebarFocusKind = 'page' | 'branch' | 'open' | 'idle'

export function resolveSidebarFocus(opts: {
  soon?: boolean
  openable?: boolean
  open?: boolean
  /** 叶子：当前路由页 */
  pageActive?: boolean
  /** 文件夹：子孙路由为当前页 */
  inBranch?: boolean
}): SidebarFocusKind {
  if (opts.soon) return 'idle'
  if (opts.openable) {
    if (opts.inBranch) return 'branch'
    if (opts.open) return 'open'
    return 'idle'
  }
  if (opts.pageActive) return 'page'
  return 'idle'
}

type FocusClasses = {
  row: string
  icon: string
  chevron: string
  weight: string
  hover: string
  ariaCurrent: 'page' | 'true' | undefined
}

/** 二级/三级：叶子与可展开文件夹 */
export function sidebarFocusChildClasses(kind: SidebarFocusKind, opts?: { openable?: boolean; soon?: boolean }): FocusClasses {
  const openable = !!opts?.openable
  const soon = !!opts?.soon
  const weight = openable || kind === 'page' || kind === 'branch' || kind === 'open' ? 'font-medium' : 'font-normal'
  const soonCls = soon ? 'opacity-45 cursor-default hover:bg-transparent hover:text-text-2' : ''

  if (kind === 'page' || kind === 'branch') {
    return {
      row: `border-l-accent bg-[#EBF4FF] text-accent ${soonCls}`.trim(),
      icon: 'opacity-100',
      chevron: 'opacity-70',
      weight,
      hover: '',
      ariaCurrent: kind === 'page' ? 'page' : 'true',
    }
  }
  if (kind === 'open') {
    return {
      row: `border-l-accent/45 bg-[#EBF4FF]/60 text-text ${soonCls}`.trim(),
      icon: 'opacity-100',
      chevron: 'opacity-55',
      weight,
      hover: '',
      ariaCurrent: undefined,
    }
  }
  return {
    row: `border-l-transparent text-text-2 ${soonCls}`.trim(),
    icon: 'opacity-65',
    chevron: 'opacity-40',
    weight,
    hover: soon ? '' : 'hover:bg-[#f5f7ff] hover:text-text',
    ariaCurrent: undefined,
  }
}

/** 一级父菜单（维度管理等） */
export function sidebarFocusParentClasses(kind: SidebarFocusKind): FocusClasses {
  if (kind === 'branch') {
    return {
      row: 'border-l-accent/70 bg-[#EBF4FF]/70 font-semibold text-accent',
      icon: 'opacity-100',
      chevron: 'opacity-70',
      weight: 'font-semibold',
      hover: 'hover:bg-[#EBF4FF] hover:text-accent',
      ariaCurrent: 'true',
    }
  }
  if (kind === 'open') {
    return {
      row: 'border-l-transparent bg-[#e3edf9]/80 font-semibold text-text',
      icon: 'opacity-100',
      chevron: 'opacity-45',
      weight: 'font-semibold',
      hover: 'hover:bg-[#eef4fc] hover:text-text',
      ariaCurrent: undefined,
    }
  }
  return {
    row: 'border-l-transparent font-medium text-text-2',
    icon: 'opacity-60',
    chevron: 'opacity-45',
    weight: 'font-medium',
    hover: 'hover:bg-[#eef4fc] hover:text-text',
    ariaCurrent: undefined,
  }
}
