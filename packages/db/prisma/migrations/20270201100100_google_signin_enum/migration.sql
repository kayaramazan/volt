-- New enum value in its own migration, so no later statement uses it in the
-- transaction that added it. Old backends never write it.
ALTER TYPE "AuthTokenPurpose" ADD VALUE IF NOT EXISTS 'DESKTOP_SIGNIN';
