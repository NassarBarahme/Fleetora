import { Injectable } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';

const INVITATION_ROLES = {
  SUPER_ADMIN: { en: 'platform super administrator', ar: 'المسؤول الأعلى للمنصة' },
  COMPANY_ADMIN: { en: 'company administrator', ar: 'مسؤول الشركة' },
  ACCOUNTANT: { en: 'accountant', ar: 'محاسب' },
  OPERATIONS: { en: 'operations staff', ar: 'موظف العمليات' },
  WAREHOUSE: { en: 'warehouse staff', ar: 'موظف المستودع' },
  OWNER: { en: 'merchant owner', ar: 'مالك التاجر' },
  EMPLOYEE: { en: 'merchant employee', ar: 'موظف لدى التاجر' },
} as const;
export type InvitationRole = keyof typeof INVITATION_ROLES;

@Injectable()
export class MailService {
  constructor(private mailerService: MailerService) {}

  async sendVerificationEmail(
    email: string,
    name: string,
    verificationTokenLink: string,
    expiresInMinutes = 15,
  ) {
    await this.mailerService.sendMail({
      to: email,
      subject: 'Fleetora | Verify your email',
      template: 'confirm-email',
      from: '"Fleetora" <onboarding@resend.dev>',
      context: {
        name: name,
        url: verificationTokenLink,
        expiresInMinutes,
      },
    });
  }

  // `url` carries the one-time token; callers must never log it.
  async sendInvitationEmail(invitation: {
    to: string;
    url: string;
    inviter: string;
    role: InvitationRole;
    expiresAt: string;
    code?: string;
  }) {
    const role = INVITATION_ROLES[invitation.role];
    await this.mailerService.sendMail({
      to: invitation.to,
      subject: `Fleetora | You're invited to join ${invitation.inviter} · دعوة للانضمام`,
      template: 'invitation',
      from: '"Fleetora" <onboarding@resend.dev>',
      context: {
        inviter: invitation.inviter,
        roleEn: role.en,
        roleAr: role.ar,
        url: invitation.url,
        code: invitation.code,
        // ISO instant -> 'YYYY-MM-DD HH:MM' (UTC) for both languages.
        expiresAt: invitation.expiresAt.slice(0, 16).replace('T', ' '),
      },
    });
  }

  async sendResetPasswordEmail(email: string, name: string, url: string) {
    await this.mailerService.sendMail({
      to: email,
      subject: 'Nextask | Reset Password 🔑',
      template: 'reset-password',
      from: '"Nextask Team" <onboarding@resend.dev>',
      context: {
        name: name,
        url: url,
      },
    });
  }

  // OD-243: the code is the secret; callers must never log it.
  async sendDriverResetCode(email: string, code: string, minutes: number) {
    await this.mailerService.sendMail({
      to: email,
      subject: 'Fleetora | رمز إعادة تعيين كلمة السر · Password reset code',
      template: 'driver-reset-code',
      from: '"Fleetora" <onboarding@resend.dev>',
      context: { code, minutes },
    });
  }

  // OD-243: `url` carries the one-time token; callers must never log it.
  async sendDriverEmailVerification(email: string, url: string, days: number) {
    await this.mailerService.sendMail({
      to: email,
      subject: 'Fleetora | تأكيد بريد السائق · Confirm driver email',
      template: 'driver-email-verify',
      from: '"Fleetora" <onboarding@resend.dev>',
      context: { url, days },
    });
  }
}
