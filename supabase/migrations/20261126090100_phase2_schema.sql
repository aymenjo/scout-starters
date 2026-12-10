-- Scout, phase 2 : le consultant dans la boucle.
--
-- Principe : les faits d'abord, les effets ensuite. Les écritures de cette
-- migration (ingestion, fermeture d'une réservation, résolution d'un avis)
-- sont atomiques ; un réconciliateur unique (reconcile-inquiry) agit ensuite
-- vers l'extérieur (Cal.com, emails, Telegram, minuteurs) en comparant :
-- - bookings.closed_reason : l'intention (annulée, décalée, remplacée, refusée) ;
-- - bookings.status : ce que Cal.com a fait.
-- Chaque effet déjà fait est marqué par un horodatage, pour n'être jamais
-- refait.
--
-- Compatible avec le code de la phase 1 encore en prod pendant le
-- déploiement : colonnes ajoutées, ingest_booking_request garde son entrée
-- et ne fait qu'ajouter des colonnes à sa sortie.

-- ---------------------------------------------------------------------------
-- Types énumérés
-- ---------------------------------------------------------------------------

create type public.prompt_kind as enum ('review', 'opt_out_notice', 'alert');

create type public.prompt_resolution as enum ('accepted', 'refused', 'default', 'cancelled');

create type public.booking_closed_reason as enum ('cancelled', 'rescheduled', 'replaced', 'declined');

-- ---------------------------------------------------------------------------
-- inquiries : lien vers la demande qui remplace
-- ---------------------------------------------------------------------------

alter table public.inquiries
  add column replaced_by_id uuid references public.inquiries (id) on delete restrict;

comment on column public.inquiries.replaced_by_id is 'Demande qui a pris la place de celle-ci (nouvelle réservation du même prospect).';

create index inquiries_replaced_by_id_idx on public.inquiries (replaced_by_id);

-- ---------------------------------------------------------------------------
-- bookings : intention de fermeture et effets déjà faits
-- ---------------------------------------------------------------------------

alter table public.bookings
  add column rescheduled_from_id uuid references public.bookings (id) on delete restrict,
  add column closed_reason public.booking_closed_reason,
  add column closed_at timestamptz,
  add column closed_signaled_at timestamptz,
  add column reminders_started_at timestamptz;

comment on column public.bookings.rescheduled_from_id is 'Réservation dont celle-ci est le décalage.';
comment on column public.bookings.closed_reason is 'Intention : la réservation est fermée pour Scout. bookings.status dit ce que Cal.com a fait.';
comment on column public.bookings.closed_signaled_at is 'Événement scout/booking.closed émis (minuteurs et rappels annulés).';
comment on column public.bookings.reminders_started_at is 'Événement scout/booking.confirmed émis (rappels planifiés).';

-- Réservations de la phase 1 déjà refusées ou annulées : fermées.
update public.bookings
   set closed_reason = case status when 'rejected' then 'declined' else 'cancelled' end::public.booking_closed_reason,
       closed_at = updated_at,
       closed_signaled_at = updated_at
 where status in ('rejected', 'cancelled');

alter table public.bookings
  add constraint bookings_closed_at check ((closed_reason is null) = (closed_at is null)),
  add constraint bookings_rescheduled_from_other check (rescheduled_from_id is distinct from id);

-- Une seule réservation ouverte par demande.
create unique index bookings_one_open_per_inquiry
  on public.bookings (inquiry_id)
  where closed_reason is null;

create index bookings_rescheduled_from_id_idx on public.bookings (rescheduled_from_id);

-- ---------------------------------------------------------------------------
-- consultant_prompts (sollicitations Telegram)
-- ---------------------------------------------------------------------------

create table public.consultant_prompts (
  id uuid primary key default gen_random_uuid(),
  kind public.prompt_kind not null,
  inquiry_id uuid references public.inquiries (id) on delete restrict,
  booking_id uuid references public.bookings (id) on delete restrict,
  message_id bigint,
  relaunch_message_id bigint,
  due_at timestamptz,
  relaunch_at timestamptz,
  timer_started_at timestamptz,
  resolution public.prompt_resolution,
  resolved_at timestamptz,
  message_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint consultant_prompts_resolved_at check ((resolution is null) = (resolved_at is null)),
  -- Seul un avis se résout.
  constraint consultant_prompts_resolution_kind check (resolution is null or kind = 'review'),
  constraint consultant_prompts_review_refs check (
    kind <> 'review' or (inquiry_id is not null and booking_id is not null and due_at is not null)
  ),
  constraint consultant_prompts_opt_out_refs check (kind <> 'opt_out_notice' or booking_id is not null)
);

