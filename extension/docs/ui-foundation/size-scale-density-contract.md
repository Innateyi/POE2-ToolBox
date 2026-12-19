# PoeXD UI 系統尺寸契約：Scale、Density 與 Component Size (Foundation Convergence)

本文檔為 PoeXD 擴充套件 Vue UI 的統一尺寸契約與基礎設施規範。
未來所有 PoeXD Vue 元件、版面與控制項皆必須遵循本契約。

---

### 核心設計概念與四大結構體系

PoeXD 的尺寸架構由**四大明確劃分、職責互不混淆**的層級組成：

```text
┌─────────────────────────────────────────────────────────────┐
│ 核心計算模型                                                  │
│ Final Geometry = round(Density preset px × UI Scale)        │
│ Font = round(Baseline × UI Scale, 0.5px)；Density 不影響字級 │
└─────────────────────────────────────────────────────────────┘
                               │
┌──────────────────────────────┴──────────────────────────────┐
│ 1. Control Profile (標準控制項體系)                            │
│    Single Source of Truth: COMPONENT_SIZE_SPECS 驅動         │
│    Button, Input, SelectTrigger, Toggle, ToggleGroupItem    │
│    Trigger & Action behavior (重用 Control Profile):         │
│      - Generic Trigger → sm button contract                 │
│      - DialogClose → sm icon-button contract                │
│    Baseline 高度: sm 28px / default 32px / lg 40px          │
│    （緊湊 sm 26px / default 30px / lg 36px，由密度表決定）     │
├─────────────────────────────────────────────────────────────┤
│ 2. Form Indicator Profile (表單核取/單選指示器體系)            │
│    Single Source of Truth: FORM_INDICATOR_SPECS 驅動         │
│    Checkbox, RadioGroupItem (原子原語，無 size prop)         │
│    Baseline: Root 18px / Checkbox Indicator 12px / Radio 8px│
├─────────────────────────────────────────────────────────────┤
│ 3. Collection Profile (選單與列表集合項目體系)                  │
│    Single Source of Truth: COLLECTION_ITEM_SPECS 驅動        │
│    SelectItem, DropdownMenuItem, Checkbox/Radio Items,      │
│    SubTrigger, SelectScrollUp/DownButton                    │
│    Baseline 彈性下限: min-height sm 28px / default 32px     │
│    Scale-aware Indicator Reserve (sm 28px / default 32px)   │
├─────────────────────────────────────────────────────────────┤
│ 4. Layout Spacing (版面與容器留白排版體系)                     │
│    依密度查表（整數 px）再乘 Scale 四捨五入                    │
│    Generic Spacings (標準 4/6/8/12/16/24px)                 │
│    Semantic Layout Spacings (Pane 16px, Field 16px, etc.)   │
└─────────────────────────────────────────────────────────────┘
```

---

## 1. UI Scale (視覺尺寸倍率)

### 契約定義

- **定義**：代表整個 PoeXD UI 的視覺放大/縮小倍率。
- **基準**：`default = 1.0`（以一般標準網頁 UI 的 100% 為基準）。
- **型別分離 (Preset vs Factor)**：
  ```ts
  type UiScalePreset = 'sm' | 'default' | 'lg';
  type UiScaleFactor = number; // 0.85, 1.0, 1.2, 或自訂數值
  ```
- **實作技術與 Runtime 流程**：
  ```text
  Preferences (fontSizeScale, densityScale)
         │
         ▼
  lib/tokens/ui-contract.ts (createUiRuntimeTokenValues / syncUiRuntimeTokens)
         │ (TypeScript Runtime 集中計算最終 px，完全移除 CSS calc(length * number) typed arithmetic)
         ▼
  wrapper.style / Sidebar.vue:style 注入具體數值
  --pxd-ui-scale: 1.2
  --pxd-ui-density: 0.8
  --control-height-default: 36px   (緊湊 30 × 1.2 = 36)
  --control-font-default: 15.5px   (13 × 1.2 = 15.6 → 取到 0.5px)
  --control-icon-default: 19px     (16 × 1.2 = 19.2 → 19)
  --pxd-space-lg: 10px             (緊湊 8 × 1.2 = 9.6 → 10)
  --pxd-pane-padding: 14px         (緊湊 12 × 1.2 = 14.4 → 14)
         │
         ▼
  Button / Input / SelectTrigger / Layout 取得直接可用的具體尺寸，零跨瀏覽器計算風險
  ```
- **Scale-Aware 控制項尺寸矩陣**：
  - **高度**：sm = 28px (`--control-height-sm`), default = 32px (`--control-height-default`), lg = 40px (`--control-height-lg`)。
  - **控制項字級**：sm = 12px (`--control-font-sm`), **default = 13px** (`--control-font-default`), lg = 14px (`--control-font-lg`)。
  - **圖標**：sm = 14px (`--control-icon-sm`), default = 16px (`--control-icon-default`), lg = 20px (`--control-icon-lg`)。
  - **內部間距**：sm = 6px (`--control-gap-sm`), default = 8px (`--control-gap-default`), lg = 10px (`--control-gap-lg`)。
  - **按鈕水平留白**：sm = 12px (`--button-padding-x-sm`), default = 16px (`--button-padding-x-default`), lg = 24px (`--button-padding-x-lg`)。
  - **輸入水平留白**：sm = 8px (`--input-padding-x-sm`), default = 10px (`--input-padding-x-default`), lg = 12px (`--input-padding-x-lg`)。

### 1.1 Semantic Typography Contract (語意排版契約)

