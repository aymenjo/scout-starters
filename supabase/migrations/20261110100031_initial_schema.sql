-- Scout : schéma initial (phase 1).
--
-- Accès à la base côté serveur uniquement, avec la clé service role :
-- RLS activée sur toutes les tables, sans policy, et aucun droit pour anon
-- ni authenticated. Les droits de service_role sont accordés explicitement
-- (les nouvelles tables ne sont plus exposées par défaut).
--
-- Écart assumé avec docs/PLAN.md : consultant_prompts arrive en phase 2.

-- ---------------------------------------------------------------------------
-- Types énumérés
-- ---------------------------------------------------------------------------

create type public.inquiry_source as enum ('routing_form', 'booking', 'direct_link');

create type public.inquiry_status as enum (
  'screened_out', 'pending', 'qualified', 'not_qualified', 'in_review', 'replaced'
);

create type public.decision_author as enum ('rule', 'scout', 'consultant', 'default');

create type public.reason_code as enum (
  'budget_below_minimum',
  'individual',
  'solo_freelancer',
  'company_too_large',
  'start_too_far',
  'start_unknown',
  'out_of_scope',
  'unclear_need',
  'other'
);

create type public.alternative_kind as enum ('come_back_later', 'free_resources');

create type public.booking_status as enum ('pending', 'accepted', 'rejected', 'cancelled');

create type public.attendance as enum ('absent', 'relevant', 'not_relevant');

create type public.email_kind as enum ('booking_confirmed', 'booking_declined');

create type public.email_status as enum ('pending', 'sent', 'refused', 'failed');

create type public.email_refusal_reason as enum ('no_consent', 'unsubscribed', 'placeholder_config');

create type public.webhook_source as enum ('cal');

create type public.webhook_status as enum ('received', 'dispatched', 'ignored', 'failed');

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------

create function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- prospects
-- ---------------------------------------------------------------------------

create table public.prospects (
  id uuid primary key default gen_random_uuid(),
  email text not null check (position('@' in email) > 1),
  name text,
  company text,
  website text,
  role text,
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.prospects is 'Personnes ayant demandé un appel, une ligne par email (insensible à la casse).';

create unique index prospects_email_key on public.prospects (lower(email));

-- ---------------------------------------------------------------------------
-- inquiries (demandes)
-- ---------------------------------------------------------------------------

create table public.inquiries (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects (id) on delete restrict,
  source public.inquiry_source not null,
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  consent_at timestamptz,
  status public.inquiry_status not null default 'pending',
  reason_code public.reason_code,
  reason text,
  summary text,
  alternative public.alternative_kind,
  decided_by public.decision_author,
  analysis jsonb,
  received_at timestamptz not null default now(),
  decided_at timestamptz,
  verdict_sent_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Une demande décidée a un auteur et une date.
  constraint inquiries_decided_has_author check (
    status not in ('qualified', 'not_qualified', 'screened_out')
    or (decided_by is not null and decided_at is not null)
  ),
  -- Une demande non qualifiée (ou écartée) a un motif et une alternative.
  constraint inquiries_rejected_has_reason check (
    status not in ('not_qualified', 'screened_out')
    or (reason_code is not null and alternative is not null)
  )
);

comment on table public.inquiries is 'Demandes d''appel découverte et leur verdict.';
comment on column public.inquiries.consent_at is 'Date du consentement aux emails ; nulle = aucun email ne part.';
comment on column public.inquiries.analysis is 'Sortie brute de l''analyse (règles ou Claude), pour audit.';

-- Une seule demande active par prospect.
create unique index inquiries_one_active_per_prospect
  on public.inquiries (prospect_id)
  where is_active;

create index inquiries_prospect_id_idx on public.inquiries (prospect_id);

-- ---------------------------------------------------------------------------
-- bookings (réservations Cal.com)
-- ---------------------------------------------------------------------------

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references public.inquiries (id) on delete restrict,
  cal_uid text not null unique,
  ical_uid text,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status public.booking_status not null default 'pending',
  meeting_url text,
  attendance public.attendance,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bookings_end_after_start check (end_at > start_at)
);

comment on column public.bookings.ical_uid is 'iCalUID Cal.com : stable après un décalage, UID de l''invitation .ics.';

create index bookings_inquiry_id_idx on public.bookings (inquiry_id);

-- ---------------------------------------------------------------------------
-- outbound_emails (journal de la passerelle d'envoi)
-- ---------------------------------------------------------------------------

create table public.outbound_emails (
  id uuid primary key default gen_random_uuid(),
  kind public.email_kind not null,
  idempotency_key text not null unique check (length(idempotency_key) > 0),
  prospect_id uuid not null references public.prospects (id) on delete restrict,
  inquiry_id uuid references public.inquiries (id) on delete restrict,
  status public.email_status not null default 'pending',
  refusal_reason public.email_refusal_reason,
  provider text,
  provider_message_id text,
  attempts integer not null default 0,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outbound_emails_refusal_reason check ((status = 'refused') = (refusal_reason is not null)),
  constraint outbound_emails_sent_at check (status <> 'sent' or sent_at is not null)
);

comment on table public.outbound_emails is 'Un email par clé d''idempotence : garantie « 0 email en double ».';

create index outbound_emails_prospect_id_idx on public.outbound_emails (prospect_id);
create index outbound_emails_inquiry_id_idx on public.outbound_emails (inquiry_id);

-- ---------------------------------------------------------------------------
-- webhook_events (payloads reçus, stockés avant tout traitement)
-- ---------------------------------------------------------------------------

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  source public.webhook_source not null,
  external_id text not null,
  trigger_event text,
  raw_body text not null,
  payload jsonb,
  headers jsonb not null default '{}'::jsonb,
  status public.webhook_status not null default 'received',
  error text,
  run_id text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint webhook_events_source_external_id_key unique (source, external_id)
);

