import { ApprovalDecision, LeadStatus, OrderStatus } from '@prisma/client';
import { syncLeadOnOrderRejection } from './lead-order-sync.util';

describe('syncLeadOnOrderRejection (Cross-Panel Order Rejection -> Lead Status Sync)', () => {
  it('downgrades APPROVED/CONVERTED Lead to REJECTED, writes status history, and closes open approvals when no active orders remain', async () => {
    const tx = {
      lead: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'lead-101',
          status: LeadStatus.APPROVED,
          assignedToId: 'sales-1',
          createdById: 'admin-1',
          phoneNumber: '9979492464',
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      order: {
        count: jest.fn().mockResolvedValue(0),
      },
      leadStatusHistory: {
        create: jest.fn().mockResolvedValue({}),
      },
      approvalRequest: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const res = await syncLeadOnOrderRejection(tx, {
      orderId: 'ord-101',
      orderNumber: 'MEL-ORD-2026-00101',
      customerId: 'cust-101',
      convertedFromId: 'lead-101',
      changedById: 'billing-1',
      reason: 'Order MEL-ORD-2026-00101 cancelled at Billing Desk: Customer refused',
    });

    expect(res).toEqual({
      updated: true,
      leadId: 'lead-101',
      previousStatus: LeadStatus.APPROVED,
      nextStatus: LeadStatus.REJECTED,
    });
    expect(tx.lead.update).toHaveBeenCalledWith({
      where: { id: 'lead-101' },
      data: { status: LeadStatus.REJECTED },
    });
    expect(tx.leadStatusHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leadId: 'lead-101',
          fromStatus: LeadStatus.APPROVED,
          toStatus: LeadStatus.REJECTED,
          changedById: 'billing-1',
        }),
      }),
    );
    expect(tx.approvalRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { leadId: 'lead-101', decision: null },
        data: expect.objectContaining({
          decision: ApprovalDecision.REJECT,
          decisionReason: 'ORDER_CANCELLED_DOWNSTREAM',
        }),
      }),
    );
  });

  it('keeps Lead APPROVED when the customer still has another active order', async () => {
    const tx = {
      lead: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'lead-102',
          status: LeadStatus.APPROVED,
          assignedToId: 'sales-1',
          createdById: 'admin-1',
          phoneNumber: '8511828292',
        }),
        update: jest.fn(),
      },
      order: {
        count: jest.fn().mockResolvedValue(1),
      },
    };

    const res = await syncLeadOnOrderRejection(tx, {
      orderId: 'ord-102',
      customerId: 'cust-102',
      convertedFromId: 'lead-102',
      reason: 'One of two orders cancelled on Delhivery',
    });

    expect(res.updated).toBe(false);
    expect(tx.lead.update).not.toHaveBeenCalled();
  });

  it('resolves Lead via [LEAD:<uuid>] tag in order notes when convertedFromId is missing', async () => {
    const leadUuid = '11111111-2222-3333-4444-555555555555';
    const tx = {
      lead: {
        findUnique: jest.fn().mockResolvedValue({
          id: leadUuid,
          status: LeadStatus.CONVERTED,
          assignedToId: 'sales-1',
          createdById: 'admin-1',
          phoneNumber: '9876543210',
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      order: {
        count: jest.fn().mockResolvedValue(0),
      },
    };

    const res = await syncLeadOnOrderRejection(tx, {
      orderId: 'ord-105',
      orderNotes: `Prescribed Skin Care | [LEAD:${leadUuid}]`,
      reason: 'Cancelled on Delhivery (X-PNP)',
    });

    expect(res.updated).toBe(true);
    expect(res.leadId).toBe(leadUuid);
    expect(tx.lead.update).toHaveBeenCalledWith({
      where: { id: leadUuid },
      data: { status: LeadStatus.REJECTED },
    });
    expect(tx.order.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { not: 'ord-105' },
          status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RETURNED] },
        }),
      }),
    );
  });

  it('no-ops safely when partial mock tx lacks lead repository', async () => {
    const res = await syncLeadOnOrderRejection({}, { orderId: 'ord-1', reason: 'test' });
    expect(res).toEqual({ updated: false });
  });
});
