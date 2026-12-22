# 查价后端 → WebView2 契约

适用入口：悬浮查价热键（默认 Alt+E）及浮窗重查。本文描述宿主与 overlay.html 当前交互。示例数值为合成数据，不是市价。所有消息都用 JSON 对象，金额是数值而非已格式化的文字。

## 1. 浏览器 → 宿主

用 `window.chrome.webview.postMessage(obj)`。动作键是 `action`，而非 `type`。

~~~json
{"action":"requery_trade","raw_clipboard":"Item Class: Boots\nRarity: Rare\nFoe Trail\nWrapped Sandals\n--------\n+30% to Cold Resistance","opts":{"status_option":"securable","quality_mode":"q20","match_speed_crit":false,"resist_mode":"elemental","use_pseudo":true,"value_factor":1,"indexed_window":"3d","currency_mode":"equivalent","hide_suspects":false}}
~~~

- `mod_overrides` 省略表示根据物品和本次选项重新选；`[]` 表示明确不选任何词缀。切换单抗/合并时不要把旧的勾选数组原封带回。手动覆盖示例：`{"id":"explicit.stat_448592698","option":44,"min":3,"enabled":true}`。词典 ID 解析时拆为 stat id 和 option。法师之血 explicit.stat_264262054 与失落珠宝半径 explicit.stat_3891355829 最终构参按官方词表恢复完整 id|数字，不附加数值阈值。对于正向原生惩罚用 `max`；`invert:true` 的旧输入继续按正幅度取反、交换上下界。手动选两端或选择档位范围时保留两端。
- `quality_mode`：`q20`（默认）/ `raw`。`match_speed_crit` 默认 false；启用且有可用属性才下发真实 APS/Crit。`use_equipment_filters=false` 关闭装备衍生门槛。
- `resist_mode`：`elemental` 默认，总元素抗＋单独混抗；`individual` 火/冰/电/混分别查；`all` 四种抗合并。后两种保留其他伪词缀。`use_pseudo=false` 不发送伪词缀。
- `status_option`：`securable` 默认、`available` 或 `any`，旧的 `onlineleague/online` 兼容；注意实际查询的状态以 `trade.status_option` 为准。`currency_mode`：`equivalent` 默认，不限原币种；`divine/chaos/exalted` 精确币种，官网 `trade_filters.filters.price.option` 和本地显示同时过滤。
- `indexed_window`：`all` 默认 / `1d/3d/7d`；官网分别不发 / `1day/3days/1week`，本地按 UTC 再过滤；限定时间时无时间戳的挂单不纳入。`hide_suspects` 默认 false。新选项同旧选项由重查路径保存；物等/品质/孔数等仍可按物品重置。
- `{"action":"continue_relax","request_seq":31}`：只在当前 `trade.next_relax_level` 存在时显示。必须带宿主上一次发回的序号，不由页面指定级别。同次搜索包括严格查询在内最多自动发 3 次不同 POST；一次显式继续最多增加 1 次。按结构（包括 AND 组交换律）跳过等价查询。400 校验错误停止，返回 `http_status:400` 和 `query_error`，不显示继续按钮；429/冷却照旧停止。当前代失效或重复点击没有副作用。
- `{"action":"fetch_more","request_seq":31,"search_id":"example","cursor":20}`：游标来自首批 `fetched_ids` 或上次 `next_offset`，**不是去重/过滤后的列表长度**。旧版只发 action 仍能用；新版应带三项保护。最多 10 个 ID / 批，同一时间一批；关闭、换物、重查取消旧页。对过期/重复/结束请求可以不回消息。按钮应在被替换或关闭时重置。
- include_runes 默认 false，启用时按含符文汇总查询。gem_level_cap 为可选控级上限，0 表示沿用宝石实读等级下限，正值从 1 级查到指定上限。
- open_trade 仅复用相同查询的 search_id，live 为 true 时追加 /live。filter_sellers 带 request_seq、search_id、hide_suspects，返回 seller_view 整体替换挂单与统计，保留游标。overlay_closed 取消前端等待。open_url 仅 HTTPS，copy_whisper 复制密语。

## 2. 宿主 → 浏览器

首屏及手动重查：`{"type":"overlay_render","mode":"price_check","payload":{"request_seq":31,"skeleton":false,"item":{},"opts":{},"trade":{}}}`。热键首屏先发 `skeleton:true`，后发 `{"type":"trade_result_update","request_seq":31,"trade":{...}}`。保留当前序号，晚到的旧序号不要渲染。最后一次下发的 `trade.query_json` 为实际官网查询（JSON 字符串）；`status_option/relax_level/relax_reason/relax_warning/relax_info` 说明已经使用的条件；`next_relax_level` 是尚未请求的一档。没有继续动作时该字段可不存在。

