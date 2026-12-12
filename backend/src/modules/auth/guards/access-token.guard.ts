import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { DRIVER_ENDPOINT, PASSWORD_CHANGE_ALLOWED } from '../decorators/driver-endpoint.decorator.js';
import type { TokenPayload } from '../token/token.payload.js';
import { firstValueFrom, isObservable } from 'rxjs';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { COMPANY_STATUS_ALLOWED } from '../decorators/company-status.decorator.js';
import { companyApprovalAllows } from '../../companies/company-access.gate.js';

@Injectable()
export class AccessTokenGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    const result = super.canActivate(context);
    const allowed = await (isObservable(result) ? firstValueFrom(result) : result);
    const request = context.switchToHttp().getRequest<{ user?: TokenPayload }>();
    if (request.user?.companyStatus && !companyApprovalAllows(request.user.companyStatus, 'request') && !this.reflector.getAllAndOverride<boolean>(COMPANY_STATUS_ALLOWED, [context.getHandler(), context.getClass()]))
      throw new ForbiddenException('Company approval required');
    if (request.user?.role === 'DRIVER' && !this.reflector.getAllAndOverride<boolean>(DRIVER_ENDPOINT, [context.getHandler(), context.getClass()]))
      throw new ForbiddenException({ message: 'Driver access is restricted to driver endpoints', code: 'DRIVER_ENDPOINT_ONLY' });
    // OD-242: after a staff reset only the change-password path stays open.
    if (request.user?.role === 'DRIVER' && request.user.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(PASSWORD_CHANGE_ALLOWED, [context.getHandler(), context.getClass()]))
      throw new ForbiddenException({ message: 'Change the temporary password first', code: 'PASSWORD_CHANGE_REQUIRED' });
    return allowed;
  }
}
