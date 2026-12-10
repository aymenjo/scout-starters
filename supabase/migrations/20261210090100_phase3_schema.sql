-- Scout, phase 3 : avant, après, et le filet.
--
-- - Formulaire de routage : les cas évidents sont enregistrés écartés
--   (screened_out), inactifs et sans réservation : ils ne remplacent rien et
--   n'annulent rien (record_screening).
-- - Emails au consultant (fiche, récap) : outbound_emails.recipient.
-- - Suivi d'un rendez-vous confirmé (fiche, présence) : marqueur
--   bookings.followup_started_at, fiche dans briefs.
-- - Présence après l'appel : un seul gagnant (record_attendance).
--
-- Compatible avec le code de la phase 2 encore en prod pendant le
-- déploiement : colonnes ajoutées avec une valeur par défaut, contraintes
-- que ce code respecte déjà, fonctions existantes inchangées.

-- ---------------------------------------------------------------------------
-- outbound_emails : destinataire prospect ou consultant
-- ---------------------------------------------------------------------------

create type public.email_recipient as enum ('prospect', 'consultant');

alter table public.outbound_emails
  add column recipient public.email_recipient not null default 'prospect',
  add column booking_id uuid references public.bookings (id) on delete restrict;

alter table public.outbound_emails alter column prospect_id drop not null;

-- Un email au prospect a un prospect ; un email au consultant n'en a pas.
alter table public.outbound_emails
  add constraint outbound_emails_recipient_prospect check ((recipient = 'prospect') = (prospect_id is not null));

comment on column public.outbound_emails.recipient is 'Prospect (consentement et désinscription vérifiés) ou consultant (fiche, récap).';
comment on column public.outbound_emails.booking_id is 'Réservation concernée (fiche, reprogrammation après une absence).';

create index outbound_emails_booking_id_idx on public.outbound_emails (booking_id);

-- ---------------------------------------------------------------------------
-- inquiries : écartés du formulaire de routage
-- ---------------------------------------------------------------------------

alter table public.inquiries
  add column webhook_event_id uuid references public.webhook_events (id) on delete restrict;

alter table public.inquiries
  add constraint inquiries_webhook_event_id_key unique (webhook_event_id),
  -- Un écarté vient du formulaire et n'est jamais la demande active : il ne
  -- remplace rien et n'est jamais remplacé.
  add constraint inquiries_screened_out_from_form check (
    status <> 'screened_out' or (source = 'routing_form' and not is_active)
  );

comment on column public.inquiries.webhook_event_id is 'Soumission du formulaire de routage à l''origine d''un écarté (idempotence).';

-- ---------------------------------------------------------------------------
-- bookings : suivi (fiche, présence) et présence renseignée
-- ---------------------------------------------------------------------------

alter table public.bookings
  add column followup_started_at timestamptz,
  add column attendance_recorded_at timestamptz;

alter table public.bookings
  add constraint bookings_attendance_recorded check ((attendance is null) = (attendance_recorded_at is null));

comment on column public.bookings.followup_started_at is 'Événement scout/booking.followup émis (fiche et question de présence planifiées).';
comment on column public.bookings.attendance is 'Présence indiquée par le consultant après l''appel (premier clic, définitif).';

-- ---------------------------------------------------------------------------
-- briefs : fiche préparée avant l'appel
-- ---------------------------------------------------------------------------

