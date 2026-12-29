import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function Carousel({ label, perView, children }: { label: string; perView: 2 | 3; children: ReactNode }) {
  const track = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const update = useCallback(() => {
    const el = track.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 });
  }, []);

  useEffect(() => {
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [update]);

  const move = (direction: 1 | -1) => {
    const el = track.current;
    const [first, second] = el?.children ?? [];
    if (!el || !first || !second) return;
    const step = (second as HTMLElement).offsetLeft - (first as HTMLElement).offsetLeft;
    const visible = Math.max(1, Math.round(el.clientWidth / step - 0.2));
    el.scrollBy({ left: direction * step * visible });
  };

  return (
    <div className="dopa-carousel" role="group" aria-label={label} data-per-view={perView}>
      <ul ref={track} onScroll={update}>
        {Children.map(children, (child) => <li>{child}</li>)}
      </ul>
      <button type="button" className="dopa-carousel-prev" aria-label="Предыдущие" aria-disabled={edges.start} onClick={() => move(-1)}>
        <ChevronLeft size={22} aria-hidden="true" />
      </button>
      <button type="button" className="dopa-carousel-next" aria-label="Следующие" aria-disabled={edges.end} onClick={() => move(1)}>
        <ChevronRight size={22} aria-hidden="true" />
      </button>
    </div>
  );
}
