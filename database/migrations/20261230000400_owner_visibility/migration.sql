-- Super admin can see who registered and control account access.
-- Customer mail, invoices and other content stay unreachable.

GRANT SELECT ("id", "email", "status", "created_at", "last_login_at", "deleted_at") ON "users" TO scaleos_console_ro;
GRANT UPDATE ("status", "updated_at") ON "users" TO scaleos_console_ro;
GRANT SELECT ("user_id", "first_name", "last_name") ON "user_profiles" TO scaleos_console_ro;
GRANT SELECT ("user_id", "organization_id", "status", "member_type", "created_at", "joined_at", "deleted_at") ON "organization_memberships" TO scaleos_console_ro;
