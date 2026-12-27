-- ============================================================================
-- VAYU · India air & fire atlas
-- 0001_init.sql — serving schema, read-only RLS, fixed-query assistant RPCs
--
-- Apply with:  supabase db push        (or paste into the SQL editor once)
--
-- Trust boundaries
--   * GitHub Actions (engine) writes with the service-role key. The service
--     role bypasses RLS, so the policies below only ever apply to clients.
--   * The browser and the assistant read with the anon key. They get SELECT on
--     the tables and EXECUTE on five fixed-query functions. Nothing else.
--   * Every write path upserts on a natural primary key, keyed to the
--     ON_CONFLICT map in engine/src/vayu/ingest.py. Keep the two in sync.
--
-- Time: every timestamptz is UTC. The UI renders Asia/Kolkata.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Tables
-- ----------------------------------------------------------------------------

create table if not exists public.cities (
  id          text primary key,
  name        text not null,
  state       text not null default '',
  country     text not null default 'IN' check (country ~ '^[A-Z]{2}$'),
  region      text,
  lat         double precision not null check (lat between -90 and 90),
  lon         double precision not null check (lon between -180 and 180),
  created_at  timestamptz not null default now()
);

comment on table public.cities is
  'Atlas cities: the 40 Indian cities, plus world context cities (country <> IN, region = world region). Coordinates are city-centre proxy points, not stations.';
comment on column public.cities.country is
  'ISO 3166-1 alpha-2 country code. IN = India (CPCB bands); others are world context only.';

create table if not exists public.stations (
  id          bigint primary key,
  city_id     text not null references public.cities(id) on delete cascade,
  name        text not null,
  source      text not null default 'openaq',
  lat         double precision not null,
  lon         double precision not null,
  parameter   text not null default 'pm25',
  updated_at  timestamptz not null default now()
);

comment on table public.stations is
  'Ground monitors discovered through OpenAQ. Presence here does not mean the station is online.';

create table if not exists public.station_readings (
  station_id   bigint not null references public.stations(id) on delete cascade,
  city_id      text not null references public.cities(id) on delete cascade,
  measured_at  timestamptz not null,
  parameter    text not null,
  value        double precision,
  unit         text,
  ingested_at  timestamptz not null default now(),
  primary key (station_id, measured_at, parameter)
);

comment on table public.station_readings is
  'Measured ground values (OpenAQ), kept separate from modelled observations on purpose.';

create table if not exists public.observations (
  city_id     text not null references public.cities(id) on delete cascade,
  ts          timestamptz not null,
  pm25        double precision check (pm25 is null or pm25 >= 0),
  pm10        double precision check (pm10 is null or pm10 >= 0),
  no2         double precision check (no2  is null or no2  >= 0),
  so2         double precision check (so2  is null or so2  >= 0),
  o3          double precision check (o3   is null or o3   >= 0),
  co          double precision check (co   is null or co   >= 0),
  temp        double precision,
  humidity    double precision check (humidity is null or humidity between 0 and 100),
  wind_speed  double precision check (wind_speed is null or wind_speed >= 0),
  wind_dir    double precision check (wind_dir is null or wind_dir between 0 and 360),
  rain        double precision check (rain is null or rain >= 0),
  pressure    double precision,
  -- Gases and aerosols from CAMS (planned phase). Nullable: older rows and
  -- feeds that do not carry a field stay NULL rather than being filled in.
  co2_ppm     double precision check (co2_ppm is null or co2_ppm between 250 and 1500),
  ch4         double precision check (ch4     is null or ch4     between 500 and 5000),
  aod         double precision check (aod     is null or aod     between 0   and 10),
  dust        double precision check (dust    is null or dust    between 0   and 10000),
  ingested_at timestamptz not null default now(),
  primary key (city_id, ts)
);

comment on table public.observations is
  'Hourly modelled surface fields (Open-Meteo / CAMS + weather) per city. Gaps stay NULL. co2_ppm in ppm, ch4 in ug/m3, aod dimensionless, dust in ug/m3.';