- **設計原則**：不隨意為每個 legacy 像素新增 token，而是收斂為語意角色，100% Scale 基準如下：
  - **micro** = 11px (`--pxd-font-micro`，微型標籤、統計數字、時間戳與次要角標)
  - **caption** = 12px (`--pxd-font-caption`，表單次要標籤、輔助說明文字、摘要與狀態次要值)
  - **secondary** = 13px (`--pxd-font-secondary`，次要內文、設定列標籤與預設控制項對齊)
  - **body** = 14px (`--pxd-font-body`，一般內文文字、主要列表列與設定列標籤)
  - **control** = 13px (`--pxd-font-control`，主要輸入框、預設按鈕文字)
  - **section-title** = 14px (`--pxd-font-section-title`，區塊標題、分頁標題、大控制項文字)
  - **heading** = 16px (`--pxd-font-heading`，主要面板標題)
- **Scale 行為**：`final px = baseline * scale` 取到 0.5px，由 TS Runtime 集中計算，零 CSS arithmetic。幾何尺寸（高度、寬度、留白、圖示）則四捨五入到整數 px（`scaleGeometryPx`），讓 1px 分隔線在 DPR 1／2 的螢幕上落在整數像素。
- **緊湊／非緊湊不變性**：字體級距嚴格受 `NON_DENSITY_INVARIANTS`（`font-readability`）保護，在緊湊（`0.8`）與非緊湊（`1.0`）模式下維持相同清晰字級，僅由排版留白與間距控制緊湊度。
- **Legacy 小數字級規則 (10px / 10.5px / 11.5px)**：不在正式全域 scale 使用低於 11px 的字級或 Tailwind `rem` 字級類別（避免受宿主 `html { font-size: 10px }` 影響），統一依語意收斂至 `--pxd-font-*` token。

---

## 2. UI Density (排版緊湊度)

### 契約定義

- **定義**：在不縮小文字與互動圖標的前提下，調整介面的**空間利用率與留白緊湊程度**。
- **做法：每個密度一張固定的整數 px 表**（`DENSITY_GEOMETRY_PRESETS`），不再用 `base × density` 相乘。對齊業界做法（Material density step、Fluent compact sizing）：倍數相乘只會縮留白、列高不變，緊湊效果有限，還會產生 3.2、6.4 這類小數。偏好設定仍存 `densityScale` 數值（0.8／1／1.2），由 `resolveDensityPreset` 對應到 preset。
- **正式職責邊界**：
  - **Density 可以影響**：pane padding, field gap, section gap, row gap, list spacing, toolbar spacing，**控制項高度**（`--control-height-*`，連帶 Collection Item 的 min-height），書籤列最小高度與設定列上下留白。
  - **Density 嚴禁影響**：font size, icon size, 控制項內部左右留白與圖文間距, checkbox／radio 尺寸, border width, focus ring, sidebar width, overlay geometry, scroll-end space。
- **型別分離 (Preset vs Factor)**：
  ```ts
  type UiDensityPreset = 'compact' | 'default' | 'comfortable';
  type UiDensityFactor = number; // 0.8, 1.0, 1.2（只用來選 preset）
  ```
- **密度表（Scale 1.0；其他倍率 = 表值 × Scale 後四捨五入）**：

  | Token                                                        | 緊湊       | 標準       | 寬鬆（未開放） |
  | ------------------------------------------------------------ | ---------- | ---------- | -------------- |
  | `--pxd-space-xs`                                             | 2          | 4          | 6              |
  | `--pxd-space-sm`                                             | 4          | 6          | 8              |
  | `--pxd-space-md`                                             | 6          | 8          | 10             |
  | `--pxd-space-lg`                                             | 8          | 12         | 16             |
  | `--pxd-space-xl`                                             | 12         | 16         | 20             |
  | `--pxd-space-2xl`                                            | 16         | 24         | 28             |
  | `--pxd-row-gap`                                              | 6          | 8          | 10             |
  | `--pxd-pane-padding`／`--pxd-field-gap`／`--pxd-section-gap` | 12         | 16         | 20             |
  | `--pxd-bookmark-folder-header-padding-y`                     | 6          | 8          | 14             |
  | `--pxd-bookmark-row-padding-y`                               | 2          | 6          | 8              |
  | `--pxd-bookmark-folder-body-padding-y`                       | 2          | 6          | 8              |
  | `--pxd-bookmark-tree-gap`                                    | 4          | 8          | 10             |
  | `--pxd-bookmark-row-min-height`                              | 32         | 30         | 34             |
  | `--pxd-settings-row-padding-y`                               | 2          | 4          | 6              |
  | `--pxd-result-row-icon-size`（物品縮圖槽，非 UI SVG 圖標）   | 44         | 52         | 52             |
  | `--control-height-sm`／`default`／`lg`                       | 26／30／36 | 28／32／40 | 28／32／40     |

- **書籤列最小高度只在緊湊模式生效**：列內容本身約 28px（24px 圖示格＋上下內距）；標準與寬鬆模式的內距會把列撐到約 41／45px，表中的 30／34 只是保底，所以緊湊的 32 看起來比標準大並不矛盾。
- **控制項高度跟著密度**：側欄與擴充浮動面板（相似搜尋、toast）的 `--control-height-*` 依密度查表。例外是嵌在官方頁面上、沿用官網 `.btn` 樣式的按鈕（`HOST_CATEGORY_BUTTON_SPEC`），刻意固定幾何、不隨密度變動。元件要對齊控制項高度時，用 `var(--control-height-*)`，不要寫死 px。
- **Single Source of Truth**：所有密度相關數值由 `lib/tokens/ui-contract.ts` 集中派生；元件與主題（`trade-skin.css`）只引用 CSS 變數，**嚴格禁止在 scoped CSS 或主題裡寫死**會跟著密度變的列高與留白。

