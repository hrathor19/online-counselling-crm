'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, ChevronDown, Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface MultiSelectOption {
  value: string;
  label: string;
}

/**
 * Most values "Select all" will add in one click. Every selected value travels
 * in the request URL, and the server rejects URLs much past 16 KB: 300 typical
 * city or college names stay well under that. A longer list asks the reader to
 * type and narrow it first, which is also what they almost always mean.
 */
export const SELECT_ALL_LIMIT = 300;

/**
 * The "Select all" row at the top of a multi-select dropdown.
 *
 * It acts on `targets`: the search results while something is typed, the
 * whole list otherwise, so it never selects values the reader cannot see.
 * Selecting adds to what is already selected (a pick made under another search
 * survives); when every target is already on, the row clears just those.
 * The box shows a tick when all targets are selected, a dash when some are.
 */
export function SelectAllRow({
  targets, selected, onChange, searching, className, onClear, clearCount = 0,
}: {
  targets: string[];
  selected: string[];
  onChange: (v: string[]) => void;
  searching: boolean;
  className?: string;
  /** Shows a "Clear (n)" link on the row that empties the whole selection. */
  onClear?: () => void;
  clearCount?: number;
}) {
  const clear = onClear && clearCount > 0 && (
    <button
      type="button"
      onClick={onClear}
      className="shrink-0 px-2.5 text-[11px] text-muted-foreground transition-colors hover:text-destructive"
    >
      Clear ({clearCount})
    </button>
  );
  if (targets.length === 0) {
    return clear ? <div className="flex justify-end border-b border-border/60 py-1.5">{clear}</div> : null;
  }

  const sel = new Set(selected);
  const all = targets.every((v) => sel.has(v));
  const some = !all && targets.some((v) => sel.has(v));

  if (!all && targets.length > SELECT_ALL_LIMIT) {
    return (
      <div className="flex items-center border-b border-border/60">
        <p className={cn('flex-1 px-2.5 py-1.5 text-[11px] text-muted-foreground', className)}>
          {targets.length} {searching ? 'matches' : 'options'}. Type to narrow below {SELECT_ALL_LIMIT} to select all.
        </p>
        {clear}
      </div>
    );
  }

  function toggleAll() {
    if (all) {
      const drop = new Set(targets);
      onChange(selected.filter((v) => !drop.has(v)));
    } else {
      onChange(Array.from(new Set([...selected, ...targets])));
    }
  }

  return (
    <div className="flex items-center border-b border-border/60">
      <button
        type="button"
        onClick={toggleAll}
        className={cn('flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-xs font-medium hover:bg-muted/50', className)}
      >
        <span
          className={cn(
            'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border',
            all ? 'border-primary bg-primary' : some ? 'border-primary bg-primary/25' : 'border-input',
          )}
        >
          {all && <Check className="h-2.5 w-2.5 text-primary-foreground" />}
          {/* A dash, not a tick, when only some are on. */}
          {some && <span className="h-0.5 w-2 rounded-full bg-primary" />}
        </span>
        <span className="truncate">
          {all ? 'Deselect all' : 'Select all'}
          {searching ? ` matching (${targets.length})` : ` (${targets.length})`}
        </span>
      </button>
      {clear}
    </div>
  );
}

/** Searchable, multi-select dropdown filter — button trigger + popover with a
 * search box, checkbox list, and selected-chips footer. Shared by any filter
 * bar that needs to match the All Leads page's city/state/course/college/etc.
 * filter UX exactly. */
