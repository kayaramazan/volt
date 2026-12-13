-- Google sign-in: an account may have no password, and may carry a Google id.
-- No data change. Old backends keep working: every existing row has a password.
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;
ALTER TABLE "users" ADD COLUMN "google_sub" TEXT;
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");
