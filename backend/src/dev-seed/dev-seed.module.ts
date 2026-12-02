import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { PrismaModule } from '../modules/prisma/prisma.module.js';
import { MailService } from '../modules/mail/mail.service.js';
import { CompaniesModule } from '../modules/companies/companies.module.js';
import { StaffModule } from '../modules/staff/staff.module.js';
import { DriversModule } from '../modules/drivers/drivers.module.js';
import { DriverIdentityModule } from '../modules/drivers/driver-identity.module.js';
import { VehiclesModule } from '../modules/vehicles/vehicles.module.js';
import { WarehousesModule } from '../modules/warehouses/warehouses.module.js';
import { FleetModule } from '../modules/fleet/fleet.module.js';
import { MerchantPortalModule } from '../modules/merchant-portal/merchant-portal.module.js';
import { PlatformModule } from '../modules/platform/platform.module.js';

const NO_DELIVERY = () =>
  Promise.reject(new Error('Dev seed does not send email'));

/**
 * Demo invitations are accepted in-process, so nothing is emailed. Services treat
 * the rejected send as their existing MANUAL delivery path.
 */
@Global()
@Module({
  providers: [
    {
      provide: MailService,
      useValue: {
        sendInvitationEmail: NO_DELIVERY,
        sendVerificationEmail: NO_DELIVERY,
        sendResetPasswordEmail: NO_DELIVERY,
      },
    },
  ],
  exports: [MailService],
})
class DevSeedMailModule {}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    PrismaModule,
    DevSeedMailModule,
    PlatformModule,
    CompaniesModule,
    StaffModule,
    DriversModule,
    DriverIdentityModule,
    VehiclesModule,
    WarehousesModule,
    FleetModule,
    MerchantPortalModule,
  ],
})
class DevSeedModule {}

export function createDevSeedContext() {
  return NestFactory.createApplicationContext(DevSeedModule, {
    logger: false,
    abortOnError: false,
  });
}