### 2.1 Scroll End Breathing Room / Content End Space (捲動底端閱讀留白契約)

- **核心差異 (Pane Padding vs Scroll End Space)**：
  - **Pane Padding (`--pxd-pane-padding`)**：一般容器四周的標準排版留白（標準 16px），依密度查表後乘 UI Scale。
  - **Scroll End Space (`--pxd-pane-scroll-end-space`)**：專門用於主要滾動容器底部最後一筆內容後方的「閱讀呼吸空間（reading breathing room）」（基準 **72px**），確保滾動到最底部時內容不會緊貼視窗或被底緣遮擋。
- **計算契約 (Scale-aware, Density-invariant)**：
  - **UI Scale**：等比例縮放 (`final px = 72px * scale`，四捨五入：100% = 72px, 85% = 61px, 120% = 86px)。
  - **UI Density**：**嚴禁受 Density 影響**（Density-invariant），即使切換至 Compact 0.8，此閱讀空間仍保持 `72px * scale`，避免底端過度擁擠。
  - **無 DOM Spacer**：禁止新增空的 `<div>` spacer 元件，一律透過實際 scroll owner 的 `pb-[var(--pxd-pane-scroll-end-space)]` 達成。
  - **禁止使用 scroll-padding-bottom**：scroll-padding 僅影響 snap/捲動對齊，無法提供真實內容排版留白。
- **Scroll Ownership 涵蓋路徑**：
  1. **Internal Scroll (`SidebarPane` `scroll-mode="internal"`)**：`HistoryPane`、`StatGroupTemplatePane`、`PobBuildPane`、`PinnedItemPane` 與 `SettingsPane` 由 `SidebarPane` 的 internal scroll-content (`data-slot="sidebar-pane-scroll-content"`) 統一提供 `pb-[var(--pxd-pane-scroll-end-space)]`，使所有 internal scroll 頁面自動繼承且固定工具列不隨列表捲動。
  2. **Bookmark (External Scroll)**：Bookmark 使用 `scroll-mode="external"`，真正的 scroll viewport/content owner 為內部的 `.bookmark-accordion-list`，由其直接套用 `pb-[var(--pxd-pane-scroll-end-space)]`。
  3. **Tools (Outer Scroll)**：`ToolsPane` 未使用 `SidebarPane`，實際 scroll owner 為 `Sidebar.vue` 的 `data-sidebar-outer-scroll` `ScrollAreaRoot` / `ScrollAreaViewport`，直接由該 outer viewport 套用 `pb-[var(--pxd-pane-scroll-end-space)]`；`.content-body` 自身作為 bounded flex container（`overflow-hidden`），不再作為 scroll owner。當切換至 `usesPaneScroll` 頁面時，outer scroll 隱藏且 `content-body` 保持 `p-0`，保證絕無 parent + child double bottom spacing。
  4. **LiveSearch Primary & Console Settings**：`LiveSearchPrimaryPane` 內部由 `[data-test="search-connections-list"]` ScrollArea 擁有捲動與 breathing room；`LiveSearchConsoleSettingsPane` 則由其根節點自身 `ScrollAreaViewport` 擁有捲動與 breathing room。

### 2.2 Scrollbar Foundation & Overlay Contract (滾動條覆蓋契約)

- **核心幾何契約 (Scrollbar 不參與內容 layout geometry)**：
  - **無 Scrollbar Gutter**：全面移除已遷移主視窗對 `scrollbar-gutter: stable` 的依賴，解決未 overflow 時永久保留右側留白壓縮內容可用寬度的問題。
  - **幾何不變性**：無論有無 overflow／滾動條是否出現，viewport width 與 content width 恆等，padding 不變，滾動條出現／消失絕不造成內容 layout shift 或 reflow。
  - **Overlay 最右側定位**：當需要滾動條時，滾動條直接以 absolute 方式覆蓋於 viewport 最右側邊緣。
- **技術架構 (Reka UI / shadcn-vue `ScrollArea`)**：
  - 採用 `components/ui/scroll-area`（由 Reka UI 的 `ScrollAreaRoot`、`ScrollAreaViewport`、`ScrollBar` / `ScrollAreaScrollbar`、`ScrollAreaThumb` 組成）。
  - 維持原生滾動機制（native wheel / keyboard / touch scrolling），禁止以 JS 模擬滾動。
  - 原生瀏覽器滾動條透過 `[data-reka-scroll-area-viewport]` CSS 進行 Cross-browser 隱藏（`scrollbar-width: none; ::-webkit-scrollbar: none;`）。
- **視覺規格 (Visual Tokens)**：
  - **尺寸**：垂直滾動條固定 4px（`w-[4px]`），Density-invariant 與 Scale-invariant，嚴禁隨 Density 改變抓取寬度。
  - **色彩**：軌道透明（`bg-transparent`），滑塊使用 Theme 語意 token `bg-border`，懸停使用 `hover:bg-muted-foreground`，圓角使用 Theme-owned `rounded-[var(--radius)]`（不受 Scale / Density 干擾）。
- **ScrollArea Foundation 遷移範圍**：
  1. `SidebarPane` internal scroll viewport (`ScrollAreaRoot` + `ScrollAreaViewport data-slot="sidebar-pane-scroll"`，含 `HistoryPane`、`StatGroupTemplatePane`、`PobBuildPane`、`PinnedItemPane`、`SettingsPane`)
  2. Normal 模式下的 `ToolsPane`（由 `Sidebar.vue` 外層 `data-sidebar-outer-scroll` 的 `ScrollAreaRoot` 統一擁有 scrolling）
  3. `LiveSearchConsoleSettingsPane`（元件根節點直接擁有 `ScrollAreaRoot` + `ScrollAreaViewport`，作為 `.content-body` 直屬 bounded-height 子節點）
  4. `BookmarkPane`（`.bookmark-accordion-list` 獨立作為 `ScrollAreaViewport`）
  5. `LiveSearchPrimaryPane`（`[data-test="search-connections-list"]` 獨立作為 `ScrollAreaViewport`）
  6. Shared Dialog 的 scroll body (`data-sidebar-dialog-body`)