comment on table public.consultant_prompts is 'Sollicitations Telegram du consultant : avis sur un doute, annonce de désinscription, alerte.';
comment on column public.consultant_prompts.due_at is 'Avis : échéance du défaut (confirmation sans réponse).';
comment on column public.consultant_prompts.timer_started_at is 'Avis : événement scout/review.requested émis (minuteur démarré).';
comment on column public.consultant_prompts.message_synced_at is 'Avis : message Telegram mis à jour avec la décision.';

-- Un avis par réservation, une annonce de désinscription par réservation.
create unique index consultant_prompts_one_review_per_booking
  on public.consultant_prompts (booking_id)
  where kind = 'review';
create unique index consultant_prompts_one_opt_out_notice_per_booking
  on public.consultant_prompts (booking_id)
  where kind = 'opt_out_notice';

create index consultant_prompts_inquiry_id_idx on public.consultant_prompts (inquiry_id);

create trigger consultant_prompts_set_updated_at before update on public.consultant_prompts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Ingestion atomique d'une réservation (v2)
-- ---------------------------------------------------------------------------
--
-- Idempotente. Trois modes :
-- - existing : la réservation (cal_uid) est déjà connue ; renvoie les lignes
--   et les liens (demande remplacée, réservation d'origine) pour qu'un
--   nouvel essai ne les perde pas.
-- - rescheduled : reschedule_uid désigne une réservation connue d'une
--   demande active ; nouvelle réservation sur la même demande, l'ancienne
--   est fermée (décalée ; Cal.com l'a annulée).
-- - created : nouvelle demande. La demande active précédente du prospect est
--   désactivée et liée à la nouvelle ; si sa réservation ouverte est à venir,
--   elle est fermée (remplacée, à annuler dans Cal.com) et la demande passe
--   en `replaced`, colonnes de décision conservées. Un rendez-vous passé
--   n'est jamais remplacé.
--
-- p_input : {
--   email, name, company, website, role,
--   source, answers, consent_at, received_at,
--   cal_uid, ical_uid, start_at, end_at, meeting_url,
--   reschedule_uid?, status? (pending par défaut)
-- }

drop function public.ingest_booking_request(jsonb);

create function public.ingest_booking_request(p_input jsonb)
returns table (
  prospect_id uuid,
  inquiry_id uuid,
  booking_id uuid,
  inquiry_status public.inquiry_status,
  created boolean,
  mode text,
  replaced_inquiry_id uuid,
  rescheduled_from_id uuid
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_email text := nullif(btrim(p_input ->> 'email'), '');
  v_cal_uid text := nullif(btrim(p_input ->> 'cal_uid'), '');
  v_reschedule_uid text := nullif(btrim(p_input ->> 'reschedule_uid'), '');
  v_status public.booking_status := coalesce(nullif(p_input ->> 'status', '')::public.booking_status, 'pending');
  v_prospect_id uuid;
  v_inquiry_id uuid;
  v_booking_id uuid;
  v_inquiry_status public.inquiry_status;
  v_replaced_id uuid;
  v_from_id uuid;
  v_from_active boolean;
  v_closed_count integer;
begin
  if v_email is null then
    raise exception 'ingest_booking_request: email manquant' using errcode = '22023';
  end if;
  if v_cal_uid is null then
    raise exception 'ingest_booking_request: cal_uid manquant' using errcode = '22023';
  end if;
  if v_status not in ('pending', 'accepted') then
    raise exception 'ingest_booking_request: statut % inattendu', v_status using errcode = '22023';
  end if;

  -- existing : déjà ingérée, on renvoie l'existant et ses liens.
  select b.id, b.rescheduled_from_id, i.id, i.prospect_id, i.status
    into v_booking_id, v_from_id, v_inquiry_id, v_prospect_id, v_inquiry_status
  from public.bookings b
  join public.inquiries i on i.id = b.inquiry_id
  where b.cal_uid = v_cal_uid;

  if found then
    select r.id into v_replaced_id
    from public.inquiries r
    where r.replaced_by_id = v_inquiry_id
    order by r.received_at desc
    limit 1;
    return query select v_prospect_id, v_inquiry_id, v_booking_id, v_inquiry_status, false, 'existing'::text,
      v_replaced_id, v_from_id;
    return;
  end if;

  -- rescheduled : même demande, nouvelle réservation.
  if v_reschedule_uid is not null and v_reschedule_uid <> v_cal_uid then
    select b.id, i.id, i.prospect_id, i.status, i.is_active
      into v_from_id, v_inquiry_id, v_prospect_id, v_inquiry_status, v_from_active
    from public.bookings b
    join public.inquiries i on i.id = b.inquiry_id
    where b.cal_uid = v_reschedule_uid
    for update of b, i;

    if found and v_from_active then
      update public.bookings b
         set closed_reason = coalesce(b.closed_reason, 'rescheduled'),
             closed_at = coalesce(b.closed_at, now()),
             status = 'cancelled'
       where b.id = v_from_id;

      insert into public.bookings (inquiry_id, cal_uid, ical_uid, start_at, end_at, meeting_url, status, rescheduled_from_id)
      values (
        v_inquiry_id,
        v_cal_uid,
        nullif(btrim(p_input ->> 'ical_uid'), ''),
        (p_input ->> 'start_at')::timestamptz,
        (p_input ->> 'end_at')::timestamptz,
        nullif(btrim(p_input ->> 'meeting_url'), ''),
        v_status,
        v_from_id
      )
      returning id into v_booking_id;

      return query select v_prospect_id, v_inquiry_id, v_booking_id, v_inquiry_status, true, 'rescheduled'::text,
        null::uuid, v_from_id;
      return;
    end if;

    -- Réservation d'origine inconnue ou d'une demande déjà remplacée :
    -- traitée comme une nouvelle demande.
    v_from_id := null;
    v_inquiry_id := null;
  end if;

  -- created : nouvelle demande.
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

  select i.id into v_replaced_id
  from public.inquiries i
  where i.prospect_id = v_prospect_id
    and i.is_active
  for update;

  if v_replaced_id is not null then
    update public.inquiries set is_active = false where id = v_replaced_id;
  end if;

  insert into public.inquiries (prospect_id, source, answers, consent_at, received_at)
  values (
    v_prospect_id,
    (p_input ->> 'source')::public.inquiry_source,
    coalesce(p_input -> 'answers', '{}'::jsonb),
    (p_input ->> 'consent_at')::timestamptz,
    coalesce((p_input ->> 'received_at')::timestamptz, now())
  )
  returning id, status into v_inquiry_id, v_inquiry_status;

  if v_replaced_id is not null then
    -- Rendez-vous à venir de la demande remplacée : à annuler dans Cal.com.
    update public.bookings b
       set closed_reason = 'replaced',
           closed_at = now()
     where b.inquiry_id = v_replaced_id
       and b.closed_reason is null
       and b.start_at > now();
    get diagnostics v_closed_count = row_count;

    update public.inquiries i
       set replaced_by_id = v_inquiry_id,
           status = case when v_closed_count > 0 then 'replaced'::public.inquiry_status else i.status end
     where i.id = v_replaced_id;
  end if;

  insert into public.bookings (inquiry_id, cal_uid, ical_uid, start_at, end_at, meeting_url, status)
  values (
    v_inquiry_id,
    v_cal_uid,
    nullif(btrim(p_input ->> 'ical_uid'), ''),
    (p_input ->> 'start_at')::timestamptz,
    (p_input ->> 'end_at')::timestamptz,
    nullif(btrim(p_input ->> 'meeting_url'), ''),
    v_status
  )
  returning id into v_booking_id;

  return query select v_prospect_id, v_inquiry_id, v_booking_id, v_inquiry_status, true, 'created'::text,
    v_replaced_id, null::uuid;
end;
$$;

comment on function public.ingest_booking_request(jsonb) is
  'Ingestion atomique et idempotente d''une réservation Cal.com : nouvelle demande, décalage ou réservation déjà connue.';

-- ---------------------------------------------------------------------------
-- Fermeture d'une réservation (webhooks d'annulation, effets Cal.com)
-- ---------------------------------------------------------------------------
--
-- Idempotente : l'intention déjà posée est conservée (le webhook
-- BOOKING_CANCELLED qui suit une annulation faite par Scout ne change rien),
-- le statut Cal.com est aligné. Aucune ligne si l'uid est inconnu.

create function public.close_booking(
  p_cal_uid text,
  p_reason public.booking_closed_reason,
  p_status public.booking_status default 'cancelled'
)
returns table (
  booking_id uuid,
  inquiry_id uuid,
  closed_reason public.booking_closed_reason,
  newly_closed boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_inquiry_id uuid;
  v_previous public.booking_closed_reason;
begin
  select b.id, b.inquiry_id, b.closed_reason
    into v_id, v_inquiry_id, v_previous
  from public.bookings b
  where b.cal_uid = p_cal_uid
  for update;

  if not found then
    return;
  end if;

  update public.bookings b
     set closed_reason = coalesce(b.closed_reason, p_reason),
         closed_at = coalesce(b.closed_at, now()),
         status = p_status
   where b.id = v_id;

  return query select v_id, v_inquiry_id, coalesce(v_previous, p_reason), v_previous is null;
end;
$$;

comment on function public.close_booking(text, public.booking_closed_reason, public.booking_status) is
  'Fermeture idempotente d''une réservation : intention conservée si déjà posée, statut Cal.com aligné.';

-- ---------------------------------------------------------------------------
-- Résolution d'un avis (clic Telegram, défaut à l'échéance)
-- ---------------------------------------------------------------------------
--
-- Verrouille l'avis, puis met à jour l'avis et la demande dans la même
-- transaction : un seul gagnant. Issues :
-- - resolved : décision enregistrée (accepted, refused, default) ;
-- - already_resolved : un autre l'a emporté (resolution = la sienne) ;
-- - cancelled : réservation fermée ou demande plus en doute, l'avis est clos ;
-- - not_due / mismatch : défaut demandé avant l'échéance ou sur une autre
--   réservation, rien n'est fait ;
-- - not_found.
--
-- Un refus reprend le motif proposé par l'analyse (sinon `other`) et
-- l'alternative enregistrée avec le doute (sinon les ressources gratuites).

create function public.resolve_review(
  p_prompt_id uuid,
  p_resolution public.prompt_resolution,
  p_booking_id uuid default null
)
returns table (
  outcome text,
  resolution public.prompt_resolution,
  inquiry_id uuid,
  booking_id uuid
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_prompt public.consultant_prompts%rowtype;
  v_inquiry_status public.inquiry_status;
  v_closed public.booking_closed_reason;
begin
  select * into v_prompt
  from public.consultant_prompts p
  where p.id = p_prompt_id
    and p.kind = 'review'
  for update;

  if not found then
    return query select 'not_found'::text, null::public.prompt_resolution, null::uuid, null::uuid;
    return;
  end if;

  if v_prompt.resolution is not null then
    return query select 'already_resolved'::text, v_prompt.resolution, v_prompt.inquiry_id, v_prompt.booking_id;
    return;
  end if;

  if p_resolution = 'default' then
    if p_booking_id is distinct from v_prompt.booking_id then
      return query select 'mismatch'::text, null::public.prompt_resolution, v_prompt.inquiry_id, v_prompt.booking_id;
      return;
    end if;
    if v_prompt.due_at > now() then
      return query select 'not_due'::text, null::public.prompt_resolution, v_prompt.inquiry_id, v_prompt.booking_id;
      return;
    end if;
  end if;

  select i.status into v_inquiry_status
  from public.inquiries i
  where i.id = v_prompt.inquiry_id
  for update;

  select b.closed_reason into v_closed
  from public.bookings b
  where b.id = v_prompt.booking_id
  for update;

  if p_resolution = 'cancelled' or v_closed is not null or v_inquiry_status is distinct from 'in_review' then
    update public.consultant_prompts p
       set resolution = 'cancelled', resolved_at = now()
     where p.id = p_prompt_id;
    return query select 'cancelled'::text, 'cancelled'::public.prompt_resolution, v_prompt.inquiry_id, v_prompt.booking_id;
    return;
  end if;

  if p_resolution = 'refused' then
    update public.inquiries i
       set status = 'not_qualified',
           decided_by = 'consultant',
           decided_at = now(),
           reason_code = coalesce(i.reason_code, 'other'),
           alternative = coalesce(i.alternative, 'free_resources')
     where i.id = v_prompt.inquiry_id;
  else
    update public.inquiries i
       set status = 'qualified',
           decided_by = case when p_resolution = 'default' then 'default' else 'consultant' end::public.decision_author,
           decided_at = now(),
           alternative = null
     where i.id = v_prompt.inquiry_id;
  end if;

  update public.consultant_prompts p
     set resolution = p_resolution, resolved_at = now()
   where p.id = p_prompt_id;

  return query select 'resolved'::text, p_resolution, v_prompt.inquiry_id, v_prompt.booking_id;
end;
$$;

comment on function public.resolve_review(uuid, public.prompt_resolution, uuid) is
  'Résolution atomique d''un avis (un seul gagnant) et décision de la demande.';

-- ---------------------------------------------------------------------------
-- Sécurité : RLS sans policy, aucun droit pour anon ni authenticated
-- ---------------------------------------------------------------------------

alter table public.consultant_prompts enable row level security;

revoke all on table public.consultant_prompts from anon, authenticated;
grant select, insert, update, delete on table public.consultant_prompts to service_role;

revoke execute on function public.ingest_booking_request(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_booking_request(jsonb) to service_role;

revoke execute on function public.close_booking(text, public.booking_closed_reason, public.booking_status)
  from public, anon, authenticated;
grant execute on function public.close_booking(text, public.booking_closed_reason, public.booking_status) to service_role;

revoke execute on function public.resolve_review(uuid, public.prompt_resolution, uuid) from public, anon, authenticated;
grant execute on function public.resolve_review(uuid, public.prompt_resolution, uuid) to service_role;
