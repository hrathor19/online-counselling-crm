import { NextRequest, NextResponse } from 'next/server';
import { canSeeLeadSource, withoutLeadSource } from '@/lib/lead-source-visibility';
import { getServerSession } from 'next-auth';
import { z } from 'zod';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canAssignTo, resolveAssignee } from '@/lib/assignable-users';
import { freshLeadBlockReason, freshLeadIds } from '@/lib/attendance-policy';
import { hasPermission, logActivity } from '@/lib/permissions';
import { Feature } from '@prisma/client';

const assignSchema = z.object({
  agentId:        z.string().min(1, 'Agent ID is required'),
  resetFeedbacks: z.boolean().optional(),
});

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const canAssign = await hasPermission(session.user.role, Feature.ASSIGN_LEADS);
  if (!canAssign) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await req.json();
  const parsed = assignSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { agentId, resetFeedbacks } = parsed.data;

  // Who this caller may hand a lead to — their own agents, and themselves if
  // they are a TL taking it on. See lib/assignable-users.ts.
  if (!(await canAssignTo(prisma, session.user, agentId))) {
    return NextResponse.json(
      { success: false, error: 'You cannot assign leads to that person', code: 'FORBIDDEN' },
      { status: 403 },
    );
  }

  const lead = await prisma.lead.findUnique({
    where: { id: params.id },
    select: { status: true, assignedToId: true, assignedFromId: true, assignedById: true, currentCycle: true },
  });
  if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
  if (lead.status !== 'APPROVED') {
    return NextResponse.json({ error: 'Only approved leads can be assigned' }, { status: 400 });
  }

  /**
   * A late agent may only be handed leads that already carry feedback.
   *
   * `resetFeedbacks` is what makes this more than a lookup: archiving the
   * history turns the lead fresh on arrival, so a reset reassignment is a
   * fresh lead however much feedback it had a moment ago.
   */
  const willBeFresh = resetFeedbacks
    ? true
    : (await freshLeadIds(prisma, [params.id])).has(params.id);
  if (willBeFresh) {
    const blocked = await freshLeadBlockReason(prisma, agentId);
    if (blocked) {
      return NextResponse.json({ success: false, error: blocked, code: 'LATE_CHECK_IN' }, { status: 409 });
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (resetFeedbacks) {
      // Archive the outgoing agent's feedback instead of destroying it — TL /
      // Super Admin can still see it (Timeline, Calls tab), while the live
      // `feedbacks` relation is cleared so the newly-assigned agent sees a
      // clean lead.
      const existingFeedbacks = await tx.leadFeedback.findMany({ where: { leadId: params.id } });
      if (existingFeedbacks.length > 0) {
        await tx.leadFeedbackArchive.createMany({
          data: existingFeedbacks.map((fb) => ({
            leadId:           fb.leadId,
            agentId:          fb.agentId,
            feedbackOptionId: fb.feedbackOptionId,
            remarks:          fb.remarks,
            followUpNumber:   fb.followUpNumber,
            createdAt:        fb.createdAt,
            cycle:            lead.currentCycle,
            archivedById:     session.user.id,
          })),
        });
        await tx.leadFeedback.deleteMany({ where: { leadId: params.id } });
      }
      await tx.scheduledCall.updateMany({
        where: { leadId: params.id, status: 'PENDING' },
        data:  { status: 'CANCELLED' },
      });
    }
    // Stamp the lead with the assignee's team, exactly as bulk-assign and
    // auto-assign do. Without this a singly-assigned lead keeps teamId = null,
    // which makes it count toward no team AND — because getLeadWhereClause
    // treats a null team as "unassigned, free to pick up" — leaves it visible
    // to every Team Lead rather than only the assignee's own.
    // A TL has no teamId of their own — they lead the team rather than belong
    // to it — so the team to stamp is resolved rather than read. See
    // lib/assignable-users.ts.
    const assignee = await resolveAssignee(tx, agentId);

    return tx.lead.update({
      where: { id: params.id },
      data: {
        assignedToId:    agentId,
        assignedById:    session.user.id,
        assignedAt:      new Date(),
        teamId:          assignee?.teamId ?? null,
        assignedFromId:  lead.assignedToId  ?? null,
        prevAssignee2Id: lead.assignedById  ?? null,
        lastAssignmentWasFresh: !!resetFeedbacks,
        ...(resetFeedbacks ? { currentFeedbackOptionId: null, currentCycle: { increment: 1 } } : {}),
      },
      include: {
        assignedTo:   { select: { id: true, name: true } },
        assignedBy:   { select: { id: true, name: true } },
        assignedFrom: { select: { id: true, name: true } },
        prevAssignee2:{ select: { id: true, name: true } },
      },
    });
  });

  await logActivity({
    userId: session.user.id,
    action: 'LEAD_ASSIGNED',
    targetId: params.id,
    targetType: 'Lead',
    description: resetFeedbacks
      ? `Lead ${params.id} reassigned to ${updated.assignedTo?.name ?? agentId} as a fresh lead (previous feedback archived)`
      : `Lead ${params.id} reassigned to ${updated.assignedTo?.name ?? agentId}`,
    metadata: { agentId, fresh: !!resetFeedbacks },
  }).catch((err) => console.error('[assign] activity log failed:', err));

  // Notify the assigned agent — non-blocking so a DB hiccup here
  // doesn't make the entire assign appear to have failed
  prisma.notification.create({
    data: {
      userId: agentId,
      type:   'LEAD_ASSIGNED',
      title:  'New Lead Assigned',
      body:   `${updated.name} has been assigned to you by ${updated.assignedBy?.name ?? 'your TL'}.`,
      leadId: params.id,
    },
  }).catch((err) => console.error('[assign] notification create failed:', err));

  return NextResponse.json(withoutLeadSource(updated, session.user.role));
  } catch (error) {
    console.error('[leads/[id]/assign POST]', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
