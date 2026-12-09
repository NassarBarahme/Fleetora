-- at: 6b1ed899762fe76f11fed05a480a6c72176215c56510dc76c000106ae85000d1
-- OD-201: warehouses that exist before the name key. Company A holds deliberate case-insensitive
-- duplicates (differing case and inner spacing; one live/archived pair); company B reuses a name.
-- After the migration the first warehouse of each name (live before archived, then oldest) holds
-- the key, the later duplicates keep a NULL key and nothing is deleted or renamed.
INSERT INTO companies (id,name,revision,"updatedAt") VALUES
('wh-co-a','Warehouse fixture A',1,now()),
('wh-co-b','Warehouse fixture B',1,now());
INSERT INTO warehouses (id,"companyId",name,address,"archivedAt","createdAt","updatedAt") VALUES
('wh-a-main-1','wh-co-a','Main  Hub','1 First St',NULL,'2026-01-01T10:00:00Z',now()),
('wh-a-main-2','wh-co-a','main hub','2 Second St',NULL,'2026-02-01T10:00:00Z',now()),
('wh-a-depot-archived','wh-co-a','Old Depot','3 Third St','2026-03-01T10:00:00Z','2026-01-05T10:00:00Z',now()),
('wh-a-depot-live','wh-co-a','OLD DEPOT','4 Fourth St',NULL,'2026-04-01T10:00:00Z',now()),
('wh-a-north','wh-co-a','North','5 Fifth St',NULL,'2026-01-10T10:00:00Z',now()),
('wh-b-main','wh-co-b','Main Hub','6 Sixth St',NULL,'2026-01-02T10:00:00Z',now());
