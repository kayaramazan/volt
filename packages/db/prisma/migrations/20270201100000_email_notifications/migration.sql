-- Per-user switch for mention and reply mails. On for everyone by default.
ALTER TABLE "users" ADD COLUMN "email_notifications" BOOLEAN NOT NULL DEFAULT true;