- **保留 Native `.pxd-scrollbar` 的對象（嚴格限定，其餘嚴禁使用）**：
  目前僅允許以下元件保留原生 styled `.pxd-scrollbar`（與 production code 完全一致）：
  1. `components/injected/TierDropdownHost.vue`：注入於宿主交易頁面的詞綴層級下拉清單容器。
  2. `components/sidebar/FilterPane.vue` 與 `components/sidebar/FilterSelectedPanel.vue`：內部滾動區（`modal-nav-anchors-inline` 類別導覽、`mods-scroll-container` 詞綴與 category/type 篩選清單、`selected-mods-list` 已選清單、selection list）。
  3. `components/sidebar/BookmarkPane.vue` 內的浮層集合（`DropdownMenuSubContent` 聯盟/資料夾選單、`cover-image-grid` 封面圖示選擇網格、`FolderIconPicker.vue` 資料夾圖示選擇網格）。
  4. `components/sidebar/search-preview/TradeSearchPreviewTooltip.vue`：Bookmark / History 共用的 Trade Search Preview 懸停浮層（依 Reka available-height 自適應高度並支援 hoverable 完整預覽滾動）。

---

## 3. Component Profiles (Single Source of Truth)

PoeXD 控制項分為三大元件 Profile，加上 Layout Spacing 組成四大體系：

### 3.1 Control Profile (標準控制項體系)

- **Single Source of Truth**：`COMPONENT_SIZE_SPECS` 與 `getComponentSizeClasses(size, kind)`。
- **體系組成**：
  - **標準控制項**：`Button`、`Input`、`SelectTrigger`、`Toggle`、`ToggleGroupItem`。
  - **Trigger & Action 行為**：Trigger 與 Action 本身不另設獨立尺寸系統，而是全面重用 Control Profile 的標準按鈕與圖標按鈕合約：
    - Generic Trigger (`DialogTrigger`, `DropdownMenuTrigger`, `TooltipTrigger`) → `sm button contract`
    - Explicit Action (`DialogClose`) → `sm icon-button contract`
- **支援類型**：
  - `kind = 'button'`: 高度、按鈕留白、字級、圖標、內部間距。
  - `kind = 'input' | 'select'`: 高度、輸入留白、字級。
  - `kind = 'icon-button'`: 正方形尺寸（如 `size-[var(--control-height-default)]`），`p-0`，圖標尺寸隨 size 動態對齊。

| Size Variant | 高度 (Height Var)          | 基準高度 | 圖標尺寸 (SVG)    | 內部間距 (Gap)   | 字級 (Font)                         |
| :----------- | :------------------------- | :------- | :---------------- | :--------------- | :---------------------------------- |
| `sm`         | `--control-height-sm`      | **28px** | `size-3.5` (14px) | `gap-1.5` (6px)  | **12px** (`--control-font-sm`)      |
| `default`    | `--control-height-default` | **32px** | `size-4` (16px)   | `gap-2` (8px)    | **13px** (`--control-font-default`) |
| `lg`         | `--control-height-lg`      | **40px** | `size-5` (20px)   | `gap-2.5` (10px) | **14px** (`--control-font-lg`)      |

> [!IMPORTANT]
> **Component Size / Scale 職責與形狀解耦規範**：
> Component Size 與 UI Scale **只管理幾何尺寸**：高度 (height)、字級 (font size)、圖標尺寸 (icon size)、內部間距 (internal gap)、留白 (padding) 及相關幾何。
> **嚴格禁止管理**：色彩 (color)、圓角形狀 (radius / shape)、陰影 (shadow)、邊框視覺外觀 (border appearance) 與通用視覺狀態 (generic visual states)。
> 控制項圓角與形狀完全由 Theme 與 shadcn Primitive 自主管理，規格詳見 [visual-class-reset-contract.md](./visual-class-reset-contract.md)。

#### 3.1.1 Trigger & Action Behavior Contract (觸發與動作行為合約)

- **Single Source of Truth**：重用 `COMPONENT_SIZE_SPECS` 與 `getComponentSizeClasses()`，不建立獨立尺寸系統。
- **核心 asChild Contract**：
  - **`asChild=true`**：完全委派給子元素，Primitive 本體**零注入**任何幾何、尺寸、間距或背景樣式，Child 擁有完整幾何控制權。
  - **`asChild=false`**：Primitive 自己提供完整、可直接使用的標準互動合約與可見鍵盤焦點（`focus-visible:ring-1 focus-visible:ring-ring`，嚴禁使用裸 `outline-none`）。
- **規格區分**：
  - **Generic Triggers** (`DialogTrigger`, `DropdownMenuTrigger`, `TooltipTrigger`)：
    使用標準 **`sm button contract`** (`getComponentSizeClasses('sm', 'button')`)：
    - `height`: 28px × UI Scale
    - `font`: 12px × UI Scale
    - `icon`: 14px × UI Scale
    - `gap`: 6px × UI Scale
    - `button padding`: 12px × UI Scale
    - 無 28px floor clamp，隨 Scale 線性縮放。
  - **Explicit Icon Action** (`DialogClose`)：
    使用標準 **`sm icon-button contract`** (`getComponentSizeClasses('sm', 'icon-button')`)：
    - `size`: 28px × UI Scale
    - `icon`: 14px × UI Scale
    - `padding`: 0
    - 保持專屬關閉動作幾何，不混為通用按鈕。

