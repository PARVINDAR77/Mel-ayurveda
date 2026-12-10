import { Test, TestingModule } from '@nestjs/testing';
import { ProductsService } from './products.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RecycleBinService } from '../recycle-bin/recycle-bin.service';
import { RoleType } from '@prisma/client';
import { ConflictException, NotFoundException } from '@nestjs/common';

describe('ProductsService Unit Tests', () => {
  let service: ProductsService;
  let prisma: any;

  const mockUserMgmt = {
    id: 'user-mgt-1',
    employeeCode: 'MEL-MGT-001',
    email: 'neha.mehta@melayurveda.com',
    firstName: 'Neha',
    lastName: 'Mehta',
    role: RoleType.MANAGEMENT,
    isActive: true,
  };

  const mockCategory = {
    id: 'cat-1',
    name: 'Joint & Bone Health',
  };

  const mockSkinCategory = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Skin care',
  };

  beforeEach(async () => {
    prisma = {
      productCategory: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
      },
      product: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      inventory: {
        create: jest.fn(),
      },
      inventoryTransaction: {
        create: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: RecycleBinService,
          useValue: { archiveRecord: jest.fn().mockResolvedValue({}) },
        },
      ],
    }).compile();

    service = module.get<ProductsService>(ProductsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createProduct', () => {
    it('should throw NotFoundException if category not found', async () => {
      prisma.productCategory.findUnique.mockResolvedValue(null);

      await expect(
        service.createProduct(
          {
            sku: 'SKU-001',
            name: 'Oil',
            categoryId: 'cat-non-existent',
            mrpPrice: 500,
            sellingPrice: 400,
          },
          mockUserMgmt,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if SKU already exists', async () => {
      prisma.productCategory.findUnique.mockResolvedValue(mockCategory);
      prisma.product.findUnique.mockResolvedValue({ id: 'prod-1', sku: 'SKU-001' });

      await expect(
        service.createProduct(
          {
            sku: 'SKU-001',
            name: 'Oil',
            categoryId: 'cat-1',
            mrpPrice: 500,
            sellingPrice: 400,
          },
          mockUserMgmt,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('should create product, initialize inventory ledger, and log transaction', async () => {
      prisma.productCategory.findUnique.mockResolvedValue(mockCategory);
      prisma.product.findUnique.mockResolvedValue(null);
      prisma.product.create.mockResolvedValue({
        id: 'prod-1',
        sku: 'MEL-AYUR-001',
        name: 'Artho-Care Oil',
        categoryId: mockCategory.id,
        mrpPrice: 1299,
        sellingPrice: 999,
      });
      prisma.inventory.create.mockResolvedValue({
        id: 'inv-1',
        productId: 'prod-1',
        availableQuantity: 150,
      });

      const res = await service.createProduct(
        {
          sku: 'MEL-AYUR-001',
          name: 'Artho-Care Oil',
          categoryId: mockCategory.id,
          mrpPrice: 1299,
          sellingPrice: 999,
          initialStock: 150,
        },
        mockUserMgmt,
      );

      expect(res.sku).toBe('MEL-AYUR-001');
      expect(prisma.product.create).toHaveBeenCalled();
      expect(prisma.inventory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          productId: 'prod-1',
          availableQuantity: 150,
        }),
      });
      expect(prisma.inventoryTransaction.create).toHaveBeenCalled();
    });

    it('should default blank targetDisease to category.name while preserving dosageForm and categoryId', async () => {
      prisma.productCategory.findUnique.mockResolvedValue(mockSkinCategory);
      prisma.product.findUnique.mockResolvedValue(null);
      prisma.product.create.mockImplementation(async ({ data }: any) => ({
        id: 'prod-skin-8',
        ...data,
        category: mockSkinCategory,
      }));
      prisma.inventory.create.mockResolvedValue({
        id: 'inv-skin-8',
        productId: 'prod-skin-8',
        availableQuantity: 100,
      });

      const res = await service.createProduct(
        {
          sku: 'MEL-SKN-008',
          name: 'Neem Herbal Skin Oil',
          categoryId: mockSkinCategory.id,
          targetDisease: '   ',
          dosageForm: 'Taila / Healing Oil',
          mrpPrice: 850,
          sellingPrice: 650,
          initialStock: 100,
        },
        mockUserMgmt,
      );

      expect(prisma.product.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            categoryId: mockSkinCategory.id,
            targetDisease: 'Skin care',
            dosageForm: 'Taila / Healing Oil',
          }),
        }),
      );
      expect(res.targetDisease).toBe('Skin care');
    });

    it('should preserve explicit specific targetDisease when provided alongside categoryId', async () => {
      prisma.productCategory.findUnique.mockResolvedValue(mockSkinCategory);
      prisma.product.findUnique.mockResolvedValue(null);
      prisma.product.create.mockImplementation(async ({ data }: any) => ({
        id: 'prod-skin-9',
        ...data,
        category: mockSkinCategory,
      }));
      prisma.inventory.create.mockResolvedValue({
        id: 'inv-skin-9',
        productId: 'prod-skin-9',
        availableQuantity: 100,
      });

      await service.createProduct(
        {
          sku: 'MEL-SKN-009',
          name: 'Psora Clear Kwath',
          categoryId: mockSkinCategory.id,
          targetDisease: 'Psoriasis & Chronic Eczema',
          dosageForm: 'Kwath / Herbal Syrup',
          sellingPrice: 550,
        },
        mockUserMgmt,
      );

      expect(prisma.product.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            categoryId: mockSkinCategory.id,
            targetDisease: 'Psoriasis & Chronic Eczema',
            dosageForm: 'Kwath / Herbal Syrup',
          }),
        }),
      );
    });
  });

  describe('findAll', () => {
    it('should allow limit up to 500 with isActive=true and cap excessive limits at 500', async () => {
      prisma.product.count.mockResolvedValue(33);
      prisma.product.findMany.mockResolvedValue([]);

      const res = await service.findAll({ isActive: true, limit: 500, page: 1 });

      expect(prisma.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { isActive: true },
          take: 500,
          skip: 0,
        }),
      );
      expect(res.meta.limit).toBe(500);

      await service.findAll({ limit: 5000 });
      expect(prisma.product.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          take: 500,
        }),
      );
    });
  });

  describe('updateProduct', () => {
    it('should reassign categoryId safely and default empty targetDisease to target category name', async () => {
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod-skin-8',
        sku: 'MEL-SKN-008',
        name: 'Neem Herbal Skin Oil',
        categoryId: mockSkinCategory.id,
        category: mockSkinCategory,
        description: null,
        targetDisease: null,
        dosageInstructions: null,
        ingredients: null,
        dosageForm: 'Taila / Healing Oil',
        imageUrl: null,
        mrpPrice: 850,
        sellingPrice: 650,
        gstRate: 12,
        hsnCode: '30049011',
        isActive: true,
      });
      prisma.productCategory.findUnique.mockResolvedValue(mockCategory);
      prisma.product.update.mockImplementation(async ({ data }: any) => ({
        id: 'prod-skin-8',
        sku: 'MEL-SKN-008',
        ...data,
        category: mockCategory,
      }));

      await service.updateProduct(
        'prod-skin-8',
        { categoryId: mockCategory.id, targetDisease: '' },
        mockUserMgmt,
      );

      expect(prisma.product.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            categoryId: mockCategory.id,
            targetDisease: 'Joint & Bone Health',
          }),
        }),
      );

      prisma.productCategory.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.updateProduct(
          'prod-skin-8',
          { categoryId: '99999999-9999-4999-8999-999999999999' },
          mockUserMgmt,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
