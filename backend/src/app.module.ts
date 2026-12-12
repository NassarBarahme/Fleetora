import { VehiclesModule } from './modules/vehicles/vehicles.module.js';
import { FleetModule } from './modules/fleet/fleet.module.js';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './modules/prisma/prisma.module.js';
import { MailModule } from './modules/mail/mail.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { DriversModule } from './modules/drivers/drivers.module.js';
import { DriverStaffIdentityModule } from './modules/drivers/driver-staff-identity.module.js';
import { DriverIdentityModule } from './modules/drivers/driver-identity.module.js';
import { DriverInboxModule } from './modules/driver-inbox/driver-inbox.module.js';
import { IncidentsModule } from './modules/incidents/incidents.module.js';
import { WarehousesModule } from './modules/warehouses/warehouses.module.js';
import { MerchantsModule } from './modules/merchants/merchants.module.js';
import { MerchantPortalModule } from './modules/merchant-portal/merchant-portal.module.js';
import { StaffModule } from './modules/staff/staff.module.js';
import { PlatformModule } from './modules/platform/platform.module.js';
import { CompaniesModule } from './modules/companies/companies.module.js';
import { PlatformPlansModule } from './modules/platform-plans/platform-plans.module.js';
import { PlatformAuditModule } from './modules/platform-audit/platform-audit.module.js';
import { OnboardingModule } from './modules/onboarding/onboarding.module.js';
import { LocalitiesModule } from './modules/localities/localities.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    PrismaModule,
    MailModule,
    AuthModule,
    MerchantsModule,
    DriversModule,
    DriverStaffIdentityModule,
    DriverIdentityModule,
    DriverInboxModule,
    IncidentsModule,
    VehiclesModule,
    WarehousesModule,
    FleetModule,
    MerchantPortalModule,
    StaffModule,
    PlatformModule,
    CompaniesModule,
    PlatformPlansModule,
    PlatformAuditModule,
    OnboardingModule,
    LocalitiesModule,
  ],
})
export class AppModule {}
