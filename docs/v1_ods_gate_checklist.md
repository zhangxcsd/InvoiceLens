# v1.0.x 数据闸门验收清单

目标：在往上做 DWD / DWS / 模型之前，先回答一句——**这批发票进 ODS 后，我敢不敢信？**  
再往上走时，同样用闸门回答：**ODS→DWD 清洗后，我敢不敢信？**

## 版本号约定（补丁递增）

采用 **`1.0.x`**，小步定版，不轻易跳到 `1.1`：

| 版本 | git tag | 含义 |
|------|---------|------|
| **1.0.0** | `v1.0.0`（历史别名：`v1.0.0-ods-gate`） | Excel → ODS 可导入、可对账、可追溯 |
| **1.0.1** | `v1.0.1` | ODS → DWD 映射/清洗可复跑、头表明细与血缘可核对 |
| **1.0.2+** | `v1.0.2`… | 后续小改进（增量/重洗、拒收口径、专项表等）仍走补丁号 |

重大能力跃迁（如 DWS/规则/模型成为默认交付）再考虑 `1.1.0`。

---

## 1. 数据边界与初始化层级（先划清，再动手）

日常不只是「清演示」，更常见的是**广义初始化/重置**：把运行态拉回干净起点。  
无论哪一层重置，**系统分类数据（A 类）都必须保留或可自动再灌入**；不能把「初始化」做成拆系统。

### 重置层级（由轻到重）

| 层级 | 意图 | 会清什么 | 必须保留 / 自动恢复 |
|------|------|----------|---------------------|
| **R1 清演示** | 验收前去掉联调假票 | B 类演示业务 + `demo_analysis_*` 导入报告 | A 类系统预置；C 类真实试跑默认保留 |
| **R2 清试跑批次** | 某批真实导入不要了 | 指定 `import_batch_id` 的 ODS/DWD/该批报告 | A 类；其他批次不动 |
| **R3 报告目录初始化** | 只要空台账、不动库 | `data/import_reports` 整目录恢复为空（仅 `.gitkeep`） | A/B/C 库内数据都不动 |
| **R4 开发库重建** | 本地库搅乱、可丢全部业务 | 删 `warehouse.duckdb` 后重启 | A 类由 bootstrap 再灌入；**定版/生产勿用** |

「初始化」默认指 **R1～R3 择一或组合**；只有明确说「推倒库」才走 R4。

### A. 应预置 / 保留（系统分类，重置也不丢）

| 类别 | 典型位置 | 为什么保留 |
|------|----------|------------|
| 税收分类编码种子 | `dim_tax_code`、`assets/bootstrap/dim_tax_code_seed.parquet`、`sys_seed_state` | 参考主数据；商品归类 / DWS 类目依赖；不是假发票 |
| 表结构与映射契约 | `config/ddl/*`、`config/field_mapping.yaml`、`config/sheet_mapping.yaml`、`config/dwd_mapping*` | 导入与分层语义的契约；清空等于拆系统 |
| 空库 / 迁移骨架 | DuckDB 空表、迁移脚本 | 保证启动可建库，不含业务票 |
| 监管体系初始模板 | `dim_org_sys` 的 bootstrap 模板（多为停用） | 组织维度字典项，供真实台账选用，不是演示假票 |
| 回归样例资产 | `artifacts/regression/invoice/`（可匿名化） | 固定回归，与运行库业务数据分离 |
| 演示 JSON 资产文件本身 | 如 `property_ledger_seed.json` | 仅作「可再写入」的源文件；**库内**对应 `demo_seed_*` 行可清 |
| 字段映射模板等用户配置（若已定版） | `data/config/` 下非演示覆盖 | 属系统/部署配置，不随 B 类演示假票一起清 |

`purge_demo_analysis_data`（R1）**明确不删除**上表内容。

### B. 可清的演示假数据（R1）

特征：`demo_analysis_` / `demo_seed_` 前缀，或白名单演示税号（含 `MA01DEMO` 等）。