### 3.2 Form Indicator Profile (表單核取/單選指示器體系)

- **Single Source of Truth**：`FORM_INDICATOR_SPECS`。
- **設計原則**：單層 18px 實體 Root，無 `size` prop，幾何直接遵從 `Baseline × Scale`，無 floor clamp。
- **Checkbox**：Root 18px (`--checkbox-size`), Indicator 12px (`--checkbox-indicator-size`)。
- **RadioGroupItem**：Root 18px (`--radio-size`), Indicator 8px (`--radio-indicator-size`)。

### 3.3 Collection Profile (選單與列表集合項目體系)

- **Single Source of Truth**：基礎尺寸幾何由 `COMPONENT_SIZE_SPECS` 與 `getComponentSizeClasses(size, 'collection-item')` 統一提供；Collection 專屬指示器規格（`indicatorReserve`, `indicatorLeft`, `radioDot`）由 `COLLECTION_ITEM_SPECS` 集中管理，兩套規格無重複欄位。
- **設計原則**：使用 `min-height`（非 fixed height）並附 Scale-aware、Density-invariant 的垂直內距（`--collection-padding-y`，基準 4px，避免長文字折行貼邊）；選單項目預設 `size="default"`（與 `SelectTrigger` 對齊）。
- **支援類型**：`SelectItem`, `DropdownMenuItem`, `DropdownMenuCheckboxItem`, `DropdownMenuRadioItem`, `DropdownMenuSubTrigger`, `SelectScrollUp/DownButton`。
- **規格矩陣**：
  - `sm`: `min-height 28px` (`--control-height-sm`，緊湊 26px), `font 12px`, `icon 14px`, `gap 6px`, `paddingX 10px`, `paddingY 4px` (`--collection-padding-y`), `indicator reserve 28px` (`--collection-indicator-reserve-sm`)。
  - `default` (預設): `min-height 32px` (`--control-height-default`，緊湊 30px), `font 13px`, `icon 16px`, `gap 8px`, `paddingX 12px`, `paddingY 4px` (`--collection-padding-y`), `indicator reserve 32px` (`--collection-indicator-reserve-default`)。
- **Indicator Reserve 規範**：
  - Indicator reserve 屬於各集合項目自身 local responsibility，由 Scale-aware token (`COLLECTION_ITEM_SPECS[size].indicatorReserveClass`) 提供。
  - Indicator Reserve 不會覆蓋 min-height、font、icon、right padding。
  - Indicator icon / dot 尺寸必須隨 Scale 等比縮放，Density 嚴禁影響 indicator geometry。
- **SelectScrollUp/DownButton 規範**：
  - Full width，sm collection/action baseline，`min-height 28px × Scale`，`icon 14px × Scale`。無 `py-1`，無 `h-4/w-4`，無 hidden hit target。
- **Dropdown Viewport Safety, Scale Geometry & Shrink Contract (浮層幾何、寬度安全與收縮契約)**：
  - **四大核心幾何分工契約**：
    - `Dropdown positioning geometry = Scale invariant`（浮層定位、碰撞偏移、z-index、portal 隔離不受 UI Scale / Density 影響）。
    - `Dropdown visual geometry = Scale-aware / Density-invariant`（選單容器 minimum width `--pxd-menu-min-width`、preferred submenu width `--pxd-menu-sub-width`、preferred max-height `--pxd-menu-max-height`、Cover Picker `--pxd-cover-picker-item-size` / `--pxd-cover-picker-width` 由 UI Scale 等比縮放，Density 不影響）。
    - `Dropdown item geometry = Collection Profile`（項目高度、文字字級、圖標尺寸、Padding、Gap 統一由 `COMPONENT_SIZE_SPECS` 與 `COLLECTION_ITEM_SPECS` 之 sm collection-item profile 驅動）。
    - `Viewport available-width safety = Reka ownership`（浮層安全邊界永遠由 Reka Floating UI 計算的 `--reka-dropdown-menu-content-available-width` 決定）。
  - **Minimum Width 安全約束與 Available-Width 防護**：
    - `DropdownMenuContent` 與 `DropdownMenuSubContent` 統一配置：
      - `min-w-[min(var(--pxd-menu-min-width,128px),var(--reka-dropdown-menu-content-available-width,calc(100vw-32px)))]`
      - `max-w-[var(--reka-dropdown-menu-content-available-width,calc(100vw-32px))]`
      - `max-h-[min(var(--pxd-menu-max-height,240px),var(--reka-dropdown-menu-content-available-height,calc(100vh-32px)))]`
    - 徹底根絕 CSS 中 `min-width > max-width` 導致 min-width 突破視窗可用寬度的破版漏洞，保證 `actual width <= Reka available width`。
    - 嚴禁業務層以 JS 計算位置、`window.innerWidth` 或 `getBoundingClientRect()` 手動計算浮層幾何。
  - **Shrink Capability 屬於 Primitive Ownership，Truncation 屬於 Business Ownership**：
    - 集合項目 Primitives（`DropdownMenuItem`、`DropdownMenuSubTrigger`、`DropdownMenuCheckboxItem`、`DropdownMenuRadioItem`）統一配置 `min-w-0` 與 `[&_svg]:shrink-0`，提供收縮能力並防止圖標受壓變形。
    - Primitive **嚴禁自動 truncate arbitrary slots**（避免破壞 icon+label、shortcut、indicator、cover image 等複合排版）。
    - 業務層針對動態 runtime 來源之長文字（如 `folder.name`、`league.text`）自主宣告 `<span class="min-w-0 flex-1 truncate" :title="text">{{ text }}</span>`，保留完整 domain data，僅約束 presentation。

