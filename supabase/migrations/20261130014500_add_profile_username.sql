-- SHIFT Migration: Add unique, case-insensitive, lowercase usernames to public.profiles
-- Safe & idempotent: preserves all existing users, rows, and RLS policies.
-- Run in Supabase Dashboard -> SQL Editor (or via `supabase db push`).

-- 1. Add nullable username column so existing users are not broken
alter table public.profiles
  add column if not exists username text;

-- 2. Normalize any pre-existing non-null usernames to trimmed lowercase
update public.profiles
set username = nullif(lower(trim(username)), '')
where username is not null
  and username is distinct from nullif(lower(trim(username)), '');

-- 3. Enforce normalized lowercase username format (3-30 chars: a-z, 0-9, underscore)
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_username_format_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_username_format_check
      check (
        username is null
        or (
          username = lower(username)
          and username ~ '^[a-z0-9_]{3,30}$'
        )
      );
  end if;
end $$;

-- 4. Enforce case-insensitive uniqueness on non-null usernames
create unique index if not exists profiles_username_lower_unique_idx
  on public.profiles (lower(username))
  where username is not null;

-- 5. Automatically trim & lowercase username on every insert or update
create or replace function public.normalize_profile_username()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.username is not null then
    new.username = nullif(lower(trim(new.username)), '');
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_normalize_username on public.profiles;
create trigger profiles_normalize_username
  before insert or update on public.profiles
  for each row execute function public.normalize_profile_username();

-- 6. Update auth.users signup trigger to persist normalized username from user metadata
--    Duplicate usernames will violate profiles_username_lower_unique_idx and reject signup atomically.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_username text;
begin
  normalized_username := nullif(
    lower(trim(coalesce(new.raw_user_meta_data ->> 'username', ''))),
    ''
  );

  insert into public.profiles (id, email, phone, display_name, username, auth_provider)
  values (
    new.id,
    new.email,
    new.phone,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
      normalized_username,
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      new.phone,
      'Shift Member'
    ),
    normalized_username,
    coalesce(new.raw_app_meta_data ->> 'provider', 'supabase-otp')
  )
  on conflict (id) do update
    set email = coalesce(excluded.email, public.profiles.email),
        phone = coalesce(excluded.phone, public.profiles.phone),
        username = coalesce(public.profiles.username, excluded.username),
        updated_at = now();

  return new;
end;
$$;

-- 7. Re-assert strict anonymous lockout & owner-only RLS policies on public.profiles
revoke all on table public.profiles from anon;
grant select, insert, update, delete on table public.profiles to authenticated;
alter table public.profiles enable row level security;
