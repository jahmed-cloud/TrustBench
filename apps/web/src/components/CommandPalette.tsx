// "Jump to" palette: Ctrl/Cmd+K or "/" opens it; type to filter pages and labs; Enter goes there.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useApi } from '../api.ts';
import { PAGES } from '../site.ts';
import { isTyping } from './PageHelp.tsx';

type LabSummary = { id: string; title: string; track: string; completed: number; total: number };
type Item = { key: string; to: string; label: string; hint: string; icon: string; group: 'Pages' | 'Labs'; text: string };

export function useCommandPalette() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return { open, setOpen };
}

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const labs = useApi<LabSummary[]>('/api/labs');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const all = useMemo<Item[]>(
    () => [
      ...PAGES.map((p) => ({ key: `p:${p.to}`, to: p.to, label: p.label, hint: `${p.section} · ${p.blurb}`, icon: p.icon, group: 'Pages' as const, text: `${p.label} ${p.section} ${p.blurb} ${p.keywords ?? ''}`.toLowerCase() })),
      ...(labs.data ?? []).map((l) => ({
        key: `l:${l.id}`,
        to: `/labs/${l.id}`,
        label: l.title,
        hint: `Lab · ${l.track}${l.total ? ` · ${l.completed}/${l.total} checks` : ''}`,
        icon: l.total > 0 && l.completed >= l.total ? '✓' : '📘',
        group: 'Labs' as const,
        text: `${l.title} ${l.track} lab ${l.id}`.toLowerCase(),
      })),
    ],
    [labs.data],
  );

  const items = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return all.filter((i) => i.group === 'Pages');
    const score = (i: Item) => {
      const label = i.label.toLowerCase();
      return (label.startsWith(words[0]!) ? 0 : label.includes(words[0]!) ? 1 : 2) + (i.group === 'Labs' ? 0.5 : 0);
    };
    return all.filter((i) => words.every((w) => i.text.includes(w))).sort((a, b) => score(a) - score(b)).slice(0, 30);
  }, [all, q]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const go = (i: Item | undefined) => {
    if (!i) return;
    onClose();
    navigate(i.to);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-[12vh]" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Jump to a page or lab" className="w-full max-w-xl overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-slate-200" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-slate-100 px-3">
          <span aria-hidden className="text-slate-400">⌕</span>
          <input
            autoFocus
            className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-slate-400"
            placeholder="Jump to a page or lab… (try “saml”, “device code”, “leaver”)"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, items.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                go(items[sel]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <kbd className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-500">Esc</kbd>
        </div>
        <ul ref={listRef} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-auto py-1">
          {items.length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">Nothing matches “{q}”.</li>}
          {items.map((i, idx) => (
            <li key={i.key} data-idx={idx} role="option" aria-selected={idx === sel}>
              {(idx === 0 || items[idx - 1]!.group !== i.group) && <div className="px-4 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{i.group}</div>}
              <button
                type="button"
                onMouseMove={() => setSel(idx)}
                onClick={() => go(i)}
                className={`flex w-full items-center gap-3 px-4 py-2 text-left ${idx === sel ? 'bg-indigo-50' : ''}`}
              >
                <span aria-hidden className="w-5 text-center">{i.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${idx === sel ? 'font-semibold text-indigo-800' : 'font-medium text-slate-800'}`}>{i.label}</span>
                  <span className="block truncate text-xs text-slate-500">{i.hint}</span>
                </span>
                {idx === sel && <span className="text-xs text-indigo-600">↵</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex gap-4 border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
          <span>↑↓ to move</span>
          <span>↵ to open</span>
          <span>Ctrl K or / to open this anywhere</span>
          <span>? for page help</span>
        </div>
      </div>
    </div>
  );
}
