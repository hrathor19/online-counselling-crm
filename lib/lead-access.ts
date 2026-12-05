import type { Prisma, Role } from '@prisma/client';
import { prisma } from './prisma';

interface SessionUser {
  id: string;
  role: Role;
  teamId?: string | null;
}

/**
 * Access controlled where-clause for leads.
 * Every API route that returns leads MUST call this and merge the result into its where clause.
 * Do NOT remove or bypass this — it enforces role-based data visibility at the DB level.
 */
export function getLeadWhereClause(user: SessionUser): Prisma.LeadWhereInput {
  switch (user.role) {
    case 'COUNSELLING_TL':
      // TL sees APPROVED leads that are either:
      //   (a) genuinely unassigned — available for them to assign
      //   (b) stamped with their team
      //   (c) held by an agent they manage, even if the stamp is stale
      //   (d) assigned to the TL themselves — their own counselling queue
      // Pending/disapproved leads are never shown to TL.
      return {
        status: 'APPROVED',
        OR: [
          // `assignedToId` must be checked alongside the null team: a lead that
          // IS assigned but carries no team stamp would otherwise match here
          // and be exposed to every TL rather than just the assignee's own.
          { teamId: null, assignedToId: null },
          { team: { teamLeadId: user.id } },
          // Belt-and-braces against team/manager drift (see lib/team-sync.ts):
          // a TL should always see what their own agents are working, even if
          // an agent has no team yet or a lead's stamp hasn't caught up. This
          // can only ever add leads the TL already owns via their agents — it
          // never widens access to another team's work.
          { assignedTo: { managedById: user.id } },
          // A TL who takes a lead themselves. None of the clauses above reach
          // it: it is no longer unassigned, and a TL is not managed by
          // themselves — so without this the lead would vanish from the view
          // of the one person now responsible for calling it.
          { assignedToId: user.id },
        ],
      };

    case 'COUNSELLING_AGENT':
      // Agent sees ONLY approved leads assigned to themselves
      return {
        status: 'APPROVED',
        assignedToId: user.id,
      };

    case 'REPORTS':
      // Reports sees ALL statuses (that's the whole point of their role)
      return {};

    case 'OPERATIONS':
      // Operations reads the whole pipeline, like Reports. It used to be
      // "only what I uploaded", which made the All Leads page show an
      // Operations user a slice of the data rather than the data — and the
      // point of giving them the page is checking what came in, including
      // the leads that arrived through the API or another uploader.
      //
      // What it may change is decided by permissions, not by this clause: by
      // default it holds neither SUBMIT_FEEDBACK nor ASSIGN_LEADS, so the write
      // paths refuse it. Manage Permissions can grant ASSIGN_LEADS, and then
      // it assigns from Assign Leads exactly like Super Admin. See
      // DEFAULT_PERMISSIONS in lib/permissions.ts.
      return {};

    case 'SUPER_ADMIN':
      // SA sees everything, no restriction
      return {};

    default:
      // Fallback: return nothing — unknown roles get zero leads
      return { id: 'never-match' };
  }
}

/**
 * Returns true only if this user is allowed to see the given lead, using the
 * same visibility rules as getLeadWhereClause. Every /api/leads/[id]/* route
 * MUST call this (or merge getLeadWhereClause into its query) before reading
 * or writing anything belonging to the lead.
 */
export async function canAccessLead(user: SessionUser, leadId: string): Promise<boolean> {
  const lead = await prisma.lead.findFirst({
    where: { AND: [{ id: leadId }, getLeadWhereClause(user)] },
    select: { id: true },
  });
  return lead !== null;
}

/**
 * Whether a lead can be approved. Null means yes.
 *
 * The phone, and nothing else. This used to also require a name, a
 * well-formed email and a course, which made Approve All silently skip rows
 * that upload had just accepted — the batch in the screenshot reported
 * "Approved 0 leads, 1 skipped" for a lead whose only sin was having no name.
 * Uploads are phone-only now, so holding approval to a stricter standard than
 * ingestion just strands leads in PENDING with no way to clear them: the
 * single-lead approve route never applied these rules, so the same lead could
 * be approved one at a time but not in bulk.
 *
 * The phone rule here is deliberately the laxer one — ten digits, no leading
 * 6-9 requirement — rather than lib/phone.ts's. That is not drift. This is a
 * gate on data already accepted by some ingestion path, and the external API
 * at /api/v1/leads admits any ten digits as its published contract with
 * partner systems. Applying the stricter rule here would leave a
 * partner-supplied lead permanently unapprovable, which is a worse outcome
 * than approving an unusual number.
 */
export function validateLeadForApproval(lead: {
  phone: string;
}): string | null {
  if (!lead.phone?.trim() || !/^\d{10}$/.test(lead.phone.replace(/\D/g, ''))) return 'Phone must be 10 digits';
  return null;
}
