import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';

type Option<T extends string | number> = { value: T; label: string };
type Placement = { top?: number; bottom?: number; left: number; width: number; maxHeight: number };

/** A select-only combobox. The menu stays within the settings root and its scroll viewport. */
export function Select<T extends string | number>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange(value: T): void;
}) {
  const id = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef({ text: '', time: 0 });
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(selectedIndex);
  const [placement, setPlacement] = useState<Placement | null>(null);

  const show = (index = selectedIndex) => {
    setActive(index);
    setOpen(true);
  };
  const choose = (index: number) => {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
  };

  useLayoutEffect(() => {
    if (!open || !wrapper.current || !trigger.current) return;
    const element = wrapper.current;
    const button = trigger.current;
    const doc = element.ownerDocument;
    const win = doc.defaultView;
    if (!win) return;
    const ancestors: Element[] = [];
    for (let parent: Element | null = element; parent; parent = parent.parentElement) ancestors.push(parent);

    const position = () => {
      const anchor = button.getBoundingClientRect();
      const host = element.getBoundingClientRect();
      let top = 0;
      let bottom = win.innerHeight;
      let left = 0;
      let right = win.innerWidth;
      // QAM lives inside a scroll pane; fitting only the browser viewport still clips its menu.
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const css = win.getComputedStyle(parent);
        const bounds = parent.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/.test(css.overflowY)) {
          top = Math.max(top, bounds.top + parent.clientTop);
          bottom = Math.min(bottom, bounds.top + parent.clientTop + parent.clientHeight);
        }
        if (/(auto|scroll|hidden|clip)/.test(css.overflowX)) {
          left = Math.max(left, bounds.left + parent.clientLeft);
          right = Math.min(right, bounds.left + parent.clientLeft + parent.clientWidth);
        }
      }
      const gap = 4;
      const margin = 8;
      const below = Math.max(0, bottom - anchor.bottom - gap - margin);
      const above = Math.max(0, anchor.top - top - gap - margin);
      const desiredHeight = Math.min(240, options.length * 36 + 10);
      const upwards = below < desiredHeight && above > below;
      const availableWidth = Math.max(0, right - left - margin * 2);
      // A sliding QAM can temporarily be outside the viewport or have no width at mount.
      // Keep the list hidden until its host has usable bounds, then size it on layout completion.
      if (anchor.width === 0 || availableWidth < 48 || Math.max(above, below) < 36) {
        setPlacement(null);
        return;
      }
      const width = Math.min(Math.max(anchor.width, 168), availableWidth);
      const menuLeft = Math.max(left + margin, Math.min(anchor.right - width, right - margin - width));
      const next: Placement = {
        ...(upwards ? { bottom: host.bottom - anchor.top + gap } : { top: anchor.bottom - host.top + gap }),
        left: menuLeft - host.left,
        width,
        maxHeight: Math.min(240, upwards ? above : below),
      };
      setPlacement((previous) => previous && Object.keys(next).every((key) => previous[key as keyof Placement] === next[key as keyof Placement])
        && previous.top === next.top && previous.bottom === next.bottom ? previous : next);
    };
    const onLayoutEnd = (event: Event) => {
      // Transform animations do not notify ResizeObserver; only host ancestors can move this menu.
      if (ancestors.includes(event.target as Element)) position();
    };
    const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(position) : null;
    if (observer) for (const ancestor of ancestors) observer.observe(ancestor);
    position();
    win.addEventListener('resize', position);
    doc.addEventListener('scroll', position, true);
    const layoutEvents = ['transitionend', 'transitioncancel', 'animationend', 'animationcancel'];
    for (const name of layoutEvents) doc.addEventListener(name, onLayoutEnd, true);
    return () => {
      observer?.disconnect();
      win.removeEventListener('resize', position);
      doc.removeEventListener('scroll', position, true);
      for (const name of layoutEvents) doc.removeEventListener(name, onLayoutEnd, true);
    };
  }, [open, options.length]);

  useLayoutEffect(() => {
    if (!open || !list.current || !placement) return;
    const menu = list.current;
    const option = menu.children[active] as HTMLElement | undefined;
    if (!option) return;
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = option.offsetTop + option.offsetHeight - menu.clientHeight;
    }
  }, [open, active, placement]);

  useEffect(() => {
    if (!open || !wrapper.current) return;
    const element = wrapper.current;
    const doc = element.ownerDocument;
    const dismiss = (event: Event) => {
      if (!element.contains(event.target as Node)) setOpen(false);
    };
    doc.addEventListener('pointerdown', dismiss, true);
    doc.addEventListener('focusin', dismiss, true);
    return () => {
      doc.removeEventListener('pointerdown', dismiss, true);
      doc.removeEventListener('focusin', dismiss, true);
    };
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Tab') { setOpen(false); return; }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) show();
      else setActive((index) => Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))));
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      show(event.key === 'Home' ? 0 : options.length - 1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (open) choose(active);
      else show();
      return;
    }
    if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const now = Date.now();
      const text = now - search.current.time < 700 ? search.current.text + event.key : event.key;
      search.current = { text, time: now };
      const index = options.findIndex((option) => option.label.toLocaleLowerCase().startsWith(text.toLocaleLowerCase()));
      if (index >= 0) { event.preventDefault(); show(index); }
    }
  };

  return <div className="fps-row">
    <label id={`${id}-label`} htmlFor={`${id}-trigger`}>{label}</label>
    <div ref={wrapper} className={`fps-select${open ? ' fps-select-open' : ''}`}>
      <button ref={trigger} id={`${id}-trigger`} type="button" className="fps-select-trigger" role="combobox"
        aria-labelledby={`${id}-label`} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined} aria-activedescendant={open ? `${id}-option-${active}` : undefined}
        onClick={() => open ? setOpen(false) : show()} onKeyDown={onKeyDown}>
        <span>{options[selectedIndex]?.label}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </button>
      {open && <div ref={list} id={`${id}-list`} className={`fps-select-list${placement ? ' fps-select-list-placed' : ''}`} role="listbox" aria-labelledby={`${id}-label`}
        style={{ ...placement, visibility: placement ? 'visible' : 'hidden' } as CSSProperties}>
        {options.map((option, index) => <div key={option.value} id={`${id}-option-${index}`} role="option"
          aria-selected={option.value === value} className={`fps-select-option${index === active ? ' fps-select-option-active' : ''}`}
          onPointerMove={() => setActive(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
          <span>{option.label}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7" /></svg>
        </div>)}
      </div>}
    </div>
  </div>;
}
