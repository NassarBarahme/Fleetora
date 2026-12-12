import { SetMetadata } from '@nestjs/common';
export const DRIVER_ENDPOINT = 'fleetora.driver-endpoint';
export const DriverEndpoint = () => SetMetadata(DRIVER_ENDPOINT, true);
/** OD-242: a driver who must change a temporary password may still call this endpoint. */
export const PASSWORD_CHANGE_ALLOWED = 'fleetora.password-change-allowed';
export const PasswordChangeAllowed = () => SetMetadata(PASSWORD_CHANGE_ALLOWED, true);
