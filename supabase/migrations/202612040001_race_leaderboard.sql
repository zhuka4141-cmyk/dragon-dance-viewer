-- 龙舞赛车跨设备斯帕单圈竞速排行榜（仅保留斯帕赛道单模式，自动兼容从旧双模式表升级）

drop function if exists public.submit_race_score(text, text, integer, numeric, integer, text);
drop function if exists public.get_race_leaderboard(text, integer);

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'race_leaderboard'
      and column_name = 'mode'
  ) then
    delete from public.race_leaderboard where mode <> 'spa';
    drop index if exists idx_race_leaderboard_mode_best;
    alter table public.race_leaderboard drop constraint if exists race_leaderboard_mode_driver_key_key;
    alter table public.race_leaderboard drop constraint if exists race_leaderboard_mode_check;
    alter table public.race_leaderboard drop constraint if exists race_leaderboard_time_ms_check;
    alter table public.race_leaderboard drop column if exists mode;

    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public' and table_name = 'race_leaderboard' and column_name = 'secondary_value'
    ) then
      alter table public.race_leaderboard rename column secondary_value to max_speed_kmh;
    end if;

    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public' and table_name = 'race_leaderboard' and column_name = 'race_ms'
    ) then
      alter table public.race_leaderboard rename column race_ms to avg_speed_kmh;
    end if;

    alter table public.race_leaderboard
      alter column max_speed_kmh type numeric(7,2),
      alter column avg_speed_kmh type numeric(7,2);
  end if;
end $$;

create table if not exists public.race_leaderboard (
  id bigint generated always as identity primary key,
  driver_name text not null check (char_length(trim(driver_name)) between 1 and 20),
  driver_key text not null unique,
  time_ms integer not null check (time_ms between 15000 and 600000),
  max_speed_kmh numeric(7,2) not null check (max_speed_kmh between 10 and 2500),
  avg_speed_kmh numeric(7,2) default 0,
  visitor_id text,
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_race_leaderboard_driver_key
  on public.race_leaderboard (driver_key);

create index if not exists idx_race_leaderboard_best
  on public.race_leaderboard (time_ms asc, updated_at asc);

alter table public.race_leaderboard enable row level security;

drop policy if exists "Allow public read race leaderboard" on public.race_leaderboard;
create policy "Allow public read race leaderboard"
  on public.race_leaderboard
  for select
  to anon, authenticated
  using (true);

create or replace function public.submit_race_score(
  p_driver_name text,
  p_time_ms integer,
  p_max_speed numeric,
  p_avg_speed numeric default 0,
  p_visitor_id text default null
)
returns table (
  driver_name text,
  time_ms integer,
  max_speed_kmh numeric,
  avg_speed_kmh numeric,
  rank bigint,
  improved boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean text := left(regexp_replace(trim(coalesce(p_driver_name, '')), '\s+', ' ', 'g'), 20);
  v_key text := lower(v_clean);
  v_existing_time integer;
  v_improved boolean := false;
begin
  if char_length(v_clean) < 1 then
    raise exception 'driver_name_required';
  end if;
  if p_time_ms < 15000 or p_time_ms > 600000 then
    raise exception 'spa_time_out_of_range';
  end if;
  if p_max_speed < 10 or p_max_speed > 2500 then
    raise exception 'spa_speed_out_of_range';
  end if;

  select rl.time_ms into v_existing_time
  from public.race_leaderboard rl
  where rl.driver_key = v_key;

  if not found then
    insert into public.race_leaderboard (driver_name, driver_key, time_ms, max_speed_kmh, avg_speed_kmh, visitor_id)
    values (v_clean, v_key, p_time_ms, round(p_max_speed::numeric, 2), round(coalesce(p_avg_speed, 0)::numeric, 2), left(coalesce(p_visitor_id, ''), 64));
    v_improved := true;
  elsif p_time_ms < v_existing_time then
    update public.race_leaderboard rl
    set
      driver_name = v_clean,
      time_ms = p_time_ms,
      max_speed_kmh = round(p_max_speed::numeric, 2),
      avg_speed_kmh = round(coalesce(p_avg_speed, 0)::numeric, 2),
      visitor_id = left(coalesce(p_visitor_id, rl.visitor_id), 64),
      updated_at = now()
    where rl.driver_key = v_key;
    v_improved := true;
  end if;

  return query
  with ranked as (
    select
      rl.driver_key,
      rl.driver_name,
      rl.time_ms,
      rl.max_speed_kmh,
      rl.avg_speed_kmh,
      row_number() over (order by rl.time_ms asc, rl.updated_at asc)::bigint as r
    from public.race_leaderboard rl
  )
  select
    ranked.driver_name,
    ranked.time_ms,
    ranked.max_speed_kmh,
    ranked.avg_speed_kmh,
    ranked.r,
    v_improved
  from ranked
  where ranked.driver_key = v_key;
end;
$$;

create or replace function public.get_race_leaderboard(
  p_limit integer default 20
)
returns table (
  rank bigint,
  driver_name text,
  time_ms integer,
  max_speed_kmh numeric,
  avg_speed_kmh numeric,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    row_number() over (order by rl.time_ms asc, rl.updated_at asc)::bigint as rank,
    rl.driver_name,
    rl.time_ms,
    rl.max_speed_kmh,
    rl.avg_speed_kmh,
    rl.updated_at
  from public.race_leaderboard rl
  order by rl.time_ms asc, rl.updated_at asc
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

grant select on public.race_leaderboard to anon, authenticated;
grant execute on function public.submit_race_score(text, integer, numeric, numeric, text) to anon, authenticated;
grant execute on function public.get_race_leaderboard(integer) to anon, authenticated;