comment on column public.webhook_events.external_id is 'Clé sémantique de dédoublonnage (ex. BOOKING_REQUESTED:<uid>).';

-- ---------------------------------------------------------------------------
-- Triggers updated_at
-- ---------------------------------------------------------------------------

create trigger prospects_set_updated_at before update on public.prospects
  for each row execute function public.set_updated_at();
create trigger inquiries_set_updated_at before update on public.inquiries
  for each row execute function public.set_updated_at();
create trigger bookings_set_updated_at before update on public.bookings
  for each row execute function public.set_updated_at();
create trigger outbound_emails_set_updated_at before update on public.outbound_emails
  for each row execute function public.set_updated_at();
create trigger webhook_events_set_updated_at before update on public.webhook_events
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Ingestion atomique d'une réservation
-- ---------------------------------------------------------------------------
--
-- Idempotente : si la réservation (cal_uid) existe déjà, renvoie les lignes
-- existantes sans rien modifier. Sinon, upsert du prospect sur lower(email),
-- désactivation de son éventuelle demande active précédente (son
-- remplacement dans Cal.com arrive en phase 2), puis création de la demande
-- et de la réservation.
--
-- p_input : {
--   email, name, company, website, role,
--   source, answers, consent_at, received_at,
--   cal_uid, ical_uid, start_at, end_at, meeting_url
-- }

create function public.ingest_booking_request(p_input jsonb)
returns table (
  prospect_id uuid,
  inquiry_id uuid,
  booking_id uuid,
  inquiry_status public.inquiry_status,
  created boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_email text := nullif(btrim(p_input ->> 'email'), '');
  v_cal_uid text := nullif(btrim(p_input ->> 'cal_uid'), '');
  v_prospect_id uuid;
  v_inquiry_id uuid;
  v_booking_id uuid;
  v_status public.inquiry_status;
begin
  if v_email is null then
    raise exception 'ingest_booking_request: email manquant' using errcode = '22023';
  end if;
  if v_cal_uid is null then
    raise exception 'ingest_booking_request: cal_uid manquant' using errcode = '22023';
  end if;

  -- Déjà ingérée : on renvoie l'existant.
  select b.id, i.id, i.prospect_id, i.status
    into v_booking_id, v_inquiry_id, v_prospect_id, v_status
  from public.bookings b
  join public.inquiries i on i.id = b.inquiry_id
  where b.cal_uid = v_cal_uid;

  if found then
    return query select v_prospect_id, v_inquiry_id, v_booking_id, v_status, false;
    return;
  end if;

  insert into public.prospects as p (email, name, company, website, role)
  values (
    v_email,
    nullif(btrim(p_input ->> 'name'), ''),
    nullif(btrim(p_input ->> 'company'), ''),
    nullif(btrim(p_input ->> 'website'), ''),
    nullif(btrim(p_input ->> 'role'), '')
  )
  on conflict ((lower(email))) do update set
    name = coalesce(excluded.name, p.name),
    company = coalesce(excluded.company, p.company),
    website = coalesce(excluded.website, p.website),
    role = coalesce(excluded.role, p.role)
  returning p.id into v_prospect_id;

  update public.inquiries
     set is_active = false
   where inquiries.prospect_id = v_prospect_id
     and is_active;

  insert into public.inquiries (prospect_id, source, answers, consent_at, received_at)
  values (
    v_prospect_id,
    (p_input ->> 'source')::public.inquiry_source,
    coalesce(p_input -> 'answers', '{}'::jsonb),
    (p_input ->> 'consent_at')::timestamptz,
    coalesce((p_input ->> 'received_at')::timestamptz, now())
  )
  returning id, status into v_inquiry_id, v_status;

  insert into public.bookings (inquiry_id, cal_uid, ical_uid, start_at, end_at, meeting_url)
  values (
    v_inquiry_id,
    v_cal_uid,
    nullif(btrim(p_input ->> 'ical_uid'), ''),
    (p_input ->> 'start_at')::timestamptz,
    (p_input ->> 'end_at')::timestamptz,
    nullif(btrim(p_input ->> 'meeting_url'), '')
  )
  returning id into v_booking_id;

  return query select v_prospect_id, v_inquiry_id, v_booking_id, v_status, true;
end;
$$;

comment on function public.ingest_booking_request(jsonb) is
  'Ingestion atomique et idempotente d''une réservation Cal.com (prospect, demande, réservation).';

-- ---------------------------------------------------------------------------
-- Sécurité : RLS sans policy, aucun droit pour anon ni authenticated
-- ---------------------------------------------------------------------------

alter table public.prospects enable row level security;
alter table public.inquiries enable row level security;
alter table public.bookings enable row level security;
alter table public.outbound_emails enable row level security;
alter table public.webhook_events enable row level security;

revoke all on table
  public.prospects, public.inquiries, public.bookings, public.outbound_emails, public.webhook_events
  from anon, authenticated;

grant select, insert, update, delete on table
  public.prospects, public.inquiries, public.bookings, public.outbound_emails, public.webhook_events
  to service_role;

revoke execute on function public.ingest_booking_request(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_booking_request(jsonb) to service_role;

revoke execute on function public.set_updated_at() from public, anon, authenticated;