### 物品与词缀

字段路径均相对于 `payload.item`：

| 字段 | 类型及用途 |
|---|---|
| `pseudo_mods` / `pseudo_with_runes` | 数组，每项 `{trade_stat_id,clean_text,primary_value,selected}`。前者只合并可保留永久词缀，后者包括当前符文、默认不预选，启用含符文后按 query_json 同步勾选。例如裸冰抗 30、符文火抗 20：总元素抗分别为 30、50。包括总元素/四抗、单抗、总属性、总生命、词缀提供的平坦 ES；不要把平坦 ES 和装备面板总 ES 相加。 |
| `total_spirit` / `total_spirit_with_runes` / `spirit_by_source` | 裸装、含符文、五来源裸装分项。`{implicit,explicit,fractured,desecrated,crafted}` 均为数值，缺项为 0。只算无条件固定精魂，不算按孔/按属性/每 X 点/半径/保留效率。项链用官网实际 `equipment_filters.filters.spirit.min`；不编造不存在的 `pseudo_total_spirit`。 |
| `phys_dps,ele_dps,chaos_dps,total_dps,aps,crit_chance,armour,evasion,energy_shield` | 已装备物品面板读数。 |
| `phys_dps_20q,ele_dps_20q,quality_dps_20q,aps_20q,crit_20q,armour_20q,evasion_20q,energy_shield_20q` | 可提品质时物理和防御乘 120/(100+当前品质)，品质 ≥20 或腐化/镜像/圣化不放大。元素/混沌/APS/Crit 不因普通品质变高。面板值不等于去符文后的 DPS。 |
| `mods[].type_badge` | `隐/前/后/裂/渎/符/涂/工/显`；普通复制未给出前后缀时为“显”，不猜测。 |
| `mods[].is_discrete / threshold_kind` | 布尔 / `option,flag,discrete,benefit_min,penalty_max,inverted_max`。选项不乘比例，开关不带数值；等级和孔数等离散语义不缩放，小数值连续收益照常缩放。收益用下限、已识别惩罚用上限；提高可接受上限和降低下限都属于放宽。 |
| `mods[].danger_hits` | 零或多条 `{rule_id,severity,label,text}`；severity 为 red/yellow/green。物品级 `waystone_matched_rules,waystone_danger_level,waystone_danger_score,waystone_summary` 保留。 |
| `pricing_profile` | `{kind,name,base,radius_text,legacy_verified,variant_evidence:[{id,option,observed}],rune_sockets,area_level}`。只有已识别的 stat ID / 选项参与查询；未给出数值时 observed 为 null。 |

`pricing_profile.kind`：`heart_of_the_well,grip_of_kulemak,widowhail,ingenuity,mageblood,headhunter,from_nothing,megalomaniac,against_the_darkness,prism_of_belief,time_lost_jewel,gem,waystone,tablet,expedition_logbook`；其他为 `unique/generic`。泉井之心保留既有核心加权；库勒马克保留已识别显性/渎灵；遗孀锁实读底材（含 Runeforged）及 ≥2 实读符文孔。无根/妄想/棱镜分别保留基石/Allocates/技能选项；棱镜还保留实际等级。失落系列返回半径原文，并按实际的小点/大点或半径修饰词查询；官方未提供独立半径过滤器，不用猜测的 ID。法师之血的 Legacy 是 14 个独立词缀选项，variant_evidence 保存拆分的 ID 和 option。legacy_verified 为旧版兼容字段，不参与词缀识别。item.required_level、required_dex、required_int、limited_to 保留剪贴板需求和限制。技能石读取 quality/gem_level/gem_sockets/corrupted；碑牌/日志有区域等级才发送 `misc_filters.area_level`，引路石用 `map_filters.map_tier`。

### 挂单和同源统计

首批 `trade.listings` 是完整可见集。`total` 是官网命中数；`fetched_ids/available_ids/has_more` 是请求进度，不等于实际可见数。行保留 `id/account/indexed/amount/currency/whisper/item`；新增 `age_hours`（时间未知 null）、`price_exalted`（可核验换算后 E，未知 null）、`suspect_low_seller`（布尔，不是卖家欺诈结论）。展示一件限制的挂单属性如 `item.props:[{"n":"仅限","v":"1 件"}]`。

~~~json
{"type":"trade_listings_more","request_seq":31,"search_id":"example","ok":true,"next_offset":30,"done":false,"listings":[{"id":"row2","amount":8,"currency":"exalted"}],"display_listings":[{"id":"row1","amount":4,"currency":"exalted"},{"id":"row2","amount":8,"currency":"exalted"}],"summary":{"currency":"exalted","display_count":2,"priced_count":2,"suspect_count":0,"p25":5,"median":6,"p75":7,"modes":[],"mode":null,"as_of_utc":"2026-12-22T10:00:00+00:00"}}
~~~

