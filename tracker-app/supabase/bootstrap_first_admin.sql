-- Run ONCE in the Supabase SQL editor to create the very first admin.
--
-- 1. Supabase dashboard > Authentication > Users > "Add user" > "Create new user"
--    (tick "Auto Confirm User") using YOUR email + a password.
-- 2. Replace the email below with that same email and run this script.
-- 3. Log in to the app with that email/password. From then on, invite the other
--    admins (max 5) and external users from the app's Admin > Users page.

update public.profiles
   set role = 'admin', active = true, full_name = coalesce(nullif(full_name, ''), 'Admin')
 where lower(email) = lower('YOUR-EMAIL@example.com');

-- should return 1 row with role = admin, active = true
select id, email, role, active from public.profiles where role = 'admin';
