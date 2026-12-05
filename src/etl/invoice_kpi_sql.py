"""概览卡片与票头下钻共用的判定片段。

红票张数、不平账、孤立红票只在这里定义一次。
`dws_build` 聚合与 `/api/dws/kpi-header` 必须引用这些字符串，避免两边各写一套后对不上。
表达式里的表别名固定为 `h`（dwd_inv_header，或已投影出同名列的 CTE）。
"""

from __future__ import annotations

NORM_TAX = "upper(regexp_replace(trim(COALESCE({col}, '')), '[\\s-]+', '', 'g'))"
NET_AMT = "COALESCE(h.net_jshj, h.jshj, 0)"

# 净额为负，或已标成孤立红票。作废与否由 IS_CANCEL 另判。
IS_RED = f"({NET_AMT} < 0 OR COALESCE(h.is_orphan_red, FALSE))"

# 发票状态不是正常，或净额状态为已作废。空状态按正常。
IS_CANCEL = (
    "(coalesce(nullif(trim(cast(h.fpzt AS VARCHAR)), ''), '正常') <> '正常' "
    "OR COALESCE(h.net_calc_status, '') = '已作废')"
)

# 红票张数：红票口径，且排除作废。与 dws_inv_trend.red_cnt 的 FILTER 相同。
IS_RED_INVOICE = f"({IS_RED} AND NOT ({IS_CANCEL}))"

# 不平账：未校验、不平账，以及平账/差异可接受/强制通过以外的状态。
IS_UNBALANCED = "coalesce(h.is_balanced, '未校验') NOT IN ('平账', '差异可接受', '强制通过')"

# 孤立红票。质量计数不排除作废；红票张数会再套 IS_CANCEL。
IS_ORPHAN_RED = "COALESCE(h.is_orphan_red, FALSE)"