export function MultiSelectFilter({
  placeholder,
  options,
  selected,
  onChange,
  loading,
  triggerClassName,
  selectAll,
}: {
  placeholder: string;
  options: MultiSelectOption[];
  selected: string[];
  onChange: (v: string[]) => void;
  loading?: boolean;
  /**
   * Adds a "Select all" row at the top of the list.
   *
   * While the reader is searching it selects only the matches. A list longer
   * than SELECT_ALL_LIMIT has to be narrowed by searching first, so the request
   * URL cannot grow past what the server accepts.
   */
  selectAll?: boolean;
  /** Overrides the trigger button's sizing classes (defaults to the compact
   * inline-filter-bar look used on the All Leads page). */
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handle = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [open]);

  // Reset search when closed
  useEffect(() => { if (!open) setQuery(''); }, [open]);

  // Every match, not just the 250 drawn: "Select all matching" must take all of
  // them, including ones past the end of the visible list.
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);
  const filtered = useMemo(() => matches.slice(0, 250), [matches]);

  function toggle(value: string) {
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  }

  // Button label
  const btnLabel = useMemo(() => {
    if (selected.length === 0) return null;
    if (selected.length === 1) {
      return options.find((o) => o.value === selected[0])?.label ?? selected[0];
    }
    if (selected.length === 2) {
      return selected.map((v) => options.find((o) => o.value === v)?.label ?? v).join(', ');
    }
    return `${selected.length} selected`;
  }, [selected, options]);

  return (
    <div ref={ref} className="relative flex-1 min-w-[calc(50%-0.25rem)] sm:flex-none sm:min-w-0">
      {/* Trigger button */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          'rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring flex items-center gap-1.5',
          triggerClassName ?? 'h-8 w-full sm:w-auto sm:min-w-[120px] sm:max-w-[200px]',
          selected.length > 0 ? 'text-foreground border-primary/50' : 'text-muted-foreground'
        )}
      >
        <span className="flex-1 truncate text-left text-xs">
          {btnLabel ?? placeholder}
        </span>
        {selected.length > 0 && (
          <span
            className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground shrink-0"
            onClick={(e) => { e.stopPropagation(); onChange([]); }}
            title="Clear"
          >
            {selected.length > 9 ? '9+' : selected.length}
          </span>
        )}
        <ChevronDown className={cn('h-3 w-3 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>

      {/* Dropdown */}
      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 w-64 max-w-[calc(100vw-2.5rem)] rounded-md border border-border bg-background shadow-lg flex flex-col">
          {/* Search */}
          <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-1.5 shrink-0">
            <Search className="h-3 w-3 text-muted-foreground shrink-0" />
            <input
              autoFocus
              className="flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              placeholder={`Search ${placeholder.toLowerCase()}…`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button onClick={() => setQuery('')} className="text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Select all — acts on the search results while a query is typed */}
          {selectAll && !loading && (
            <SelectAllRow
              targets={matches.map((o) => o.value)}
              selected={selected}
              onChange={onChange}
              searching={!!query.trim()}
            />
          )}

          {/* Options list */}
          <ul className="max-h-56 overflow-y-auto py-0.5">
            {loading && (
              <li className="px-3 py-2 text-xs text-muted-foreground">Loading…</li>
            )}
            {!loading && filtered.length === 0 && (
              <li className="px-3 py-2 text-xs text-muted-foreground">No results</li>
            )}
            {!loading && filtered.map((opt) => {
              const checked = selected.includes(opt.value);
              return (
                <li
                  key={opt.value}
                  onClick={() => toggle(opt.value)}
                  className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-xs hover:bg-muted/50 select-none"
                >
                  <span className={cn(
                    'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border',
                    checked ? 'bg-primary border-primary' : 'border-input'
                  )}>
                    {checked && <Check className="h-2.5 w-2.5 text-primary-foreground" />}
                  </span>
                  <span className="truncate">{opt.label}</span>
                </li>
              );
            })}
            {matches.length > 250 && (
              <li className="px-3 py-1.5 text-[10px] text-muted-foreground italic border-t border-border/40">
                Showing 250 of {matches.length} — type to narrow
              </li>
            )}
          </ul>

          {/* Footer: selected chips + clear link */}
          {selected.length > 0 && (
            <div className="border-t border-border/60 px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap gap-1 flex-1 min-w-0">
                {selected.slice(0, 4).map((v) => {
                  const lbl = options.find((o) => o.value === v)?.label ?? v;
                  return (
                    <span key={v} className="inline-flex items-center gap-0.5 rounded bg-primary/15 border border-primary/30 px-1.5 py-0.5 text-[10px] text-primary">
                      <span className="max-w-[80px] truncate">{lbl}</span>
                      <button onClick={(e) => { e.stopPropagation(); toggle(v); }} className="hover:text-destructive ml-0.5">
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  );
                })}
                {selected.length > 4 && (
                  <span className="text-[10px] text-muted-foreground self-center">+{selected.length - 4} more</span>
                )}
              </div>
              <button onClick={() => onChange([])} className="text-[10px] text-muted-foreground hover:text-destructive shrink-0">
                Clear
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
