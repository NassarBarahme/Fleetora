#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2bf4c56ec354c43c6e5413cdb7101367d3cbac431ea65959e1afe0f3d1c8897b/contract';
import endContract from '../../snapshots/2bf4c56ec354c43c6e5413cdb7101367d3cbac431ea65959e1afe0f3d1c8897b/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a8d13a0bdce25cadf66a9e098ca577e2d4baecb242ba4802c5517caf3dd2464f/contract';
import startContract from '../../snapshots/a8d13a0bdce25cadf66a9e098ca577e2d4baecb242ba4802c5517caf3dd2464f/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'driver_notifications',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('incidentId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('incidentReference', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('incidentStatus', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('parcelId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('readAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('trackingNumber', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('workerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'driver_notification_type_5083b16a',
            "\"type\" IN ('PARCEL_ASSIGNED','PARCEL_REASSIGNED_AWAY','PARCEL_CANCELLED','INCIDENT_STATUS_CHANGED')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'incident_events',
        columns: [
          col('actorId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('fromStatus', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('kind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reportId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('toStatus', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'incident_event_kind_b058d7cb',
            "\"kind\" IN ('CREATED','STATUS_CHANGED','PHOTOS_PURGED')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'incident_notes',
        columns: [
          col('actorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('body', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reportId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('incident_note_body_414c854e', 'length("body") BETWEEN 1 AND 1000'),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'incident_photos',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('fileId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('position', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('reportId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('incident_photo_position_889ec459', '"position" BETWEEN 1 AND 5'),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'incident_reports',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('description', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('handlerId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idempotencyKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('injuries', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('latitude', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('longitude', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('occurredAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('payloadHash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('photosPurgedAt', 'timestamptz', {
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('reference', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('reporterId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('revision', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('shipmentId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('NEW'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('workerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'incident_report_values_101bd55b',
            '"type" IN (\'ACCIDENT\',\'TRAFFIC_VIOLATION\',\'VEHICLE_BREAKDOWN\',\'PARCEL_DAMAGE_OR_LOSS\',\'SAFETY_INCIDENT\',\'OTHER\') AND "status" IN (\'NEW\',\'UNDER_REVIEW\',\'RESOLVED\') AND length("description") BETWEEN 10 AND 1000 AND ("injuries" IS NULL OR "type" = \'ACCIDENT\') AND "reference" > 0 AND "revision" > 0 AND (("latitude" IS NULL AND "longitude" IS NULL) OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180))',
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'incident_photos',
        constraint: 'incident_photos_reportId_position_key',
        columns: ['reportId', 'position'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'incident_photos',
        constraint: 'incident_photos_fileId_key',
        columns: ['fileId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'incident_reports',
        constraint: 'incident_reports_companyId_reference_key',
        columns: ['companyId', 'reference'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'incident_reports',
        constraint: 'incident_reports_companyId_reporterId_idempotencyKey_key',
        columns: ['companyId', 'reporterId', 'idempotencyKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'incident_reports',
        constraint: 'incident_reports_id_companyId_key',
        columns: ['id', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'driver_notifications',
        index: 'driver_notifications_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'driver_notifications',
        index: 'driver_notifications_companyId_workerId_createdAt_idx_4b9d7965',
        columns: ['companyId', 'workerId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'driver_notifications',
        index: 'driver_notifications_companyId_workerId_readAt_idx_cfd0a52c',
        columns: ['companyId', 'workerId', 'readAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'driver_notifications',
        index: 'driver_notifications_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_events',
        index: 'incident_events_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_events',
        index: 'incident_events_companyId_reportId_createdAt_idx_d622aad5',
        columns: ['companyId', 'reportId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_events',
        index: 'incident_events_reportId_companyId_idx_6fb5e4d4',
        columns: ['reportId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_notes',
        index: 'incident_notes_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_notes',
        index: 'incident_notes_companyId_reportId_createdAt_idx_d622aad5',
        columns: ['companyId', 'reportId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_notes',
        index: 'incident_notes_reportId_companyId_idx_6fb5e4d4',
        columns: ['reportId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_photos',
        index: 'incident_photos_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_photos',
        index: 'incident_photos_companyId_reportId_idx_16275510',
        columns: ['companyId', 'reportId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_photos',
        index: 'incident_photos_reportId_companyId_idx_6fb5e4d4',
        columns: ['reportId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_reports',
        index: 'incident_reports_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_reports',
        index: 'incident_reports_companyId_status_createdAt_idx_2c40de03',
        columns: ['companyId', 'status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_reports',
        index: 'incident_reports_companyId_workerId_createdAt_idx_4b9d7965',
        columns: ['companyId', 'workerId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'incident_reports',
        index: 'incident_reports_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'driver_notifications',
        foreignKey: {
          name: 'driver_notifications_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'incident_events',
        foreignKey: {
          name: 'incident_events_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'incident_events',
        foreignKey: {
          name: 'incident_events_reportId_companyId_fkey',
          columns: ['reportId', 'companyId'],
          references: { schema: 'public', table: 'incident_reports', columns: ['id', 'companyId'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'incident_notes',
        foreignKey: {
          name: 'incident_notes_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'incident_notes',
        foreignKey: {
          name: 'incident_notes_reportId_companyId_fkey',
          columns: ['reportId', 'companyId'],
          references: { schema: 'public', table: 'incident_reports', columns: ['id', 'companyId'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'incident_photos',
        foreignKey: {
          name: 'incident_photos_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'incident_photos',
        foreignKey: {
          name: 'incident_photos_reportId_companyId_fkey',
          columns: ['reportId', 'companyId'],
          references: { schema: 'public', table: 'incident_reports', columns: ['id', 'companyId'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'incident_reports',
        foreignKey: {
          name: 'incident_reports_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
