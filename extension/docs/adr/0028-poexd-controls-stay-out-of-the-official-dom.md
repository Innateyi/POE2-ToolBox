---
status: proposed
---

# PoeXD controls stay out of the official DOM, and the Result Board becomes a view of the result column

PoeXD had grown controls in four places on the Trade page: the result header (sort, Rune Override, secondary filter, seller-count filter), every result row (pin, find similar, PoB, external links), the official search form (Filter Shortcuts, Stat Group Templates, tier dropdowns, mercenary picker) and the search bar ("send to console"). They looked like official buttons, so players could not tell what was PoeXD's. They also broke official layouts: in the compact-two layout the row's left column is 100px wide, so the row actions had to be split into two rows, and in the single-column layout "send to console" wrapped onto a line of its own. Observed on 2026-12-18 at 1366px wide over CDP: opening the Sidebar pushed the page 453px aside, which turned the two-column layout back into one column and cut filter labels to two characters. That push is now optional (Sidebar Pinning), but the Result Board still needed the Sidebar open to be used at all.

## Decision

_Proposed, not yet adopted (2026-12-18): nothing here is implemented. The terms **Result Toolbar** and **Quick Open**, and the new definition of the **Result Board**, go into `GLOSSARY.md` only when this ADR is accepted._

PoeXD sorts what it adds to the Trade page by why it has to be there, and places each kind accordingly:

1. **Display enhancements** (mod ranges and highlights, converted price, sale history strip, seller and stash regex strip, Market Translation) stay inline. They are not controls; their value is being read next to the result.
2. **Controls bound to one official form field** (tier dropdown in a stat row, Stat Group Templates beside "add stat group", mercenary picker, Filter Shortcuts) stay where they are and take the official form's look, so they read as part of that field. Editing in place is what they are for.
3. **Controls acting on the whole result list** move into one **Result Toolbar** at the top of the result column: the switch between the official result list and the Result Board, sorting, Rune Override, the secondary filter and the seller-count filter.
4. **Controls acting on one result row** are no longer placed inside the row. A PoeXD overlay, outside the official DOM, is positioned over the hovered row and shows "pin" plus a "more" menu (find similar, PoB, external links). The right-click menu is left to the browser.
5. **Page-level actions** leave the official page. "Send to console" moves to Quick Open and to the Sidebar's live search menu.

The **Result Board** becomes a view of the result column, switched with the official result list in the Result Toolbar, and loses its Sidebar pane. While a Similar Item Search batch is shown, the column switches back to the official list, because those results exist only there, and returns to the board afterwards. The chosen view is remembered per game version.

Because the board no longer sits beside the official list, a board entry expands into the result's full card, and "show in list" switches back to the list, scrolls to that row and highlights it. To keep existing habits one click away, the row overlay also shows the row action the user last picked from the "more" menu, and the Sidebar's live search icon still opens the console on click, with a separate caret for its menu. A release highlight tells existing users where the Result Board, "send to console" and the row actions moved.

## Considered Options

- **Keep injecting controls but restyle them**: rejected. It fixes the "whose button is this" question but none of the layout breakage, and every injection point stays a dependency on official DOM structure.
- **Move every control into the Sidebar or Quick Open**: rejected for kinds 1, 2 and 4. Row actions would need the user to pick the row first, and form-field controls would need the user to pick the field first; the in-place step is the feature.
- **A gold hairline marking each PoeXD control**: rejected as visual noise; gathering controls into one Result Toolbar already says whose they are.
- **Keep the Result Board in the Sidebar as well**: rejected. Two places would mean two interfaces over one filter state, and the Sidebar pane is what forced the Sidebar open.

The cost of kind 4 is that the overlay has to follow scrolling and the official rows' offscreen virtualization (`content-visibility`) without jitter.
