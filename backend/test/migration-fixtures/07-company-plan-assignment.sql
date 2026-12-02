-- at: 0c2c0f4f629b1db29170478244b31f6f041f8b19f539d27796533a804e2e35e7
-- OD-57/OD-62: companies linked before the assignment history exists. Each must receive exactly
-- one baseline assignment (sequence 1) equal to its current link, starting on the Asia/Hebron
-- calendar day of its creation, with no end date and no actor; links and revisions stay unchanged.
INSERT INTO platform_plans (id,status,"systemKey",revision,"currentVersion","createdAt","updatedAt") VALUES
('od62-custom-plan','ACTIVE',NULL,2,2,now(),now());
INSERT INTO platform_plan_versions (id,"planId",version,"nameAr","nameEn","maxDrivers","maxStaffUsers","maxMerchants","maxParcelsPerMonth","createdAt") VALUES
('od62-custom-v1','od62-custom-plan',1,'باقة مخصصة','Custom',3,2,10,500,now()),
('od62-custom-v2','od62-custom-plan',2,'باقة مخصصة','Custom',5,3,20,1000,now());
INSERT INTO companies (id,name,"approvalStatus",suspended,revision,"createdAt","updatedAt","platformPlanVersionId") VALUES
-- 22:30 UTC on 15 Jan is already 16 Jan in Hebron (UTC+2).
('od62-legacy-active','OD-62 Legacy active company','ACTIVE',false,3,'2026-01-15T22:30:00Z',now(),
  (SELECT v.id FROM platform_plan_versions v JOIN platform_plans p ON p.id = v."planId" WHERE p."systemKey" = 'LEGACY' AND v.version = 1)),
('od62-legacy-suspended','OD-62 Legacy suspended company','ACTIVE',true,2,'2026-07-01T09:00:00Z',now(),
  (SELECT v.id FROM platform_plan_versions v JOIN platform_plans p ON p.id = v."planId" WHERE p."systemKey" = 'LEGACY' AND v.version = 1)),
('od62-custom-old-version','OD-62 company on an older custom version','PENDING',false,1,'2026-03-10T12:00:00Z',now(),'od62-custom-v1');
