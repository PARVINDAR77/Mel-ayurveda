import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateLeadSourceDto, UpdateLeadSourceDto } from './dto/create-lead-source.dto';

@Injectable()
export class LeadSourcesService {
  private readonly safeSourceSelect = {
    id: true,
    name: true,
    sourceType: true,
    description: true,
    isActive: true,
    createdAt: true,
    updatedAt: true,
  };

  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateLeadSourceDto) {
    const trimmedName = dto.name.trim();
    const existing = await this.prisma.leadSource.findUnique({
      where: { name: trimmedName },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`Lead source '${trimmedName}' already exists`);
    }

    return this.prisma.leadSource.create({
      data: {
        name: trimmedName,
        sourceType: dto.sourceType,
        description: dto.description?.trim(),
      },
      select: this.safeSourceSelect,
    });
  }

  async findAll() {
    return this.prisma.leadSource.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        ...this.safeSourceSelect,
        _count: {
          select: { leads: true },
        },
      },
    });
  }

  async findById(id: string) {
    const source = await this.prisma.leadSource.findUnique({
      where: { id },
      select: {
        ...this.safeSourceSelect,
        _count: {
          select: { leads: true },
        },
      },
    });
    if (!source) {
      throw new NotFoundException(`Lead source with ID ${id} not found`);
    }
    return source;
  }

  async update(id: string, dto: UpdateLeadSourceDto) {
    await this.findById(id);
    const data: Record<string, any> = {};
    if (dto.name !== undefined) {
      const trimmedName = dto.name.trim();
      const duplicate = await this.prisma.leadSource.findUnique({
        where: { name: trimmedName },
        select: { id: true },
      });
      if (duplicate && duplicate.id !== id) {
        throw new ConflictException(`Lead source '${trimmedName}' already exists`);
      }
      data.name = trimmedName;
    }
    if (dto.description !== undefined) data.description = dto.description.trim();
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    return this.prisma.leadSource.update({
      where: { id },
      data,
      select: this.safeSourceSelect,
    });
  }

  async getAnalyticsSummary() {
    const sources = await this.prisma.leadSource.findMany({
      include: {
        leads: {
          select: {
            id: true,
            status: true,
          },
        },
      },
    });

    return sources.map((s) => {
      const totalLeads = s.leads.length;
      const convertedCount = s.leads.filter((l) => l.status === 'CONVERTED').length;
      const approvedCount = s.leads.filter((l) => l.status === 'APPROVED').length;
      return {
        id: s.id,
        name: s.name,
        sourceType: s.sourceType,
        totalLeads,
        approvedCount,
        convertedCount,
        conversionRate: totalLeads > 0 ? ((convertedCount / totalLeads) * 100).toFixed(1) + '%' : '0%',
      };
    });
  }
}