create table if not exists public.forecasts (
  city_id       text not null references public.cities(id) on delete cascade,
  issued_at     timestamptz not null,
  target_ts     timestamptz not null,
  pm25          double precision check (pm25 is null or pm25 >= 0),
  low           double precision check (low  is null or low  >= 0),
  high          double precision check (high is null or high >= 0),
  model_version text not null default 'vayu-lightgbm',
  created_at    timestamptz not null default now(),
  primary key (city_id, issued_at, target_ts),
  check (low is null or high is null or low <= high),
  check (low is null or pm25 is null or low <= pm25),
  check (high is null or pm25 is null or pm25 <= high)
);

comment on table public.forecasts is
  'Quantile forecasts (q10 / q50 / q90) at +24, +48 and +72 h. A new issued_at is a new batch.';

create table if not exists public.fires (
  acquired_at timestamptz not null,
  lat         double precision not null check (lat between -90 and 90),
  lon         double precision not null check (lon between -180 and 180),
  frp         double precision not null default 0 check (frp >= 0),
  confidence  text not null default 'nominal',
  satellite   text not null default 'UNKNOWN',
  ingested_at timestamptz not null default now(),
  primary key (acquired_at, lat, lon, satellite)
);

comment on table public.fires is
  'NASA FIRMS VIIRS thermal anomalies inside the South Asia bbox; low-confidence rows dropped.';

create table if not exists public.runs (
  job           text not null,
  started_at    timestamptz not null,
  finished_at   timestamptz,
  status        text not null check (status in ('success', 'failed', 'running')),
  rows_written  bigint not null default 0,
  error         text,
  primary key (job, started_at)
);

comment on table public.runs is
  'One row per scheduled job attempt. The UI freshness badge and the runbook read this.';

-- ----------------------------------------------------------------------------
-- Indexes for the read paths the browser actually issues
--   loadData.ts: observations by ts range, forecasts by target_ts range,
--                fires by acquired_at range, cities by id.
-- ----------------------------------------------------------------------------

create index if not exists observations_ts_idx
  on public.observations (ts desc);
create index if not exists station_readings_city_time_idx
  on public.station_readings (city_id, measured_at desc);
create index if not exists station_readings_measured_idx
  on public.station_readings (measured_at);
create index if not exists forecasts_city_target_issued_idx
  on public.forecasts (city_id, target_ts, issued_at desc);
create index if not exists forecasts_issued_idx
  on public.forecasts (issued_at);
create index if not exists forecasts_target_idx
  on public.forecasts (target_ts);
create index if not exists fires_acquired_idx
  on public.fires (acquired_at desc);
create index if not exists stations_city_idx
  on public.stations (city_id);
create index if not exists runs_started_idx
  on public.runs (started_at desc);

-- ----------------------------------------------------------------------------
-- Row level security: public read-only, no client writes
-- ----------------------------------------------------------------------------

alter table public.cities          enable row level security;
alter table public.stations        enable row level security;
alter table public.station_readings enable row level security;
alter table public.observations    enable row level security;
alter table public.forecasts       enable row level security;
alter table public.fires           enable row level security;
alter table public.runs            enable row level security;

revoke all on public.cities, public.stations, public.station_readings,
              public.observations, public.forecasts, public.fires, public.runs
  from anon, authenticated;

grant select on public.cities, public.stations, public.station_readings,
                public.observations, public.forecasts, public.fires, public.runs
  to anon, authenticated;

grant all on public.cities, public.stations, public.station_readings,
             public.observations, public.forecasts, public.fires, public.runs
  to service_role;

drop policy if exists "public read cities" on public.cities;
create policy "public read cities"
  on public.cities for select to anon, authenticated using (true);

drop policy if exists "public read stations" on public.stations;
create policy "public read stations"
  on public.stations for select to anon, authenticated using (true);

drop policy if exists "public read station_readings" on public.station_readings;
create policy "public read station_readings"
  on public.station_readings for select to anon, authenticated using (true);

