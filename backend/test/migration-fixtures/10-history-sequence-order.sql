-- at: d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655
-- OD-210: history rows that exist before the insertion-order sequence. Rows are inserted in an order
-- that differs from their time (C, A, B), and two rows share one timestamp (D1 then D2). After the
-- migration the numbers must follow time first and the physical insertion order for equal times.
INSERT INTO companies (id,name,revision,"platformPlanVersionId","updatedAt")
SELECT 'hs-company', 'History sequence fixture', 1, v.id, now()
FROM (SELECT v.id FROM platform_plan_versions v JOIN platform_plans p ON p.id = v."planId" WHERE p."systemKey" = 'LEGACY' AND v.version = 1) v;
-- As the application does for a company created on Legacy (OD-57/OD-62): its first assignment row.
INSERT INTO company_plan_assignments (id,"companyId",sequence,"planVersionId","previousVersionId","startsOn","endsOn",reason,"actorId")
SELECT 'hs-assignment', c.id, 1, c."platformPlanVersionId", NULL, '2026-12-02', NULL, 'Fixture company created on Legacy', NULL
FROM companies c WHERE c.id = 'hs-company';
INSERT INTO company_access_events (id,"companyId","actorId",action,details,"createdAt") VALUES
('hs-c','hs-company','hs-actor','COMPANY_SUSPENDED','{}','2026-03-03T10:00:00Z'),
('hs-a','hs-company','hs-actor','COMPANY_APPROVED','{}','2026-03-01T10:00:00Z'),
('hs-b','hs-company','hs-actor','COMPANY_REJECTED','{}','2026-03-02T10:00:00Z'),
('hs-d1','hs-company','hs-actor','COMPANY_SUSPENDED','{}','2026-03-04T10:00:00.123456Z'),
('hs-d2','hs-company','hs-actor','COMPANY_REACTIVATED','{}','2026-03-04T10:00:00.123456Z');
INSERT INTO platform_access_events (id,"actorId","subjectId",action,details,"createdAt") VALUES
('hp-late',NULL,'hs-subject','PLATFORM_BOOTSTRAP_ISSUED','{}','2026-03-02T10:00:00Z'),
('hp-early',NULL,'hs-subject','PLATFORM_INVITATION_CREATED','{}','2026-03-01T10:00:00Z');