### 3.4 Floating Overlay & Inspect Popover Profile (浮層與彈窗面板幾何體系)

- **核心幾何分工契約**：
  - **Overlay Positioning Invariant**：浮層定位、碰撞偏移 (`side-offset`、`collision-padding`)、圖層等級 (`z-index`)、Portal 傳送策略為 **Scale-invariant 與 Density-invariant**，定位偏移與邊界不受 UI Scale / Density 干擾。
  - **Overlay Visual Geometry (Scale-aware / Density-invariant)**：浮層面寬與最大高度由 UI Scale 等比縮放 (`baseline * scale`)，由 TS Runtime 集中輸出具體 px；Density 嚴禁縮放面板幾何：
    - `--pxd-overlay-inspect-width`: 基準 300px (Resume Inspect Popover 面寬)
    - `--pxd-overlay-inspect-max-height`: 基準 220px (Inspect 內部列表最大高度)
    - `--pxd-search-preview-width`: 基準 460px (Trade Search Preview 浮層面寬)
    - `--pxd-tooltip-max-width`: 基準 280px (Tooltip 預設最大寬度，確保長說明文字可自動換行閱讀)
    - `--pxd-mercenary-build-width`: 基準 300px (傭兵技能選擇器的 Build 下拉寬)
    - `--pxd-temporary-search-dialog-width`: 基準 420px (Temporary Search 對話框面寬)
    - `--pxd-temporary-search-dialog-max-height`: 520px (Temporary Search 對話框最大高度)
    - `--pxd-similar-panel-width`: 基準 440px (找相似浮動面板面寬)
    - `--pxd-similar-panel-max-height`: 基準 720px (找相似浮動面板最大高度)
    - `--pxd-result-board-secondary-popover-width`: 基準 368px (官方結果數列「二次篩選」浮動面板面寬)
    - `--pxd-result-board-seller-popover-width`: 基準 260px (官方結果數列「賣家數量」浮動面板最小面寬)
    - **UI Scale 控制浮層例外 (`FontSizeScaleControl.vue`)**：調節整體介面縮放比例的 Popover 允許以 `scale: 1, density: 1` 的基準 token 與固定面寬（`264px`）呈現，並在開啟瞬間擷取觸發鈕的靜態 `DOMRect` 錨點；避免在拖曳滑桿或滾動滾輪即時縮放背後側邊欄時，控制浮層自身隨之變形或位移導致游標脫離控制區。
  - **Tooltip & Popover Primitive Padding / Width Ownership**：
    - `TooltipContent` 預設字級由語意排版契約 (`--pxd-font-secondary`) 驅動，預設內距由語意間距契約 (`--pxd-space-lg` 12px, `--pxd-space-sm` 6px) 驅動，隨 Scale 等比縮放且留白依 Density 收斂；預設最大寬度由 `min(var(--pxd-tooltip-max-width,280px),var(--reka-tooltip-content-available-width,calc(100vw-32px)))` 限制並搭配自動換行 (`whitespace-normal break-words`)，專責寬度之浮層（如 `TradeSearchPreviewTooltip`）可透過 `max-w-*` 覆寫為可用視口寬度。
    - `PopoverContent` 預設內距由 Primitive 提供 Scale/Density 驅動之 `--pxd-space-lg` (12px baseline)，Consumer 專注於業務排版，嚴禁在 Consumer 上重複宣告手寫 `p-3` 形成雙重 ownership。

---

## 4. Layout Tokens & Sidebar Scale Contract

### 側邊欄面寬與 UI Scale 解耦 (Workspace Width Decoupled from Scale)

User-configurable Sidebar workspace width is independent of UI Scale.

側邊欄面寬不再提供預設尺寸選項（`sidebarSize`），而是由使用者直接拖曳展開後的側邊欄內側邊緣調整 `sidebarWidth`（`280px–600px`，預設 `380px`），實際工作區寬度由 `sidebarWidth` 直接決定，不得再乘 `fontSizeScale`。

- **使用者設定面寬** (`--pxd-sidebar-width`)：
  - 預設寬度 `380px`（`DEFAULT_PREFERENCES.sidebarWidth`），可依 `SIDEBAR_WIDTH_BOUNDS`（`280px–600px`）直接拖曳調整。
  - 渲染寬度維持不變：例如 `sidebarWidth = 380`，在 Scale 85% 為 380px、Scale 100% 為 380px、Scale 120% 為 380px。
- **Page Layout 一致性**：
  `sidebar-layout.ts` 中 wrapper 的寬度與 page content margin 統一使用使用者設定寬度 `sidebarWidth`，不再計算 `effectiveWidth`。
- **Custom Resize 拖曳換算**：
  拖曳 resize 的 visual width 直接就是 Preferences `sidebarWidth`，不再透過 `visualWidth / scale` 反向換算。
- **Sidebar Internal/Control Geometry 依然保持 Scale-aware**：
  面寬解耦不影響側邊欄內部元件的正常 Scale 行為。以下項目仍隨 UI Scale 等比縮放：
  - Sidebar navigation buttons (`icon-lg` control geometry)
  - Sidebar navigation rail width (`--pxd-sidebar-nav-width`)
  - Collapsed expand control 與 collapsed container width (`--pxd-sidebar-collapsed-width`)
  - Sidebar header height (`--pxd-sidebar-header-height`)
  - Dialog / modal semantic layout geometry (`--pxd-sidebar-shared-dialog-width`, `--pxd-sidebar-shared-dialog-max-height`, header height)
  - 控制項內部 padding、gap、字級、圖標與留白

---

