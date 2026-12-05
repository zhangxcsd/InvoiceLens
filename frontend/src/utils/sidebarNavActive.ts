import type { NavKey } from '../types'

/** 侧栏分组 id：一级父菜单或可展开的二级/三级文件夹 */
export type SidebarBranchId =
  | 'import'
  | 'mapping'
  | 'wizard'
  | 'dim'
  | 'org'
  | 'org_year_scope'
  | 'org_registry'
  | 'org_hier_view'
  | 'org_invoice_align'
  | 'tax'
  | 'dict'
  | 'factory'
  | 'processing'
  | 'quality'
  | 'overview'
  | 'subject_evaluation'
  | 'compare'
  | 'tax_analysis'
  | 'supplier'
  | 'related'
  | 'invoice_behavior'
  | 'finance'
  | 'flags'
  | 'report'
  | 'users'
  | 'settings'

const ORG_HIER_ALIASES = [
  'dim_org_hier_tree',
  'dim_org_manage',
  'dim_org_equity',
  'dim_org_diff',
] as const satisfies readonly NavKey[]

const ORG_YEAR_SCOPE_NAVS = [
  'dim_level1_enterprise_year',
  'dim_enterprise_year_roster',
] as const satisfies readonly NavKey[]

const ORG_REGISTRY_NAVS = [
  'dim_audited_registry',
  'dim_audited_contribution',
] as const satisfies readonly NavKey[]

const ORG_HIER_VIEW_NAVS = [...ORG_HIER_ALIASES] as const satisfies readonly NavKey[]

const ORG_INVOICE_ALIGN_NAVS = [
  'dim_audited_invoice_link',
  'dim_invoice_to_audited_enterprise',
] as const satisfies readonly NavKey[]

/** 企业组织维度下叶子（四分区分区为同级可展开文件夹，不再套「被审企业组织」） */
const ORG_NAVS = [
  'dim_org_sys',
  ...ORG_YEAR_SCOPE_NAVS,
  ...ORG_REGISTRY_NAVS,
  ...ORG_HIER_VIEW_NAVS,
  ...ORG_INVOICE_ALIGN_NAVS,
  'dim_audit_related_library',
  'dim_enterprise_library',
] as const satisfies readonly NavKey[]

const TAX_DIM_NAVS = [
  'dim_tax_lib',
  'dim_tax_risk_define',
  'dim_tax_result',
  'dim_tax_quality',
] as const satisfies readonly NavKey[]

const DICT_NAVS = ['dim_dict', 'dim_subject_category'] as const satisfies readonly NavKey[]

const MAPPING_NAVS = [
  'import_mapping_config',
  'import_mapping_templates',
] as const satisfies readonly NavKey[]

const WIZARD_NAVS = [
  'import_wizard_format_check',
  'import_wizard_upload',
  'import_wizard_history',
  'import_wizard_ods_overview',
  'import_wizard_preview',
] as const satisfies readonly NavKey[]

const PROCESSING_NAVS = [
  'ods_to_dwd_center',
  'dwd_to_dim_center',
  'dwd_data_preview',
  'processing_derived_dim_tasks',
] as const satisfies readonly NavKey[]

const QUALITY_NAVS = [
  'import_quality_overview',
  'import_quality_detail',
  'import_quality_trend',
] as const satisfies readonly NavKey[]

const COMPARE_NAVS = ['compare_rank', 'compare_charts'] as const satisfies readonly NavKey[]

const BRANCH_NAVS: Record<SidebarBranchId, readonly NavKey[]> = {
  import: [...MAPPING_NAVS, ...WIZARD_NAVS, 'import_invoice_export'],
  mapping: MAPPING_NAVS,
  wizard: WIZARD_NAVS,
  dim: [...ORG_NAVS, ...TAX_DIM_NAVS, ...DICT_NAVS, 'dim_version'],
  org: ORG_NAVS,
  org_year_scope: ORG_YEAR_SCOPE_NAVS,
  org_registry: ORG_REGISTRY_NAVS,
  org_hier_view: ORG_HIER_VIEW_NAVS,
  org_invoice_align: ORG_INVOICE_ALIGN_NAVS,
  tax: TAX_DIM_NAVS,
  dict: DICT_NAVS,
  factory: [...PROCESSING_NAVS, 'import_history', ...QUALITY_NAVS],
  processing: PROCESSING_NAVS,
  quality: QUALITY_NAVS,
  overview: ['overview_summary', 'overview_trend', 'overview_tax'],
  subject_evaluation: [
    'health_score',
    'entity_profile',
    ...COMPARE_NAVS,
    'year_over_year_compare',
  ],
  compare: COMPARE_NAVS,
  tax_analysis: [
    'tax_enterprise_structure',
    'tax_in_out_deviation',
    'tax_risk_exposure',
    'goods_category',
  ],
  supplier: [
    'supplier_cr',
    'supplier_top',
    'supplier_new',
    'trade_relationships',
    'counterparty_risk',
  ],
  related: ['related_graph', 'related_pairs', 'related_shell'],
  invoice_behavior: ['red_offset_analysis', 'invoice_timing'],
  finance: ['finance_reconcile', 'finance_diff'],
  flags: ['flags_list', 'flags_rules', 'flags_track', 'flag_detail'],
  report: ['report_config', 'report_templates', 'report_archive'],
  users: ['users_list', 'users_roles', 'users_audit'],
  settings: ['settings_thresholds', 'settings_license', 'settings_instance'],
}

/** 当前页是否落在该侧栏分组的子孙叶子下（用于父级「当前分支」高亮） */
export function sidebarBranchContains(branch: SidebarBranchId, nav: NavKey): boolean {
  return (BRANCH_NAVS[branch] as readonly NavKey[]).includes(nav)
}

/**
 * 增删可展开功能组时：在 BRANCH_NAVS 登记子孙 NavKey，侧栏挂载时传
 * `inBranch: parentInBranch(branchId)`；焦点样式统一见 `sidebarNavFocus.ts`。
 */
export function listSidebarBranchNavs(branch: SidebarBranchId): readonly NavKey[] {
  return BRANCH_NAVS[branch]
}
