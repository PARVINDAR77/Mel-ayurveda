import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { PrismaService } from '../../../prisma/prisma.service';

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  employeeCode: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const isProduction = configService.get<string>('NODE_ENV') === 'production';
    const secret = configService.get<string>('JWT_ACCESS_SECRET');
    const isWeakOrDefault =
      !secret ||
      secret.length < 32 ||
      secret.includes('dev_jwt_access_secret') ||
      secret.includes('GENERATE_PRODUCTION_JWT') ||
      secret === 'melayurveda_jwt_access_secret_production_key_2026_xyz';

    if (isProduction && isWeakOrDefault) {
      throw new Error(
        'FATAL SECURITY MISCONFIGURATION: JWT_ACCESS_SECRET must be configured with a high-entropy >=32-char secret in production environments.',
      );
    }

    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        // Standard high-security Bearer Token header for all REST APIs
        ExtractJwt.fromAuthHeaderAsBearerToken(),

        // Strictly restrict query parameter token extraction to the Server-Sent Events (SSE) stream path ONLY
        // (checks req.path so query string manipulation cannot bypass this restriction on other endpoints)
        (req: Request) => {
          const cleanPath = (req?.path || req?.url?.split('?')[0] || '').toLowerCase();
          if (
            req &&
            cleanPath.endsWith('/notifications/stream') &&
            req.query &&
            typeof req.query.token === 'string'
          ) {
            return req.query.token;
          }
          return null;
        },
      ]),
      ignoreExpiration: false,
      secretOrKey: secret || 'dev_jwt_access_secret_key_melayurveda_2026_super_secure',
    });
  }

  async validate(payload: JwtPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        employeeCode: true,
        email: true,
        firstName: true,
        lastName: true,
        phoneNumber: true,
        role: true,
        extraPermissions: true,
        isActive: true,
        isAcceptingLeads: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('User account no longer exists');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Your employee account has been deactivated. Contact Super Admin.');
    }

    return user;
  }
}
