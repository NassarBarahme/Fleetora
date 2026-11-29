-- at: 8b332775331752e4c599be006e8254f8a9bc2fe8345c85e795a0efaa5e5cb58e
-- OD-55: platform staff of every removed role, their sessions and pending invitations exist
-- before the single-role migration. The Billing account is referenced by grant history, the
-- Notified account only by a cascading notification, and Company support is also a company
-- administrator whose company sign-in must survive (password: CompanyPass1).
INSERT INTO companies (id,name,"updatedAt") VALUES ('od55-company','OD-55 company',now());
INSERT INTO users (id,email,"fullName",password,role,"companyId","refreshToken","isActive","isEmailVerified","authVersion","updatedAt") VALUES
('od55-super','od55-super@example.invalid','Kept Super Admin','unusable fixture password','PLATFORM_ADMIN',NULL,'super refresh fixture',true,true,3,now()),
('od55-retired','od55-retired@example.invalid','Retired Super Admin','unusable fixture password','PLATFORM_ADMIN',NULL,NULL,false,true,2,now()),
('od55-manager','od55-manager@example.invalid','Removed manager','unusable fixture password','PLATFORM_ADMIN',NULL,'manager refresh fixture',true,true,3,now()),
('od55-billing','od55-billing@example.invalid','Removed billing','unusable fixture password','PLATFORM_ADMIN',NULL,'billing refresh fixture',true,true,3,now()),
('od55-support','od55-support@example.invalid','Removed support','unusable fixture password','PLATFORM_ADMIN',NULL,'support refresh fixture',true,true,3,now()),
('od55-notified','od55-notified@example.invalid','Removed notified','unusable fixture password','PLATFORM_ADMIN',NULL,'notified refresh fixture',true,true,3,now()),
('od55-company-support','od55-company-support@example.invalid','Company support','$2b$04$ICcQLNwrr3LEbcTTtZMbvePviaa6H4n/Y/uh3.d5KvF3.0SF.aL6.','COMPANY_ADMIN','od55-company','company refresh fixture',true,true,1,now());
INSERT INTO notifications (id,type,message,"userId") VALUES
('od55-notification','NEW_TASK','Retained notification','od55-notified');
INSERT INTO platform_staff (id,"userId",role,"updatedAt") VALUES
('od55-staff-super','od55-super','SUPER_ADMIN',now()),
('od55-staff-retired','od55-retired','SUPER_ADMIN',now()),
('od55-staff-manager','od55-manager','COMPANY_MANAGER',now()),
('od55-staff-billing','od55-billing','BILLING',now()),
('od55-staff-support','od55-support','SUPPORT',now()),
('od55-staff-notified','od55-notified','COMPANY_MANAGER',now()),
('od55-staff-company','od55-company-support','SUPPORT',now());
INSERT INTO platform_admin_grants (id,"userId",status,"grantedById","revokedAt","revokedById","updatedAt") VALUES
('od55-grant-super','od55-super','ACTIVE',NULL,NULL,NULL,now()),
('od55-grant-retired','od55-retired','REVOKED','od55-super',now(),'od55-billing',now()),
('od55-grant-manager','od55-manager','ACTIVE','od55-super',NULL,NULL,now()),
('od55-grant-billing','od55-billing','ACTIVE','od55-super',NULL,NULL,now()),
('od55-grant-support','od55-support','ACTIVE','od55-super',NULL,NULL,now()),
('od55-grant-notified','od55-notified','ACTIVE','od55-super',NULL,NULL,now()),
('od55-grant-company','od55-company-support','ACTIVE','od55-super',NULL,NULL,now());
INSERT INTO platform_invitations (id,email,role,"tokenHash","expiresAt","acceptedAt","issuedById") VALUES
('od55-invite-super','od55-new-super@example.invalid','SUPER_ADMIN','od55-hash-super',now() + interval '1 day',NULL,'od55-super'),
('od55-invite-manager','od55-new-manager@example.invalid','COMPANY_MANAGER','od55-hash-manager',now() + interval '1 day',NULL,'od55-super'),
('od55-invite-billing','od55-new-billing@example.invalid','BILLING','od55-hash-billing',now() + interval '1 day',NULL,'od55-super'),
('od55-invite-support','od55-new-support@example.invalid','SUPPORT','od55-hash-support',now() + interval '1 day',NULL,'od55-super'),
('od55-invite-accepted','od55-support@example.invalid','SUPPORT','od55-hash-accepted',now() + interval '1 day',now(),'od55-super');
INSERT INTO platform_access_events (id,"actorId","subjectId",action,details) VALUES
('od55-event-issued','od55-super','od55-invite-support','PLATFORM_INVITATION_ISSUED','{"role":"SUPPORT"}'),
('od55-event-accepted','od55-support','od55-support','PLATFORM_INVITATION_ACCEPTED','{"role":"SUPPORT"}'),
('od55-event-changed','od55-super','od55-manager','PLATFORM_STAFF_CHANGED','{"previousRole":"SUPPORT","role":"COMPANY_MANAGER","active":true}');
