import { BadRequestException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { canonicalEmail } from '../../common/utils/email.js';

export function bootstrapEmail(
  args: string[],
  environment: Record<string, string | undefined>,
) {
  if (args.length !== 0 && (args.length !== 2 || args[0] !== '--email'))
    throw new BadRequestException(
      'Usage: platform:bootstrap -- --email owner@example.com',
    );
  const email = canonicalEmail(
    args[1] ?? environment.FLEETORA_PLATFORM_BOOTSTRAP_EMAIL ?? '',
  );
  if (!isEmail(email) || email.length > 254)
    throw new BadRequestException('A valid bootstrap email is required');
  return email;
}