drop policy if exists "public read observations" on public.observations;
create policy "public read observations"
  on public.observations for select to anon, authenticated using (true);

drop policy if exists "public read forecasts" on public.forecasts;
create policy "public read forecasts"
  on public.forecasts for select to anon, authenticated using (true);

drop policy if exists "public read fires" on public.fires;
create policy "public read fires"
  on public.fires for select to anon, authenticated using (true);

drop policy if exists "public read runs" on public.runs;
create policy "public read runs"
  on public.runs for select to anon, authenticated using (true);

-- No insert / update / delete policies exist for anon or authenticated: with RLS
-- enabled those operations are denied even if a grant were ever added by mistake.

-- ----------------------------------------------------------------------------
-- Fixed-query functions for the local assistant (and any read-only consumer)
--
-- The language model never writes SQL. It may only pick one of these functions
-- and supply a city name, an integer limit, or an hour count. Every argument is
-- clamped inside the function; every function is STABLE, SECURITY INVOKER and
-- pinned to a safe search_path. All return jsonb so the assistant can pass the
-- result straight back as a tool message.
-- ----------------------------------------------------------------------------

create or replace function public.assistant_national_pulse(p_at timestamptz default now())
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with ref as (
  select date_trunc('hour', least(coalesce(p_at, now()), now())) as ts
),
latest as (
  select c.id, c.name, c.state, o.pm25
  from public.cities c
  join lateral (
    select o.pm25
    from public.observations o
    where o.city_id = c.id
      and o.ts <= (select ts from ref)
      and o.ts >= (select ts from ref) - interval '6 hours'
      and o.pm25 is not null
    order by o.ts desc
    limit 1
  ) o on true
),
agg as (
  select
    count(*)::int as cities_reporting,
    round((percentile_cont(0.5) within group (order by pm25))::numeric, 1) as median_pm25,
    round(max(pm25)::numeric, 1) as max_pm25,
    (array_agg(id   order by pm25 desc, id))[1] as worst_city_id,
    (array_agg(name order by pm25 desc, id))[1] as worst_city_name
  from latest
),
bands as (
  select coalesce(jsonb_object_agg(band, n), '{}'::jsonb) as counts
  from (
    select
      case
        when pm25 <= 30  then 'good'
        when pm25 <= 60  then 'satisfactory'
        when pm25 <= 90  then 'moderate'
        when pm25 <= 120 then 'poor'
        when pm25 <= 250 then 'very-poor'
        else 'severe'
      end as band,
      count(*)::int as n
    from latest
    group by 1
  ) s
)
select jsonb_build_object(
  'kind', 'national_pulse',
  'at', (select ts from ref),
  'cities_reporting', agg.cities_reporting,
  'cities_total', (select count(*) from public.cities),
  'median_pm25', agg.median_pm25,
  'max_pm25', agg.max_pm25,
  'worst_city_id', agg.worst_city_id,
  'worst_city_name', agg.worst_city_name,
  'band_counts', bands.counts,
  'note', 'CPCB-aligned PM2.5 sub-index bands (simplified). Modelled values, not monitor readings.'
)
from agg, bands;
$$;

create or replace function public.assistant_top_cities(p_limit int default 10)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with lim as (select greatest(1, least(coalesce(p_limit, 10), 40)) as n),
window_start as (select date_trunc('hour', now()) - interval '6 hours' as ts),
latest as (
  select distinct on (o.city_id)
    o.city_id, c.name, c.state, o.ts, o.pm25
  from public.observations o
  join public.cities c on c.id = o.city_id
  where o.pm25 is not null
    and o.ts >= (select ts from window_start)
    and o.ts <= now()
  order by o.city_id, o.ts desc
),
ranked as (
  select
    row_number() over (order by pm25 desc, city_id)::int as rank,
    city_id, name, state, ts, pm25
  from latest
)
select jsonb_build_object(
  'kind', 'top_cities',
  'as_of', (select max(ts) from ranked),
  'cities', coalesce((
    select jsonb_agg(jsonb_build_object(
      'rank', r.rank, 'city_id', r.city_id, 'city', r.name, 'state', r.state,
      'pm25', r.pm25, 'observed_at', r.ts
    ) order by r.rank)
    from ranked r, lim
    where r.rank <= lim.n
  ), '[]'::jsonb)
);
$$;

