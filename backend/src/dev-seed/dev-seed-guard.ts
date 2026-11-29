import { plainToInstance } from 'class-transformer';
import { isEmail, validateSync } from 'class-validator';
import { canonicalEmail } from '../common/utils/email.js';
import { AcceptStaffInvitationDto } from '../modules/staff/staff.dto.js';
import { AcceptMerchantInvitationDto } from '../modules/merchant-access/merchant-access.dto.js';

/** The only database the dev seed may write: the local Docker stack's `fleetora`. */
export const DEV_DATABASE_NAME = 'fleetora';
const DOCKER_SERVICE_HOST = 'db';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const USAGE =
  'Usage: dev:seed -- --as <super-admin-email> [--password <password>] (or set DEV_SEED_PASSWORD)';

function refuse(reason: string): never {
  // Never include the connection string, host or credentials in the message.
  throw new Error(`Refusing to seed: ${reason}`);
}

/**
 * Accepts only the local Docker database: the `db` service from inside the
 * stack, or its published loopback port from the host. Production is refused.
 */
export function assertLocalDockerDatabase(env: Record<string, string | undefined>) {
  if (env.NODE_ENV === 'production') refuse('NODE_ENV is production');
  const raw = env.DATABASE_URL;
  if (!raw) refuse('DATABASE_URL is not set');
  let url: URL;
  try {
    if (/[\s?#]/.test(raw)) throw new Error();
    url = new URL(raw);
  } catch {
    refuse('DATABASE_URL is not a plain local PostgreSQL URL');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol))
    refuse('DATABASE_URL is not PostgreSQL');
  if (url.pathname !== `/${DEV_DATABASE_NAME}`)
    refuse('the database is not the local Docker database');
  const port = url.port || '5432';
  const publishedPort = env.DB_PORT || '5433';
  const docker = url.hostname === DOCKER_SERVICE_HOST && port === '5432';
  const loopback = LOOPBACK_HOSTS.has(url.hostname) && port === publishedPort;
  if (!docker && !loopback)
    refuse('the database host is not the local Docker db');
}

/** Second check, against the live connection rather than the configured URL. */
export function assertConnectedDevDatabase(databaseName: string | undefined) {
  if (databaseName !== DEV_DATABASE_NAME)
    refuse('the connected database is not the local Docker database');
}

export type DevSeedOptions = { platformEmail: string; password: string };

function passwordAccepted(password: string) {
  // The same constraints the invitation-acceptance endpoints enforce.
  const token = '0'.repeat(64);
  const staff = plainToInstance(AcceptStaffInvitationDto, {
    token,
    name: 'Demo user',
    password,
  });
  const merchant = plainToInstance(AcceptMerchantInvitationDto, {
    token,
    name: 'Demo user',
    password,
  });
  return (
    validateSync(staff).length === 0 && validateSync(merchant).length === 0
  );
}

export function parseDevSeedArgs(
  args: readonly string[],
  env: Record<string, string | undefined>,
): DevSeedOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (
      (flag !== '--as' && flag !== '--password') ||
      value === undefined ||
      value.startsWith('--') ||
      values.has(flag)
    )
      throw new Error(USAGE);
    values.set(flag, value);
  }
  const platformEmail = canonicalEmail(values.get('--as') ?? '');
  if (!isEmail(platformEmail) || platformEmail.length > 254)
    throw new Error(USAGE);
  const password = values.get('--password') ?? env.DEV_SEED_PASSWORD ?? '';
  if (!password) throw new Error(USAGE);
  if (!passwordAccepted(password))
    throw new Error(
      'The demo password must be 6+ characters with an uppercase letter (A-Z).',
    );
  return { platformEmail, password };
}
