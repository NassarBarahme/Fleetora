import { ConflictException } from '@nestjs/common';
import { licenseExpired } from '../drivers/driver-license.js';

/**
 * OD-241 (D4): a driver whose license date has passed (Asia/Hebron calendar)
 * gets no NEW parcels or pickups and is not handed parcels in the field.
 * Missing license data never blocks; existing assignments are not changed.
 */
export function assertLicenseNotExpired(driver: { licenseExpiresOn?: string | null }) {
  if (licenseExpired(driver.licenseExpiresOn))
    throw new ConflictException({ message: 'The driver license has expired', code: 'DRIVER_LICENSE_EXPIRED' });
}