## 5. 尺寸影響權限分類矩陣

| 尺寸類別 / 維度項目                                                            |       允許受 Scale 影響？       | 允許受 Density 影響？ | 契約說明與保護理由                                                                                                                                                               |
| :----------------------------------------------------------------------------- | :-----------------------------: | :-------------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Control 基準高度** (sm/default/lg)                                           |     是 (直接依 Scale 縮放)      |          是           | 高度由密度表 × Scale 驅動（四捨五入，不做 floor clamp）；緊湊 26／30／36，標準 28／32／40                                                                                        |
| **Control 內部留白** (Padding X)                                               |               是                |    ❌ **嚴格禁止**    | Component internal geometry 僅由 Component Size × Scale 決定，Density 不得改變按鈕/輸入留白                                                                                      |
| **Control 內部間距** (Internal Gap)                                            |               是                |    ❌ **嚴格禁止**    | 控制項內部圖標與文字間距由 Component Size × Scale 決定，Density 不得干涉                                                                                                         |
| **字體大小 (Font Size)**                                                       |               是                |    ❌ **嚴格禁止**    | 防止文字因緊湊排版縮小到低於可辨識極限 (Readability)                                                                                                                             |
| **圖標幾何尺寸 (SVG size)**                                                    |               是                |    ❌ **嚴格禁止**    | 圖標隨元件規格或 Scale 放大縮小，Density 嚴禁縮放圖標                                                                                                                            |
| **Form Indicator 基準尺寸** (Checkbox/Radio)                                   |     是 (直接依 Scale 縮放)      |    ❌ **嚴格禁止**    | 幾何由 18px Baseline × Scale 驅動，不做 floor clamp；Density 嚴禁改變尺寸                                                                                                        |
| **Collection Item 基準尺寸** (sm/default)                                      |     是 (直接依 Scale 縮放)      |     僅 min-height     | min-height 沿用控制項高度（跟著密度表）；內部 padding/gap/indicator 只隨 Scale 縮放，Density 不影響                                                                              |
| **Trigger / Action 基準幾何** (Generic sm button / DialogClose sm icon-button) |     是 (直接依 Scale 縮放)      |    ❌ **嚴格禁止**    | asChild=false 遵從 Control Profile 規格 (28px × Scale，無 floor clamp)；asChild=true 零注入完全委派；Density 嚴禁改變                                                            |
| **Layout 留白間距** (Pane/Field/Section/Row/List/Toolbar)                      |               是                |          是           | 依密度查表（整數 px）再乘 Scale 四捨五入                                                                                                                                         |
| **邊框寬度 (Border Width)**                                                    |              ❌ 否              |    ❌ **嚴格禁止**    | 1px 邊框必須保持實體 1px，避免 Subpixel 渲染失真或消失                                                                                                                           |
| **焦點環 (Focus Ring)**                                                        |              ❌ 否              |    ❌ **嚴格禁止**    | 鍵盤導航可存取性 (a11y) 指示環必須清晰可見                                                                                                                                       |
| **滾動條可操作尺寸**                                                           |              ❌ 否              |    ❌ **嚴格禁止**    | Native/Custom scrollbar 必須維持足夠 thumb 抓取寬度 (4px)                                                                                                                        |
| **Sidebar 內部控制項幾何 (Sidebar internal/control geometry)**                 |     是 (直接依 Scale 縮放)      |    ❌ **嚴格禁止**    | 包含導覽列寬度、摺疊按鈕、Header 高度、按鈕圖標等，隨 Scale 縮放以容納控制項；Density 嚴禁改變幾何                                                                               |
| **Sidebar 面寬工作區 (User-configurable Sidebar workspace width)**             |     ❌ 否 (獨立於 UI Scale)     |    ❌ **嚴格禁止**    | User-configurable Sidebar workspace width is independent of UI Scale。寬度由使用者直接拖曳設定 (`sidebarWidth` px，預設 380px) 決定；Density 嚴禁壓縮側邊欄面寬                  |
| **Overlay / Modal 實體定位與圖層 (Positioning Invariant)**                     |              ❌ 否              |    ❌ **嚴格禁止**    | 螢幕固定座標、Portal 傳送策略、Popover/Dialog 浮動定位策略、z-index 屬性與 fixed/absolute 語意，不受 Scale 與 Density 影響                                                       |
| **Dialog / Modal 視覺幾何 (Visual Geometry)**                                  | 是 (依需求由 Layout Token 驅動) |    ❌ **嚴格禁止**    | 彈窗面寬 (width)、最大寬度、內容留白 (padding) 與排版字級，未來可依 UI Scale 與 Semantic Layout Token 處理；Density 嚴禁縮放                                                     |
| **圓角形狀 (Radius / Shape)**                                                  |              ❌ 否              |    ❌ **嚴格禁止**    | 形狀屬於 Theme / Primitive 管轄，Scale 與 Density 嚴禁干涉；詳見 [visual-class-reset-contract.md](./visual-class-reset-contract.md)                                              |
| **通用視覺外觀 (Color / Shadow / Border Visual)**                              |              ❌ 否              |    ❌ **嚴格禁止**    | 視覺外觀屬於 Theme 管轄，Scale 與 Density 嚴禁干涉；詳見 [visual-class-reset-contract.md](./visual-class-reset-contract.md)                                                      |
| **宿主整合控制項幾何 (Host-integrated Controls)**                              |              ❌ 否              |    ❌ **嚴格禁止**    | 直接嵌入 PoE 官方 Light DOM 排版流，尺寸固定由專屬 Host Spec 定義（Scale-invariant, Density-invariant）；詳見 [visual-class-reset-contract.md](./visual-class-reset-contract.md) |

---

