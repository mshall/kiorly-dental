import { h } from "../ui.js";
import { layoutTimeline } from "./timeline-layout.js";
import { draggable } from "./timeline-drag.js";

/**
 * The shared resource timeline view. The caller supplies rows, items and every word (labels, accessible names), so any resource schedule can use it.
 * Items are buttons: reachable by keyboard and touch, selection is aria-pressed. Time runs with the reading direction (logical offsets).
 */
export function Timeline({ rows, items, blocks, start, end, now, label, rowHead, itemBody, itemClass, itemName, tickLabel, nowLabel, selectedId, onSelect, canMove, onMove }) {
  const L = layoutTimeline({ rows, items, blocks, start, end, now });
  const pos = (el, p) => { el.style.insetInlineStart = `${p.left}%`; if (p.width !== undefined) el.style.inlineSize = `${p.width}%`; return el; };
  const axis = h("div", { class: "tl-axis", "aria-hidden": "true" }, L.ticks.slice(0, -1).map((t) => pos(h("span", {}, tickLabel(t.at)), { left: t.left })));
  if (L.nowLeft !== null) axis.append(pos(h("b", { class: "tl-nowlabel" }, nowLabel), { left: L.nowLeft }));
  const body = L.rows.map((r) => {
    const track = h("div", { class: "tl-track" }, r.blocks.map((b) => pos(h("div", { class: "tl-block" }, h("span", {}, b.block.label)), b)),
      r.items.map((p) => {
        const el = h("button", { type: "button", class: `tl-item ${itemClass(p.item)}`, "data-id": p.item.id, "aria-pressed": String(p.item.id === selectedId), "aria-label": itemName(p.item), onClick: () => onSelect(p.item) }, itemBody(p.item));
        el.style.insetBlockStart = `${p.lane * 3.6 + 0.25}rem`;
        if (canMove?.(p.item)) draggable(el, { startMs: Date.parse(p.item.start), span: Date.parse(L.to) - Date.parse(L.from), onDrop: (rowId, at) => onMove(p.item, rowId, at) });
        return pos(el, p);
      }));
    track.dataset.row = r.row.id;
    track.style.blockSize = `${r.lanes * 3.6 + 0.4}rem`;
    if (L.nowLeft !== null) track.append(pos(h("i", { class: "tl-now", "aria-hidden": "true" }), { left: L.nowLeft }));
    return h("div", { class: "tl-row", role: "group", "aria-label": r.row.name }, h("div", { class: "tl-head" }, rowHead(r.row)), track);
  });
  const grid = h("div", { class: "tl" }, h("div", { class: "tl-row tl-top" }, h("div", { class: "tl-head" }), axis), body);
  grid.style.setProperty("--tl-hours", String(L.hours));
  return h("div", { class: "tl-wrap", tabindex: "0", role: "region", "aria-label": label }, grid);
}
