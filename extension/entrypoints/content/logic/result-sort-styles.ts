/**
 * 結果列頂部工具列（`.poexd-total-controls`）、分組選單與「擴充排序中」橫條（`.poexd-sort-banner`）樣式。
 *
 * 與右側快速篩選鈕（`.poexd-board-filter-btn`）及「看板篩選中」橫條（`.poexd-board-sync-banner`）共用同一套
 * 暗石板中性階與古銅暖金強調色（全數以 oklch() 定義，遵守無 raw hex 契約）。
 */
export const SORT_BANNER_CLASS = 'poexd-sort-banner';

export const SORT_CONTROLS_CSS = `
      .poexd-total-controls {
        --poexd-sort-surface: oklch(0.245 0.006 250 / 0.96);
        --poexd-sort-surface-hover: oklch(0.295 0.006 250);
        --poexd-sort-surface-active: oklch(0.19 0.005 250);
        --poexd-sort-panel: oklch(0.185 0.005 250 / 0.98);
        --poexd-sort-border: oklch(0.387 0 0);
        --poexd-sort-border-strong: oklch(0.52 0.04 76);
        --poexd-sort-hairline: oklch(0.92 0.01 80 / 0.1);
        --poexd-sort-fg: oklch(0.92 0.01 80);
        --poexd-sort-secondary: oklch(0.76 0.02 78);
        --poexd-sort-muted: oklch(0.64 0.02 78);
        --poexd-sort-gold: oklch(0.858 0.068 82.8);
        --poexd-sort-gold-bright: oklch(0.96 0.028 82);
        --poexd-sort-accent-bg: oklch(0.32 0.035 76 / 0.96);
        --poexd-sort-accent-bg-hover: oklch(0.37 0.04 76 / 0.98);
        --poexd-sort-accent-border: oklch(0.68 0.08 80);
        --poexd-sort-font: Verdana, Arial, Helvetica, sans-serif;
        --poexd-sort-font-display: FontinSmallcaps, Verdana, Arial, Helvetica, sans-serif;
        --poexd-native-btn-size: 30px;
        --poexd-native-btn-top: 0px;
        --poexd-sort-ease: cubic-bezier(0.22, 1, 0.36, 1);
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin: 0 12px 0 0;
        flex-shrink: 0;
        font-family: var(--poexd-sort-font);
        line-height: 1;
      }
      .row.row-total > .poexd-total-controls {
        position: absolute;
        top: var(--poexd-native-btn-top);
        left: 8px;
        height: var(--poexd-native-btn-size);
        margin: 0;
      }
      .poexd-total-controls .poexd-btn-wrapper {
        position: relative;
        display: inline-flex;
        align-items: center;
        height: 100%;
      }
      .poexd-total-controls .poexd-icon-btn {
        all: unset;
        box-sizing: border-box;
        min-width: var(--poexd-native-btn-size);
        height: var(--poexd-native-btn-size);
        padding: 0 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        background: var(--poexd-sort-surface);
        border: 1px solid var(--poexd-sort-border);
        border-radius: 0;
        color: var(--poexd-sort-gold);
        font-family: var(--poexd-sort-font);
        font-size: 13px;
        font-weight: 400;
        line-height: 1;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        cursor: pointer;
        box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.05);
        transition:
          background-color 140ms var(--poexd-sort-ease),
          border-color 140ms var(--poexd-sort-ease),
          color 140ms var(--poexd-sort-ease);
      }
      .poexd-total-controls .poexd-icon-btn:hover {
        background: var(--poexd-sort-surface-hover);
        border-color: var(--poexd-sort-border-strong);
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-icon-btn:active {
        background: var(--poexd-sort-surface-active);
      }
      .poexd-total-controls .poexd-icon-btn:focus-visible {
        outline: 1px solid var(--poexd-sort-gold);
        outline-offset: 1px;
      }
      .poexd-total-controls .poexd-icon-btn.poexd-muted {
        color: var(--poexd-sort-secondary);
      }
      .poexd-total-controls .poexd-icon-btn.poexd-muted:hover {
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-btn-wrapper.poexd-open > .poexd-icon-btn {
        background: var(--poexd-sort-surface-hover);
        border-color: var(--poexd-sort-border-strong);
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-icon-btn.poexd-active {
        background: var(--poexd-sort-accent-bg);
        border-color: var(--poexd-sort-accent-border);
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-icon-btn.poexd-active:hover {
        background: var(--poexd-sort-accent-bg-hover);
        border-color: oklch(0.76 0.085 80);
      }
      .poexd-total-controls .poexd-icon-btn > svg.poexd-btn-icon {
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        color: var(--poexd-sort-secondary);
        pointer-events: none;
        transition: color 140ms var(--poexd-sort-ease);
      }
      .poexd-total-controls .poexd-icon-btn:hover > svg.poexd-btn-icon,
      .poexd-total-controls .poexd-icon-btn.poexd-active > svg.poexd-btn-icon,
      .poexd-total-controls .poexd-btn-wrapper.poexd-open > .poexd-icon-btn > svg.poexd-btn-icon {
        color: currentColor;
      }
      .poexd-total-controls .poexd-btn-label {
        display: inline-block;
        max-width: 160px;
        overflow: hidden;
        text-overflow: ellipsis;
        letter-spacing: 0;
      }
      .poexd-total-controls .poexd-btn-caret {
        width: 11px;
        height: 11px;
        flex-shrink: 0;
        opacity: 0.65;
        pointer-events: none;
        transition:
          transform 160ms var(--poexd-sort-ease),
          opacity 140ms var(--poexd-sort-ease);
      }
      .poexd-total-controls .poexd-icon-btn:hover .poexd-btn-caret,
      .poexd-total-controls .poexd-btn-wrapper.poexd-open > .poexd-icon-btn .poexd-btn-caret {
        opacity: 1;
      }
      .poexd-total-controls .poexd-btn-wrapper.poexd-open > .poexd-icon-btn .poexd-btn-caret {
        transform: rotate(180deg);
      }
      .poexd-total-controls[data-poexd-compact-labels="1"] .poexd-icon-btn {
        width: var(--poexd-native-btn-size);
        padding: 0;
        gap: 0;
      }
      .poexd-total-controls[data-poexd-compact-labels="1"] .poexd-btn-label,
      .poexd-total-controls[data-poexd-compact-labels="1"] .poexd-btn-caret {
        display: none;
      }
      @media (max-width: 1024px) {
        .poexd-total-controls .poexd-icon-btn {
          width: var(--poexd-native-btn-size);
          padding: 0;
          gap: 0;
        }
        .poexd-total-controls .poexd-btn-label,
        .poexd-total-controls .poexd-btn-caret {
          display: none;
        }
      }

      /* 分組下拉選單 */
      .poexd-total-controls .poexd-popover {
        display: none;
        position: absolute;
        top: calc(100% + 4px);
        left: 0;
        min-width: 292px;
        box-sizing: border-box;
        background: var(--poexd-sort-panel);
        border: 1px solid var(--poexd-sort-border-strong);
        border-radius: 0;
        padding: 6px;
        box-shadow: 0 10px 28px oklch(0 0 0 / 0.65);
        z-index: 99999;
        font-family: var(--poexd-sort-font);
        text-align: left;
      }
      .poexd-total-controls .poexd-popover.poexd-open {
        display: block;
      }
      .poexd-total-controls .poexd-popover-header {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin: -2px -6px 6px;
        padding: 8px 12px;
        font-family: var(--poexd-sort-font-display);
        font-size: 13px;
        font-weight: 400;
        line-height: 1.35;
        color: var(--poexd-sort-gold);
        border-bottom: 1px solid var(--poexd-sort-hairline);
        letter-spacing: 0.02em;
      }
      .poexd-total-controls .poexd-popover-header-title {
        min-width: 0;
      }
      .poexd-total-controls .poexd-popover-header-actions {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
        margin: -2px -4px -2px 0;
      }
      .poexd-total-controls .poexd-popover-help-wrap {
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
      }
      .poexd-total-controls .poexd-popover-help-btn,
      .poexd-total-controls .poexd-popover-close-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        padding: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        color: var(--poexd-sort-muted);
        transition:
          color 140ms var(--poexd-sort-ease),
          background-color 140ms var(--poexd-sort-ease);
      }
      .poexd-total-controls .poexd-popover-help-btn {
        cursor: help;
      }
      .poexd-total-controls .poexd-popover-close-btn {
        cursor: pointer;
      }
      .poexd-total-controls .poexd-popover-help-btn:hover,
      .poexd-total-controls .poexd-popover-help-btn:focus-visible,
      .poexd-total-controls .poexd-popover-close-btn:hover,
      .poexd-total-controls .poexd-popover-close-btn:focus-visible {
        color: var(--poexd-sort-gold-bright);
        background: oklch(0.92 0.01 80 / 0.08);
        outline: none;
      }
      .poexd-total-controls .poexd-popover-help-tip {
        display: none;
        position: absolute;
        top: -1px;
        left: calc(100% + 8px);
        width: 384px;
        max-width: min(384px, calc(100vw - 24px));
        box-sizing: border-box;
        padding: 12px 16px;
        background: oklch(0.145 0.006 250 / 0.99);
        border: 1px solid oklch(0.92 0.01 80 / 0.16);
        border-radius: 2px;
        box-shadow: 0 12px 28px oklch(0 0 0 / 0.78);
        font-family: var(--poexd-sort-font);
        font-size: 12px;
        font-weight: 400;
        line-height: 1.5;
        letter-spacing: 0;
        font-variant-numeric: tabular-nums;
        color: oklch(0.84 0.012 80);
        text-align: left;
        pointer-events: none;
        z-index: 100001;
      }
      .poexd-total-controls .poexd-help-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-bottom: 8px;
        margin-bottom: 8px;
        border-bottom: 1px solid oklch(0.92 0.01 80 / 0.1);
      }
      .poexd-total-controls .poexd-help-title {
        font-size: 13px;
        font-weight: 500;
        color: oklch(0.94 0.014 80);
      }
      .poexd-total-controls .poexd-help-tier {
        padding: 2px 6px;
        font-size: 11px;
        font-weight: 500;
        line-height: 1.25;
        color: oklch(0.858 0.068 82.8);
        background: oklch(0.858 0.068 82.8 / 0.12);
        border: 1px solid oklch(0.858 0.068 82.8 / 0.24);
        border-radius: 2px;
      }
      .poexd-total-controls .poexd-help-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .poexd-total-controls .poexd-help-item {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .poexd-total-controls .poexd-help-item-title {
        font-size: 12.5px;
        font-weight: 500;
        color: oklch(0.92 0.025 82);
      }
      .poexd-total-controls .poexd-help-item-desc {
        font-size: 12px;
        line-height: 1.45;
        color: oklch(0.76 0.01 250);
      }
      .poexd-total-controls .poexd-help-item-meta {
        margin-top: 2px;
        padding: 4px 8px;
        font-size: 11.5px;
        line-height: 1.45;
        color: oklch(0.82 0.02 80);
        background: oklch(0.2 0.008 250 / 0.72);
        border-left: 2px solid oklch(0.858 0.068 82.8 / 0.45);
        border-radius: 1px;
      }
      @media (max-width: 640px) {
        .poexd-total-controls .poexd-popover-help-tip {
          top: calc(100% + 4px);
          left: 0;
        }
      }
      .poexd-total-controls .poexd-popover-help-wrap:hover .poexd-popover-help-tip,
      .poexd-total-controls .poexd-popover-help-wrap:focus-within .poexd-popover-help-tip {
        display: block;
      }
      /* 行內分段控制（符文階級、關注防禦），嚴格對齊 4px 格線 */
      .poexd-total-controls .poexd-popover-seg-row {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 4px;
      }
      .poexd-total-controls .poexd-popover-seg-row--inline {
        margin-top: 4px;
        padding: 8px 8px 4px;
        justify-content: space-between;
        border-top: 1px solid var(--poexd-sort-hairline);
      }
      .poexd-total-controls .poexd-popover-seg-row[data-poexd-hidden="1"] {
        display: none;
      }
      .poexd-total-controls .poexd-popover-seg-row--inline:not([data-poexd-hidden="1"]) ~ .poexd-popover-seg-row--inline:not([data-poexd-hidden="1"]) {
        margin-top: 0;
        padding-top: 4px;
        border-top: 0;
      }
      .poexd-total-controls .poexd-popover-seg-label {
        font-size: 12px;
        color: var(--poexd-sort-muted);
        user-select: none;
        white-space: nowrap;
      }
      .poexd-total-controls .poexd-popover-seg-track {
        display: inline-flex;
        align-items: stretch;
        background: oklch(0.14 0.004 250);
        border: 1px solid var(--poexd-sort-hairline);
        padding: 2px;
        gap: 2px;
      }
      .poexd-total-controls .poexd-popover-seg-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        flex: 1 1 0;
        min-height: 26px;
        padding: 0 10px;
        border: 0;
        border-radius: 0;
        background: transparent;
        font-family: var(--poexd-sort-font);
        font-size: 12px;
        font-weight: 400;
        line-height: 1;
        color: var(--poexd-sort-secondary);
        cursor: pointer;
        white-space: nowrap;
        transition:
          background-color 140ms var(--poexd-sort-ease),
          color 140ms var(--poexd-sort-ease);
      }
      .poexd-total-controls .poexd-popover-seg-btn:hover:not(:disabled) {
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-popover-seg-btn.poexd-active {
        background: oklch(0.28 0.026 76 / 0.85);
        color: var(--poexd-sort-gold-bright);
        font-weight: 500;
      }
      .poexd-total-controls .poexd-popover-seg-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .poexd-total-controls .poexd-popover-seg-btn:focus-visible {
        outline: 1px solid var(--poexd-sort-gold);
        outline-offset: -1px;
      }
      .poexd-total-controls .poexd-popover-group {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .poexd-total-controls .poexd-popover-group:not([data-poexd-hidden="1"]) ~ .poexd-popover-group:not([data-poexd-hidden="1"]) {
        margin-top: 4px;
        padding-top: 4px;
        border-top: 1px solid var(--poexd-sort-hairline);
      }
      .poexd-total-controls .poexd-popover-group[data-poexd-hidden="1"] {
        display: none;
      }
      .poexd-total-controls .poexd-popover-group-label {
        padding: 4px 8px 2px;
        font-size: 12px;
        font-weight: 400;
        line-height: 1.35;
        color: var(--poexd-sort-muted);
        user-select: none;
      }
      .poexd-total-controls .poexd-popover-item {
        appearance: none;
        width: 100%;
        box-sizing: border-box;
        min-height: 30px;
        margin: 0;
        padding: 5px 8px;
        border: 0;
        border-radius: 0;
        background: transparent;
        font-family: var(--poexd-sort-font);
        font-size: 13px;
        font-weight: 400;
        line-height: 1.4;
        color: var(--poexd-sort-fg);
        text-align: left;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        transition:
          background-color 140ms var(--poexd-sort-ease),
          color 140ms var(--poexd-sort-ease);
        user-select: none;
        white-space: nowrap;
      }
      .poexd-total-controls .poexd-popover-item:focus-visible {
        outline: 1px solid var(--poexd-sort-gold);
        outline-offset: -1px;
      }
      .poexd-total-controls .poexd-popover-item:hover {
        background: oklch(0.32 0.03 76 / 0.72);
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-popover-item.poexd-selected {
        background: oklch(0.28 0.024 76 / 0.55);
        color: var(--poexd-sort-gold);
        font-weight: 500;
      }
      .poexd-total-controls .poexd-popover-item.poexd-selected:hover {
        background: oklch(0.34 0.032 76 / 0.8);
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-popover-label {
        min-width: 0;
      }
      .poexd-total-controls .poexd-popover-right {
        display: inline-flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        flex-shrink: 0;
      }
      .poexd-total-controls .poexd-popover-meta {
        font-size: 12px;
        font-weight: 400;
        color: var(--poexd-sort-muted);
        font-variant-numeric: tabular-nums;
        text-align: right;
      }
      .poexd-total-controls .poexd-popover-item:hover .poexd-popover-meta,
      .poexd-total-controls .poexd-popover-item.poexd-selected .poexd-popover-meta {
        color: var(--poexd-sort-gold);
      }
      .poexd-total-controls .poexd-check-mark {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        color: var(--poexd-sort-gold);
        visibility: hidden;
      }
      .poexd-total-controls .poexd-popover-item.poexd-selected .poexd-check-mark {
        visibility: visible;
      }
      .poexd-total-controls .poexd-popover-group[data-group="clean"] {
        margin-top: 4px;
        padding-top: 4px;
        border-top: 1px solid var(--poexd-sort-hairline);
      }
      /* 排序選單雙欄矩陣排版（unslop）：壓縮單欄高度至一屏收完，武器採左 DPS／右單下對稱 */
      .poexd-total-controls .poexd-sort-popover {
        width: 312px;
        max-height: calc(100vh - 96px);
        overflow-y: auto;
        padding: 8px;
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-header {
        margin: -4px -8px 8px;
        padding: 8px 12px;
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-group:not([data-poexd-hidden="1"]) ~ .poexd-popover-group:not([data-poexd-hidden="1"]) {
        margin-top: 8px;
        padding-top: 8px;
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-group-label {
        padding: 0 4px 4px;
        font-size: 11px;
        letter-spacing: 0.01em;
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-group[data-group="general"]:not([data-poexd-hidden="1"]),
      .poexd-total-controls .poexd-sort-popover .poexd-popover-group[data-group="weapon"]:not([data-poexd-hidden="1"]),
      .poexd-total-controls .poexd-sort-popover .poexd-popover-group[data-group="armour"]:not([data-poexd-hidden="1"]) {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 4px;
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-group[data-group="general"] > .poexd-popover-group-label,
      .poexd-total-controls .poexd-sort-popover .poexd-popover-group[data-group="weapon"] > .poexd-popover-group-label,
      .poexd-total-controls .poexd-sort-popover .poexd-popover-group[data-group="armour"] > .poexd-popover-group-label,
      .poexd-total-controls .poexd-sort-popover .poexd-popover-item[data-value="default"] {
        grid-column: 1 / -1;
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-item {
        min-height: 28px;
        padding: 4px 8px;
        gap: 6px;
        font-size: 12.5px;
        border: 1px solid oklch(0.92 0.01 80 / 0.06);
        background: oklch(0.18 0.006 250 / 0.5);
        border-radius: 2px;
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-item:hover {
        background: oklch(0.3 0.026 76 / 0.65);
        border-color: oklch(0.858 0.068 82.8 / 0.25);
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-item.poexd-selected {
        background: oklch(0.28 0.026 76 / 0.72);
        border-color: oklch(0.858 0.068 82.8 / 0.42);
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-right {
        gap: 4px;
      }
      .poexd-total-controls .poexd-sort-popover .poexd-popover-meta {
        font-size: 11px;
      }
      .poexd-total-controls .poexd-popover-toggle-row {
        display: flex;
        flex-direction: column;
        gap: 2px;
        margin-top: 4px;
        padding-top: 4px;
        border-top: 1px solid var(--poexd-sort-hairline);
      }
      .poexd-total-controls .poexd-popover-toggle {
        appearance: none;
        width: 100%;
        box-sizing: border-box;
        min-height: 30px;
        margin: 0;
        padding: 5px 8px;
        border: 0;
        border-radius: 0;
        background: transparent;
        font-family: var(--poexd-sort-font);
        font-size: 13px;
        font-weight: 400;
        line-height: 1.4;
        color: var(--poexd-sort-fg);
        text-align: left;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 8px;
        transition:
          background-color 140ms var(--poexd-sort-ease),
          color 140ms var(--poexd-sort-ease);
        user-select: none;
        white-space: nowrap;
      }
      .poexd-total-controls .poexd-popover-toggle:hover:not(:disabled) {
        background: oklch(0.32 0.03 76 / 0.72);
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-popover-toggle:focus-visible {
        outline: 1px solid var(--poexd-sort-gold);
        outline-offset: -1px;
      }
      .poexd-total-controls .poexd-popover-toggle:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .poexd-total-controls .poexd-popover-toggle .poexd-popover-label {
        flex: 1 1 auto;
      }
      .poexd-total-controls .poexd-popover-checkbox {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        border: 1px solid var(--poexd-sort-border-strong);
        background: oklch(0.18 0.004 250);
        color: transparent;
      }
      .poexd-total-controls .poexd-popover-toggle[aria-checked="true"] .poexd-popover-checkbox {
        border-color: var(--poexd-sort-gold);
        background: oklch(0.28 0.032 76 / 0.85);
        color: var(--poexd-sort-gold-bright);
      }
      .poexd-total-controls .poexd-popover-toggle[aria-checked="true"] {
        color: var(--poexd-sort-gold);
      }

      /* 擴充排序中橫條：與看板篩選中橫條 (.poexd-board-sync-banner) 同家族設計 */
      .${SORT_BANNER_CLASS} {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin: 6px 0;
        padding: 8px 12px;
        border: 1px solid oklch(0.52 0.04 76);
        border-radius: 0;
        background: oklch(0.245 0.006 250 / 0.96);
        color: oklch(0.92 0.03 82);
        font-family: Verdana, Arial, Helvetica, sans-serif;
        font-size: 13px;
        line-height: 1.4;
        font-variant-numeric: tabular-nums;
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-summary {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex-wrap: wrap;
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-icon {
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        color: oklch(0.858 0.068 82.8);
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-title {
        color: oklch(0.94 0.03 82);
        font-weight: 500;
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-sep {
        color: oklch(0.64 0.02 78);
        user-select: none;
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-scope {
        color: oklch(0.76 0.022 78);
        font-size: 12px;
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-actions {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-reset {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        padding: 4px 10px;
        border: 1px solid oklch(0.52 0.04 76);
        border-radius: 0;
        background: oklch(0.295 0.006 250);
        color: oklch(0.95 0.025 82);
        font-family: Verdana, Arial, Helvetica, sans-serif;
        font-size: 12px;
        line-height: 1.3;
        cursor: pointer;
        white-space: nowrap;
        transition:
          background-color 140ms cubic-bezier(0.22, 1, 0.36, 1),
          border-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-reset:hover {
        background: oklch(0.35 0.01 250);
        border-color: oklch(0.64 0.06 80);
      }
      .${SORT_BANNER_CLASS} .poexd-sort-banner-reset:focus-visible {
        outline: 1px solid oklch(0.858 0.068 82.8);
        outline-offset: 1px;
      }
      @media (prefers-reduced-motion: reduce) {
        .poexd-total-controls .poexd-icon-btn,
        .poexd-total-controls .poexd-btn-caret,
        .poexd-total-controls .poexd-popover-item,
        .poexd-total-controls .poexd-popover-seg-btn,
        .poexd-total-controls .poexd-popover-toggle,
        .${SORT_BANNER_CLASS} .poexd-sort-banner-reset {
          transition: none;
        }
      }
`;