| 内容 | 标识 |
|------|------|
| 假发票头/明细 | `import_batch_id` / `first_import_batch_id` = `demo_analysis_*` |
| 假集团台账 / 贡献 | `row_id` = `demo_seed_reg_*` / `demo_seed_c_*` |
| 演示花名册 / 年度关系 | 演示税号白名单或 `data_source=demo_analysis_seed` |
| 演示审计旗标 | `flag_id` / `analysis_batch` = `demo_analysis_*` |
| 演示 ODS 批次（若有） | `ods_load_log.import_batch_id` LIKE `demo_analysis_%` |
| 演示导入报告 | `data/import_reports/demo_analysis_*`（R3 用 `--reset-import-reports` 整目录清空） |

清除后不影响真实 Excel 导入验收。操作见第 5 节。

### C. 试跑真实批次（R2，按 batch 删）

用真实发票试导入时，使用独立 `import_batch_id`（如 `real_v1_smoke_YYYYMMDD`）。

- **不是**预置主数据，也 **不是** `demo_analysis_` 假数据。
- 删除路径：先 DWD 批次 → 再 ODS 批次（Parquet + manifests + 日志）→ 可选删该批 `import_reports`。
- **不要**为清试跑而 `DROP` 整库或 purge 预置编码。

---

## 2. 范围（v1.0 要什么 / 不要什么）

**要**

- Excel → ODS（Parquet + manifest + `ods_load_log`）可重复跑
- 文件级阻断 / 行级拒收可区分、可定位
- 导入摘要可对账（行数、拒收、警告码）
- 固定回归样例包可复跑（见 `artifacts/regression/invoice/`）

**不要（留给 1.0.1+ / 更高层）**

- 金额/日期强类型与业务清洗（属 DWD，自 **1.0.1** 起验收）
- DWS 聚合、审计规则、分析模型作为闸门必过项
- 把演示假票留在验收库里当「真相」

---

## 3. 验收检查项

### A. 导入稳定性

| # | 检查项 | 通过标准 |
|---|--------|----------|
| A1 | 正常样例全量导入 | `status=success`（或仅可解释的 warn），无未捕获崩溃 |
| A2 | 损坏/无法打开文件 | `file_blocking=true`，跳过该文件，继续处理其余文件 |
| A3 | 单行关键字段异常 | 行级拒收，其余行继续；程序不中断 |
| A4 | 拒收可回溯 | 至少含 `source_excel_file`、`sheet`、`seq_no`、`reason`；有 ranges + samples |

### B. 落盘与血缘

| # | 检查项 | 通过标准 |
|---|--------|----------|
| B1 | Parquet 落盘 | `data/ods/批次=<batch_id>/` 下有对应表类型分片 |
| B2 | Manifest | `data/ods/manifests/批次=<batch_id>/` 可关联到 session |
| B3 | 加载日志 | `ods_load_log` 有本批次/会话行；`detail_json` 可解析 |
| B4 | 字段映射 | 头表/明细关键列（票号、购销方、价税合计、开票日期原值 `kprq` 等）有值或拒收有记录 |

### C. 基础对账（相对源 Excel）

| # | 检查项 | 通过标准 |
|---|--------|----------|
| C1 | 文件数 | 成功文件数 + 阻断文件数 = 投入文件数 |
| C2 | 行数 | ODS 写入行 ≈ 源表有效行 − 拒收行（允许文档化误差） |
| C3 | 金额抽样 | 抽 ≥10 张票：源 Excel 价税合计与 ODS 字符串原值一致（不做类型清洗） |
| C4 | 票号抽样 | 抽 ≥10 张：发票号码/代码与源一致 |
| C5 | 购销方抽样 | 税号/名称抽样一致；空值有拒收或明确告警 |

### D. 回归包

| # | 检查项 | 通过标准 |
|---|--------|----------|
| D1 | `normal` | 全通过 |
| D2 | `abnormal` | 按预期阻断/告警，不静默丢数 |
| D3 | `special` | 专项 sheet 匹配或降级路径可解释 |

样例清单：`artifacts/regression/invoice/case_manifest.json`（需填入真实 `input_files` 后再跑）。

导入摘要字段参考：`artifacts/templates/ods_import_summary_template.json`。

---

## 4. 建议操作顺序

