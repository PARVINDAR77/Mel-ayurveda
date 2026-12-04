import { ApprovalDecision, LeadStatus, OrderStatus } from '@prisma/client';

/**
 * Resolves the Lead associated with an Order (via customer.convertedFromId, `[LEAD:<uuid>]` note tag,
 * or 10-digit customer phone) and transitions `Lead.status` to `targetLeadStatus` (default `REJECTED`)
 * ONLY when no other active (non-CANCELLED, non-RETURNED) order remains for that customer/lead.
 *
 * Also records a `LeadStatusHistory` entry and closes any stale pending `ApprovalRequest`.
 * Defensive against partial Prisma mocks in unit tests.
 */
export async function syncLeadOnOrderRejection(
  tx: any,
  params: {
    orderId: string;
    orderNumber?: string | null;
    orderNotes?: string | null;
    customerId?: string | null;
    convertedFromId?: string | null;
    customerPhone?: string | null;
    changedById?: string | null;
    reason: string;
    targetLeadStatus?: LeadStatus;
  },
): Promise<{
  updated: boolean;
  leadId?: string;
  previousStatus?: LeadStatus;
  nextStatus?: LeadStatus;
}> {
  if (!tx?.lead?.findUnique || !tx?.lead?.update) {
    return { updated: false };
  }

  let leadId = params.convertedFromId || null;

  // Fallback 1: Parse `[LEAD:<uuid>]` tag from order notes
  if (!leadId && params.orderNotes) {
    const match = params.orderNotes.match(/\[LEAD:([0-9a-f-]{36})\]/i);
    if (match?.[1]) {
      leadId = match[1];
    }
  }

  // Fallback 2: Resolve customer.convertedFromId & phone if customerId was supplied
  let customerPhone = params.customerPhone || null;
  if (!leadId && params.customerId && tx.customer?.findUnique) {
    const cust = await tx.customer.findUnique({
      where: { id: params.customerId },
      select: { convertedFromId: true, phoneNumber: true },
    });
    if (cust?.convertedFromId) leadId = cust.convertedFromId;
    if (!customerPhone && cust?.phoneNumber) customerPhone = cust.phoneNumber;
  }

  // Locate target Lead
  let lead: any = null;
  if (leadId) {
    lead = await tx.lead.findUnique({
      where: { id: leadId },
      select: {
        id: true,
        status: true,
        assignedToId: true,
        createdById: true,
        phoneNumber: true,
      },
    });
  } else if (customerPhone && tx.lead?.findFirst) {
    const cleanDigits = String(customerPhone).replace(/\D/g, '').slice(-10);
    lead = await tx.lead.findFirst({
      where: {
        OR: [
          { phoneNumber: customerPhone },
          ...(cleanDigits
            ? [{ phoneNumber: cleanDigits }, { phoneNumber: `+91${cleanDigits}` }]
            : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        assignedToId: true,
        createdById: true,
        phoneNumber: true,
      },
    });
  }

  if (!lead) {
    return { updated: false };
  }

  // Only downgrade Lead if no other active (non-CANCELLED, non-RETURNED) order exists for this lead/customer
  if (tx.order?.count) {
    const activeOtherOrders = await tx.order.count({
      where: {
        id: { not: params.orderId },
        status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RETURNED] },
        OR: [
          ...(params.customerId ? [{ customerId: params.customerId }] : []),
          { customer: { convertedFromId: lead.id } },
          { notes: { contains: `[LEAD:${lead.id}]` } },
        ],
      },
    });
    if (activeOtherOrders > 0) {
      return { updated: false, leadId: lead.id };
    }
  }

  const nextStatus = params.targetLeadStatus || LeadStatus.REJECTED;
  if (lead.status === nextStatus) {
    return {
      updated: false,
      leadId: lead.id,
      previousStatus: lead.status,
      nextStatus,
    };
  }

  await tx.lead.update({
    where: { id: lead.id },
    data: { status: nextStatus },
  });

  // Record audit trail in LeadStatusHistory when we have a valid user ID
  const actorId = params.changedById || lead.assignedToId || lead.createdById;
  if (actorId && tx.leadStatusHistory?.create) {
    try {
      await tx.leadStatusHistory.create({
        data: {
          leadId: lead.id,
          fromStatus: lead.status,
          toStatus: nextStatus,
          changedById: actorId,
          reason: params.reason.slice(0, 480),
        },
      });
    } catch {
      // Non-blocking history entry
    }
  }

  // Close any stale open ApprovalRequest for this lead so it doesn't stay stuck in Pending Sheet
  if (tx.approvalRequest?.updateMany) {
    try {
      await tx.approvalRequest.updateMany({
        where: { leadId: lead.id, decision: null },
        data: {
          decision: ApprovalDecision.REJECT,
          decisionReason: 'ORDER_CANCELLED_DOWNSTREAM',
          officerNotes: params.reason.slice(0, 480),
          decidedAt: new Date(),
        },
      });
    } catch {
      // Non-blocking
    }
  }

  return {
    updated: true,
    leadId: lead.id,
    previousStatus: lead.status,
    nextStatus,
  };
}
