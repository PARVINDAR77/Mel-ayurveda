import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { CustomerFollowupsService } from './customer-followups.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RoleType } from '@prisma/client';

describe('CustomerFollowupsService (Client 360° History)', () => {
  let service: CustomerFollowupsService;
  let prisma: any;

  const mockPrisma = {
    customer: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
  };

  const mockNotifications = {
    createNotification: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CustomerFollowupsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    service = module.get<CustomerFollowupsService>(CustomerFollowupsService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getClientHistoryDirectory', () => {
    it('should return clients with lastOrder.createdBy and lastFollowUp.by attribution', async () => {
      prisma.customer.count.mockResolvedValue(1);
      prisma.customer.findMany.mockResolvedValue([
        {
          id: 'cust-1',
          customerCode: 'MEL-CUST-0001-6376',
          fullName: 'Rohan Sharma',
          phoneNumber: '9104082237',
          alternatePhone: null,
          city: 'Ahmedabad',
          state: 'Gujarat',
          pincode: '382225',
          createdAt: new Date('2026-11-01T10:00:00Z'),
          orders: [
            {
              id: 'ord-2',
              orderNumber: 'ORD-2026-002',
              status: 'DELIVERED',
              totalAmount: 3500,
              paymentMode: 'CASH_ON_DELIVERY',
              createdAt: new Date('2026-11-28T10:00:00Z'),
              createdBy: {
                id: 'u-sales',
                employeeCode: 'MEL-SAL-001',
                firstName: 'Ramesh',
                lastName: 'Patel',
                role: RoleType.SALESPERSON,
              },
              shipment: { status: 'DELIVERED', trackingAwb: 'DLV123456' },
            },
          ],
          followUps: [
            {
              id: 'fu-1',
              status: 'COMPLETED',
              campaignObjective: 'Day 14 - Treatment Progress',
              scheduledTime: new Date('2026-11-29T10:00:00Z'),
              completedAt: new Date('2026-11-29T11:00:00Z'),
              updatedAt: new Date('2026-11-29T11:00:00Z'),
              assignedTo: {
                id: 'u-flw',
                employeeCode: 'MEL-FLW-001',
                firstName: 'Divya',
                lastName: 'Patel',
                role: RoleType.FOLLOWUP_EXECUTIVE,
              },
              logs: [
                {
                  id: 'log-1',
                  disposition: 'CONNECTED_SATISFIED',
                  healthRating: 'SIGNIFICANT_RELIEF',
                  refillRequested: true,
                  consultationNotes: 'Feeling 80% relief, wants refill next week.',
                  createdAt: new Date('2026-11-29T11:00:00Z'),
                  caller: {
                    id: 'u-flw',
                    employeeCode: 'MEL-FLW-001',
                    firstName: 'Divya',
                    lastName: 'Patel',
                    role: RoleType.FOLLOWUP_EXECUTIVE,
                  },
                },
              ],
            },
          ],
        },
      ]);

      const res = await service.getClientHistoryDirectory({ search: 'Rohan' });

      expect(res.data).toHaveLength(1);
      expect(res.data[0].lastOrder?.orderNumber).toBe('ORD-2026-002');
      expect(res.data[0].lastOrder?.createdBy?.name).toBe('Ramesh Patel');
      expect(res.data[0].lastOrder?.createdBy?.employeeCode).toBe('MEL-SAL-001');
      expect(res.data[0].lastFollowUp?.by?.name).toBe('Divya Patel');
      expect(res.data[0].lastFollowUp?.by?.employeeCode).toBe('MEL-FLW-001');
      expect(res.data[0].refillWanted).toBe(true);
    });
  });

  describe('getClientFullHistory', () => {
    it('should build a newest-first 360 timeline with creator/caller attribution and zero lead-source leakage', async () => {
      prisma.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        customerCode: 'MEL-CUST-0001-6376',
        fullName: 'Rohan Sharma',
        phoneNumber: '9104082237',
        alternatePhone: null,
        email: null,
        address: 'SG Highway',
        city: 'Ahmedabad',
        state: 'Gujarat',
        pincode: '382225',
        createdAt: new Date('2026-11-01T10:00:00Z'),
        convertedFrom: {
          id: 'lead-1',
          leadCode: 'MEL-LD-100',
          productInterest: 'Joint Care',
          customerRequirements: 'Knee pain for 2 years',
          notes: 'Prefers COD',
          convertedAt: new Date('2026-11-02T10:00:00Z'),
          createdAt: new Date('2026-11-01T09:00:00Z'),
          assignedTo: {
            id: 'u-sales',
            employeeCode: 'MEL-SAL-001',
            firstName: 'Ramesh',
            lastName: 'Patel',
            role: RoleType.SALESPERSON,
          },
          callLogs: [
            {
              id: 'cl-1',
              callOutcome: 'INTERESTED',
              durationSeconds: 240,
              notes: 'Explained 30-day Ayurvedic kit',
              calledAt: new Date('2026-11-01T11:00:00Z'),
              caller: {
                id: 'u-sales',
                employeeCode: 'MEL-SAL-001',
                firstName: 'Ramesh',
                lastName: 'Patel',
                role: RoleType.SALESPERSON,
              },
            },
          ],
          approvalRequests: [],
        },
        orders: [
          {
            id: 'ord-1',
            orderNumber: 'ORD-2026-001',
            status: 'DELIVERED',
            subtotal: 3000,
            discountAmount: 0,
            taxAmount: 321.43,
            totalAmount: 3000,
            paymentMode: 'CASH_ON_DELIVERY',
            paymentStatus: 'PAID',
            notes: null,
            createdAt: new Date('2026-11-02T12:00:00Z'),
            createdBy: {
              id: 'u-sales',
              employeeCode: 'MEL-SAL-001',
              firstName: 'Ramesh',
              lastName: 'Patel',
              role: RoleType.SALESPERSON,
            },
            items: [],
            invoice: null,
            shipment: null,
          },
        ],
        followUps: [
          {
            id: 'fu-1',
            status: 'COMPLETED',
            campaignObjective: 'Day 14 Check-in',
            adminDirectives: null,
            scheduledTime: new Date('2026-11-16T09:00:00Z'),
            completedAt: new Date('2026-11-16T11:00:00Z'),
            createdAt: new Date('2026-11-15T10:00:00Z'),
            updatedAt: new Date('2026-11-16T11:00:00Z'),
            assignedTo: {
              id: 'u-flw',
              employeeCode: 'MEL-FLW-001',
              firstName: 'Divya',
              lastName: 'Patel',
              role: RoleType.FOLLOWUP_EXECUTIVE,
            },
            assignedBy: {
              id: 'u-adm',
              employeeCode: 'MEL-ADM-001',
              firstName: 'Super',
              lastName: 'Admin',
              role: RoleType.SUPER_ADMIN,
            },
            logs: [
              {
                id: 'log-1',
                disposition: 'CONNECTED_SATISFIED',
                healthRating: 'SIGNIFICANT_RELIEF',
                consultationNotes: 'Great improvement.',
                patientFeedback: 'Happy with herbs',
                refillRequested: false,
                callDurationSeconds: 180,
                nextFollowUpDate: null,
                createdAt: new Date('2026-11-16T11:00:00Z'),
                caller: {
                  id: 'u-flw',
                  employeeCode: 'MEL-FLW-001',
                  firstName: 'Divya',
                  lastName: 'Patel',
                  role: RoleType.FOLLOWUP_EXECUTIVE,
                },
              },
            ],
          },
        ],
      });

      const res = await service.getClientFullHistory('cust-1');

      expect(res.summary.lastOrder?.createdBy?.name).toBe('Ramesh Patel');
      expect(res.summary.lastFollowUp?.by?.name).toBe('Divya Patel');
      expect(res.timeline).toHaveLength(4); // CARE_CALL, FOLLOWUP_ASSIGNED, ORDER_CREATED, PRESALE_CALL
      expect(res.timeline[0].type).toBe('CARE_CALL');
      expect(res.timeline[0].actor?.name).toBe('Divya Patel');
      expect(res.timeline[res.timeline.length - 1].type).toBe('PRESALE_CALL');

      // Zero lead source leakage check
      const serialized = JSON.stringify(res).toLowerCase();
      expect(serialized).not.toContain('costperlead');
      expect(serialized).not.toContain('sourcetype');
      expect(serialized).not.toContain('campaignname');
    });

    it('should throw NotFoundException when client does not exist', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      await expect(service.getClientFullHistory('missing-id')).rejects.toThrow(NotFoundException);
    });
  });
});
