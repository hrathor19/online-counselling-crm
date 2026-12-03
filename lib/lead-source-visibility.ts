/**
 * Who may see a lead's Lead Source (the `campaign` column).
 *
 * Counselling Agents and Team Leads never see it: not as a column, a filter, a
 * sort, a CSV export column, or a field in any API response. Everyone else —
 * Super Admin, Reports, Operations — sees it as before.
 *
 * Enforced on the SERVER. Hiding the column in the browser would leave the value
 * in the JSON one devtools tab away (the same lesson as lib/data-masking.ts), so
 * every API route that returns a lead to a counselling role strips it here, and
 * the filter/sort inputs ignore it. The UI also checks `canSeeLeadSource` so it
 * does not draw an empty column.
 *
 * Kept free of Prisma so client components can import it.
 */

const HIDDEN_FROM = ['COUNSELLING_AGENT', 'COUNSELLING_TL'];

export function canSeeLeadSource(role: string | null | undefined): boolean {
  return !!role && !HIDDEN_FROM.includes(role);
}

/** The row with `campaign` removed for a role that may not see it; otherwise as given. */
export function withoutLeadSource<T extends object>(row: T, role: string | null | undefined): T {
  if (canSeeLeadSource(role) || !('campaign' in row)) return row;
  const { campaign: _hidden, ...rest } = row as T & { campaign?: unknown };
  return rest as T;
}
