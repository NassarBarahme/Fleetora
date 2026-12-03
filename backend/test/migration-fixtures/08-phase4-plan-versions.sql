-- at: b49126e4fb70d5e21a17c982c275c7625559a99d63317db4d090b5294ecd4407
-- Phase 4 PR-2: merchant pricing configured before plan versions exist. After the baseline
-- every merchant x zone quote must equal the pre-versioning quote to the minor unit, with the
-- same pricingVersion. ILS (2 decimals) and JOD (3 decimals) companies; explicit tariffs with
-- discounts/promotions, zone base-fee fallbacks, zero fees, inactive zones/plans/merchants,
-- a pending merchant, merchants without a plan and a discount that exceeds one zone fee.
INSERT INTO companies (id,name,currency,revision,"platformPlanVersionId","updatedAt")
SELECT c.id, c.name, c.currency, 1, v.id, now()
FROM (VALUES ('pv-company-ils','PR-2 ILS company','ILS'), ('pv-company-jod','PR-2 JOD company','JOD')) AS c(id,name,currency)
CROSS JOIN (SELECT v.id FROM platform_plan_versions v JOIN platform_plans p ON p.id = v."planId" WHERE p."systemKey" = 'LEGACY' AND v.version = 1) v;
-- As the application does for a company created on Legacy (OD-57/OD-62): its first assignment row.
INSERT INTO company_plan_assignments (id,"companyId",sequence,"planVersionId","previousVersionId","startsOn","endsOn",reason,"actorId")
SELECT 'pv-assignment-' || c.id, c.id, 1, c."platformPlanVersionId", NULL, '2026-12-02', NULL, 'Fixture company created on Legacy', NULL
FROM companies c WHERE c.id IN ('pv-company-ils','pv-company-jod');

INSERT INTO delivery_zones (id,"companyId",name,city,"baseFeeMinor",currency,active,revision,"updatedAt") VALUES
('pv-zone-center','pv-company-ils','Center','Ramallah',1500,'ILS',true,3,now()),
('pv-zone-north','pv-company-ils','North','Nablus',2500,'ILS',true,1,now()),
('pv-zone-free','pv-company-ils','Free','Al-Bireh',0,'ILS',true,2,now()),
('pv-zone-closed','pv-company-ils','Closed','Jenin',1800,'ILS',false,4,now()),
('pv-zone-jod','pv-company-jod','Amman road','Jericho',1250,'JOD',true,1,now());

INSERT INTO merchant_plans (id,"companyId",name,currency,active,revision,"updatedAt") VALUES
('pv-plan-standard','pv-company-ils','Standard','ILS',true,5,now()),
('pv-plan-free','pv-company-ils','Free north','ILS',true,2,now()),
('pv-plan-retired','pv-company-ils','Retired','ILS',false,1,now()),
('pv-plan-empty','pv-company-ils','No tariffs','ILS',true,1,now()),
('pv-plan-jod','pv-company-jod','Jordan','JOD',true,1,now());

INSERT INTO plan_zone_tariffs (id,"companyId","planId","zoneId","feeMinor","discountMinor","promotionDiscountMinor","promotionLabel") VALUES
('pv-tariff-center','pv-company-ils','pv-plan-standard','pv-zone-center',2000,300,200,'Ramadan offer'),
('pv-tariff-free-zone','pv-company-ils','pv-plan-standard','pv-zone-free',999,0,0,NULL),
('pv-tariff-closed','pv-company-ils','pv-plan-standard','pv-zone-closed',1700,0,0,NULL),
('pv-tariff-north','pv-company-ils','pv-plan-free','pv-zone-north',2500,2500,0,NULL),
('pv-tariff-label-only','pv-company-ils','pv-plan-retired','pv-zone-center',1200,100,0,'Kept label'),
('pv-tariff-jod','pv-company-jod','pv-plan-jod','pv-zone-jod',3125,125,0,NULL);

INSERT INTO merchants (id,"companyId",name,"contactName",phone,"pickupAddress",city,currency,"deliveryFeeMinor","returnFeeMinor","serviceFeeMinor","feePayer",active,"activationStatus","legacyActivation","planId","pricingDiscountMinor",revision,"updatedAt") VALUES
('pv-merchant-standard','pv-company-ils','Standard shop','Owner','+970591000001','Pickup','Ramallah','ILS',1500,1000,0,'MERCHANT',true,'ACTIVE',true,'pv-plan-standard',100,7,now()),
('pv-merchant-free','pv-company-ils','Free shop','Owner','+970591000002','Pickup','Nablus','ILS',0,0,0,'MERCHANT',true,'ACTIVE',true,'pv-plan-free',0,1,now()),
('pv-merchant-flat','pv-company-ils','Flat shop','Owner','+970591000003','Pickup','Ramallah','ILS',1800,900,250,'CUSTOMER',true,'ACTIVE',true,NULL,0,2,now()),
('pv-merchant-retired','pv-company-ils','Retired plan shop','Owner','+970591000004','Pickup','Ramallah','ILS',0,0,0,'MERCHANT',true,'ACTIVE',true,'pv-plan-retired',0,1,now()),
('pv-merchant-paused','pv-company-ils','Paused shop','Owner','+970591000005','Pickup','Ramallah','ILS',0,0,0,'MERCHANT',false,'ACTIVE',true,'pv-plan-standard',0,3,now()),
('pv-merchant-big-discount','pv-company-ils','Big discount shop','Owner','+970591000006','Pickup','Ramallah','ILS',0,0,0,'MERCHANT',true,'ACTIVE',true,'pv-plan-standard',1500,1,now()),
('pv-merchant-pending','pv-company-ils','Pending shop','Owner','+970591000007','Pickup','Ramallah','ILS',0,0,0,'MERCHANT',true,'PENDING',false,'pv-plan-empty',50,1,now()),
('pv-merchant-jod','pv-company-jod','Jordan shop','Owner','+970591000008','Pickup','Jericho','JOD',0,0,0,'MERCHANT',true,'ACTIVE',true,'pv-plan-jod',250,1,now()),
('pv-merchant-jod-flat','pv-company-jod','Jordan flat shop','Owner','+970591000009','Pickup','Jericho','JOD',2000,0,0,'MERCHANT',true,'ACTIVE',true,NULL,0,1,now());