create or replace function public.assistant_city_snapshot(p_city text)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with target as (
  select c.id, c.name, c.state, c.lat, c.lon
  from public.cities c
  where c.id = lower(trim(coalesce(p_city, '')))
     or lower(c.name) = lower(trim(coalesce(p_city, '')))
  limit 1
),
obs as (
  select o.ts, o.pm25, o.pm10, o.no2, o.so2, o.o3, o.co,
         o.temp, o.humidity, o.wind_speed, o.wind_dir, o.rain
  from public.observations o
  join target t on t.id = o.city_id
  order by o.ts desc
  limit 1
),
fc as (
  select f.target_ts, f.pm25, f.low, f.high, f.model_version, f.issued_at
  from public.forecasts f
  join target t on t.id = f.city_id
  where f.target_ts >= date_trunc('hour', now())
  order by f.target_ts asc, f.issued_at desc
  limit 1
),
fires as (
  select
    count(*)::int as detections_24h,
    coalesce(round(sum(f.frp)::numeric, 1), 0) as total_frp_24h
  from public.fires f
  join target t on true
  where f.acquired_at >= now() - interval '24 hours'
    and f.acquired_at <= now()
    and 6371.0 * 2 * asin(sqrt(
      power(sin(radians(f.lat - t.lat) / 2), 2) +
      cos(radians(t.lat)) * cos(radians(f.lat)) *
      power(sin(radians(f.lon - t.lon) / 2), 2)
    )) <= 150
)
select case when not exists (select 1 from target) then
  jsonb_build_object('kind', 'city_snapshot', 'error', 'unknown_city',
                     'hint', 'Call assistant_top_cities to see valid city names.')
else
  jsonb_build_object(
    'kind', 'city_snapshot',
    'city', (select jsonb_build_object('id', t.id, 'name', t.name, 'state', t.state,
                                       'lat', t.lat, 'lon', t.lon) from target t),
    'latest_observation', (select to_jsonb(obs) from obs),
    'next_forecast', (select to_jsonb(fc) from fc),
    'fires_within_150km_24h', (select to_jsonb(fires) from fires),
    'note', 'Observation values are modelled hourly fields; compare with ground monitors before treating them as measurements.'
  )
end;
$$;

create or replace function public.assistant_city_history(
  p_city text,
  p_hours int default 72
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with target as (
  select c.id, c.name
  from public.cities c
  where c.id = lower(trim(coalesce(p_city, '')))
     or lower(c.name) = lower(trim(coalesce(p_city, '')))
  limit 1
),
hrs as (select greatest(1, least(coalesce(p_hours, 72), 96)) as n),
anchor as (select date_trunc('hour', now()) as ts),
observed as (
  select o.ts, o.pm25, null::double precision as low, null::double precision as high, 'observed'::text as kind
  from public.observations o
  join target t on t.id = o.city_id, anchor a
  where o.pm25 is not null
    and o.ts >= a.ts - make_interval(hours => (select n from hrs))
    and o.ts <= a.ts
),
forecast as (
  select distinct on (f.target_ts)
    f.target_ts as ts, f.pm25, f.low, f.high, 'forecast'::text as kind
  from public.forecasts f
  join target t on t.id = f.city_id, anchor a
  where f.target_ts > a.ts
    and f.target_ts <= a.ts + make_interval(hours => (select n from hrs))
  order by f.target_ts, f.issued_at desc
),
combined as (
  select * from observed
  union all
  select * from forecast
)
select case when not exists (select 1 from target) then
  jsonb_build_object('kind', 'city_history', 'error', 'unknown_city')
else
  jsonb_build_object(
    'kind', 'city_history',
    'city', (select jsonb_build_object('id', id, 'name', name) from target),
    'hours', (select n from hrs),
    'anchor', (select ts from anchor),
    'points', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ts', c.ts, 'pm25', c.pm25, 'low', c.low, 'high', c.high, 'kind', c.kind
      ) order by c.ts)
      from combined c
    ), '[]'::jsonb)
  )
