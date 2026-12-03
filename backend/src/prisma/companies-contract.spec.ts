import { describe, expect, it } from 'vitest';
// Pinned to the contract before Phase 4 PR-3; later migrations are checked by their own specs.
import contract from '../../migrations/snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract.json' with { type: 'json' };
import previous from '../../migrations/snapshots/229f7301133a8fb5405ab776de74cea418da9d41a4044c6c44b57ef3c54910f4/contract.json' with { type: 'json' };
describe('BR-045/047/068 additive company lifecycle storage', () => {
  const tables = contract.storage.namespaces.public.entries.table;
  it('preserves every preexisting table, column, key, index and constraint', () => {
    for (const [name, old] of Object.entries(
      previous.storage.namespaces.public.entries.table,
    )) {
      if (name === 'shipments') {
        // OD-36 adds only nullable destination address parts; everything else stays.
        const { destinationLocality, destinationArea, destinationLandmark, ...columns } = tables.shipments.columns;
        for (const column of [destinationLocality, destinationArea, destinationLandmark])
          expect(column).toMatchObject({ nativeType: 'text', nullable: true });
        expect({ ...tables.shipments, columns }).toEqual(old);
        continue;
      }
      if (name === 'merchants') {
        // OD-45 adds only nullable pickup address parts; city/pickupAddress and the rest stay.
        const { pickupLocality, pickupArea, pickupLandmark, ...columns } = tables.merchants.columns;
        for (const column of [pickupLocality, pickupArea, pickupLandmark])
          expect(column).toMatchObject({ nativeType: 'text', nullable: true });
        expect(columns.city).toMatchObject({ nativeType: 'text', nullable: false });
        expect(columns.pickupAddress).toMatchObject({ nativeType: 'text', nullable: false });
        expect({ ...tables.merchants, columns }).toEqual(old);
        continue;
      }
      if (name === 'company_headquarters') {
        // OD-25 adds only nullable address labels; every existing column/constraint stays.
        const { locality, street, landmark, ...columns } = tables.company_headquarters.columns;
        for (const column of [locality, street, landmark])
          expect(column).toMatchObject({ nativeType: 'text', nullable: true });
        expect({ ...tables.company_headquarters, columns }).toEqual(old);
        continue;
      }
      if (name === 'platform_invitations' || name === 'platform_staff') {
        // OD-55 (owner-approved destructive change): only the role check narrows to SUPER_ADMIN.
        const legacy = previous.storage.namespaces.public.entries.table;
        const { checks, ...rest } =
          name === 'platform_staff'
            ? tables.platform_staff
            : tables.platform_invitations;
        const { checks: oldChecks, ...oldRest } =
          name === 'platform_staff'
            ? legacy.platform_staff
            : legacy.platform_invitations;
        expect(rest).toEqual(oldRest);
        const kept = oldChecks.filter(
          (check) => check.prefix !== `${name}_role_check`,
        );
        expect(checks).toHaveLength(kept.length + 1);
        expect(checks).toEqual(
          expect.arrayContaining([
            ...kept,
            {
              expression: `"role" IN ('SUPER_ADMIN')`,
              name: `${name}_role_check_6b98940d`,
              prefix: `${name}_role_check`,
            },
          ]),
        );
        continue;
      }
      if (name !== 'companies') {
        expect(tables).toHaveProperty(name, old);
        continue;
      }
      for (const [column, value] of Object.entries(old.columns))
        expect(tables.companies.columns).toHaveProperty(column, value);
      expect(tables.companies.primaryKey).toEqual(old.primaryKey);
      const legacy = previous.storage.namespaces.public.entries.table.companies;
      expect(tables.companies.foreignKeys).toEqual(
        expect.arrayContaining(legacy.foreignKeys),
      );
      expect(tables.companies.indexes).toEqual(
        expect.arrayContaining(legacy.indexes),
      );
      expect(tables.companies.uniques).toEqual(
        expect.arrayContaining(legacy.uniques),
      );
      expect(tables.companies.checks).toEqual(
        expect.arrayContaining(legacy.checks),
      );
    }
  });
  it('allows legacy rows without rewrites and enforces tenant linkage and single-use token constraints', () => {
    const oldColumns =
      previous.storage.namespaces.public.entries.table.companies.columns;
    for (const [name, column] of Object.entries(tables.companies.columns))
      if (!(name in oldColumns))
        expect(column.nullable || 'default' in column, name).toBe(true);
    expect(tables.companies.columns.approvalStatus.default).toEqual({
      kind: 'literal',
      value: 'ACTIVE',
    });
    expect(tables.company_admin_invitations.uniques).toContainEqual({
      columns: ['tokenHash'],
    });
    expect(tables.company_admin_invitations.foreignKeys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: expect.objectContaining({ columns: ['userId', 'companyId'] }),
          target: expect.objectContaining({
            tableName: 'users',
            columns: ['id', 'companyId'],
          }),
        }),
      ]),
    );
    expect(
      tables.company_admin_invitations.checks.some(
        (c) =>
          c.expression.includes('acceptedAt') &&
          c.expression.includes('revokedAt'),
      ),
    ).toBe(true);
  });
});
