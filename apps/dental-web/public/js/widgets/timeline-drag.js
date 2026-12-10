/**
 * Dragging a block on the resource timeline (mouse, pen and touch). Only reports where it was dropped; the caller confirms and saves.
 * Time follows the reading direction, so a drag toward the end of the line is later in both languages. Escape cancels.
 * No imports: the arithmetic is tested in node.
 */
export const STEP_MS = 15 * 60_000;
/** New start for a horizontal move of `dx` pixels on a track `width` pixels wide that spans `span` milliseconds, snapped to 15 minutes. */
export const droppedStart = (startMs, dx, width, span, rtl) => Math.round((startMs + ((rtl ? -dx : dx) / width) * span) / STEP_MS) * STEP_MS;

export function draggable(el, { startMs, span, onDrop }) {
  el.classList.add("movable");
  el.addEventListener("pointerdown", (down) => {
    if (down.button !== 0) return;
    const track = el.closest(".tl-track"); const rtl = getComputedStyle(el).direction === "rtl"; let moved = false;
    let scroller = track.parentElement; while (scroller && scroller.scrollWidth <= scroller.clientWidth) scroller = scroller.parentElement;
    const left0 = track.getBoundingClientRect().left;
    // how far the visit moved along the line: the pointer, plus whatever the line scrolled under it
    const along = (e) => e.clientX - down.clientX - (track.getBoundingClientRect().left - left0);
    const move = (e) => {
      const dx = e.clientX - down.clientX, dy = e.clientY - down.clientY;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      if (!moved) { moved = true; el.classList.add("dragging"); el.setPointerCapture?.(down.pointerId); }
      if (scroller) { const box = scroller.getBoundingClientRect(); if (e.clientX > box.right - 48) scroller.scrollBy(16, 0); else if (e.clientX < box.left + 48) scroller.scrollBy(-16, 0); }
      el.style.transform = `translate(${along(e)}px, ${dy}px)`;
    };
    const end = (e, drop) => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", cancel); document.removeEventListener("keydown", key, true);
      el.classList.remove("dragging"); el.style.transform = "";
      if (!moved) return;
      el.addEventListener("click", (c) => c.stopImmediatePropagation(), { capture: true, once: true }); setTimeout(() => (el.dataset.dragged = ""), 0);
      if (!drop) return;
      const target = document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest?.(".tl-track")).find(Boolean);
      if (!target) return;
      const at = droppedStart(startMs, along(e), track.getBoundingClientRect().width, span, rtl);
      if (at !== startMs || target !== track) onDrop(target.dataset.row, at);
    };
    const up = (e) => end(e, true), cancel = (e) => end(e, false), key = (e) => { if (e.key === "Escape") end(e, false); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", cancel); document.addEventListener("keydown", key, true);
  });
}
