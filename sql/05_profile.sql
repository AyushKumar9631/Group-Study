-- Step 5 of 7. Run after 04_subtopics.sql.
-- Profile details are private. Existing and new accounts need no backfill.
-- The initial comes from Auth full_name, even before a profile is saved.
begin;
create table if not exists public.nook_profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 dob date check (dob between date '1900-01-01' and current_date),
 course text check (course in ('BAMS','MBBS')),
 study_year text check (study_year in ('1','2','3','4','5','Internship','Graduated')),
 college text check (char_length(college) <= 120),
 photo text check (octet_length(photo) <= 160000 and photo like 'data:image/jpeg;base64,/9j/%')
);
alter table public.nook_profiles enable row level security;
revoke all on public.nook_profiles from public, anon, authenticated;
grant select, insert, update on public.nook_profiles to authenticated;
drop policy if exists nook_own_profile on public.nook_profiles;
create policy nook_own_profile on public.nook_profiles for all to authenticated
 using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
commit;
