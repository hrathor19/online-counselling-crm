'use client';

import { Fragment, useState, useMemo, useRef, useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import { usePermissions } from '@/lib/usePermissions';
import {
  Search, SlidersHorizontal, X, ChevronDown, Check, Minus, Download, Loader2, ListFilter,
  ArrowUp, ArrowDown, ChevronsUpDown, GripVertical, Columns3, RotateCcw, ChevronLeft, ChevronRight, Pin,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { LeadDetailDrawer } from '@/components/leads/lead-detail-drawer';
import { PaginationBar } from '@/components/shared/pagination-bar';
import { MultiSelectFilter, type MultiSelectOption } from '@/components/shared/multi-select-filter';
import { AttemptsFilter, attemptsParam, type AttemptsOp } from '@/components/shared/attempts-filter';
import { cn } from '@/lib/utils';
import { joinCsvFilterValues, parseCsvFilterValues } from '@/lib/csv-filter-value';
import { computeProfilingScore, profilingScoreTone } from '@/lib/lead-profiling';
import { feedbackCategoryTone } from '@/lib/feedback-category-colors';
import { useToast } from '@/components/ui/use-toast';
import { useColumnOrder } from '@/lib/use-column-order';
import { useAutoHideFilters } from '@/lib/use-auto-hide-filters';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Lead {
  id: string; name: string; email: string; phone: string;
  city?: string | null; state?: string | null; course?: string | null;
  college?: string | null; campaign?: string | null;
  /**
   * Read from the college on every request, not stored on the lead — so a
   * college marked Client today changes all of its existing leads. "NA" until
   * someone sets it in Manage Colleges.
   */
  clientType?: string | null;
  leadType?: string | null; leadOrigin?: string | null; leadZone?: string | null;
  primaryApplicationConfirm?: string | null; primaryAdmissionConfirm?: string | null;
  leadConfirmation?: string | null; leadStage?: string | null;
  leadVerification?: string | null; dataCallingType?: string | null;
  dealType?: string | null;
  uploadedAt?: string | null;
  /** Last time the lead was handed to somebody; null if it never was. */
  assignedAt?: string | null;
  status: string; createdAt: string; updatedAt: string;
  assignedTo?: { id: string; name: string } | null;
  feedbacks: { followUpNumber: number; feedbackOption?: { label: string } | null }[];
  _count: { feedbacks: number; stageHistory?: number; interests?: number };
  interests?: { college: string | null; course: string | null }[];
  classYear?: string | null;
  category?: string | null;
  parentName?: string | null;
  parentMobile?: string | null;
  gender?: string | null;
  profile?: {
    preferredCourseIds?: unknown; preferredCollegeIds?: unknown;
    preferredCityNames?: unknown; preferredStateNames?: unknown;
    courseType?: string | null; collegeType?: string | null; specialisation?: string | null;
    entranceExam?: unknown; budget?: string | null; scholarshipAwareness?: string | null;
    loanRequirement?: string | null; loanAmount?: string | null; paymentModePreference?: string | null;
    stayPreference?: string | null; monthlyAccommodationBudget?: string | null; roomSharing?: string | null;
    mealsPreference?: string | null; keyAmenities?: unknown; distanceWillingness?: string | null;
    genderHostelRequirement?: string | null; class10Percentage?: string | null; class12Percentage?: string | null;
    board?: string | null; gapYearReason?: string | null; mediumOfInstruction?: string | null;
  } | null;
}

interface FilterOptions {
  campaigns: string[]; cities: string[]; states: string[];
  colleges: string[]; courses: string[];
}

// ─── Advanced filter definitions ─────────────────────────────────────────────

interface FilterDef { key: string; label: string; }

const FILTER_GROUPS: { group: string; filters: FilterDef[] }[] = [
  {
    group: 'Feedback',
    filters: [
      { key: 'lastFeedback', label: 'Last Feedback' },
      { key: 'attempts',     label: 'Total Attempts' },
    ],
  },
  {
    group: 'Lead Source',
    filters: [
      { key: 'campaign',   label: 'Lead Source'  },
    ],
  },
  {
    group: 'Assignment',
    filters: [
      { key: 'workType', label: 'Type (WFH/WFO)' },
      { key: 'tl',       label: 'Counselling TL'    },
      { key: 'agent',    label: 'Counselling Agent' },
    ],
  },
  {
    group: 'Dates',
    filters: [
      { key: 'updatedAt',  label: 'Updated Date Range' },
      { key: 'assignedAt', label: 'Assign/Reassign Date' },
      { key: 'uploadedAt', label: 'Uploaded Date Range' },
    ],
  },
];

interface FeedbackOption {
  id: string; label: string; categoryId?: string | null;
  category?: { id: string; name: string; color: string } | null;
}
interface FeedbackCategory { id: string; name: string; color: string; }

// 'all' | 'fresh' are special sentinels; anything else is a feedbackOption.id[]
type FeedbackMode = 'all' | 'fresh';
type ActiveTab = FeedbackMode | string; // kept for handleTabChange compat

/**
 * A column heading that sorts when clicked.
 *
 * First click sorts ascending, second flips to descending, third clears
 * back to the list's natural order — which for a counsellor is "most
 * recently assigned" and is worth being able to get back to without
 * reloading.
 *
 * Sorting is a server round-trip, so the page resets to 1: page four of a
 * differently ordered list is not the same leads, and leaving the reader
 * there shows them a page they did not ask for.
 */
function SortableTh({
  label, sortKey, sortBy, sortDir, onSort, className, style,
}: {
  label: string;
  sortKey: string;
  sortBy: string | null;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  const active = sortBy === sortKey;
  return (
    <th style={style} className={cn('whitespace-nowrap px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider text-muted-foreground', className)}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
        className={cn(
          'group/sort -mx-1 flex w-full items-center gap-1 rounded px-1 py-0.5 text-left uppercase tracking-wider transition-colors hover:text-foreground',
          active && 'text-primary',
        )}
      >
        {label}
        {active
          ? (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 shrink-0" /> : <ArrowDown className="h-3 w-3 shrink-0" />)
          : <ChevronsUpDown className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover/sort:opacity-50" />}
      </button>
    </th>
  );
}

// ─── Skeleton rows ────────────────────────────────────────────────────────────

// One per column, Lead ID removed along with its column.
const SKELETON_WIDTHS = [4, 8, 28, 40, 24, 16, 16, 20, 32, 24, 20, 20, 20, 24, 24];

/**
 * "+2" after a college or course, when the lead has enquired about more than
 * one of them.
 *
 * Counted per column and on DISTINCT values, not on the number of interest
 * rows: a student who asked about the same course at two colleges has two
 * interests, but only ever one course, and a "+1" on the Course column would
 * send a counsellor looking for a second course that does not exist.
 *
 * Renders nothing for the ordinary single-interest case rather than a "+0",
 * so the column stays quiet for the leads where there is nothing to say.
 */
function distinctCount(
  interests: { college: string | null; course: string | null }[] | undefined,
  field: 'college' | 'course',
): number {
  if (!interests?.length) return 0;
  const seen = new Set<string>();
  for (const i of interests) {
    const v = (i[field] ?? '').trim().toLowerCase();
    if (v) seen.add(v);
  }
  return seen.size;
}

function PriorInterests({
  interests, field,
}: {
  interests?: { college: string | null; course: string | null }[];
  field: 'college' | 'course';
}) {
  const count = distinctCount(interests, field);
  if (count < 2) return null;
  const noun = field === 'college' ? 'colleges' : 'courses';
  return (
    <span
      className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
      title={`Enquired about ${count} ${noun} — open the lead to see them all`}
    >
      +{count - 1}
    </span>
  );
}

function SkeletonRows() {
  // One placeholder per real column, or the loading skeleton is a different
  // width from the settled table and everything shifts when data arrives.
  const widths = SKELETON_WIDTHS;
  return (
    <>
      {Array.from({ length: 10 }).map((_, i) => (
        <tr key={i} className="border-b border-border/40 animate-pulse">
          {widths.map((w, j) => (
            <td key={j} className="px-3 py-2.5">
              <div className={`h-3 w-${w} rounded bg-muted`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

// ─── Columns ──────────────────────────────────────────────────────────────────

/**
 * The columns after the three pinned ones (checkbox, Sr No., Name), in their
 * default order. Each user can drag these into their own order, which is saved
 * to their account (see useColumnOrder). The pinned columns stay put: they are
 * what tells a reader which lead a row belongs to while the rest scroll.
 *
 * `id` is what gets saved, so it must never be renamed; a new column only
 * needs adding here and existing saved orders pick it up automatically.
 */
interface CellCtx {
  fmtDate: (d: string) => string;
  latestFeedback: string | undefined;
  profilingPct: number;
  profilingTone: ReturnType<typeof profilingScoreTone>;
}
interface ColumnDef {
  id: string;
  label: string;
  /** Server sort key; columns without one are not sortable. */
  sortKey?: string;
  minW: string;
  cell: (lead: Lead, ctx: CellCtx) => React.ReactNode;
}

const MUTED_CELL = 'px-3 py-2.5 whitespace-nowrap text-xs text-muted-foreground';

const COLUMNS: ColumnDef[] = [
  { id: 'email', label: 'Email', sortKey: 'email', minW: 'min-w-[190px]',
    cell: (l) => <td className={MUTED_CELL}>{l.email}</td> },
  { id: 'phone', label: 'Phone', sortKey: 'phone', minW: 'min-w-[130px]',
    cell: (l) => <td className="px-3 py-2.5 whitespace-nowrap text-[#e90000] dark:text-white font-medium text-sm">{l.phone}</td> },
  { id: 'city', label: 'City', sortKey: 'city', minW: 'min-w-[90px]',
    cell: (l) => <td className={MUTED_CELL}>{l.city || '—'}</td> },
  { id: 'state', label: 'State', sortKey: 'state', minW: 'min-w-[90px]',
    cell: (l) => <td className={MUTED_CELL}>{l.state || '—'}</td> },
  // Latest interest, with a count of the earlier ones. A student who enquired
  // about two colleges is one lead; the full list is in the drawer.
  { id: 'course', label: 'Course', sortKey: 'course', minW: 'min-w-[110px]',
    cell: (l) => (
      <td className={MUTED_CELL}>
        {l.course || '—'}
        <PriorInterests interests={l.interests} field="course" />
      </td>
    ) },
  { id: 'college', label: 'College', sortKey: 'college', minW: 'min-w-[160px]',
    cell: (l) => (
      <td className={MUTED_CELL}>
        {l.college || '—'}
        <PriorInterests interests={l.interests} field="college" />
      </td>
    ) },
  { id: 'agent', label: 'Agent', sortKey: 'agent', minW: 'min-w-[140px]',
    cell: (l) => (
      <td className="px-3 py-2.5 whitespace-nowrap text-xs">
        {l.assignedTo
          ? <span className="font-medium text-foreground">{l.assignedTo.name}</span>
          : <span className="text-muted-foreground">Unassigned</span>}
      </td>
    ) },
  // Feedback and Profile % are not sortable: the first is the latest row of a
  // relation, the second is computed in the browser from the lead's profile.
  // Neither exists as a column the database could order by.
  { id: 'feedback', label: 'Feedback', minW: 'min-w-[160px]',
    cell: (_l, { latestFeedback }) => (
      <td className="px-3 py-2.5 whitespace-nowrap">
        {latestFeedback
          ? <span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[10px] font-semibold text-primary">
              {latestFeedback}
            </span>
          : <span className="inline-flex items-center rounded-full border border-border/50 bg-muted/40 px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              Fresh
            </span>}
      </td>
    ) },
  // One feedback is one attempt — the same count the Total Attempts filter uses.
  { id: 'attempts', label: 'Attempts', sortKey: 'attempts', minW: 'min-w-[90px]',
    cell: (l) => (
      <td className="px-3 py-2.5 whitespace-nowrap text-center text-xs tabular-nums">
        {l._count.feedbacks > 0
          ? <span className="font-semibold text-foreground">{l._count.feedbacks}</span>
          : <span className="text-muted-foreground">0</span>}
      </td>
    ) },
  { id: 'profile', label: 'Profile %', minW: 'min-w-[130px]',
    cell: (_l, { profilingPct, profilingTone }) => (
      <td className="px-3 py-2.5 whitespace-nowrap">
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-12 overflow-hidden rounded-full bg-muted shrink-0">
            <div
              className={cn('h-full rounded-full transition-all duration-500 ease-premium', profilingTone.bar)}
              style={{ width: `${profilingPct}%` }}
            />
          </div>
          <span className={cn('text-[11px] font-bold tabular-nums', profilingTone.text)}>
            {profilingPct}%
          </span>
        </div>
      </td>
    ) },
  { id: 'leadSource', label: 'Lead Source', sortKey: 'campaign', minW: 'min-w-[130px]',
    cell: (l) => <td className={MUTED_CELL}>{l.campaign || '—'}</td> },
  // assignedAt is rewritten by every handover, so this is the most recent one,
  // not the first. Dashes when the lead has never been assigned.
  { id: 'assignedAt', label: 'Assign/Reassign Date', sortKey: 'assignedAt', minW: 'min-w-[150px]',
    cell: (l, { fmtDate }) => <td className={MUTED_CELL}>{l.assignedAt ? fmtDate(l.assignedAt) : '—'}</td> },
  { id: 'updatedAt', label: 'Updated At', sortKey: 'updatedAt', minW: 'min-w-[130px]',
    cell: (l, { fmtDate }) => <td className={MUTED_CELL}>{fmtDate(l.updatedAt)}</td> },
  { id: 'uploadedAt', label: 'Uploaded At', sortKey: 'uploadedAt', minW: 'min-w-[130px]',
    cell: (l, { fmtDate }) => <td className={MUTED_CELL}>{l.uploadedAt ? fmtDate(l.uploadedAt) : '—'}</td> },
];

const COLUMN_BY_ID = new Map(COLUMNS.map((c) => [c.id, c]));
const DEFAULT_COLUMN_ORDER = COLUMNS.map((c) => c.id);

type DropSide = 'before' | 'after';

/**
 * A header cell that can be dragged to a new place among the movable columns,
 * and sorts when clicked if the column is sortable.
 *
 * The drop position is decided by which half of the target the pointer is
 * over, and shown as a bar on that edge, so the reader sees exactly where the
 * column will land before letting go.
 */
function DraggableTh({
  col, sortBy, sortDir, onSort, dragging, dropSide, onDragStart, onDragOverSide, onDrop, onDragEnd,
}: {
  col: ColumnDef;
  sortBy: string | null;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  dragging: boolean;
  dropSide: DropSide | null;
  onDragStart: () => void;
  onDragOverSide: (side: DropSide) => void;
  onDrop: (side: DropSide) => void;
  onDragEnd: () => void;
}) {
  const sideOf = (e: React.DragEvent<HTMLTableCellElement>): DropSide => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientX < r.left + r.width / 2 ? 'before' : 'after';
  };
  const active = !!col.sortKey && sortBy === col.sortKey;
  return (
    <th
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        // Firefox will not start a drag without some data set.
        e.dataTransfer.setData('text/plain', col.id);
        onDragStart();
      }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; onDragOverSide(sideOf(e)); }}
      onDrop={(e) => { e.preventDefault(); onDrop(sideOf(e)); }}
      onDragEnd={onDragEnd}
      title="Drag to move this column"
      aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={cn(
        'group/col relative cursor-grab select-none whitespace-nowrap px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider text-muted-foreground transition-opacity active:cursor-grabbing',
        col.minW,
        dragging && 'opacity-40',
      )}
    >
      {dropSide && (
        <span
          aria-hidden
          className={cn('pointer-events-none absolute inset-y-1 w-0.5 rounded-full bg-primary', dropSide === 'before' ? 'left-0' : 'right-0')}
        />
      )}
      <div className="flex items-center gap-1">
        <GripVertical className="-ml-2 h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover/col:opacity-50" />
        {col.sortKey ? (
          <button
            type="button"
            onClick={() => onSort(col.sortKey!)}
            className={cn(
              'group/sort -mx-1 flex flex-1 items-center gap-1 rounded px-1 py-0.5 text-left uppercase tracking-wider transition-colors hover:text-foreground',
              active && 'text-primary',
            )}
          >
            {col.label}
            {active
              ? (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 shrink-0" /> : <ArrowDown className="h-3 w-3 shrink-0" />)
              : <ChevronsUpDown className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover/sort:opacity-50" />}
          </button>
        ) : (
          <span>{col.label}</span>
        )}
      </div>
    </th>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AllLeadsPage() {
  const { toast } = useToast();
  const { data: session } = useSession();
  const role = session?.user?.role;

  // Basic filters — all multi-select
  /**
   * Filters carried in on the URL, read once when the page mounts.
   *
   * This is how the Performance Analysis cards deep-link here: a card that says
   * "Hot Leads 7" links to the same 7 rows rather than making the reader rebuild
   * the filter by hand. Read once into the initial state rather than tracked, so
   * the reader can change anything afterwards without the URL fighting them
   * back.
   */
  const searchParams = useSearchParams();
  const [linked] = useState(() => {
    const one = (k: string) => searchParams.get(k) ?? '';
    const many = (k: string) => {
      const v = one(k);
      return v ? v.split(',').map((x) => x.trim()).filter(Boolean) : [];
    };
    // Values that may themselves contain a comma go through the CSV helper,
    // the same way the outgoing request builds them.
    const csv = (k: string) => parseCsvFilterValues(one(k) || undefined);
    return {
      tlIds: many('tlId'),
      primaryAppConfirms: csv('primaryAppConfirm'),
      primaryAdmConfirms: csv('primaryAdmConfirm'),
      feedbackOptionIds: many('feedbackOptionIds'),
      feedbackCategoryIds: many('feedbackCategoryIds'),
      fresh: one('feedbackTab') === 'fresh',
    };
  });

  const [search,   setSearch]   = useState('');
  const [cities,   setCities]   = useState<string[]>([]);
  const [states,   setStates]   = useState<string[]>([]);
  const [courses,  setCourses]  = useState<string[]>([]);
  const [colleges, setColleges] = useState<string[]>([]);
  const [updatedDateFrom, setUpdatedDateFrom] = useState('');
  const [updatedDateTo,   setUpdatedDateTo]   = useState('');
  const [assignedDateFrom, setAssignedDateFrom] = useState('');
  const [assignedDateTo,   setAssignedDateTo]   = useState('');
  const [uploadedDateFrom, setUploadedDateFrom] = useState('');
  const [uploadedDateTo,   setUploadedDateTo]   = useState('');
  const [attemptsOp,    setAttemptsOp]    = useState<AttemptsOp>('eq');
  const [attemptsValue, setAttemptsValue] = useState('');
  /** Which column the table is sorted by; null leaves the server's default. */
  const [sortBy,  setSortBy]  = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  /** The user's own column order, saved to their account. */
  const columnOrder = useColumnOrder(
    'all-leads-columns',
    DEFAULT_COLUMN_ORDER,
    session?.user?.id,
    () => toast({ title: 'Could not save column order', description: 'It will be kept on this browser only.', variant: 'destructive' }),
  );
  const orderedColumns = useMemo(
    () => columnOrder.order.map((id) => COLUMN_BY_ID.get(id)!).filter(Boolean),
    [columnOrder.order],
  );
  const [dragColId, setDragColId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; side: DropSide } | null>(null);
  const [columnsDialogOpen, setColumnsDialogOpen] = useState(false);
  const endColumnDrag = () => { setDragColId(null); setDropAt(null); };

  /**
   * Where the second and third pinned columns start, in pixels.
   *
   * Measured rather than written as Tailwind offsets, because a cell's
   * width in an auto-layout table is a suggestion: with this many columns
   * the browser shrinks them toward their content and `w-12` rendered as
   * 37px. Offsets guessed from the classes left an eleven and a twenty
   * pixel gap beside the pinned columns, through which the scrolled
   * columns were visible.
   */
  const headRowRef = useRef<HTMLTableRowElement | null>(null);
  const [pinLeft, setPinLeft] = useState({ srNo: 0, name: 0 });

  useEffect(() => {
    const row = headRowRef.current;
    if (!row) return;
    const measure = () => {
      const cells = row.querySelectorAll('th');
      if (cells.length < 2) return;
      const checkbox = cells[0].getBoundingClientRect().width;
      const srNo = cells[1].getBoundingClientRect().width;
      setPinLeft((prev) =>
        prev.srNo === checkbox && prev.name === checkbox + srNo
          ? prev
          : { srNo: checkbox, name: checkbox + srNo });
    };
    measure();
    // Re-measure when the table reflows: a longer name, a changed zoom or
    // a resized window all move where the third column has to sit.
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  });

  // Advanced filters — all multi-select
  const [campaigns,    setCampaigns]    = useState<string[]>([]);
  const [workType,     setWorkType]     = useState<string>('');
  const [tlIds,        setTlIds]        = useState<string[]>(linked.tlIds);
  const [agentIds,     setAgentIds]     = useState<string[]>([]);

  // Dialog state — which filter keys are "active" (shown below basic filters)
  // Seeded so a filter arriving on the URL is visible in the Advanced panel.
  // Applying one without showing its control would leave the reader looking at
  // a narrowed list with no way to see why, or to clear it.
  const [activeFilters,     setActiveFilters]     = useState<string[]>(() => {
    const keys: string[] = [];
    if (linked.tlIds.length) keys.push('tl');
    if (linked.feedbackOptionIds.length || linked.feedbackCategoryIds.length) keys.push('lastFeedback');
    return keys;
  });
  const [dialogFilters,     setDialogFilters]     = useState<string[]>([]);
  const [filterDialogOpen,  setFilterDialogOpen]  = useState(false);

  // UI state
  const [feedbackMode,   setFeedbackMode]   = useState<'all' | 'fresh' | 'options'>(
    linked.fresh
      ? 'fresh'
      : linked.feedbackOptionIds.length || linked.feedbackCategoryIds.length
        ? 'options'
        : 'all',
  );
  const [selectedOptIds, setSelectedOptIds] = useState<string[]>(linked.feedbackOptionIds);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>(linked.feedbackCategoryIds);
  const [page,           setPage]           = useState(1);
  const [limit,          setLimit]          = useState(25);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [selectedIds,    setSelectedIds]    = useState<string[]>([]);

  /**
   * The view survives leaving the page.
   *
   * Opening a lead, checking Scheduled Calls and coming back used to land on
   * the unfiltered list, so a counsellor working through "Not Connected" had
   * to rebuild the filter every time. The whole view — search, every filter,
   * the feedback pills, sort, page and page size, and which advanced filter
   * boxes are open — is kept in this tab's sessionStorage and put back when
   * the page mounts.
   *
   * - sessionStorage, not localStorage: it lasts for the working session in
   *   this tab (navigation, Back, refresh) and starts clean in a new tab,
   *   rather than resurfacing a filter from days ago.
   * - Keyed by user, so a different login in the same tab never inherits it.
   * - Restored in an effect (the page is server-rendered, where storage does
   *   not exist), and the lead queries wait for it, so the unfiltered list
   *   never flashes up first.
   * - A deep link carrying its own filter (the Performance cards) wins, and
   *   then becomes the saved view.
   * - Storage can be unavailable (private mode, blocked site data); every
   *   access is guarded and the page then simply behaves as it used to.
   */
  const viewKey = session?.user?.id ? `all-leads-view:v1:${session.user.id}` : null;
  const [viewRestored, setViewRestored] = useState(false);
  const arrivedWithLink =
    linked.tlIds.length > 0 || linked.feedbackOptionIds.length > 0 ||
    linked.feedbackCategoryIds.length > 0 || linked.fresh;

  useEffect(() => {
    if (viewRestored || !viewKey) return;
    if (!arrivedWithLink) {
      let saved: Record<string, unknown> | null = null;
      try {
        const raw = window.sessionStorage.getItem(viewKey);
        saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      } catch { saved = null; }
      if (saved && typeof saved === 'object') {
        const str  = (v: unknown) => (typeof v === 'string' ? v : '');
        const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
        const pos  = (v: unknown, fallback: number) =>
          typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : fallback;
        setSearch(str(saved.search));
        setCities(list(saved.cities)); setStates(list(saved.states));
        setCourses(list(saved.courses)); setColleges(list(saved.colleges));
        setUpdatedDateFrom(str(saved.updatedDateFrom)); setUpdatedDateTo(str(saved.updatedDateTo));
        setAssignedDateFrom(str(saved.assignedDateFrom)); setAssignedDateTo(str(saved.assignedDateTo));
        setUploadedDateFrom(str(saved.uploadedDateFrom)); setUploadedDateTo(str(saved.uploadedDateTo));
        setAttemptsOp(saved.attemptsOp === 'gt' || saved.attemptsOp === 'lt' ? saved.attemptsOp : 'eq');
        setAttemptsValue(str(saved.attemptsValue));
        setSortBy(typeof saved.sortBy === 'string' && saved.sortBy ? saved.sortBy : null);
        setSortDir(saved.sortDir === 'desc' ? 'desc' : 'asc');
        setCampaigns(list(saved.campaigns)); setWorkType(str(saved.workType));
        setTlIds(list(saved.tlIds)); setAgentIds(list(saved.agentIds));
        setActiveFilters(list(saved.activeFilters));
        setFeedbackMode(saved.feedbackMode === 'fresh' || saved.feedbackMode === 'options' ? saved.feedbackMode : 'all');
        setSelectedOptIds(list(saved.selectedOptIds));
        setSelectedCategoryIds(list(saved.selectedCategoryIds));
        setLimit([25, 50, 75, 100].includes(saved.limit as number) ? (saved.limit as number) : 25);
        setPage(pos(saved.page, 1));
      }
    }
    setViewRestored(true);
    // Runs once, when the signed-in user is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);

  useEffect(() => {
    if (!viewRestored || !viewKey) return;
    try {
      window.sessionStorage.setItem(viewKey, JSON.stringify({
        search, cities, states, courses, colleges,
        updatedDateFrom, updatedDateTo, assignedDateFrom, assignedDateTo, uploadedDateFrom, uploadedDateTo,
        attemptsOp, attemptsValue, sortBy, sortDir,
        campaigns, workType, tlIds, agentIds, activeFilters,
        feedbackMode, selectedOptIds, selectedCategoryIds,
        page, limit,
      }));
    } catch { /* storage unavailable — the view just won't be remembered */ }
  }, [
    viewRestored, viewKey,
    search, cities, states, courses, colleges,
    updatedDateFrom, updatedDateTo, assignedDateFrom, assignedDateTo, uploadedDateFrom, uploadedDateTo,
    attemptsOp, attemptsValue, sortBy, sortDir,
    campaigns, workType, tlIds, agentIds, activeFilters,
    feedbackMode, selectedOptIds, selectedCategoryIds,
    page, limit,
  ]);

  // Count of active filters that have a value set
  const advancedCount = [
    campaigns.length > 0, !!workType, tlIds.length > 0, agentIds.length > 0,
    !!(updatedDateFrom || updatedDateTo),
    !!(assignedDateFrom || assignedDateTo),
    !!(uploadedDateFrom || uploadedDateTo),
    // Counted only once the box holds a usable number — an operator on its
    // own narrows nothing, so showing it as an active filter would be a lie.
    attemptsParam(attemptsOp, attemptsValue) !== null,
  ].filter(Boolean).length;

  function openFilterDialog() {
    setDialogFilters(activeFilters);
    setFilterDialogOpen(true);
  }

  function applyFilterDialog() {
    // Clear values for any filter that was removed
    const removed = activeFilters.filter((k) => !dialogFilters.includes(k));
    removed.forEach(clearFilterValue);
    setActiveFilters(dialogFilters);
    setFilterDialogOpen(false);
  }

  /**
   * Cycles a column: ascending, descending, then back to no sort at all.
   *
   * The third state matters — the list's natural order is "most recently
   * assigned" for a counsellor and "newest first" for everyone else, and
   * once you have sorted by City there is otherwise no way back to it.
   */
  function onSort(key: string) {
    setPage(1);
    if (sortBy !== key) { setSortBy(key); setSortDir('asc'); return; }
    if (sortDir === 'asc') { setSortDir('desc'); return; }
    setSortBy(null); setSortDir('asc');
  }

  function clearFilterValue(key: string) {
    switch (key) {
      case 'lastFeedback':      applyFeedbackSelection(selectedCategoryIds, []); break;
      case 'campaign':          setCampaigns([]);            break;
      case 'workType':          setWorkType('');             break;
      case 'tl':                setTlIds([]);                break;
      case 'agent':             setAgentIds([]);             break;
      case 'updatedAt':         setUpdatedDateFrom(''); setUpdatedDateTo(''); break;
      case 'assignedAt':        setAssignedDateFrom(''); setAssignedDateTo(''); break;
      case 'uploadedAt':        setUploadedDateFrom(''); setUploadedDateTo(''); break;
      case 'attempts':          setAttemptsValue(''); setAttemptsOp('eq'); break;
    }
  }

  function toggleDialogFilter(key: string) {
    setDialogFilters((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  // ── Feedback options (for dynamic tabs) ────────────────────────────────────

  const { data: feedbackOptions = [] } = useQuery<FeedbackOption[]>({
    queryKey: ['feedback-options'],
    queryFn: () => fetch('/api/feedback-options').then((r) => r.json()).then((d) => Array.isArray(d) ? d : []),
    staleTime: Infinity,
  });

  const { data: feedbackCategories = [] } = useQuery<FeedbackCategory[]>({
    queryKey: ['feedback-categories'],
    queryFn: () => fetch('/api/feedback-categories').then((r) => r.json()).then((d) => Array.isArray(d) ? d : []),
    staleTime: Infinity,
  });

  const UNCATEGORISED = '__uncategorised__';

  /** categoryId (or UNCATEGORISED) → its options. */
  const optionsByCategory = useMemo(() => {
    const map = new Map<string, FeedbackOption[]>();
    for (const o of feedbackOptions) {
      const key = o.categoryId ?? UNCATEGORISED;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(o);
    }
    return map;
  }, [feedbackOptions]);

  /** Options ordered so each category's pills sit together, uncategorised last. */
  const orderedOptions = useMemo(() => {
    const out: FeedbackOption[] = [];
    const seen = new Set<string>();
    const push = (o: FeedbackOption) => { if (!seen.has(o.id)) { seen.add(o.id); out.push(o); } };
    for (const c of feedbackCategories) (optionsByCategory.get(c.id) ?? []).forEach(push);
    (optionsByCategory.get(UNCATEGORISED) ?? []).forEach(push);
    feedbackOptions.forEach(push); // any option whose category isn't in the list
    return out;
  }, [feedbackCategories, optionsByCategory, feedbackOptions]);

  /** 'all' when the whole category is on, 'some' when only part of it is. */
  function categorySelectionState(catId: string): 'none' | 'some' | 'all' {
    if (selectedCategoryIds.includes(catId)) return 'all';
    const members = optionsByCategory.get(catId) ?? [];
    if (members.length === 0) return 'none';
    const picked = members.filter((m) => selectedOptIds.includes(m.id)).length;
    if (picked === 0) return 'none';
    return picked === members.length ? 'all' : 'some';
  }

  /** True when this option is filtered — directly, or via its whole category. */
  function isOptionSelected(opt: FeedbackOption): boolean {
    return selectedOptIds.includes(opt.id)
      || (!!opt.categoryId && selectedCategoryIds.includes(opt.categoryId));
  }

  // Base filter params shared by the main leads query and the category-count
  // badges — keeping this in one place is what guarantees the badge numbers
  // can never drift out of sync with what clicking the pill actually shows.
  function buildBaseParams() {
    // All Leads only shows leads that have been assigned to an agent —
    // unassigned leads live in the TL's Assign Leads queue instead.
    const p = new URLSearchParams({ status: 'APPROVED', assignmentStatus: 'assigned' });
    if (search)           p.set('search', search);
    // joinCsvFilterValues, not a plain .join(',') — a value here (college
    // names especially) can itself contain a literal comma, e.g. "ICFAI
    // Business School (IBS), Hyderabad". See lib/csv-filter-value.ts.
    if (cities.length)    p.set('city', joinCsvFilterValues(cities));
    if (states.length)    p.set('state', joinCsvFilterValues(states));
    if (courses.length)   p.set('course', joinCsvFilterValues(courses));
    if (colleges.length)  p.set('college', joinCsvFilterValues(colleges));
    if (updatedDateFrom)  p.set('updatedFrom', updatedDateFrom);
    if (updatedDateTo)    p.set('updatedTo', updatedDateTo);
    if (assignedDateFrom) p.set('assignedDateFrom', assignedDateFrom);
    if (assignedDateTo)   p.set('assignedDateTo', assignedDateTo);
    if (uploadedDateFrom) p.set('uploadedFrom', uploadedDateFrom);
    if (uploadedDateTo)   p.set('uploadedTo', uploadedDateTo);
    const attempts = attemptsParam(attemptsOp, attemptsValue);
    if (attempts) p.set('attempts', attempts);
    if (sortBy) { p.set('sortBy', sortBy); p.set('sortDir', sortDir); }
    if (campaigns.length)         p.set('campaign',          joinCsvFilterValues(campaigns));
    if (tlIds.length)             p.set('tlId',              tlIds.join(','));
    if (agentIds.length)          p.set('assignedToId',      agentIds.join(','));
    return p;
  }

  const baseParamsDeps = [
    search, cities, states, courses, colleges,
    updatedDateFrom, updatedDateTo,
    assignedDateFrom, assignedDateTo,
    uploadedDateFrom, uploadedDateTo,
    attemptsOp, attemptsValue,
    sortBy, sortDir,
    campaigns, tlIds, agentIds,
  ];

  const { data: categoryCounts = {} } = useQuery<Record<string, number>>({
    queryKey: ['feedback-category-counts', ...baseParamsDeps],
    queryFn: () => fetch(`/api/leads/feedback-category-counts?${buildBaseParams()}`).then((r) => r.json()).then((d) => (d && typeof d === 'object' ? d : {})),
    enabled: !!session?.user?.id && viewRestored,
  });

  // ── Main query ─────────────────────────────────────────────────────────────

  const { data, isLoading, isFetching } = useQuery({
    queryKey: [
      'all-leads', ...baseParamsDeps,
      feedbackMode, selectedOptIds, selectedCategoryIds, page, limit,
    ],
    queryFn: () => {
      const p = buildBaseParams();
      p.set('page', String(page));
      p.set('limit', String(limit));
      if (feedbackMode === 'fresh') {
        p.set('feedbackTab', 'fresh');
      } else {
        if (selectedOptIds.length > 0)      p.set('feedbackOptionIds',   selectedOptIds.join(','));
        if (selectedCategoryIds.length > 0) p.set('feedbackCategoryIds', selectedCategoryIds.join(','));
      }
      return fetch(`/api/leads?${p}`).then((r) => r.json());
    },
    enabled: !!session?.user?.id && viewRestored,
    placeholderData: (prev) => prev,
  });

  // ── Filter options (DB-sourced distinct values) ────────────────────────────

  const { data: filterOpts, isLoading: optsLoading } = useQuery<FilterOptions>({
    queryKey: ['lead-filter-options'],
    queryFn: () => fetch('/api/leads/filter-options').then((r) => r.json()),
    staleTime: 2 * 60 * 1000,
    enabled: !!session?.user?.id,
  });

  const str2opt  = (arr: string[] = []): MultiSelectOption[] => arr.map((v) => ({ value: v, label: v }));

  const cityOptions             = useMemo(() => str2opt(filterOpts?.cities),            [filterOpts]);
  const feedbackFilterOptions   = useMemo<MultiSelectOption[]>(() => feedbackOptions.map((o) => ({ value: o.id, label: o.label })), [feedbackOptions]);
  const stateOptions            = useMemo(() => str2opt(filterOpts?.states),            [filterOpts]);
  const courseOptions           = useMemo(() => str2opt(filterOpts?.courses),           [filterOpts]);
  const collegeOptions          = useMemo(() => str2opt(filterOpts?.colleges),          [filterOpts]);
  const campaignOptions         = useMemo(() => str2opt(filterOpts?.campaigns),         [filterOpts]);

  // ── TLs / Agents ───────────────────────────────────────────────────────────

  const showTlFilter    = role === 'SUPER_ADMIN' || role === 'REPORTS';
  const showAgentFilter = role === 'SUPER_ADMIN' || role === 'REPORTS' || role === 'COUNSELLING_TL';

  const { data: tlsRaw = [] } = useQuery<{ id: string; name: string; workType: string }[]>({
    queryKey: ['tls-list'],
    queryFn: () => fetch('/api/users?role=COUNSELLING_TL').then(async (r) => { const d = await r.json(); return Array.isArray(d) ? d : []; }),
    staleTime: 5 * 60 * 1000,
    enabled: showTlFilter && !!session?.user?.id,
  });

  const { data: agentsRaw = [] } = useQuery<{ id: string; name: string; workType: string }[]>({
    queryKey: ['agents-list'],
    queryFn: () => fetch('/api/users?role=COUNSELLING_AGENT').then(async (r) => { const d = await r.json(); return Array.isArray(d) ? d : []; }),
    staleTime: 5 * 60 * 1000,
    enabled: showAgentFilter && !!session?.user?.id,
  });

  const tlOptions    = useMemo(() => tlsRaw.filter((u) => !workType || u.workType === workType).map((u) => ({ value: u.id, label: u.name })), [tlsRaw, workType]);
  const agentOptions = useMemo(() => agentsRaw.filter((u) => !workType || u.workType === workType).map((u) => ({ value: u.id, label: u.name })), [agentsRaw, workType]);

  // ── Helpers ────────────────────────────────────────────────────────────────

  const leads: Lead[]      = data?.leads ?? [];
  const total: number      = data?.total ?? 0;
  const totalPages: number = data?.totalPages ?? 1;

  // A remembered page can outlive the leads that filled it (reassigned,
  // re-filtered by someone's feedback). Land on the last real page instead of
  // an empty one.
  useEffect(() => {
    if (data && totalPages > 0 && page > totalPages) setPage(totalPages);
  }, [data, page, totalPages]);

  const { can } = usePermissions();
  const canSubmitFeedback = can('SUBMIT_FEEDBACK');
  const canDownload       = can('DOWNLOAD_DATA');

  const [isDownloading, setIsDownloading] = useState(false);

  function buildExportUrl() {
    const p = buildBaseParams();
    if (feedbackMode === 'fresh') {
      p.set('feedbackTab', 'fresh');
    } else {
      if (selectedOptIds.length > 0)      p.set('feedbackOptionIds',   selectedOptIds.join(','));
      if (selectedCategoryIds.length > 0) p.set('feedbackCategoryIds', selectedCategoryIds.join(','));
    }
    return `/api/leads/export?${p}`;
  }

  /**
   * Show why a download failed rather than swallowing it.
   *
   * This used to end in `catch {}` with the comment "silently fail — user will
   * see nothing downloaded", which is exactly what happened on 19 Sept: the
   * export cap rejected an unfiltered download of 135,469 leads with a 413 and
   * a message explaining it, the button span and stopped, and the button simply
   * looked broken. The server already says what is wrong — too many rows, an
   * export already running, no permission — so say it.
   */
  async function handleDownload() {
    setIsDownloading(true);
    try {
      const res = await fetch(buildExportUrl());
      if (!res.ok) {
        // The error routes reply in JSON; a failure to parse must not itself
        // become the error the user sees.
        const msg = await res.json().then((d) => d?.error).catch(() => null);
        toast({
          title: res.status === 429 ? 'An export is already running' : 'Download failed',
          description: msg ?? `The server returned ${res.status}.`,
          variant: 'destructive',
        });
        return;
      }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `leads-export-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast({
        title: 'Download failed',
        description: err instanceof Error ? err.message : 'The download could not be completed.',
        variant: 'destructive',
      });
    } finally {
      setIsDownloading(false);
    }
  }

  const hasBasicFilter = !!(search || cities.length || states.length || courses.length || colleges.length);
  const hasAnyFilter   = hasBasicFilter || advancedCount > 0;

  function clearAll() {
    setSearch(''); setCities([]); setStates([]); setCourses([]); setColleges([]);
    setUpdatedDateFrom(''); setUpdatedDateTo('');
    setAssignedDateFrom(''); setAssignedDateTo('');
    setUploadedDateFrom(''); setUploadedDateTo('');
    setAttemptsValue(''); setAttemptsOp('eq');
    setCampaigns([]);
    setTlIds([]); setAgentIds([]);
    setActiveFilters([]);
    setFeedbackMode('all'); setSelectedOptIds([]); setSelectedCategoryIds([]);
    setPage(1);
  }

  const allIds      = leads.map((l) => l.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selectedIds.includes(id));
  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]);
  const toggleAll = () => setSelectedIds(allSelected ? [] : allIds);

  /** Applies a new feedback selection and keeps All/Fresh/options in sync. */
  function applyFeedbackSelection(nextCategoryIds: string[], nextOptIds: string[]) {
    setSelectedCategoryIds(nextCategoryIds);
    setSelectedOptIds(nextOptIds);
    setFeedbackMode(nextCategoryIds.length > 0 || nextOptIds.length > 0 ? 'options' : 'all');
    setPage(1); setSelectedIds([]);
  }

  /** Selecting a whole category is stored as the category id rather than its
   *  member option ids, because the server expands a category to *all* its
   *  options — including retired ones that aren't shown as pills. */
  function toggleFeedbackCategory(catId: string) {
    const memberIds = (optionsByCategory.get(catId) ?? []).map((o) => o.id);
    const isOn = categorySelectionState(catId) !== 'none';
    applyFeedbackSelection(
      isOn ? selectedCategoryIds.filter((x) => x !== catId) : [...selectedCategoryIds, catId],
      // Drop now-redundant explicit member picks either way.
      selectedOptIds.filter((id) => !memberIds.includes(id)),
    );
  }

  function toggleFeedbackOption(id: string) {
    const opt = feedbackOptions.find((o) => o.id === id);
    const catId = opt?.categoryId ?? null;

    // Deselecting one option out of a whole-category selection: expand the
    // category into its explicit members minus this one, so the chips always
    // reflect exactly what's being filtered rather than silently disagreeing.
    if (catId && selectedCategoryIds.includes(catId)) {
      const remaining = (optionsByCategory.get(catId) ?? [])
        .map((o) => o.id)
        .filter((x) => x !== id);
      applyFeedbackSelection(
        selectedCategoryIds.filter((x) => x !== catId),
        Array.from(new Set([...selectedOptIds, ...remaining])),
      );
      return;
    }

    applyFeedbackSelection(
      selectedCategoryIds,
      selectedOptIds.includes(id) ? selectedOptIds.filter((x) => x !== id) : [...selectedOptIds, id],
    );
  }

  function selectFeedbackMode(mode: 'all' | 'fresh') {
    setFeedbackMode(mode); setSelectedOptIds([]); setSelectedCategoryIds([]); setPage(1); setSelectedIds([]);
  }

  // kept for compat (export URL etc)
  const handleTabChange = (tab: ActiveTab) => {
    if (tab === 'all' || tab === 'fresh') selectFeedbackMode(tab);
    else toggleFeedbackOption(tab);
  };;

  const filterChange = (fn: () => void) => { fn(); setPage(1); };

  // ── Collapsible filter panel ───────────────────────────────────────────────

  /**
   * One chip per applied filter, shown in place of the panel once it has
   * tucked itself away. Search has no chip: the search box never hides.
   */
  const appliedChips = useMemo(() => {
    const fmtDay = (d: string) => {
      const [y, m, dd] = d.split('-');
      return y && m && dd ? `${dd}/${m}/${y}` : d;
    };
    const span = (a: string, b: string) =>
      a && b ? `${fmtDay(a)} – ${fmtDay(b)}` : a ? `from ${fmtDay(a)}` : `until ${fmtDay(b)}`;
    const names = (vals: string[], opts?: { value: string; label: string }[]) =>
      vals.map((v) => opts?.find((o) => o.value === v)?.label ?? v);
    const short = (list: string[]) =>
      list.length <= 2 ? list.join(', ') : `${list.slice(0, 2).join(', ')} +${list.length - 2}`;

    const chips: { key: string; label: string; value: string; full: string; remove: () => void }[] = [];
    const add = (key: string, label: string, list: string[], remove: () => void) =>
      chips.push({ key, label, value: short(list), full: list.join(', '), remove });

    if (feedbackMode === 'fresh') {
      add('feedback', 'Feedback', ['Fresh'], () => selectFeedbackMode('all'));
    } else if (selectedCategoryIds.length > 0 || selectedOptIds.length > 0) {
      add('feedback', 'Feedback', [
        ...selectedCategoryIds.map((id) => feedbackCategories.find((c) => c.id === id)?.name ?? id),
        ...selectedOptIds.map((id) => feedbackOptions.find((o) => o.id === id)?.label ?? id),
      ], () => selectFeedbackMode('all'));
    }
    if (cities.length)    add('city', 'City', names(cities, cityOptions), () => filterChange(() => setCities([])));
    if (states.length)    add('state', 'State', names(states, stateOptions), () => filterChange(() => setStates([])));
    if (courses.length)   add('course', 'Course', names(courses, courseOptions), () => filterChange(() => setCourses([])));
    if (colleges.length)  add('college', 'College', names(colleges, collegeOptions), () => filterChange(() => setColleges([])));
    if (campaigns.length) add('campaign', 'Lead Source', names(campaigns, campaignOptions), () => filterChange(() => setCampaigns([])));
    if (workType)         add('workType', 'Type', [workType], () => filterChange(() => setWorkType('')));
    if (tlIds.length)     add('tl', 'TL', names(tlIds, tlOptions), () => filterChange(() => setTlIds([])));
    if (agentIds.length)  add('agent', 'Agent', names(agentIds, agentOptions), () => filterChange(() => setAgentIds([])));
    if (attemptsParam(attemptsOp, attemptsValue) !== null) {
      add('attempts', 'Attempts', [`${{ eq: '=', gt: '>', lt: '<' }[attemptsOp]} ${attemptsValue}`],
        () => filterChange(() => { setAttemptsValue(''); setAttemptsOp('eq'); }));
    }
    if (updatedDateFrom || updatedDateTo) {
      add('updatedAt', 'Updated', [span(updatedDateFrom, updatedDateTo)],
        () => filterChange(() => { setUpdatedDateFrom(''); setUpdatedDateTo(''); }));
    }
    if (assignedDateFrom || assignedDateTo) {
      add('assignedAt', 'Assigned', [span(assignedDateFrom, assignedDateTo)],
        () => filterChange(() => { setAssignedDateFrom(''); setAssignedDateTo(''); }));
    }
    if (uploadedDateFrom || uploadedDateTo) {
      add('uploadedAt', 'Uploaded', [span(uploadedDateFrom, uploadedDateTo)],
        () => filterChange(() => { setUploadedDateFrom(''); setUploadedDateTo(''); }));
    }
    return chips;
    // The setters and helpers are stable for what this reads; the values are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    feedbackMode, selectedCategoryIds, selectedOptIds, feedbackCategories, feedbackOptions,
    cities, states, courses, colleges, campaigns, workType, tlIds, agentIds,
    cityOptions, stateOptions, courseOptions, collegeOptions, campaignOptions, tlOptions, agentOptions,
    attemptsOp, attemptsValue, updatedDateFrom, updatedDateTo, assignedDateFrom, assignedDateTo,
    uploadedDateFrom, uploadedDateTo,
  ]);
  const hasApplied = !!search.trim() || appliedChips.length > 0;

  const filterArea = useAutoHideFilters({
    hasApplied,
    // A dialog that edits the filters counts as using them.
    blocked: filterDialogOpen || columnsDialogOpen,
    storageKey: 'all-leads:auto-hide-filters',
  });
  const { poke: pokeFilters, setOpen: setFiltersOpen } = filterArea;
  const reduceMotion = useReducedMotion();

  // "/" jumps to the search box from anywhere on the page, unless the person
  // is already typing somewhere or a dialog is open.
  const searchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Overflow is clipped only while the panel animates; once open, dropdown
  // menus inside it must be free to hang below it. Timed rather than tied to
  // animation callbacks, so a missed callback can never leave it clipped.
  const [panelSettled, setPanelSettled] = useState(true);
  useEffect(() => {
    setPanelSettled(false);
    const t = window.setTimeout(() => setPanelSettled(true), reduceMotion ? 0 : 260);
    return () => window.clearTimeout(t);
  }, [filterArea.open, reduceMotion]);

  // Any change to a filter restarts the 2-second countdown.
  const filterSignature = JSON.stringify([
    search, cities, states, courses, colleges, campaigns, workType, tlIds, agentIds,
    updatedDateFrom, updatedDateTo, assignedDateFrom, assignedDateTo, uploadedDateFrom, uploadedDateTo,
    attemptsOp, attemptsValue, feedbackMode, selectedOptIds, selectedCategoryIds, activeFilters,
  ]);
  useEffect(() => { pokeFilters(); }, [filterSignature, pokeFilters]);

  // The panel's first state is decided once the saved view is back: a page
  // that opens with filters already applied (a restored view, a deep link)
  // starts tucked away, with no animation, so the table is in view at once.
  const [panelReady, setPanelReady] = useState(false);
  useEffect(() => {
    if (!viewRestored || panelReady) return;
    setFiltersOpen(!hasApplied);
    setPanelReady(true);
  }, [viewRestored, panelReady, hasApplied, setFiltersOpen]);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="h-full flex flex-col">

      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">All Leads</h1>
          <p className="text-sm text-muted-foreground mt-0.5 min-h-[1.25rem]">
            {isLoading
              ? <span className="inline-block h-3 w-20 rounded bg-muted animate-pulse" />
              : `${total} leads found`}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isFetching && !isLoading && (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a8 8 0 100 8v-4a8 8 0 01-8-8z" />
              </svg>
              Updating…
            </span>
          )}
          <button
            onClick={() => setColumnsDialogOpen(true)}
            className={cn(
              'h-8 px-3 flex items-center gap-1.5 text-xs rounded-md border transition-colors',
              columnOrder.isCustom
                ? 'border-primary/40 bg-primary/5 text-primary hover:border-primary/60'
                : 'border-input text-muted-foreground hover:text-foreground hover:border-primary/50',
            )}
            title="Arrange columns — or drag any column heading"
          >
            <Columns3 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Columns</span>
          </button>
          {canDownload && (
            <button
              onClick={handleDownload}
              disabled={isDownloading || isLoading || total === 0}
              className={cn(
                'h-8 px-3 flex items-center gap-1.5 text-xs rounded-md border transition-colors',
                isDownloading
                  ? 'border-primary/40 bg-primary/5 text-primary cursor-wait'
                  : 'border-input text-muted-foreground hover:text-foreground hover:border-primary/50 disabled:opacity-40 disabled:cursor-not-allowed',
              )}
              title={`Download all ${total} matching leads as CSV`}
            >
              {isDownloading
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <Download className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">
                {isDownloading ? 'Preparing…' : `Download${hasAnyFilter ? ' Filtered' : ''} CSV`}
              </span>
              <span className="sm:hidden">
                {isDownloading ? '…' : 'CSV'}
              </span>
              {!isDownloading && total > 0 && (
                <span className="ml-0.5 rounded bg-muted px-1 py-0.5 text-[10px] font-medium">{total}</span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* ── Filters ─────────────────────────────────────────────────────────────
          Search, the Filters toggle and Clear all never hide. Everything else
          sits in a panel that tucks itself away 2 seconds after the filters
          stop being used (see useAutoHideFilters), leaving a row of chips, so
          the table gets the screen — on a phone the panel alone fills it. */}
      <div {...filterArea.areaProps} className="mb-2.5">
        {/* Search on the left; the filter controls grouped on the right; the
            space between holds the applied-filter chips while the panel is
            tucked away. On a phone the search takes the first line. */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="group relative w-full sm:w-auto sm:min-w-[18rem] sm:flex-[3] sm:max-w-3xl">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within:text-primary" />
            <input
              ref={searchInputRef}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              aria-label="Search leads"
              placeholder="Search by Lead ID, name, phone or email"
              value={search}
              onChange={(e) => filterChange(() => setSearch(e.target.value))}
              onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.blur(); }}
              className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-10 text-sm text-foreground shadow-sm transition-[border-color,box-shadow] placeholder:text-muted-foreground/80 hover:border-foreground/25 focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20 [&::-webkit-search-cancel-button]:hidden"
            />
            {search ? (
              <button
                type="button"
                onClick={() => { filterChange(() => setSearch('')); searchInputRef.current?.focus(); }}
                aria-label="Clear search"
                title="Clear search"
                className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd
                aria-hidden
                title="Press / to search"
                className="pointer-events-none absolute right-2.5 top-1/2 hidden h-5 -translate-y-1/2 items-center rounded border border-border bg-muted/60 px-1.5 font-mono text-[10px] font-medium text-muted-foreground sm:flex group-focus-within:opacity-0"
              >
                /
              </kbd>
            )}
          </div>

          {/* Collapsed: what is applied, one line, scrolling sideways when it
              does not fit. A chip opens the panel; its × drops that filter. */}
          {!filterArea.open && appliedChips.length > 0 && (
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto sm:flex-[2] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {appliedChips.map((c) => (
              <motion.span
                key={c.key}
                layout={!reduceMotion}
                initial={reduceMotion ? false : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                className="inline-flex shrink-0 items-center rounded-full border border-primary/30 bg-primary/5 text-[11px] text-foreground"
              >
                <button
                  type="button"
                  onClick={() => filterArea.setOpen(true)}
                  title={`${c.label}: ${c.full} — click to edit`}
                  className="flex max-w-[220px] items-center gap-1 py-1 pl-2.5 pr-1"
                >
                  <span className="shrink-0 text-muted-foreground">{c.label}:</span>
                  <span className="truncate font-medium">{c.value}</span>
                </button>
                <button
                  type="button"
                  onClick={c.remove}
                  aria-label={`Remove ${c.label} filter`}
                  title={`Remove ${c.label} filter`}
                  className="mr-1 rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-primary/15 hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </motion.span>
            ))}
          </div>
          )}

          {/* Show/hide and keep-open, as one control. */}
          <div
            className={cn(
              'ml-auto flex h-9 shrink-0 items-stretch overflow-hidden rounded-lg border shadow-sm transition-colors',
              appliedChips.length > 0 ? 'border-primary/50' : 'border-input',
            )}
          >
            <button
              type="button"
              data-filters-toggle
              onClick={() => filterArea.setOpen(!filterArea.open)}
              aria-expanded={filterArea.open}
              aria-controls="all-leads-filter-panel"
              className={cn(
                'flex items-center gap-1.5 px-3 text-xs font-medium transition-colors',
                appliedChips.length > 0
                  ? 'bg-primary/10 text-primary hover:bg-primary/15'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="min-w-[4.75rem] whitespace-nowrap text-left">{filterArea.open ? 'Hide filters' : 'Show filters'}</span>
              {appliedChips.length > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                  {appliedChips.length}
                </span>
              )}
              <ChevronDown className={cn('h-3 w-3 transition-transform duration-200', filterArea.open && 'rotate-180')} />
            </button>
            <button
              type="button"
              onClick={() => {
                const pin = filterArea.autoHide;
                filterArea.setAutoHide(!pin);
                // Pinning means "keep them open", so a pinned panel is shown.
                if (pin) filterArea.setOpen(true);
              }}
              aria-pressed={!filterArea.autoHide}
              aria-label={filterArea.autoHide ? 'Keep filters open' : 'Let filters hide automatically'}
              title={filterArea.autoHide
                ? 'Keep filters open — stop hiding them automatically'
                : 'Pinned open. Click to hide filters again 2 seconds after you stop using them'}
              className={cn(
                'flex w-9 items-center justify-center border-l transition-colors',
                appliedChips.length > 0 ? 'border-primary/30' : 'border-input',
                filterArea.autoHide
                  ? 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                  : 'bg-primary text-primary-foreground hover:bg-primary/90',
              )}
            >
              <Pin className={cn('h-3.5 w-3.5', !filterArea.autoHide && 'fill-current')} />
            </button>
          </div>

          {hasApplied && (
            <button
              type="button"
              onClick={() => { clearAll(); filterArea.setOpen(true); }}
              className="h-9 shrink-0 px-3 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/60 border border-input rounded-lg shadow-sm transition-colors"
            >
              <X className="h-3 w-3" /> Clear all
            </button>
          )}
        </div>

        {panelReady && (
          <AnimatePresence initial={false}>
            {filterArea.open && (
              <motion.div
                key="filter-panel"
                id="all-leads-filter-panel"
                ref={filterArea.panelRef}
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.4, 0, 0.2, 1] }}
                className={cn(!panelSettled && 'overflow-hidden')}
              >
                <div className="pt-3">
                  {/* Feedback filter capsules — All/Fresh are mutually exclusive; categories and options are multi-selectable */}
                  <div className="flex gap-1.5 flex-nowrap sm:flex-wrap mb-3 overflow-x-auto pb-1 -mx-1 px-1 [&>button]:shrink-0 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:[scrollbar-width:auto]">
                    {(['all', 'fresh'] as const).map((mode) => (
                      <button
                        key={mode}
                        onClick={() => selectFeedbackMode(mode)}
                        className={cn(
                          'px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors',
                          feedbackMode === mode && selectedOptIds.length === 0 && selectedCategoryIds.length === 0
                            ? 'bg-primary/20 border-primary/50 text-primary'
                            : 'border-border/60 text-muted-foreground hover:border-border hover:text-foreground',
                        )}
                      >
                        {mode === 'all' ? 'All' : 'Fresh'}
                      </button>
                    ))}

                    {/* Category capsules — self-defined groupings like Hot / Warm / Cold */}
                    {feedbackCategories.length > 0 && (
                      <span className="mx-0.5 hidden sm:block w-px bg-border/60 self-stretch" />
                    )}
                    {feedbackCategories.map((cat) => {
                      const state = categorySelectionState(cat.id);
                      const active = state !== 'none';
                      const tone = feedbackCategoryTone(cat.color);
                      const count = categoryCounts[cat.id] ?? 0;
                      const members = optionsByCategory.get(cat.id) ?? [];
                      return (
                        <button
                          key={cat.id}
                          onClick={() => toggleFeedbackCategory(cat.id)}
                          // 'mixed' is the ARIA value for a partially-selected tri-state toggle.
                          aria-pressed={state === 'all' ? 'true' : state === 'some' ? 'mixed' : 'false'}
                          title={
                            members.length === 0
                              ? `${cat.name} — no feedbacks in this category yet`
                              : `${state === 'all' ? 'Clear' : 'Select'} all ${members.length} feedback${members.length === 1 ? '' : 's'} in ${cat.name}`
                          }
                          style={active ? tone.chipActiveStyle : undefined}
                          className={cn(
                            'flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all duration-150',
                            active && 'text-white',
                            !active && 'border-border/60 bg-background text-muted-foreground hover:border-foreground/40 hover:text-foreground',
                          )}
                        >
                          {/* Tri-state: dash means only part of the category is selected. */}
                          {state === 'all' ? (
                            <Check className="h-3 w-3 shrink-0" strokeWidth={3} />
                          ) : state === 'some' ? (
                            <Minus className="h-3 w-3 shrink-0" strokeWidth={3} />
                          ) : (
                            <span className="h-1.5 w-1.5 rounded-full shrink-0" style={tone.dotStyle} />
                          )}
                          {cat.name}
                          <span
                            className={cn(
                              'inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold',
                              active && 'bg-white/25 text-white',
                            )}
                            style={active ? undefined : tone.badgeStyle}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}

                    {feedbackOptions.length > 0 && (
                      <span className="mx-0.5 hidden sm:block w-px bg-border/60 self-stretch" />
                    )}
                    {/* Option capsules — grouped by category so a category and its
                        feedbacks read as one block, and tinted in the category's colour
                        when selected so it's obvious which category they belong to. */}
                    {orderedOptions.map((opt) => {
                      const active = isOptionSelected(opt);
                      const tone = opt.category ? feedbackCategoryTone(opt.category.color) : null;
                      return (
                        <button
                          key={opt.id}
                          onClick={() => toggleFeedbackOption(opt.id)}
                          aria-pressed={active}
                          title={opt.category ? `${opt.label} · ${opt.category.name}` : opt.label}
                          style={active && tone ? tone.tagStyle : undefined}
                          className={cn(
                            'flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors',
                            active && !tone && 'bg-primary/20 border-primary/50 text-primary',
                            !active && 'border-border/60 text-muted-foreground hover:border-border hover:text-foreground',
                          )}
                        >
                          {/* A dot ties an unselected pill to its category at a glance. */}
                          {!active && tone && (
                            <span className="h-1.5 w-1.5 rounded-full shrink-0 opacity-70" style={tone.dotStyle} />
                          )}
                          {active && <Check className="h-3 w-3 shrink-0" strokeWidth={3} />}
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Location, course and college, plus the Advanced picker */}
                  <div className="flex flex-wrap gap-2 items-center">

                    <MultiSelectFilter placeholder="All Cities"   options={cityOptions}    selected={cities}   onChange={(v) => filterChange(() => setCities(v))}   loading={optsLoading} selectAll />
                    <MultiSelectFilter placeholder="All States"   options={stateOptions}   selected={states}   onChange={(v) => filterChange(() => setStates(v))}   loading={optsLoading} selectAll />
                    <MultiSelectFilter placeholder="All Courses"  options={courseOptions}  selected={courses}  onChange={(v) => filterChange(() => setCourses(v))}  loading={optsLoading} selectAll />
                    <MultiSelectFilter placeholder="All Colleges" options={collegeOptions} selected={colleges} onChange={(v) => filterChange(() => setColleges(v))} loading={optsLoading} selectAll />

                    {/* Advanced filters dialog trigger */}
                    <button onClick={openFilterDialog}
                      className={cn(
                        'h-8 px-3 flex items-center gap-1.5 text-xs rounded-md border transition-colors',
                        advancedCount > 0
                          ? 'border-primary/60 bg-primary/10 text-primary'
                          : 'border-input text-muted-foreground hover:text-foreground'
                      )}>
                      <ListFilter className="h-3.5 w-3.5" />
                      Advanced
                      {advancedCount > 0 && (
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                          {advancedCount}
                        </span>
                      )}
                    </button>

                  </div>

                  {/* ── Active advanced filters ──────────────────────────────────────────── */}
                  {activeFilters.length > 0 && (
                    <div className="flex flex-wrap gap-3 mt-2.5 p-3 rounded-lg border border-border/60 bg-muted/10 items-end">
                      {activeFilters.includes('lastFeedback') && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Last Feedback</span>
                          {/* Shares selectedOptIds with the feedback capsules above, so selecting here also lights up the matching capsule and vice-versa. */}
                          <MultiSelectFilter placeholder="All Feedback" options={feedbackFilterOptions} selected={selectedOptIds} onChange={(v) => applyFeedbackSelection(selectedCategoryIds, v)} loading={optsLoading} selectAll />
                        </div>
                      )}
                      {activeFilters.includes('attempts') && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total Attempts</span>
                          <AttemptsFilter
                            op={attemptsOp}
                            value={attemptsValue}
                            onOpChange={(v) => filterChange(() => setAttemptsOp(v))}
                            onValueChange={(v) => filterChange(() => setAttemptsValue(v))}
                            controlClassName="h-8 text-sm"
                          />
                        </div>
                      )}
                      {activeFilters.includes('campaign') && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Lead Source</span>
                          <MultiSelectFilter placeholder="All Campaigns" options={campaignOptions} selected={campaigns} onChange={(v) => filterChange(() => setCampaigns(v))} loading={optsLoading} selectAll />
                        </div>
                      )}
                      {activeFilters.includes('workType') && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Type</span>
                          <select
                            value={workType}
                            onChange={(e) => filterChange(() => setWorkType(e.target.value))}
                            className="h-8 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring min-w-[120px]"
                          >
                            <option value="">All Types</option>
                            <option value="WFH">WFH</option>
                            <option value="WFO">WFO</option>
                          </select>
                        </div>
                      )}
                      {activeFilters.includes('tl') && showTlFilter && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Counselling TL</span>
                          <MultiSelectFilter placeholder="All TLs" options={tlOptions} selected={tlIds} onChange={(v) => filterChange(() => setTlIds(v))} selectAll />
                        </div>
                      )}
                      {activeFilters.includes('agent') && showAgentFilter && (
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Counselling Agent</span>
                          <MultiSelectFilter placeholder="All Agents" options={agentOptions} selected={agentIds} onChange={(v) => filterChange(() => setAgentIds(v))} selectAll />
                        </div>
                      )}
                      {activeFilters.includes('updatedAt') && (
                        <>
                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Updated From</span>
                            <input type="date" value={updatedDateFrom} onChange={(e) => filterChange(() => setUpdatedDateFrom(e.target.value))}
                              className="h-8 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring min-w-[140px]" />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Updated To</span>
                            <input type="date" value={updatedDateTo} min={updatedDateFrom || undefined} onChange={(e) => filterChange(() => setUpdatedDateTo(e.target.value))}
                              className="h-8 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring min-w-[140px]" />
                          </div>
                        </>
                      )}
                      {activeFilters.includes('assignedAt') && (
                        <>
                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Assigned From</span>
                            <input type="date" value={assignedDateFrom} onChange={(e) => filterChange(() => setAssignedDateFrom(e.target.value))}
                              className="h-8 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring min-w-[140px]" />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Assigned To</span>
                            <input type="date" value={assignedDateTo} min={assignedDateFrom || undefined} onChange={(e) => filterChange(() => setAssignedDateTo(e.target.value))}
                              className="h-8 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring min-w-[140px]" />
                          </div>
                        </>
                      )}
                      {activeFilters.includes('uploadedAt') && (
                        <>
                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Uploaded From</span>
                            <input type="date" value={uploadedDateFrom} onChange={(e) => filterChange(() => setUploadedDateFrom(e.target.value))}
                              className="h-8 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring min-w-[140px]" />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Uploaded To</span>
                            <input type="date" value={uploadedDateTo} min={uploadedDateFrom || undefined} onChange={(e) => filterChange(() => setUploadedDateTo(e.target.value))}
                              className="h-8 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring min-w-[140px]" />
                          </div>
                        </>
                      )}
                    </div>
                  )}

                </div>
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </div>

      {/* ── Table ────────────────────────────────────────────────────────────── */}
      <div className={cn('flex-1 overflow-auto rounded-lg border border-border/60 transition-opacity duration-150', isFetching && 'opacity-60')}>
        <table className="w-full text-sm border-collapse">
          <thead className="sticky top-0 z-20">
            <tr ref={headRowRef} className="border-b border-border/60 bg-muted">
              {/* Three pinned columns: the checkbox, the row number and the
                  name. Everything after them scrolls, so a reader dragging
                  through fifteen columns can still see which lead each row
                  belongs to. The left offsets have to match the widths of
                  the cells before them exactly, which is why those widths
                  are fixed rather than left to the content. */}
              <th className="sticky left-0 z-30 bg-muted px-3 py-2.5 text-left">
                <input type="checkbox" checked={allSelected} onChange={toggleAll} className="rounded border-border" />
              </th>
              <th
                style={{ left: pinLeft.srNo }}
                className="sticky z-30 bg-muted px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
              >
                Sr No.
              </th>
              <SortableTh
                label="Name" sortKey="name" sortBy={sortBy} sortDir={sortDir} onSort={onSort}
                style={{ left: pinLeft.name }}
                className="sticky z-30 min-w-[180px] border-r border-border/60 bg-muted"
              />
              {orderedColumns.map((col) => (
                <DraggableTh
                  key={col.id}
                  col={col}
                  sortBy={sortBy}
                  sortDir={sortDir}
                  onSort={onSort}
                  dragging={dragColId === col.id}
                  dropSide={dragColId && dragColId !== col.id && dropAt?.id === col.id ? dropAt.side : null}
                  onDragStart={() => setDragColId(col.id)}
                  onDragOverSide={(side) => {
                    if (!dragColId) return;
                    setDropAt((prev) => (prev?.id === col.id && prev.side === side ? prev : { id: col.id, side }));
                  }}
                  onDrop={(side) => {
                    if (dragColId) columnOrder.moveTo(dragColId, col.id, side);
                    endColumnDrag();
                  }}
                  onDragEnd={endColumnDrag}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {isLoading ? <SkeletonRows /> : (
              <AnimatePresence initial={false}>
                {leads.map((lead, rowIdx) => {
                  const isSelected      = selectedLeadId === lead.id;
                  const latestFeedback  = lead.feedbacks[0]?.feedbackOption?.label;
                  const profilingPct    = computeProfilingScore(lead).percentage;
                  const profilingTone   = profilingScoreTone(profilingPct);

                  // Sticky cells MUST use fully opaque backgrounds — any alpha lets scrolled content bleed through
                  const stickyBg = isSelected
                    ? 'bg-blue-50 dark:bg-blue-950'
                    : 'bg-card group-hover:bg-muted';

                  const srNo = (page - 1) * limit + rowIdx + 1;

                  const fmtDate = (d: string) =>
                    new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) +
                    ', ' +
                    new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

                  return (
                    <motion.tr
                      key={lead.id}
                      layout="position"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.2, delay: Math.min(rowIdx, 15) * 0.015 }}
                      onClick={() => setSelectedLeadId(lead.id)}
                      className={cn(
                        'group border-b border-border/40 cursor-pointer transition-colors last:border-0',
                        isSelected ? 'bg-primary/10' : 'hover:bg-muted/20',
                      )}
                    >
                      {/* The three pinned cells. Their widths and left
                          offsets mirror the header exactly, and each needs a
                          fully opaque background or the scrolled columns
                          show through them. */}
                      <td
                        className={cn('sticky left-0 z-10 px-3 py-2.5 transition-colors', stickyBg)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input type="checkbox" checked={selectedIds.includes(lead.id)} onChange={() => toggleSelect(lead.id)} className="rounded border-border" />
                      </td>

                      <td
                        style={{ left: pinLeft.srNo }}
                        className={cn('sticky z-10 whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-muted-foreground transition-colors', stickyBg)}
                      >
                        {srNo}
                      </td>

                      <td
                        style={{ left: pinLeft.name }}
                        className={cn('sticky z-10 min-w-[180px] whitespace-nowrap border-r border-border/60 px-3 py-2.5 text-sm font-semibold transition-colors', stickyBg)}
                      >
                        {lead.name}
                      </td>
                      {orderedColumns.map((col) => (
                        <Fragment key={col.id}>
                          {col.cell(lead, { fmtDate, latestFeedback, profilingPct, profilingTone })}
                        </Fragment>
                      ))}
                    </motion.tr>
                  );
                })}
                {leads.length === 0 && (
                  <tr>
                    <td colSpan={3 + orderedColumns.length} className="px-3 py-16 text-center text-muted-foreground text-sm">
                      No leads found matching the current filters.
                    </td>
                  </tr>
                )}
              </AnimatePresence>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {!isLoading && (
        <PaginationBar
          page={page}
          totalPages={totalPages}
          total={total}
          limit={limit}
          onPageChange={(p) => { setPage(p); setSelectedIds([]); }}
          onLimitChange={(l) => { setLimit(l); setPage(1); setSelectedIds([]); }}
          disabled={isFetching}
          className="mt-3 shrink-0"
        />
      )}

      {selectedLeadId && (
        <LeadDetailDrawer leadId={selectedLeadId} onClose={() => setSelectedLeadId(null)} canSubmitFeedback={canSubmitFeedback} />
      )}

      {/* ── Arrange columns dialog ───────────────────────────────────────────── */}
      <Dialog open={columnsDialogOpen} onOpenChange={(o) => { setColumnsDialogOpen(o); if (!o) endColumnDrag(); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Columns3 className="h-4 w-4" />
              Arrange Columns
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Drag a row or use the arrows. Your order is saved to your account and used on every device.
              Name stays pinned on the left.
            </p>
          </DialogHeader>

          <ol className="max-h-[55vh] space-y-1 overflow-y-auto py-1 pr-1">
            {orderedColumns.map((col, i) => {
              const showDrop = dragColId && dragColId !== col.id && dropAt?.id === col.id ? dropAt.side : null;
              return (
                <li
                  key={col.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', col.id);
                    setDragColId(col.id);
                  }}
                  onDragOver={(e) => {
                    if (!dragColId) return;
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    const side: DropSide = e.clientY < r.top + r.height / 2 ? 'before' : 'after';
                    setDropAt((prev) => (prev?.id === col.id && prev.side === side ? prev : { id: col.id, side }));
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    const side: DropSide = e.clientY < r.top + r.height / 2 ? 'before' : 'after';
                    if (dragColId) columnOrder.moveTo(dragColId, col.id, side);
                    endColumnDrag();
                  }}
                  onDragEnd={endColumnDrag}
                  className={cn(
                    'relative flex cursor-grab select-none items-center gap-2 rounded-md border border-input bg-background px-2 py-1.5 text-sm transition-opacity active:cursor-grabbing',
                    dragColId === col.id && 'opacity-40',
                  )}
                >
                  {showDrop && (
                    <span
                      aria-hidden
                      className={cn('pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-primary', showDrop === 'before' ? '-top-1' : '-bottom-1')}
                    />
                  )}
                  <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                  <span className="flex-1 truncate">{col.label}</span>
                  <button
                    type="button"
                    onClick={() => columnOrder.moveBy(col.id, -1)}
                    disabled={i === 0}
                    aria-label={`Move ${col.label} left`}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => columnOrder.moveBy(col.id, 1)}
                    disabled={i === orderedColumns.length - 1}
                    aria-label={`Move ${col.label} right`}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ol>

          <DialogFooter className="gap-2 pt-2 sm:justify-between">
            <button
              onClick={() => { columnOrder.reset(); toast({ title: 'Columns reset to the default order' }); }}
              disabled={!columnOrder.isCustom}
              className="flex h-8 items-center gap-1.5 rounded-md border border-input px-3 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset to default
            </button>
            <button
              onClick={() => setColumnsDialogOpen(false)}
              className="h-8 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              Done
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Advanced filter picker dialog ────────────────────────────────────── */}
      <Dialog open={filterDialogOpen} onOpenChange={setFilterDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ListFilter className="h-4 w-4" />
              Advanced Filters
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Select the filters you want to use. They&apos;ll appear below the filter bar.
            </p>
          </DialogHeader>

          <div className="py-2 space-y-5 max-h-[60vh] overflow-y-auto pr-1">
            {FILTER_GROUPS.map(({ group, filters }) => {
              // hide TL/Agent if the role doesn't show them
              const visible = filters.filter(
                (f) => (f.key !== 'tl' || showTlFilter) && (f.key !== 'agent' || showAgentFilter)
              );
              if (visible.length === 0) return null;
              const allChecked = visible.every((f) => dialogFilters.includes(f.key));
              const someChecked = visible.some((f) => dialogFilters.includes(f.key));
              return (
                <div key={group}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      {group}
                    </span>
                    <button
                      onClick={() => {
                        if (allChecked) {
                          setDialogFilters((prev) => prev.filter((k) => !visible.map((f) => f.key).includes(k)));
                        } else {
                          setDialogFilters((prev) => Array.from(new Set([...prev, ...visible.map((f) => f.key)])));
                        }
                      }}
                      className="text-[10px] text-primary hover:underline"
                    >
                      {allChecked ? 'Deselect all' : 'Select all'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {visible.map((f) => {
                      const checked = dialogFilters.includes(f.key);
                      return (
                        <label
                          key={f.key}
                          className={cn(
                            'flex items-center gap-2.5 rounded-md border px-3 py-2 cursor-pointer transition-colors text-sm select-none min-w-0',
                            checked
                              ? 'border-primary/60 bg-primary/8 text-primary'
                              : 'border-input hover:bg-muted/40'
                          )}
                        >
                          <input
                            type="checkbox"
                            className="shrink-0 rounded border-border accent-primary"
                            checked={checked}
                            onChange={() => toggleDialogFilter(f.key)}
                          />
                          <span className="truncate" title={f.label}>{f.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <DialogFooter className="gap-2 pt-2">
            <button
              onClick={() => {
                setDialogFilters([]);
              }}
              className="h-8 px-3 text-xs rounded-md border border-input text-muted-foreground hover:text-foreground transition-colors"
            >
              Reset
            </button>
            <button
              onClick={() => setFilterDialogOpen(false)}
              className="h-8 px-3 text-xs rounded-md border border-input text-muted-foreground hover:text-foreground transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={applyFilterDialog}
              className="h-8 px-4 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors font-medium"
            >
              Apply Filters
              {dialogFilters.length > 0 && (
                <span className="ml-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary-foreground/20 text-[10px] font-bold">
                  {dialogFilters.length}
                </span>
              )}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
