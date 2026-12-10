import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RoleType } from '@prisma/client';
import { MessagesService } from './messages.service';

describe('MessagesService (Sales <-> Approval Real-Time Messaging & Security)', () => {
  const salesUser: any = {
    id: '11111111-1111-4111-8111-111111111111',
    employeeCode: 'MEL-SAL-001',
    firstName: 'Ramesh',
    lastName: 'Patel',
    role: RoleType.SALESPERSON,
    extraPermissions: [],
  };

  const otherSalesUser: any = {
    id: '22222222-2222-4222-8222-222222222222',
    employeeCode: 'MEL-SAL-002',
    firstName: 'Suresh',
    lastName: 'Shah',
    role: RoleType.SALESPERSON,
    isActive: true,
  };

  const approvalUser: any = {
    id: '33333333-3333-4333-8333-333333333333',
    employeeCode: 'MEL-APR-001',
    firstName: 'Amit',
    lastName: 'Desai',
    role: RoleType.APPROVAL_OFFICER,
    isActive: true,
    extraPermissions: [],
  };

  function buildService() {
    const usersById: Record<string, any> = {
      [salesUser.id]: { ...salesUser, isActive: true },
      [otherSalesUser.id]: otherSalesUser,
      [approvalUser.id]: approvalUser,
    };

    const prismaMock: any = {
      user: {
        findUnique: jest.fn(async ({ where }: any) => usersById[where.id] || null),
        findMany: jest.fn(async () => [approvalUser]),
      },
      order: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id === 'own-order-id') {
            return {
              id: 'own-order-id',
              orderNumber: 'MEL-ORD-2026-00028',
              createdById: salesUser.id,
            };
          }
          if (where.id === 'other-order-id') {
            return {
              id: 'other-order-id',
              orderNumber: 'MEL-ORD-2026-00099',
              createdById: otherSalesUser.id,
            };
          }
          return null;
        }),
        findMany: jest.fn(async () => []),
      },
      internalMessage: {
        create: jest.fn(async ({ data }: any) => ({
          id: 'msg-uuid-1',
          ...data,
          isRead: false,
          createdAt: new Date('2026-12-10T09:00:00Z'),
          sender: usersById[data.senderId],
          order: data.orderId
            ? {
                id: data.orderId,
                orderNumber: 'MEL-ORD-2026-00028',
                status: 'DRAFT',
                totalAmount: 2000,
                paymentMode: 'ADVANCE_PAYMENT',
                advancePayment: 500,
              }
            : null,
        })),
        findMany: jest.fn(async () => []),
        updateMany: jest.fn(async () => ({ count: 2 })),
        count: jest.fn(async () => 2),
      },
    };

    const notificationsMock: any = {
      createNotification: jest.fn().mockResolvedValue({ id: 'notif-1' }),
    };

    const service = new MessagesService(prismaMock, notificationsMock);
    return { service, prismaMock, notificationsMock };
  }

  it('allows Salesperson to message Approval Officer with own tagged order and pushes SSE notification', async () => {
    const { service, notificationsMock } = buildService();

    const msg = await service.sendMessage(
      {
        recipientId: approvalUser.id,
        body: 'Customer confirmed ₹500 advance, ready for verification call.',
        orderId: 'own-order-id',
      },
      salesUser,
    );

    expect(msg.senderId).toBe(salesUser.id);
    expect(msg.recipientId).toBe(approvalUser.id);
    expect(msg.orderId).toBe('own-order-id');
    expect(notificationsMock.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: approvalUser.id,
        link: `/approval/messages?with=${salesUser.id}`,
      }),
    );
  });

  it('BLOCKS Salesperson from messaging another Salesperson (strict role isolation)', async () => {
    const { service } = buildService();

    await expect(
      service.sendMessage(
        {
          recipientId: otherSalesUser.id,
          body: 'Hey colleague',
        },
        salesUser,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('BLOCKS Salesperson from tagging another Salesperson order (anti-IDOR)', async () => {
    const { service } = buildService();

    await expect(
      service.sendMessage(
        {
          recipientId: approvalUser.id,
          body: 'Check this order',
          orderId: 'other-order-id',
        },
        salesUser,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows Approval Officer to reply to Salesperson and routes SSE link to /sales/messages', async () => {
    const { service, notificationsMock } = buildService();

    await service.sendMessage(
      {
        recipientId: salesUser.id,
        body: 'Verified with customer — approved for billing.',
        orderId: 'own-order-id',
      },
      approvalUser,
    );

    expect(notificationsMock.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: salesUser.id,
        link: `/sales/messages?with=${approvalUser.id}`,
      }),
    );
  });

  it('rejects self-messaging and blank whitespace messages', async () => {
    const { service } = buildService();

    await expect(
      service.sendMessage({ recipientId: salesUser.id, body: 'Hello self' }, salesUser),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.sendMessage({ recipientId: approvalUser.id, body: '    ' }, salesUser),
    ).rejects.toThrow(BadRequestException);
  });

  it('marks unread messages read on getThread() and blocks unauthorized peer thread inspection', async () => {
    const { service, prismaMock } = buildService();

    await service.getThread(approvalUser.id, salesUser);
    expect(prismaMock.internalMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          senderId: approvalUser.id,
          recipientId: salesUser.id,
          isRead: false,
        },
      }),
    );

    await expect(service.getThread(otherSalesUser.id, salesUser)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
