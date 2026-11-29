#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/42423f78f368b58d8787c2f0f58a0a581f171ba0534946cc66b4f1321f8637f3/contract';
import endContract from '../../snapshots/42423f78f368b58d8787c2f0f58a0a581f171ba0534946cc66b4f1321f8637f3/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/8b332775331752e4c599be006e8254f8a9bc2fe8345c85e795a0efaa5e5cb58e/contract';
import startContract from '../../snapshots/8b332775331752e4c599be006e8254f8a9bc2fe8345c85e795a0efaa5e5cb58e/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

// OD-55: the platform has a single role. Owner-approved destructive contract change
// (development data only). Removed-role invitations, staff rows and their grants are
// deleted. The users row is deleted only for a pure platform account that nothing
// outside platform_staff/platform_admin_grants references (any foreign key to users:
// memberships, merchant/driver/staff links, notifications, history, ...), so no
// ON DELETE CASCADE can reach data outside the platform tables. A referenced pure
// platform account is kept, deactivated and signed out. A company account is kept
// untouched, so its company sign-in and sessions continue. platform_access_events is
// left unchanged.
const REMOVE_STAFF = `DO $$
DECLARE
  staff record;
  link record;
  referenced boolean;
BEGIN
  FOR staff IN
    SELECT s."userId", u."role" AS "userRole", u."companyId"
    FROM "public"."platform_staff" s JOIN "public"."users" u ON u."id" = s."userId"
    WHERE s."role" <> 'SUPER_ADMIN'
  LOOP
    DELETE FROM "public"."platform_staff" WHERE "userId" = staff."userId";
    DELETE FROM "public"."platform_admin_grants" WHERE "userId" = staff."userId";
    referenced := staff."userRole" <> 'PLATFORM_ADMIN' OR staff."companyId" IS NOT NULL;
    FOR link IN
      SELECT c."conrelid"::regclass AS "source", a."attname" AS "column"
      FROM "pg_constraint" c
      CROSS JOIN LATERAL unnest(c."conkey", c."confkey") AS k("sourceKey", "targetKey")
      JOIN "pg_attribute" a ON a."attrelid" = c."conrelid" AND a."attnum" = k."sourceKey"
      JOIN "pg_attribute" t ON t."attrelid" = c."confrelid" AND t."attnum" = k."targetKey"
      WHERE c."contype" = 'f' AND c."confrelid" = '"public"."users"'::regclass AND t."attname" = 'id'
    LOOP
      EXIT WHEN referenced;
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', link."source", link."column")
        INTO referenced USING staff."userId";
    END LOOP;
    IF NOT referenced THEN
      DELETE FROM "public"."users" WHERE "id" = staff."userId";
    ELSIF staff."userRole" = 'PLATFORM_ADMIN' AND staff."companyId" IS NULL THEN
      UPDATE "public"."users"
        SET "refreshToken" = NULL, "isActive" = false, "authVersion" = "authVersion" + 1
        WHERE "id" = staff."userId";
      RAISE NOTICE 'platform user % is still referenced; kept, deactivated and signed out', staff."userId";
    ELSE
      RAISE NOTICE 'user % keeps its company account; only platform access was removed', staff."userId";
    END IF;
  END LOOP;
END $$`;

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'platform_invitations',
        constraint: 'platform_invitations_role_check_f6b10d42',
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'platform_staff',
        constraint: 'platform_staff_role_check_f6b10d42',
      }),
      rawSql({
        id: 'data.platform.remove_non_super_admin_roles',
        label: 'Delete removed platform-role invitations and staff (OD-55)',
        operationClass: 'destructive',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'platform_staff' },
        },
        precheck: [],
        execute: [
          {
            description: 'delete invitations for removed platform roles',
            sql: `DELETE FROM "public"."platform_invitations" WHERE "role" <> 'SUPER_ADMIN'`,
            params: [],
          },
          {
            description:
              'delete removed-role staff and grants; delete only unreferenced pure platform accounts',
            sql: REMOVE_STAFF,
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'ensure only SUPER_ADMIN platform invitations and staff remain',
            sql: `SELECT NOT EXISTS (SELECT 1 FROM "public"."platform_invitations" WHERE "role" <> 'SUPER_ADMIN') AND NOT EXISTS (SELECT 1 FROM "public"."platform_staff" WHERE "role" <> 'SUPER_ADMIN') AS "result"`,
            params: [],
          },
        ],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'platform_invitations',
        constraint: 'platform_invitations_role_check_6b98940d',
        expression: '"role" IN (\'SUPER_ADMIN\')',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'platform_staff',
        constraint: 'platform_staff_role_check_6b98940d',
        expression: '"role" IN (\'SUPER_ADMIN\')',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
