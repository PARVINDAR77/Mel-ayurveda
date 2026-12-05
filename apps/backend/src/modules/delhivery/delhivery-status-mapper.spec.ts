import { ShipmentStatus, OrderStatus } from '@prisma/client';
import {
  mapDelhiveryCompositeStatus,
  sanitizeDelhiveryText,
  sanitizeDelhiveryPhone,
} from './utils/delhivery-status-mapper.util';
import { WafService } from '../waf/waf.service';

describe('Delhivery Status Mapper & Payload Sanitizer', () => {
  describe('sanitizeDelhiveryText & sanitizeDelhiveryPhone', () => {
    it('replaces ampersands and strips parser-breaking characters (&, #, %, ;, \\)', () => {
      const dirty = 'Shop #441 & 442; 100% Pure\\Ayurveda, Ahmedabad';
      const clean = sanitizeDelhiveryText(dirty);
      expect(clean).toBe('Shop 441 and 442 100 Pure Ayurveda, Ahmedabad');
      expect(clean).not.toMatch(/[&%;#\\]/);
    });

    it('normalizes Indian mobile numbers to clean 10 digits', () => {
      expect(sanitizeDelhiveryPhone('+91-98765 43210')).toBe('9876543210');
      expect(sanitizeDelhiveryPhone('09974918282')).toBe('9974918282');
    });
  });

  describe('mapDelhiveryCompositeStatus ((StatusType, Status) state machine)', () => {
    it('maps UD:Dispatched to OUT_FOR_DELIVERY and triggers OFD calling queue', () => {
      const res = mapDelhiveryCompositeStatus({
        statusType: 'UD',
        status: 'Dispatched',
      });
      expect(res.shipmentStatus).toBe(ShipmentStatus.OUT_FOR_DELIVERY);
      expect(res.triggerOfdQueue).toBe(true);
      expect(res.fulfillReservedInventory).toBe(false);
    });

    it('maps UD:Pending with actionable NSL code (EOD-74, attempt 1) to PENDING_NDR + RE-ATTEMPT', () => {
      const res = mapDelhiveryCompositeStatus({
        statusType: 'UD',
        status: 'Pending',
        nslCode: 'EOD-74',
        attemptCount: 1,
      });
      expect(res.shipmentStatus).toBe(ShipmentStatus.PENDING_NDR);
      expect(res.isActionableNdr).toBe(true);
      expect(res.eligibleNdrAction).toBe('RE-ATTEMPT');
      expect(res.triggerOfdQueue).toBe(true);
    });

    it('blocks NDR RE-ATTEMPT when attempt count exceeds 2 while preserving PENDING_NDR status', () => {
      const res = mapDelhiveryCompositeStatus({
        statusType: 'UD',
        status: 'Pending',
        nslCode: 'EOD-74',
        attemptCount: 3,
      });
      expect(res.isActionableNdr).toBe(false);
      expect(res.eligibleNdrAction).toBeUndefined();
      expect(res.shipmentStatus).toBe(ShipmentStatus.PENDING_NDR);
    });

    it('maps DL:Delivered to DELIVERED and fulfills reserved inventory', () => {
      const res = mapDelhiveryCompositeStatus({
        statusType: 'DL',
        status: 'Delivered',
      });
      expect(res.shipmentStatus).toBe(ShipmentStatus.DELIVERED);
      expect(res.targetOrderStatus).toBe(OrderStatus.DELIVERED);
      expect(res.fulfillReservedInventory).toBe(true);
      expect(res.restockReturnedInventory).toBe(false);
    });

    it('distinguishes RT:In Transit (opens RTO case WITHOUT premature restock) from DL:RTO (physical arrival -> restocks!)', () => {
      const inTransitRto = mapDelhiveryCompositeStatus({
        statusType: 'RT',
        status: 'In Transit',
      });
      expect(inTransitRto.shipmentStatus).toBe(ShipmentStatus.RTO_IN_TRANSIT);
      expect(inTransitRto.openRtoReturnCase).toBe(true);
      expect(inTransitRto.restockReturnedInventory).toBe(false);

      const terminalRto = mapDelhiveryCompositeStatus({
        statusType: 'DL',
        status: 'RTO',
      });
      expect(terminalRto.shipmentStatus).toBe(ShipmentStatus.RTO);
      expect(terminalRto.openRtoReturnCase).toBe(true);
      expect(terminalRto.restockReturnedInventory).toBe(true);
    });

    it('maps Reverse Pickup DL:DTO to restock inventory upon return arrival at origin', () => {
      const dtoRes = mapDelhiveryCompositeStatus({
        statusType: 'DL',
        status: 'DTO',
        shipmentDirection: 'REVERSE_PICKUP',
      });
      expect(dtoRes.restockReturnedInventory).toBe(true);
      expect(dtoRes.fulfillReservedInventory).toBe(false);
    });

    it('marks CN:Canceled with EOD-777 eligible for PICKUP_RESCHEDULE', () => {
      const cnRes = mapDelhiveryCompositeStatus({
        statusType: 'CN',
        status: 'Canceled',
        nslCode: 'EOD-777',
        attemptCount: 1,
      });
      expect(cnRes.shipmentStatus).toBe(ShipmentStatus.CANCELLED);
      expect(cnRes.isActionableNdr).toBe(true);
      expect(cnRes.eligibleNdrAction).toBe('PICKUP_RESCHEDULE');
    });
  });

  describe('WAF Webhook Exemption', () => {
    it('allows server-to-server Delhivery webhook requests even with python-requests/curl User-Agent', () => {
      const waf = new WafService();
      const result = waf.inspectRequest({
        method: 'POST',
        url: '/api/v1/webhooks/delhivery/scan-push',
        originalUrl: '/api/v1/webhooks/delhivery/scan-push',
        headers: {
          'user-agent': 'python-requests/2.31.0',
          'x-forwarded-for': '52.66.10.20',
        },
        query: {},
        body: {
          Shipment: {
            AWB: '1234567890123',
            Status: { StatusType: 'UD', Status: 'Dispatched' },
          },
        },
        socket: { remoteAddress: '52.66.10.20' },
      } as any);

      expect(result.allowed).toBe(true);
    });
  });
});