## 6. Scroll Foundation & ScrollArea Contract (捲動基底與覆蓋契約)

### 6.1 Core Layout Contract (排版幾何零干涉)

- **Scrollbar 不參與內容 layout geometry**：
  - Viewport width 恆定：不論內容是否超出，viewport 可視寬度與可容納寬度保持不變。
  - Content width 恆定：有無 scrollbar 時，內容可用寬度與 padding 完全一致，scrollbar overlay 浮動於最右側，不佔用內容佈局寬度。
  - Overlay 顯示：scrollbar 絕對定位覆蓋於 viewport 最右側（寬度 4px，`z-10`），不產生 `scrollbar-gutter`，scrollbar 出現或消失絕不造成內容 reflow 或 layout shift。

### 6.2 Visibility Policy (可見性契約)

- **Single Source of Truth**：`components/ui/scroll-area/ScrollAreaRoot.vue` 作為唯一 `type: 'auto'` default owner；`ScrollArea.vue` 委派 local `ScrollAreaRoot` foundation，不再重複宣告 ownership。
- **Persistent-on-Overflow 規則**：
  - 只要 viewport 存在內容溢出（`scrollable`），scrollbar 持續保持可見（`data-state="visible"`、`opacity: 1`、`visibility: visible`）。
  - 非 `type="hover"`：滑鼠移出 viewport 或 sidebar 後，scrollbar 不可消失。
  - 非 `scrollHideDelay` 模擬常駐：使用者停止滾動或無滑鼠操作數秒後，scrollbar 持續保持可見。
  - 拖動 thumb 時（mousedown + mousemove）scrollbar 不可消失。
  - 無 overflow 時（內容未超出）：scrollbar 不可見（卸載或 `data-state="hidden"`），不佔用視覺焦點。

### 6.3 Ownership 分層與邊界收斂

- **Outer-scroll panes (外層共用捲動持有者)**：
  - Normal 模式下的 `ToolsPane`：由 `Sidebar.vue` 外層 `data-sidebar-outer-scroll` 的 `ScrollAreaRoot` 統一持有捲動，享有完整可視寬度與 breathing room (`pb-[var(--pxd-pane-scroll-end-space)]`)。
- **Pane-level ScrollArea owners (元件自身持有獨立 ScrollArea Foundation)**：
  - `SettingsPane`：直接作為 `.content-body` 的直屬子元素並委派 `SidebarPane`，將搜尋與備份工具列置於 `#fixed`，捲動條僅作用於下方 `#scroll` 設定區塊。
  - `LiveSearchConsoleSettingsPane`：直接作為 `.content-body` 的直屬子元素，根節點自身即為 `ScrollAreaRoot`，內部封裝 `ScrollAreaViewport` + `ScrollBar`，保持 bounded-height (`flex-1 min-h-0 h-full`) 與 `v-show` 記憶體常駐。
  - `BookmarkPane`：作為 `.content-body` 直屬子元素，直接繼承 bounded-height，內部主列表 `.bookmark-accordion-list` 獨立作為 `ScrollAreaViewport`。
  - `LiveSearchPrimaryPane`：作為 `.content-body` 直屬子元素，直接繼承 bounded-height，內部搜尋連線清單 `[data-test="search-connections-list"]` 獨立作為 `ScrollAreaViewport`。
  - `HistoryPane`：直接繼承 bounded-height，依自身結構處理內部排版。
  - `SharedDialog` (`DialogScrollContent`)：彈窗捲動主體直接使用 ScrollArea Foundation。
  - 外層 ScrollBar 依 `usesPaneScroll(activeTab)` 或 `pageRole === 'live-search-primary'` 隱藏，零 nested scrollbars，固定標頭與工具列不隨列表滾動。
- **合法 Native `.pxd-scrollbar` 白名單（嚴格限定，其餘嚴禁使用）**：
  目前僅允許以下元件保留原生 styled `.pxd-scrollbar`（與 production code 完全一致）：
  1. `components/injected/TierDropdownHost.vue`：注入於宿主交易頁面的詞綴層級下拉清單容器。
  2. `components/sidebar/FilterPane.vue` 與 `components/sidebar/FilterSelectedPanel.vue`：內部滾動區（`modal-nav-anchors-inline` 類別導覽、`mods-scroll-container` 詞綴與 category/type 篩選清單、`selected-mods-list` 已選清單、selection list）。
  3. `components/sidebar/BookmarkPane.vue` 內的浮層集合（`DropdownMenuSubContent` 聯盟/資料夾選單、`cover-image-grid` 封面圖示選擇網格、`FolderIconPicker.vue` 資料夾圖示選擇網格）。
  4. `components/sidebar/search-preview/TradeSearchPreviewTooltip.vue`：Bookmark / History 共用的 Trade Search Preview 懸停浮層（依 Reka available-height 自適應高度並支援 hoverable 完整預覽滾動）。
  - 任何一般側邊欄 Pane、主版面或常駐容器**嚴禁**新增 native `.pxd-scrollbar`。
  - **白名單保留依據**：上述 4 類元件（FilterPane 內部導覽與詞綴容器、TierDropdownHost 詞綴下拉浮層、BookmarkPane 浮層集合、TradeSearchPreviewTooltip 預覽浮層）因與宿主 DOM/測試契約緊密綁定，或依賴 Reka Floating UI 暫態浮層與 available-height 自適應防護，且均處於寬彈窗或暫態浮層，無側邊欄常駐工作區可用寬度擠壓問題，經確認永久保留原生 styled 滾動條。其餘側邊欄主體、Pane、常駐工作區與對話框主體一律強制使用 ScrollArea Foundation，嚴禁任意新增 native `.pxd-scrollbar`。
