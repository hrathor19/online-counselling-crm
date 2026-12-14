'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { BarChart3, Loader2, Download, Users, Info, GraduationCap, Building2, AlertTriangle, Megaphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MultiSelectFilter } from '@/components/shared/multi-select-filter';
import { cn } from '@/lib/utils';
import { istDayKey, formatSheetDate } from '@/lib/ist-time';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Row {
  id: string; employeeCode: string | null; name: string;
  tl: string | null; manager: string | null; zone: string | null; language: string | null;
  joiningDate: string | null; dialedCalls: number; connectedCalls: number; notConnectedCalls: number;
  applications: number; admissions: number;
}

interface ReportResponse {
  view: 'agent' | 'team' | 'manager';
  range: string;
  label: string;
  rows: Row[];
  summary: {
    totalAgents: number; dialedCalls: number; connectedCalls: number; notConnectedCalls: number;
    applications: number; admissions: number;
  };
  feedbackBreakdown: {
    universities: number;
    total: number;
    rows: { feedback: string; category: string | null; leads: number }[];
    label: string;
  };
  collegeBreakdown: {
    label: string;
    availableOutcomes: string[];
    /** Outcomes with no feedback category — counted as Not Connected, named so. */
    uncategorisedOutcomes: string[];
    rows: {
      college: string; dialed: number; connected: number; notConnected: number;
      connectedPct: number | null; outcomes: Record<string, number>;
    }[];
    totals: {
      dialed: number; connected: number; notConnected: number;
      connectedPct: number | null; outcomes: Record<string, number>;
    };
  };
  sourceBreakdown: {
    label: string;
    sources: string[];
    rows: { feedback: string; category: string | null; counts: Record<string, number>; total: number }[];
    sourceTotals: Record<string, number>;
    grandTotal: number;
  };
  /**
   * The same three tables limited to leads uploaded in the window, for each
   * section's "Only leads uploaded in this period" checkbox. Null for Overall.
   */
  feedbackBreakdownNew: ReportResponse['feedbackBreakdown'] | null;
  collegeBreakdownNew: ReportResponse['collegeBreakdown'] | null;
  sourceBreakdownNew: ReportResponse['sourceBreakdown'] | null;
  benchmarking: { kpi: string; unit: string; period: string; target: number; actual: number | null; pct: number | null }[];
  choices: { agents: { id: string; name: string; employeeCode: string | null }[]; tls: { id: string; name: string }[] };
}

const SELECT =
  'h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Rows are tinted by the admin-maintained feedback category, not by a hardcoded
 * list of "good" outcomes — that way the colouring follows Manage Feedbacks and
 * matches the pills on All Leads instead of drifting from them.
 */
function categoryTone(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  // Stronger in dark: a /10 wash over a near-black surface is invisible, and the
  // tint is the only at-a-glance signal of the category besides the tooltip.
  if (c === 'connected') return 'bg-emerald-500/10 dark:bg-emerald-500/[0.16]';
  if (c === 'not connected') return 'bg-red-500/[0.06] dark:bg-red-500/[0.13]';
  if (c === 'warm') return 'bg-amber-500/10 dark:bg-amber-500/[0.16]';
  if (c === 'cold') return 'bg-sky-500/10 dark:bg-sky-500/[0.16]';
  return '';
}

/**
 * Outcome columns shown by default — the ones the spreadsheet this replaces
 * tracked. Matched by label and skipped when absent, so renaming or deleting a
 * feedback option degrades to a missing column rather than a crash. If none of
 * them exist the report falls back to the busiest outcomes, so it is never
 * blank for an organisation using different labels.
 */
function pctTone(pct: number | null) {
  if (pct === null) return 'text-muted-foreground';
  if (pct >= 100) return 'text-emerald-600 dark:text-emerald-400';
  if (pct >= 50) return 'text-amber-600 dark:text-amber-400';
  return 'text-red-500';
}

/**
 * "Only leads uploaded in this period" — one per breakdown section, each
 * independent. Disabled for Overall, which has no period to be new in.
 */
function UploadedInPeriodToggle({
  checked, available, onChange,
}: { checked: boolean; available: boolean; onChange: (v: boolean) => void }) {
  return (
    <label
      className={cn(
        'inline-flex h-8 select-none items-center gap-2 rounded-md border px-3 text-xs font-medium transition-colors',
        !available
          ? 'cursor-not-allowed border-input bg-background opacity-50'
          : checked
            ? 'cursor-pointer border-primary/40 bg-primary/10 text-primary'
            : 'cursor-pointer border-input bg-background text-foreground hover:bg-muted/60',
      )}
      title={
        available
          ? 'Count only leads uploaded (or added to the CRM) within the selected dates, not older leads worked in this period'
          : 'Overall covers all time, so every lead is in the period. Pick Date wise or Weekly to use this.'
      }
    >
      <input
        type="checkbox"
        className="h-3.5 w-3.5 cursor-pointer accent-primary disabled:cursor-not-allowed"
        checked={checked && available}
        disabled={!available}
        onChange={(e) => onChange(e.target.checked)}
      />
      Only leads uploaded in this period
    </label>
  );
}

