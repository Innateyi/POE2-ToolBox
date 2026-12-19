/**
 * 側欄清單列（書籤、歷史、PoB 清單、常用詞綴群組）共用的選取與滑過狀態。
 * 選取：淡主色底＋左側 2px 主色線。列上要同時標 data-preview（或 data-current）="true"，
 * trade-skin 主題靠這個屬性把底色換成 --pxd-o-selected；新清單也要加進 trade-skin 的選擇器。
 * 底色以 --card 混色而非半透明，列疊在任何底上都是同一個顏色，浮出的操作按鈕也不需另外墊底。
 * 集中在這裡，避免各清單各自寫一份而逐漸走樣。
 */
export const SELECTED_ROW_CLASS =
  'bg-[color-mix(in_srgb,var(--primary)_12%,var(--card))] hover:bg-[color-mix(in_srgb,var(--primary)_15%,var(--card))] has-[[data-state=open]]:bg-[color-mix(in_srgb,var(--primary)_15%,var(--card))] shadow-[inset_2px_0_0_var(--primary)]';

export const IDLE_ROW_CLASS =
  'hover:bg-[color-mix(in_srgb,var(--muted)_40%,var(--card))] has-[[data-state=open]]:bg-[color-mix(in_srgb,var(--muted)_40%,var(--card))]';
