import { useEffect, useRef } from "react";

/**
 * One tooltip for the whole app. Any element with a `data-tip` attribute (HTML, already
 * escaped by whoever built it) shows it on hover; charts with crosshairs call showTip /
 * hideTip directly and mark their overlay with `data-cross`.
 */
let el: HTMLDivElement | null = null;

export function showTip(html: string, x: number, y: number): void {
  if (!el) return;
  el.innerHTML = html;
  el.hidden = false;
  const w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = Math.min(window.innerWidth - w - 8, x + 14) + "px";
  el.style.top = (y + h + 20 > window.innerHeight ? y - h - 12 : y + 14) + "px";
}

export function hideTip(): void {
  if (el) el.hidden = true;
}

export function TipLayer() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    el = ref.current;
    const move = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const t = target?.closest?.("[data-tip]");
      if (t) showTip(t.getAttribute("data-tip") ?? "", e.clientX, e.clientY);
      else if (!target?.closest?.("[data-cross]")) hideTip();
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseleave", hideTip);
    return () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseleave", hideTip);
      el = null;
    };
  }, []);
  return <div ref={ref} className="tip" role="tooltip" hidden />;
}