/** Says how much of the period's work the narrowed table is showing. */
function UploadedInPeriodBanner({
  shown, total, onShowAll,
}: { shown: number; total: number; onShowAll: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-foreground">
      <Info className="h-3.5 w-3.5 shrink-0 text-primary" />
      <span>
        Showing <b className="tabular-nums">{shown.toLocaleString('en-IN')}</b> of{' '}
        <b className="tabular-nums">{total.toLocaleString('en-IN')}</b> leads worked in this period:
        only those uploaded in the same period. Older leads worked in it are left out.
      </span>
      <button type="button" className="ml-auto font-medium text-primary hover:underline" onClick={onShowAll}>
        Show all leads
      </button>
    </div>
  );
}

const EMPTY_FEEDBACK: ReportResponse['feedbackBreakdown'] = { universities: 0, total: 0, rows: [], label: '' };
const EMPTY_COLLEGE: ReportResponse['collegeBreakdown'] = {
  label: '', availableOutcomes: [], uncategorisedOutcomes: [], rows: [],
  totals: { dialed: 0, connected: 0, notConnected: 0, connectedPct: null, outcomes: {} },
};

export default function ReportsPage() {
  const { data: session } = useSession();
  const today = istDayKey(new Date());

  const [range, setRange] = useState<'DATEWISE' | 'WEEKLY' | 'OVERALL'>('DATEWISE');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [tlIds, setTlIds] = useState<string[]>([]);

  const { data, isLoading, isFetching, error } = useQuery<ReportResponse>({
    queryKey: ['agent-report', range, from, to, agentIds, tlIds],
    queryFn: () => {
      const p = new URLSearchParams({ range });
      if (range === 'DATEWISE') { p.set('from', from); p.set('to', to); }
      if (agentIds.length) p.set('agentIds', agentIds.join(','));
      if (tlIds.length) p.set('tlIds', tlIds.join(','));
      // An error body is not a report: throw so the page shows a message
      // instead of crashing on missing fields.
      return fetch(`/api/reports/agent-performance?${p}`).then(async (r) => {
        const json = await r.json().catch(() => null);
        if (!r.ok || !json?.summary) {
          throw new Error(typeof json?.error === 'string' ? json.error : 'Could not load the report');
        }
        return json as ReportResponse;
      });
    },
    retry: false,
    enabled: !!session?.user?.id,
    placeholderData: (prev) => prev,
  });

  const view = data?.view ?? 'agent';
  const rows = data?.rows ?? [];

  // The agent list the server sends already follows the TL filter. Anyone still
  // selected who has dropped off it is cleared, so the filter bar can never show
  // a chip for an agent the report is no longer able to include.
  const agentOptions = useMemo(
    () => (data?.choices.agents ?? []).map((a) => ({
      value: a.id,
      label: a.employeeCode ? `${a.name} · ${a.employeeCode}` : a.name,
    })),
    [data?.choices.agents],
  );

  useEffect(() => {
    if (!data) return;
    const allowed = new Set(data.choices.agents.map((a) => a.id));
    setAgentIds((cur) => (cur.every((id) => allowed.has(id)) ? cur : cur.filter((id) => allowed.has(id))));
  }, [data]);

  function exportCsv() {
    if (!data) return;
    const head = [
      'Agent ID', 'Agent Name', 'Agent TL', 'Agent Manager', 'Joining Date', 'Agent Zone', 'Agent Language',
      'Total Dialed Calls', 'Total Connected Calls', 'Total Not Connected Calls',
      'Total Application', 'Total Admission',
    ];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const body = rows.map((r) => [
      // ISO in the export so it sorts and filters properly in Excel.
      r.employeeCode ?? '', r.name, r.tl ?? '', r.manager ?? '', r.joiningDate ?? '', r.zone ?? '', r.language ?? '',
      r.dialedCalls, r.connectedCalls, r.notConnectedCalls, r.applications, r.admissions,
    ].map(esc).join(','));
    const blob = new Blob([[head.map(esc).join(','), ...body].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `performance_${data.label.replace(/\W+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /**
   * Two columns, in the same order as on screen, so it drops straight into the
   * spreadsheet this table replaces: the university count on top, one row per
   * outcome, the total at the foot.
   */
  // Each section's "Only leads uploaded in this period" switch. The narrowed
  // tables arrive with the report, so switching is instant.
  const [fbNewOnly, setFbNewOnly] = useState(false);
  const fbShowNew = fbNewOnly && !!data?.feedbackBreakdownNew;
  const fb = (fbShowNew ? data?.feedbackBreakdownNew : data?.feedbackBreakdown) ?? EMPTY_FEEDBACK;

  function exportFeedbackCsv() {
    if (!data) return;
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['University/Institution Count', fb.universities],
      ...fb.rows.map((r) => [r.feedback, r.leads]),
      ['Total', fb.total],
    ].map((cells) => cells.map(esc).join(','));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `feedback_summary_${fb.label.replace(/\W+/g, '_')}${fbShowNew ? '_uploaded_in_period' : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Which outcome columns the college table shows. Held here rather than sent to
  // the server: every outcome's per-college count is already in the response, so
  // changing columns is instant and costs no query.
  const [outcomeCols, setOutcomeCols] = useState<string[] | null>(null);
  const [cbNewOnly, setCbNewOnly] = useState(false);
  const cbShowNew = cbNewOnly && !!data?.collegeBreakdownNew;
  const cb = (cbShowNew ? data?.collegeBreakdownNew : data?.collegeBreakdown) ?? EMPTY_COLLEGE;
  // Memoised so the `?? []` fallback does not mint a fresh array every render,
  // which would make the memo below recompute each time for nothing. Taken from
  // the full table even when only new leads are shown, so the columns and the
  // picker stay put when the checkbox is ticked.
  const available = useMemo(
    () => data?.collegeBreakdown.availableOutcomes ?? [],
    [data?.collegeBreakdown.availableOutcomes],
  );
  /**
   * Every outcome that occurred, in the fixed sequence management reads the
   * report in — see COLLEGE_OUTCOME_ORDER. It used to default to five
   * hand-picked outcomes, which quietly omitted the rest.
   *
   * Narrowing with the picker keeps that sequence rather than the order the
   * boxes happened to be ticked in.
   */
  const shownOutcomes = useMemo(() => {
    if (!outcomeCols) return available;
    const picked = new Set(outcomeCols);
    return available.filter((o) => picked.has(o));
  }, [outcomeCols, available]);

  function exportCollegeCsv() {
    if (!data) return;
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = [
      'University Name', 'Dialed', 'Connected', 'Connected %', 'Not Connected',
      ...shownOutcomes,
    ];
    const line = (name: string, r: typeof cb.totals) => [
      name, r.dialed, r.connected, r.connectedPct === null ? '' : `${r.connectedPct}%`, r.notConnected,
      ...shownOutcomes.map((o) => r.outcomes[o] ?? 0),
    ];
    const lines = [
      // The date banner sits above the header row, matching both the layout on
      // screen and the sheet this replaces.
      line(formatSheetDate(cb.label), cb.totals),
      head,
      ...cb.rows.map((r) => line(r.college, r)),
    ].map((cells) => cells.map(esc).join(','));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `college_wise_${cb.label.replace(/\W+/g, '_')}${cbShowNew ? '_uploaded_in_period' : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Which sources the Source wise table shows; null means all of them. Filtered
  // here rather than on the server — every source's counts are already in the
  // response, so changing the selection is instant.
  const [sourceCols, setSourceCols] = useState<string[] | null>(null);
  const [srcNewOnly, setSrcNewOnly] = useState(false);
  const newOnlyAvailable = !!data?.sourceBreakdownNew;
  const showingNewOnly = srcNewOnly && newOnlyAvailable;
  const activeSource = showingNewOnly ? data?.sourceBreakdownNew ?? undefined : data?.sourceBreakdown;
  const sourceView = useMemo(() => {
    const sb = activeSource;
    if (!sb) return { sources: [] as string[], rows: [] as ReportResponse['sourceBreakdown']['rows'], sourceTotals: {} as Record<string, number>, grandTotal: 0 };
    // Keep only picks that still exist in this window, in the table's A–Z order.
    const picked = sourceCols ? new Set(sourceCols) : null;
    const sources = picked ? sb.sources.filter((src) => picked.has(src)) : sb.sources;
    const rows = sb.rows
      .map((r) => ({ ...r, total: sources.reduce((n, src) => n + (r.counts[src] ?? 0), 0) }))
      // A feedback none of the chosen sources has is dropped, as a pivot would.
      .filter((r) => r.total > 0);
    const sourceTotals = Object.fromEntries(sources.map((src) => [src, sb.sourceTotals[src] ?? 0]));
    return { sources, rows, sourceTotals, grandTotal: rows.reduce((n, r) => n + r.total, 0) };
  }, [activeSource, sourceCols]);
  const filteringSources = !!sourceCols && sourceView.sources.length < (activeSource?.sources.length ?? 0);

  /**
   * The pivot exactly as it is on screen: feedback down the side, one column per
   * source, Grand Total column and row. Empty cells stay empty, as in the
   * spreadsheet pivot this mirrors.
   */
  function exportSourceCsv() {
    if (!data) return;
    const sb = { ...sourceView, label: data.sourceBreakdown.label };
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Master Feedback', ...sb.sources, 'Grand Total'],
      ...sb.rows.map((r) => [r.feedback, ...sb.sources.map((src) => r.counts[src] || ''), r.total]),
      ['Grand Total', ...sb.sources.map((src) => sb.sourceTotals[src] ?? 0), sb.grandTotal],
    ].map((cells) => cells.map(esc).join(','));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `source_wise_${sb.label.replace(/\W+/g, '_')}${showingNewOnly ? '_uploaded_in_period' : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const title =
    view === 'agent' ? 'My Performance' : view === 'team' ? 'Team Performance' : 'Performance Reports';

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 py-2">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <BarChart3 className="h-5 w-5 text-primary" /> {title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {view === 'agent'
              ? 'Your activity and how it compares with your targets.'
              : view === 'team'
              ? 'Your agents’ activity, individually and as a team.'
              : 'Every agent’s activity, individually and rolled up by team.'}
          </p>
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={!data || rows.length === 0}>
          <Download className="mr-2 h-4 w-4" /> Export CSV
        </Button>
      </div>

      {/* ── Filters ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-muted/20 p-3">
        <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
          {(['DATEWISE', 'WEEKLY', 'OVERALL'] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={cn('rounded-md px-3 py-1 text-xs font-medium transition-colors',
                range === r ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
            >
              {r === 'DATEWISE' ? 'Datewise' : r === 'WEEKLY' ? 'Weekly' : 'Overall'}
            </button>
          ))}
        </div>

        {range === 'DATEWISE' && (
          <>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={SELECT} aria-label="From date" />
            <span className="text-xs text-muted-foreground">to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={SELECT} aria-label="To date" />
          </>
        )}

        {view === 'manager' && (
          <MultiSelectFilter
            placeholder="All Team Leaders"
            options={(data?.choices.tls ?? []).map((t) => ({ value: t.id, label: t.name }))}
            selected={tlIds}
            onChange={setTlIds}
            triggerClassName="h-9 w-full sm:w-auto sm:min-w-[180px] sm:max-w-[260px]"
          />
        )}

        {view !== 'agent' && (
          <MultiSelectFilter
            placeholder="All Agents"
            options={agentOptions}
            selected={agentIds}
            onChange={setAgentIds}
            triggerClassName="h-9 w-full sm:w-auto sm:min-w-[180px] sm:max-w-[260px]"
          />
        )}

        <span className="ml-auto text-xs text-muted-foreground">
          {data?.label}{isFetching && ' · updating…'}
        </span>
      </div>

      {error && !data ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-center text-sm text-destructive">
          {(error as Error).message === 'Forbidden' ? 'Your role does not have access to this report.' : (error as Error).message}
        </div>
      ) : isLoading || !data ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <>
          {/* ── Team roll-up: TL and manager only ─────────────────────── */}
          {view !== 'agent' && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">Team totals <span className="font-normal text-muted-foreground">— all your agents, ignoring the agent filter</span></h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: 'Total Agents', value: data.summary.totalAgents, icon: true },
                  { label: 'Dialed Calls', value: data.summary.dialedCalls },
                  { label: 'Connected', value: data.summary.connectedCalls },
                  { label: 'Not Connected', value: data.summary.notConnectedCalls },
                  { label: 'Applications', value: data.summary.applications },
                  { label: 'Admissions', value: data.summary.admissions },
                ].map((c) => (
                  <div key={c.label} className="rounded-xl border border-border/60 bg-card p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      {c.icon && <Users className="h-3 w-3" />}{c.label}
                    </div>
                    <div className="mt-1 text-xl font-bold tabular-nums">{c.value.toLocaleString('en-IN')}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ── Per-agent detail ───────────────────────────────────────── */}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">{view === 'agent' ? 'My activity' : 'Agent detail'}</h2>
            <div className="overflow-x-auto rounded-xl border border-border/60">
              <table className="w-full min-w-[1000px] text-xs">
                <thead className="bg-muted/60">
                  <tr>
                    {['Agent ID', 'Agent Name', 'Agent TL', 'Agent Manager', 'Joining Date', 'Zone', 'Language',
                      'Dialed', 'Connected', 'Not Connected', 'Application', 'Admission'].map((h, i) => (
                      <th key={h} className={cn('px-3 py-2.5 font-semibold whitespace-nowrap text-muted-foreground', i > 6 ? 'text-center' : 'text-left')}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr><td colSpan={12} className="px-4 py-10 text-center text-muted-foreground">No agents match these filters.</td></tr>
                  ) : rows.map((r) => (
                    <tr key={r.id} className="border-t border-border/50 hover:bg-muted/30">
                      <td className="px-3 py-2.5 font-mono text-[10px] text-muted-foreground whitespace-nowrap">{r.employeeCode ?? '—'}</td>
                      <td className="px-3 py-2.5 font-medium whitespace-nowrap">{r.name}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">{r.tl ?? '—'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">{r.manager ?? '—'}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap text-muted-foreground">
                        {r.joiningDate
                          ? new Date(`${r.joiningDate}T00:00:00Z`).toLocaleDateString('en-IN', {
                              day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC',
                            })
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">{r.zone ?? '—'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">{r.language ?? '—'}</td>
                      <td className="px-3 py-2.5 text-center tabular-nums font-medium">{r.dialedCalls}</td>
                      <td className="px-3 py-2.5 text-center tabular-nums text-emerald-600 dark:text-emerald-400">{r.connectedCalls}</td>
                      <td className="px-3 py-2.5 text-center tabular-nums text-red-500">{r.notConnectedCalls}</td>
                      <td className="px-3 py-2.5 text-center tabular-nums">{r.applications}</td>
                      <td className="px-3 py-2.5 text-center tabular-nums">{r.admissions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-muted-foreground">
              <Info className="mr-1 inline h-3 w-3" />
              Applications and Admissions are approved receipts, counted by date paid.
            </p>
          </section>

          {/* ── Feedback summary ───────────────────────────────────────── */}
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">
                Feedback summary{' '}
                <span className="font-normal text-muted-foreground">
                  {fbShowNew
                    ? '— leads uploaded in this period, counted once under their latest feedback'
                    : '— every lead worked in this window, counted once under its latest feedback'}
                </span>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <UploadedInPeriodToggle checked={fbNewOnly} available={!!data.feedbackBreakdownNew} onChange={setFbNewOnly} />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={exportFeedbackCsv}
                  disabled={fb.rows.length === 0}
                >
                  <Download className="mr-2 h-3.5 w-3.5" /> Download
                </Button>
              </div>
            </div>

            {fbShowNew && (
              <UploadedInPeriodBanner
                shown={fb.total}
                total={data.feedbackBreakdown.total}
                onShowAll={() => setFbNewOnly(false)}
              />
            )}

            <div className="overflow-hidden rounded-xl border border-border/60">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/60 bg-amber-500/15">
                    <th className="px-4 py-2.5 text-left font-bold" colSpan={2}>
                      <GraduationCap className="mr-1.5 inline h-4 w-4 align-text-bottom" />
                      University/Institution Count
                    </th>
                    <th className="px-4 py-2.5 text-right font-bold tabular-nums">
                      {fb.universities.toLocaleString('en-IN')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {fb.rows.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-10 text-center text-muted-foreground">
                        {fbShowNew && data.feedbackBreakdown.rows.length > 0
                          ? 'None of the leads worked in this window were uploaded in it.'
                          : 'No follow-ups were logged in this window.'}
                      </td>
                    </tr>
                  ) : (
                    fb.rows.map((r) => {
                      const share = fb.total > 0
                        ? (r.leads / fb.total) * 100
                        : 0;
                      return (
                        <tr
                          key={r.feedback}
                          className={cn('border-b border-border/40 last:border-b-0', categoryTone(r.category))}
                          title={r.category ? `${r.category} category` : 'No category set'}
                        >
                          <td className="whitespace-nowrap px-4 py-2">{r.feedback}</td>
                          {/*
                            One hue, not one per category: this column's job is
                            magnitude, and a colour per row would be a 22-way
                            rainbow encoding nothing. The category is already
                            carried by the row tint. Square at the baseline,
                            4px rounded at the data end.
                          */}
                          <td className="w-full px-4 py-2">
                            <div className="flex items-center gap-2.5">
                              <div className="h-2 min-w-[3rem] flex-1 overflow-hidden rounded-sm bg-primary/10">
                                <div
                                  className="h-full rounded-r-[4px] bg-primary/70"
                                  style={{ width: `${share}%` }}
                                />
                              </div>
                              <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                                {/* A row that exists is never "0%" — that reads as nothing happened. */}
                                {share > 0 && share < 1 ? '<1%' : `${Math.round(share)}%`}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">{r.leads.toLocaleString('en-IN')}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {fb.rows.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-border bg-amber-500/15">
                      <td className="px-4 py-2.5 font-bold" colSpan={2}>Total</td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                        {fb.total.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <p className="text-[11px] text-muted-foreground">
              <Info className="mr-1 inline h-3 w-3" />
              Every follow-up in this window, whoever logged it — including agents who have since
              left, so past periods do not shrink as people move on. Narrow it with the filters
              above. A lead appears once, under its latest feedback, so the Total is leads worked,
              not follow-ups logged. Outcomes nobody used do not appear. Row colour is the
              feedback&rsquo;s category.
              {' '}It will not always match Dialed Calls above: that strip counts active agents only,
              and counts a lead once for each agent who worked it. Tick{' '}
              <b>Only leads uploaded in this period</b> to count just the leads that entered the CRM
              within the selected dates (their upload date, or the date they were added when there is
              none).
            </p>
          </section>

          {/* ── College-wise ───────────────────────────────────────────── */}
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">
                University / College wise{' '}
                <span className="font-normal text-muted-foreground">
                  {cbShowNew
                    ? '— leads uploaded in this period, split by college'
                    : '— the same leads, split by college instead of by outcome'}
                </span>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <UploadedInPeriodToggle checked={cbNewOnly} available={!!data.collegeBreakdownNew} onChange={setCbNewOnly} />
                <MultiSelectFilter
                  placeholder="Outcome columns"
                  options={available.map((o) => ({ value: o, label: o }))}
                  selected={shownOutcomes}
                  onChange={setOutcomeCols}
                  // Safe here: the list is one entry per feedback option that
                  // occurred, so a couple of dozen at most, and it only adds
                  // columns to a table rather than going into a query string.
                  selectAll
                  triggerClassName="h-8 w-full sm:w-auto sm:min-w-[170px] sm:max-w-[260px]"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={exportCollegeCsv}
                  disabled={cb.rows.length === 0}
                >
                  <Download className="mr-2 h-3.5 w-3.5" /> Download
                </Button>
              </div>
            </div>

            {cbShowNew && (
              <UploadedInPeriodBanner
                shown={cb.totals.dialed}
                total={data.collegeBreakdown.totals.dialed}
                onShowAll={() => setCbNewOnly(false)}
              />
            )}

            <div className="overflow-x-auto rounded-xl border border-border/60">
              <table className="w-full min-w-[820px] text-xs">
                <thead>
                  {/* Totals sit above the rows, as they do in the sheet this replaces —
                      the headline is read first and the detail is the evidence for it. */}
                  <tr className="bg-amber-500/15 font-bold">
                    <th className="px-3 py-2.5 text-left whitespace-nowrap">{formatSheetDate(cb.label)}</th>
                    <th className="px-3 py-2.5 text-center tabular-nums">{cb.totals.dialed.toLocaleString('en-IN')}</th>
                    <th className="px-3 py-2.5 text-center tabular-nums">{cb.totals.connected.toLocaleString('en-IN')}</th>
                    <th className="px-3 py-2.5 text-center tabular-nums">
                      {cb.totals.connectedPct === null ? '—' : `${cb.totals.connectedPct}%`}
                    </th>
                    <th className="px-3 py-2.5 text-center tabular-nums">{cb.totals.notConnected.toLocaleString('en-IN')}</th>
                    {shownOutcomes.map((o) => (
                      <th key={o} className="px-3 py-2.5 text-center tabular-nums">
                        {(cb.totals.outcomes[o] ?? 0).toLocaleString('en-IN')}
                      </th>
                    ))}
                  </tr>
                  <tr className="border-y border-border/60 bg-emerald-500/10 text-muted-foreground">
                    <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                      <Building2 className="mr-1.5 inline h-3.5 w-3.5 align-text-bottom" />University Name
                    </th>
                    {['Dialed', 'Connected', 'Connected %', 'Not Connected', ...shownOutcomes].map((h) => (
                      <th key={h} className="px-3 py-2 text-center font-semibold whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cb.rows.length === 0 ? (
                    <tr>
                      <td colSpan={5 + shownOutcomes.length} className="px-4 py-10 text-center text-muted-foreground">
                        {cbShowNew && data.collegeBreakdown.rows.length > 0
                          ? 'None of the leads worked in this window were uploaded in it.'
                          : 'No follow-ups were logged in this window.'}
                      </td>
                    </tr>
                  ) : (
                    cb.rows.map((r) => (
                      <tr key={r.college} className="border-b border-border/40 last:border-b-0 hover:bg-muted/30">
                        <td className="px-3 py-2 font-medium">{r.college}</td>
                        <td className="px-3 py-2 text-center tabular-nums">{r.dialed.toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 text-center tabular-nums text-emerald-600 dark:text-emerald-400">{r.connected.toLocaleString('en-IN')}</td>
                        {/* Deliberately not pctTone: that scale means "share of
                            target achieved", where under 50 is a miss. A 40%
                            connect rate is an ordinary day, and painting most of
                            the report red would say something untrue. */}
                        <td className="px-3 py-2 text-center font-medium tabular-nums">
                          {r.connectedPct === null ? '—' : `${r.connectedPct}%`}
                        </td>
                        <td className="px-3 py-2 text-center tabular-nums text-red-500">{r.notConnected.toLocaleString('en-IN')}</td>
                        {shownOutcomes.map((o) => (
                          <td key={o} className={cn('px-3 py-2 text-center tabular-nums', !r.outcomes[o] && 'text-muted-foreground/40')}>
                            {r.outcomes[o] ?? 0}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-muted-foreground">
              <Info className="mr-1 inline h-3 w-3" />
              The same leads as the summary above, counted the same way, so Dialed totals to the
              same number. A lead is <strong>Not Connected</strong> when its latest feedback is in
              the Not Connected category, and <strong>Connected</strong> otherwise — the two are
              exhaustive, so they always add back to Dialed. Outcome columns follow a fixed
              sequence so the report reads the same way each week; narrow them with the selector,
              which is instant because every outcome is already loaded. The checkbox works as in
              the summary above.
            </p>
            {/* A missing category is the one case the split cannot decide, so it
                is said out loud rather than folded into a number. */}
            {cb.uncategorisedOutcomes.length > 0 && (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mr-1 inline h-3 w-3" />
                <strong>{cb.uncategorisedOutcomes.join(', ')}</strong>{' '}
                {cb.uncategorisedOutcomes.length === 1 ? 'has' : 'have'} no
                feedback category, so nothing says whether those calls were answered. They are
                counted as Not Connected. Set a category in Manage Feedbacks to have them counted
                properly.
              </p>
            )}
          </section>

          {/* ── Source-wise ────────────────────────────────────────────── */}
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">
                Source wise{' '}
                <span className="font-normal text-muted-foreground">
                  {showingNewOnly
                    ? '— leads uploaded in this period, by latest feedback and Lead Source'
                    : '— the same leads, by latest feedback and Lead Source'}
                </span>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <UploadedInPeriodToggle checked={srcNewOnly} available={newOnlyAvailable} onChange={setSrcNewOnly} />
                <MultiSelectFilter
                  placeholder="All sources"
                  // Every source worked in the window, so a pick survives
                  // ticking the checkbox even if it has no new leads.
                  options={data.sourceBreakdown.sources.map((src) => ({ value: src, label: src }))}
                  selected={sourceCols ?? []}
                  // Empty means "all sources" rather than an empty table.
                  onChange={(v) => setSourceCols(v.length ? v : null)}
                  selectAll
                  triggerClassName="h-8 w-full sm:w-auto sm:min-w-[170px] sm:max-w-[260px]"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={exportSourceCsv}
                  disabled={sourceView.rows.length === 0}
                  title={filteringSources ? `Download the ${sourceView.sources.length} selected source(s)` : 'Download all sources'}
                >
                  <Download className="mr-2 h-3.5 w-3.5" /> Download
                </Button>
              </div>
            </div>

            {showingNewOnly && data.sourceBreakdownNew && (
              <UploadedInPeriodBanner
                shown={data.sourceBreakdownNew.grandTotal}
                total={data.sourceBreakdown.grandTotal}
                onShowAll={() => setSrcNewOnly(false)}
              />
            )}

            <div className="overflow-x-auto rounded-xl border border-border/60">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border/60 bg-amber-500/15">
                    {/* Pinned so the feedback name stays in view while many
                        source columns scroll sideways. */}
                    <th className="sticky left-0 z-10 bg-background px-3 py-2.5 text-left font-bold whitespace-nowrap">
                      <span className="absolute inset-0 bg-amber-500/15" aria-hidden />
                      <span className="relative">
                        <Megaphone className="mr-1.5 inline h-3.5 w-3.5 align-text-bottom" />Master Feedback
                      </span>
                    </th>
                    {sourceView.sources.map((src) => (
                      <th key={src} className="px-3 py-2.5 text-center font-bold whitespace-nowrap">{src}</th>
                    ))}
                    <th className="border-l border-border/60 px-3 py-2.5 text-center font-bold whitespace-nowrap">Grand Total</th>
                  </tr>
                </thead>
                <tbody>
                  {sourceView.rows.length === 0 ? (
                    <tr>
                      <td colSpan={2 + sourceView.sources.length} className="px-4 py-10 text-center text-muted-foreground">
                        {data.sourceBreakdown.rows.length === 0
                          ? 'No follow-ups were logged in this window.'
                          : showingNewOnly && (data.sourceBreakdownNew?.rows.length ?? 0) === 0
                            ? 'None of the leads worked in this window were uploaded in it.'
                            : showingNewOnly
                              ? 'None of the selected sources has leads uploaded in this window.'
                              : 'None of the selected sources has leads in this window.'}
                      </td>
                    </tr>
                  ) : (
                    sourceView.rows.map((r) => (
                      <tr
                        key={r.feedback}
                        className={cn('border-b border-border/40 last:border-b-0', categoryTone(r.category))}
                        title={r.category ? `${r.category} category` : 'No category set'}
                      >
                        <td className="sticky left-0 z-10 bg-background px-3 py-2 whitespace-nowrap font-medium">
                          <span className={cn('absolute inset-0', categoryTone(r.category))} aria-hidden />
                          <span className="relative">{r.feedback}</span>
                        </td>
                        {sourceView.sources.map((src) => (
                          <td key={src} className="px-3 py-2 text-center tabular-nums">
                            {r.counts[src] ? r.counts[src].toLocaleString('en-IN') : ''}
                          </td>
                        ))}
                        <td className="border-l border-border/60 px-3 py-2 text-center font-semibold tabular-nums">
                          {r.total.toLocaleString('en-IN')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {sourceView.rows.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-border bg-amber-500/15 font-bold">
                      <td className="sticky left-0 z-10 bg-background px-3 py-2.5">
                        <span className="absolute inset-0 bg-amber-500/15" aria-hidden />
                        <span className="relative">Grand Total</span>
                      </td>
                      {sourceView.sources.map((src) => (
                        <td key={src} className="px-3 py-2.5 text-center tabular-nums">
                          {(sourceView.sourceTotals[src] ?? 0).toLocaleString('en-IN')}
                        </td>
                      ))}
                      <td className="border-l border-border/60 px-3 py-2.5 text-center tabular-nums">
                        {sourceView.grandTotal.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <p className="text-[11px] text-muted-foreground">
              <Info className="mr-1 inline h-3 w-3" />
              The same leads as the Feedback summary, counted the same way: each lead once, under
              its latest feedback in this window, in the column of its Lead Source. So the Grand
              Total equals the summary&rsquo;s Total when every source is shown. Leads with no Lead
              Source are under &ldquo;(No source)&rdquo;. Empty cells are zero. Pick sources to
              narrow the table; Download saves exactly what is shown. Tick{' '}
              <b>Only leads uploaded in this period</b> to count just the leads that entered the CRM
              within the selected dates (their upload date, or the date they were added when there is
              none); Grand Total is then lower than the summary&rsquo;s Total by the older leads.
            </p>
          </section>

          {/* ── Benchmarking: single agent only ────────────────────────── */}
          {data.benchmarking.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">
                Benchmarking <span className="font-normal text-muted-foreground">— against the {data.benchmarking[0].period.toLowerCase()} targets</span>
              </h2>
              <div className="overflow-x-auto rounded-xl border border-border/60">
                <table className="w-full min-w-[520px] text-sm">
                  <thead className="bg-muted/60">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold">KPI</th>
                      <th className="px-4 py-2.5 text-center font-semibold">Target</th>
                      <th className="px-4 py-2.5 text-center font-semibold">Achieved</th>
                      <th className="px-4 py-2.5 text-center font-semibold">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.benchmarking.map((b) => (
                      <tr key={b.kpi} className="border-t border-border/50">
                        <td className="px-4 py-2.5">{b.kpi}{b.unit && <span className="ml-1 text-[11px] text-muted-foreground">({b.unit})</span>}</td>
                        <td className="px-4 py-2.5 text-center tabular-nums">{b.target}</td>
                        <td className="px-4 py-2.5 text-center tabular-nums">{b.actual === null ? <span className="text-muted-foreground/60">no data</span> : b.actual}</td>
                        <td className={cn('px-4 py-2.5 text-center font-medium tabular-nums', pctTone(b.pct))}>
                          {b.pct === null ? '—' : `${b.pct}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Targets come from KPI Targets and apply to every agent. Leave days are not deducted — a Daily
                target is judged against the selected day.
              </p>
            </section>
          )}

          {view !== 'agent' && data.benchmarking.length === 0 && rows.length !== 1 && (
            <p className="text-xs text-muted-foreground">
              Pick a single agent above to see their benchmarking against targets.
            </p>
          )}
        </>
      )}
    </div>
  );
}