end;
$$;

create or replace function public.assistant_fires_near(
  p_city text,
  p_hours int default 24,
  p_radius_km numeric default 150
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with target as (
  select c.id, c.name, c.lat, c.lon
  from public.cities c
  where c.id = lower(trim(coalesce(p_city, '')))
     or lower(c.name) = lower(trim(coalesce(p_city, '')))
  limit 1
),
params as (
  select
    greatest(1, least(coalesce(p_hours, 24), 72))::int as hours,
    greatest(25, least(coalesce(p_radius_km, 150), 500))::numeric as radius_km
),
dist as (
  select
    f.acquired_at, f.lat, f.lon, f.frp, f.confidence, f.satellite,
    round((6371.0 * 2 * asin(sqrt(
      power(sin(radians(f.lat - t.lat) / 2), 2) +
      cos(radians(t.lat)) * cos(radians(f.lat)) *
      power(sin(radians(f.lon - t.lon) / 2), 2)
    )))::numeric, 1) as distance_km
  from public.fires f
  join target t on true
  cross join params p
  where f.acquired_at >= now() - make_interval(hours => p.hours)
    and f.acquired_at <= now()
),
inside as (
  select d.* from dist d cross join params p where d.distance_km <= p.radius_km
)
select case when not exists (select 1 from target) then
  jsonb_build_object('kind', 'fires_near', 'error', 'unknown_city')
else
  jsonb_build_object(
    'kind', 'fires_near',
    'city', (select jsonb_build_object('id', id, 'name', name) from target),
    'hours', (select hours from params),
    'radius_km', (select radius_km from params),
    'count', (select count(*)::int from inside),
    'total_frp', (select coalesce(round(sum(frp)::numeric, 1), 0) from inside),
    'detections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'acquired_at', i.acquired_at, 'lat', i.lat, 'lon', i.lon, 'distance_km', i.distance_km,
        'frp', i.frp, 'confidence', i.confidence, 'satellite', i.satellite
      ) order by i.distance_km asc, i.acquired_at desc)
      from (
        select * from inside
        order by distance_km asc, acquired_at desc
        limit 25
      ) i
    ), '[]'::jsonb),
    'note', 'FIRMS VIIRS thermal anomalies. Detections are not source attribution; fires can be agricultural, industrial or wild.'
  )
end;
$$;

revoke all on function public.assistant_national_pulse(timestamptz) from public;
revoke all on function public.assistant_top_cities(int) from public;
revoke all on function public.assistant_city_snapshot(text) from public;
revoke all on function public.assistant_city_history(text, int) from public;
revoke all on function public.assistant_fires_near(text, int, numeric) from public;

grant execute on function public.assistant_national_pulse(timestamptz) to anon, authenticated, service_role;
grant execute on function public.assistant_top_cities(int) to anon, authenticated, service_role;
grant execute on function public.assistant_city_snapshot(text) to anon, authenticated, service_role;
grant execute on function public.assistant_city_history(text, int) to anon, authenticated, service_role;
grant execute on function public.assistant_fires_near(text, int, numeric) to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- Freshness helper: one tiny view the status badge and runbook can query.
-- ----------------------------------------------------------------------------

create or replace view public.atlas_freshness
with (security_invoker = true) as
select
  (select max(ts) from public.observations)          as latest_observation_at,
  (select max(issued_at) from public.forecasts)      as latest_forecast_at,
  (select max(acquired_at) from public.fires)        as latest_fire_at,
  (select max(measured_at) from public.station_readings) as latest_station_reading_at,
  (select count(*) from public.cities)::int          as cities,
  (select count(*) from public.runs
    where job = 'ingest-hourly' and status = 'success')::int as successful_ingest_runs;

grant select on public.atlas_freshness to anon, authenticated, service_role;
