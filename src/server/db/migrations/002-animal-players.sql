ALTER TABLE profiles DROP COLUMN name;
ALTER TABLE profiles DROP COLUMN age;
DELETE FROM settings WHERE key IN ('parent-pin', 'onboarding-done', 'lan-enabled');
