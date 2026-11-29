import { describe, expect, it } from 'vitest';
import {
  assertLocalDockerDatabase,
  assertConnectedDevDatabase,
  parseDevSeedArgs,
} from './dev-seed-guard.js';

const secret = 'DemoPassw0rdX';
const local = (url: string, extra: Record<string, string> = {}) => ({
  DATABASE_URL: url,
  ...extra,
});

describe('dev seed safety guard', () => {
  it('accepts the Docker db service and the published loopback port', () => {
    expect(() =>
      assertLocalDockerDatabase(local('postgresql://fleetora:x@db:5432/fleetora')),
    ).not.toThrow();
    expect(() =>
      assertLocalDockerDatabase(
        local('postgresql://fleetora:x@127.0.0.1:5433/fleetora'),
      ),
    ).not.toThrow();
    expect(() =>
      assertLocalDockerDatabase(
        local('postgres://fleetora:x@localhost:6000/fleetora', {
          DB_PORT: '6000',
        }),
      ),
    ).not.toThrow();
  });

  it.each([
    ['production', local('postgresql://fleetora:x@db:5432/fleetora', { NODE_ENV: 'production' })],
    ['missing url', {}],
    ['remote host', local('postgresql://u:x@ep-demo-123.eu-central-1.aws.neon.tech/fleetora')],
    ['other database', local('postgresql://fleetora:x@db:5432/fleetora_prod')],
    ['query override', local('postgresql://fleetora:x@db:5432/fleetora?host=remote.example.com')],
    ['wrong loopback port', local('postgresql://fleetora:x@127.0.0.1:5432/fleetora')],
    ['db service on another port', local('postgresql://fleetora:x@db:6543/fleetora')],
    ['non postgres protocol', local('mysql://fleetora:x@db:5432/fleetora')],
  ])('refuses %s without echoing the connection string', (_name, env) => {
    let message = '';
    try {
      assertLocalDockerDatabase(env);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/^Refusing to seed/);
    expect(message).not.toContain('fleetora:x');
    expect(message).not.toContain('neon.tech');
  });

  it('verifies the connected database name, not just the URL', () => {
    expect(() => assertConnectedDevDatabase('fleetora')).not.toThrow();
    expect(() => assertConnectedDevDatabase('fleetora_prod')).toThrow(
      /^Refusing to seed/,
    );
  });
});

describe('dev seed arguments', () => {
  it('reads --as and --password from the command line', () => {
    expect(
      parseDevSeedArgs(['--as', 'Owner@Example.com', '--password', secret], {}),
    ).toEqual({ platformEmail: 'owner@example.com', password: secret });
  });

  it('falls back to DEV_SEED_PASSWORD and lets the CLI argument win', () => {
    expect(
      parseDevSeedArgs(['--as', 'owner@example.com'], {
        DEV_SEED_PASSWORD: secret,
      }).password,
    ).toBe(secret);
    expect(
      parseDevSeedArgs(['--as', 'owner@example.com', '--password', secret], {
        DEV_SEED_PASSWORD: 'OtherPassw0rd',
      }).password,
    ).toBe(secret);
  });

  it.each([
    [['--password', secret], {}],
    [['--as', 'not-an-email', '--password', secret], {}],
    [['--as', 'owner@example.com'], {}],
    [['--as', 'owner@example.com', '--password', 'alllowercase1'], {}],
    [['--as', 'owner@example.com', '--password', 'Sh0rt'], {}],
    [['--as', 'owner@example.com', '--password', secret, '--extra'], {}],
    [['--as', 'owner@example.com', '--password'], {}],
  ])('rejects invalid input %j without echoing the password', (args, env) => {
    let message = '';
    try {
      parseDevSeedArgs(args, env);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/^(Usage: dev:seed|The demo password)/);
    for (const value of args.filter((arg) => !arg.startsWith('--')))
      if (value !== 'owner@example.com') expect(message).not.toContain(value);
  });
});
