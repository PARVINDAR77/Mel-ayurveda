import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleType } from '@prisma/client';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { hasApiPermission } from '../constants/permissions.registry';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<RoleType[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const { user } = request;
    if (!user || !user.role) {
      throw new ForbiddenException('Access denied: User authentication role is missing');
    }

    const hasRole = requiredRoles.includes(user.role as RoleType);
    if (hasRole) {
      return true;
    }

    // Check additive custom rights granted manually by Super Admin (method + subpath scoped)
    const reqUrl = request.originalUrl || request.url || '';
    const reqMethod = request.method || 'GET';
    if (hasApiPermission(user.extraPermissions, reqUrl, reqMethod)) {
      return true;
    }

    throw new ForbiddenException(
      `Access denied: Required role (${requiredRoles.join(' or ')}) not granted to role '${user.role}'`,
    );
  }
}