create table public.briefs (
  booking_id uuid primary key references public.bookings (id) on delete restrict,
  inquiry_id uuid not null references public.inquiries (id) on delete restrict,
  generator text not null,
  summary_line text,
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array'),
  company_notes text,
  company_url text,
  error text,
  output jsonb,
  prepared_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.briefs is 'Fiche d''un rendez-vous confirmé, préparée 3 h avant (une par réservation).';
comment on column public.briefs.company_notes is 'Quelques lignes lues sur le site public de l''entreprise ; nulles si le site est absent ou injoignable.';
comment on column public.briefs.error is 'Partie manquante (génération ou lecture du site en échec) : la fiche part quand même.';

create index briefs_inquiry_id_idx on public.briefs (inquiry_id);

create trigger briefs_set_updated_at before update on public.briefs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- consultant_prompts : présence et annonce de la fiche
-- ---------------------------------------------------------------------------

-- Une question de présence et une annonce de fiche par réservation. La
-- présence vit sur bookings : ces sollicitations ne se résolvent pas.
create unique index consultant_prompts_one_attendance_per_booking
  on public.consultant_prompts (booking_id)
  where kind = 'attendance';
create unique index consultant_prompts_one_brief_notice_per_booking
  on public.consultant_prompts (booking_id)
  where kind = 'brief_notice';

alter table public.consultant_prompts
  add constraint consultant_prompts_followup_refs check (
    kind not in ('attendance', 'brief_notice') or (inquiry_id is not null and booking_id is not null)
  );

comment on column public.consultant_prompts.message_synced_at is
  'Avis ou présence : message Telegram mis à jour avec la décision.';

-- ---------------------------------------------------------------------------
-- Écarté du formulaire de routage
-- ---------------------------------------------------------------------------
--
-- Idempotente par soumission (webhook_event_id). Une nouvelle soumission
-- évidente du même prospect reçue dans les 24 h réutilise l'écarté
-- existant (aucun nouvel email). Sinon : upsert du prospect, puis demande
-- `screened_out` / `routing_form` / `rule`, inactive. Ne touche aucune
-- autre demande ni réservation.
--
-- Issues (mode) :
-- - created : nouvel écarté ;
-- - existing : cette soumission est déjà enregistrée ;
-- - reused : écarté du même prospect dans les 24 h.
--
-- p_input : {
--   webhook_event_id, email, name, company, website, role,
--   answers, consent_at, received_at,
--   reason_code, reason, alternative, analysis
-- }

create function public.record_screening(p_input jsonb)
returns table (
  prospect_id uuid,
  inquiry_id uuid,
  mode text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_email text := nullif(btrim(p_input ->> 'email'), '');
  v_webhook_event_id uuid := nullif(p_input ->> 'webhook_event_id', '')::uuid;
  v_received_at timestamptz := coalesce((p_input ->> 'received_at')::timestamptz, now());
  v_prospect_id uuid;
  v_inquiry_id uuid;
begin
  if v_email is null then
    raise exception 'record_screening: email manquant' using errcode = '22023';
  end if;
  if v_webhook_event_id is null then
    raise exception 'record_screening: webhook_event_id manquant' using errcode = '22023';
  end if;

  -- existing : soumission déjà enregistrée.
  select i.id, i.prospect_id into v_inquiry_id, v_prospect_id
  from public.inquiries i
  where i.webhook_event_id = v_webhook_event_id;

  if found then
    return query select v_prospect_id, v_inquiry_id, 'existing'::text;
    return;
  end if;

  -- Verrouille la ligne du prospect jusqu'à la fin de la transaction : deux
  -- soumissions simultanées du même prospect se suivent, et la seconde voit
  -- l'écarté de la première.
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

  -- reused : écarté du même prospect dans les 24 h qui précèdent cette
  -- soumission (fenêtre comptée depuis sa réception : un rejeu tardif
  -- aboutit au même résultat).
  select i.id into v_inquiry_id
  from public.inquiries i
  where i.prospect_id = v_prospect_id
    and i.status = 'screened_out'
    and i.received_at > v_received_at - interval '24 hours'
  order by i.received_at desc
  limit 1;

  if found then
    return query select v_prospect_id, v_inquiry_id, 'reused'::text;
    return;
  end if;

  insert into public.inquiries (
    prospect_id, source, answers, consent_at, received_at,
    status, reason_code, reason, alternative, decided_by, decided_at, analysis,
    is_active, webhook_event_id
  )
  values (
    v_prospect_id,
    'routing_form',
    coalesce(p_input -> 'answers', '{}'::jsonb),
    (p_input ->> 'consent_at')::timestamptz,
    v_received_at,
    'screened_out',
    (p_input ->> 'reason_code')::public.reason_code,
    nullif(btrim(p_input ->> 'reason'), ''),
    (p_input ->> 'alternative')::public.alternative_kind,
    'rule',
    now(),
    p_input -> 'analysis',
    false,
    v_webhook_event_id
  )
  returning id into v_inquiry_id;

  return query select v_prospect_id, v_inquiry_id, 'created'::text;
end;
$$;

comment on function public.record_screening(jsonb) is
  'Écarté du formulaire de routage : idempotent par soumission, réutilisé dans les 24 h, inactif et sans réservation.';

-- ---------------------------------------------------------------------------
-- Présence après l'appel (clic Telegram)
-- ---------------------------------------------------------------------------
--
-- Verrouille la réservation : le premier clic l'emporte et il est définitif.
-- Issues :
-- - recorded : présence enregistrée ;
-- - already_recorded : déjà renseignée (attendance = le premier choix) ;
-- - cancelled : réservation fermée (annulée, décalée, remplacée, refusée) ;
-- - not_found : question inconnue.

create function public.record_attendance(p_prompt_id uuid, p_attendance public.attendance)
returns table (
  outcome text,
  attendance public.attendance,
  inquiry_id uuid,
  booking_id uuid
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_inquiry_id uuid;
  v_booking_id uuid;
  v_attendance public.attendance;
  v_closed public.booking_closed_reason;
begin
  select p.inquiry_id, p.booking_id into v_inquiry_id, v_booking_id
  from public.consultant_prompts p
  where p.id = p_prompt_id
    and p.kind = 'attendance';

  if not found then
    return query select 'not_found'::text, null::public.attendance, null::uuid, null::uuid;
    return;
  end if;

  select b.attendance, b.closed_reason into v_attendance, v_closed
  from public.bookings b
  where b.id = v_booking_id
  for update;

  if v_attendance is not null then
    return query select 'already_recorded'::text, v_attendance, v_inquiry_id, v_booking_id;
    return;
  end if;

  if v_closed is not null then
    return query select 'cancelled'::text, null::public.attendance, v_inquiry_id, v_booking_id;
    return;
  end if;

  update public.bookings b
     set attendance = p_attendance,
         attendance_recorded_at = now()
   where b.id = v_booking_id;

  return query select 'recorded'::text, p_attendance, v_inquiry_id, v_booking_id;
end;
$$;

comment on function public.record_attendance(uuid, public.attendance) is
  'Présence indiquée après l''appel : un seul gagnant, réservation fermée exclue.';

-- ---------------------------------------------------------------------------
-- Sécurité : RLS sans policy, aucun droit pour anon ni authenticated
-- ---------------------------------------------------------------------------

alter table public.briefs enable row level security;

revoke all on table public.briefs from anon, authenticated;
grant select, insert, update, delete on table public.briefs to service_role;

revoke execute on function public.record_screening(jsonb) from public, anon, authenticated;
grant execute on function public.record_screening(jsonb) to service_role;

revoke execute on function public.record_attendance(uuid, public.attendance) from public, anon, authenticated;
grant execute on function public.record_attendance(uuid, public.attendance) to service_role;
