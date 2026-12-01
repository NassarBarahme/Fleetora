-- at: f6ab030ef645f5c71ff379a165f4aa7a95e3a7f6856ba5f5f7bdeed3679ce2c1
-- OD-17/OD-57: companies in every approval and suspension state exist before the plan
-- catalogue. Each keeps its deprecated enum value (OD-56), status and revision unchanged
-- and is linked to Legacy v1.
INSERT INTO companies (id,name,plan,"approvalStatus","rejectionReason",suspended,revision,"updatedAt") VALUES
('od57-active','OD-57 active company','PRO','ACTIVE',NULL,false,3,now()),
('od57-suspended','OD-57 suspended company','BASIC','ACTIVE',NULL,true,2,now()),
('od57-pending','OD-57 pending company','TRIAL','PENDING',NULL,false,1,now()),
('od57-rejected','OD-57 rejected company','ENTERPRISE','REJECTED','Missing documents',false,4,now()),
('od57-pending-suspended','OD-57 pending suspended company','TRIAL','PENDING',NULL,true,1,now());