新宿主还回传原请求 cursor。序号、查询 ID 与游标全部匹配才解除请求锁。分页将 `display_listings` **整体替换**，同时渲染同一条消息的 `summary`；`listings` 增量仅为旧版兼容。显示样本先按 ID 去重、日期/币种筛选；将可兑换价格升序前 10 条中出现 ≥3 次的同一帐号标记，按开关可隐藏此帐号的行，再对相同可见集合计算统计。未定价行可以展示，不纳入 `priced_count`。P25/中位数/P75 用线性插值；`modes` 为最高重复频次的全部值，单一众数才设置 `mode`。空集合的分位数是 null，非零价；`suspect_count` 为隐藏前命中的行数。首批、补页相同口径；不把全部命中当作样本量。汇率来自同赛季公开缓存，或已验证快照中的 D/C/E；无法核验不参与换算。

### 交易所免 Trade2 查询

- `source:"exchange_cache"`：使用 poe.ninja 当季交易所行情。缓存仍新时直接返回；超过 1 小时先给出缓存时间并按类别后台刷新。冷启动没有该赛季报价时请求对应公开类别；没有可信值返回 `source:"exchange_unavailable", exchange_quote:null`，不显示 0 E。更新采用 ETag/304、同类请求合并、失败冷却与 429 Retry-After，不传游戏会话。
- `trade.exchange_quote` 示例（演示值）：`{"source":"poe.ninja","league":"Example","category":"Runes","market_id":"adept-rune","name":"Adept Rune","unit_d":0.02,"unit_c":0.5,"unit_e":6,"total_d":0.1,"total_c":2.5,"total_e":30,"stack_size":5,"change_7d_pct":-1.2,"as_of_utc":"2026-12-22T10:00:00Z","stale":false,"refresh_failed":false,"divine_exalted":300,"chaos_exalted":12}`。`change_7d_pct:null` 意味着没有 7 日变化数据；不是零涨跌。旧前端仍可使用 `local_price/local_price_exalted/local_total_exalted/stack_size/local_price_source/currency_rates`，无挂单并不代表商品无价。
- 静态种子 `assets/pricing/exchange_seed.json` 本次为 13 类 / 640 条非零可定位行情；这是本轮独立抓取的实际行数，不是之前快照的行数。刷新命令：`python scripts/refresh_exchange_seed.py --league "Conquerors of Wraeclast"`。离线编译不执行该脚本。
- 官方规范入口：[Trade2 物品](https://www.pathofexile.com/api/trade2/data/items)、[词缀](https://www.pathofexile.com/api/trade2/data/stats)、[筛选](https://www.pathofexile.com/api/trade2/data/filters)、[公开行情样例](https://poe.ninja/poe2/api/economy/exchange/current/overview?league=Conquerors%20of%20Wraeclast&type=Currency)。

## 3. 前序后端验收记录（Windows，2026-12-22）

| 检查 | 实际结果 |
|---|---|
| 未修复的 `25c95e0` + 五个新回归 | 49/54 通过，五个针对性用例全部先失败；包括符文裸抗 30 被算成 50、+5 技能缩成 4，以及校验 400 后仍发 7 次请求。 |
| 客户端完整套件 | 98/98 PASS，0 FAIL；包括 36 条定向夹具。 |
| Python 原有套件 | 31/31 PASS，0 FAIL。 |
| `client/build.ps1 -OfflineOnly` | 22 个 C# 源文件，0 errors / 0 warnings；成品 `POE2全能助手.exe` 为 549,888 字节。 |
| 成品二进制回放 | 从 EXE 载入与悬浮查价相同的生产方法，20/20 剪贴板 → DTO → Trade2 查询通过。 |
| 成品原生入口 `--smoke-test` | 独立临时配置，exit 0、ok=true；WebView2 159.0.4402.72，主窗加载、浮窗热复用、关闭后释放均通过。未操纵真实游戏热键。 |

前序后端成品 SHA-256：`B3E77506DEEB0558F2986CC6321B74D889156AB18F041C84D017323212DA80AC`。未重打安装包。

## 4. 复现与限制

先跑 `client/tests/run_client_tests.ps1`、`python -B tests/run_unit_tests.py`，再跑 `client/build.ps1 -OfflineOnly` 和 `client/tests/check_pricing_exe.ps1`。36 条定向夹具在 `tests/fixtures/pricing_backend/cases.json`（20 份合成剪贴板、16 个行情探针），不是轨道 A 的采购书签。400/429/0 命中、阈值和分页用本地夹具；没有把用户剪贴板、登录凭据或账户详情放进样例，也不靠生产搜索反复试错。实际挂单数、游戏内热键、每一档 Legacy、以及前端新交互不在离线验收的证明范围。