1. **打 tag / 记版本**：ODS 闸门定版 `v1.0.0`；记录所用 `field_mapping` / `sheet_mapping` 版本。
2. **清演示假数据（第 1 节 B 类）**，保留预置主数据（A 类）。
3. **用真实发票小批量导入**（独立 `import_batch_id`，如 `real_v1_smoke_YYYYMMDD`）。
4. **按 A→D 勾选**，导出一份导入摘要 JSON 归档到 `output/` 或批次备注。
5. **通过后再开** ODS→DWD，定版为 **`v1.0.1`**。试跑批次若不要，按第 1 节 C 类按 batch 删。

---

## 5. 初始化 / 清除操作怎么选

先问自己要的是哪一层（见第 1 节 R1～R4），再动手。  
**任何一层都不要清掉 A 类系统预置**；若走 R4，靠 bootstrap 自动恢复 A 类。

### 5.1 R1 清演示假数据（验收前常用）

```text
python scripts/purge_demo_analysis_data.py
```

或 API：`POST /api/demo/purge-analysis-data`  
或前端：**系统设置 · 规则阈值 → 演示数据 → 清除演示数据**。

行为：

- 只删 `demo_analysis_` / `demo_seed_` 及白名单演示税号相关业务行；
- 同步清除 `data/import_reports` 下 `demo_analysis_*` 批次导入报告（真实试跑报告默认保留）；
- 按演示年度重算关系 / DWS，避免聚合残留；
- **保留**税收分类编码等预置主数据（响应字段 `preserved` 可核对）。

可选：

- `--no-refresh` / `{ "refresh_aggregates": false }` 跳过聚合重算；
- `--reset-import-reports` / `{ "reset_import_reports_all": true }` → 同时做 **R3**（报告目录空初始态）。

### 5.2 R2 清试跑真实批次

1. 先删 DWD（若已构建）：按批次删除（只清 DWD 行与水位）。
2. 再删 ODS：按批次删除 Parquet + manifests + `ods_load_log`。
3. 需要时再删 `data/import_reports/{该 batch}/`。
4. Streamlit「ODS 批次与会话管理」亦可删；`INVOICELENS_DB_MODE=prod` 时 UI 禁止删。

### 5.3 R3 仅初始化导入报告目录

不碰 DuckDB / ODS / DWD。用 R1 的 `--reset-import-reports`，或直接清空 `data/import_reports`（保留 `.gitkeep`）。  
适用于「台账归档要归零，业务数据还要留着」的场景。

### 5.4 R4 开发库推倒重来（仅 dev，慎用）

仅当本地库已搅乱且可丢弃全部业务数据时：备份后删 `data/database/warehouse.duckdb`，重启重建。  
重启后税收编码等 bootstrap 会按空表再灌入（仍属 A 类预置）。**定版 / 生产勿用。**

---

## 6. 通过定义（建议写进发布说明）

同时满足：

1. A1–A4、B1–B4 全部勾选；
2. 至少一批真实发票完成 C1–C5，摘要 JSON 已归档；
3. 验收库中无 `demo_analysis_` 假票干扰对账（或已隔离到独立库）；
4. 预置主数据仍在（至少 `dim_tax_code` 非空或可重新 bootstrap）；
5. README / 本清单指向同一主线版本号：`v1.0.0`（ODS）→ 下一步 `v1.0.1`（DWD）。

---

## 7. 1.0.1 ODS→DWD 闸门（补丁）

在 **1.0.0** 通过且真实批次已落 ODS 后执行。建议批次：`real_v1_smoke_*`。

| # | 检查项 | 通过标准 |
|---|--------|----------|
| E1 | 增量构建可跑通 | `build_dwd_for_batch` / `POST /api/dwd/build` 对目标批次 `ok=true` |
| E2 | 水位已写 | 对应会话 `ods_load_log.dwd_session_processed_at` 非空 |
| E3 | 头/明细落库 | `dwd_inv_header` / `dwd_inv_detail` 按 `import_batch_id` 有行 |
| E4 | 日期/金额类型 | `invoice_date`、金额类字段可解析率可接受（相对 ODS 抽样） |
| E5 | 血缘可追溯 | 行上可见 `import_batch_id` / `import_session_id` / 来源文件 |

通过后打 tag：`v1.0.1`。报告建议归档：`output/ods_gate/<batch>_dwd_build_report.json`。
