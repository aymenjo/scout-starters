-- Fonctions SQL de la phase 2 : ingestion (trois modes, rejouée deux fois),
-- fermeture d'une réservation, résolution d'un avis, réservation ouverte
-- unique. En local : `npx supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(45);

create function pg_temp.booking_input(
  p_email text,
  p_uid text,
  p_reschedule_uid text default null,
  p_start interval default interval '3 days',
  p_status text default null
)
returns jsonb
language sql
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'email', p_email,
    'name', 'Prospect Test',
    'company', 'ACME',
    'role', 'Dirigeant',
    'source', 'booking',
    'answers', '{}'::jsonb,
    'consent_at', now(),
    'received_at', now(),
    'cal_uid', p_uid,
    'ical_uid', p_uid || '@Cal.com',
    'start_at', now() + p_start,
    'end_at', now() + p_start + interval '30 minutes',
    'reschedule_uid', p_reschedule_uid,
    'status', p_status
  ));
$$;

create function pg_temp.inquiry_of(p_uid text)
returns uuid
language sql
as $$ select inquiry_id from public.bookings where cal_uid = p_uid $$;

create function pg_temp.booking_of(p_uid text)
returns uuid
language sql
as $$ select id from public.bookings where cal_uid = p_uid $$;

-- ---------------------------------------------------------------------------
-- created, puis rejouée : existing
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select mode, created, replaced_inquiry_id, rescheduled_from_id
       from ingest_booking_request(pg_temp.booking_input('alice@exemple.fr', 'uid-a1')) $$,
  $$ values ('created'::text, true, null::uuid, null::uuid) $$,
  'première ingestion : created'
);

select results_eq(
  $$ select mode, created, inquiry_id, booking_id
       from ingest_booking_request(pg_temp.booking_input('ALICE@exemple.fr', 'uid-a1')) $$,
  $$ values ('existing'::text, false, pg_temp.inquiry_of('uid-a1'), pg_temp.booking_of('uid-a1')) $$,
  'rejouée : existing, mêmes lignes'
);

select is(
  (select count(*)::int from inquiries i join prospects p on p.id = i.prospect_id where lower(p.email) = 'alice@exemple.fr'),
  1,
  'rejouée : une seule demande'
);

select is(
  (select status::text from bookings where cal_uid = 'uid-a1'),
  'pending',
  'réservation en attente par défaut'
);

-- ---------------------------------------------------------------------------
-- created : la demande active précédente est remplacée
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select mode, replaced_inquiry_id
       from ingest_booking_request(pg_temp.booking_input('alice@exemple.fr', 'uid-a2', p_start => interval '5 days')) $$,
  $$ values ('created'::text, pg_temp.inquiry_of('uid-a1')) $$,
  'deuxième réservation : created, demande précédente remplacée'
);

select results_eq(
  $$ select status::text, is_active, replaced_by_id from inquiries where id = pg_temp.inquiry_of('uid-a1') $$,
  $$ values ('replaced'::text, false, pg_temp.inquiry_of('uid-a2')) $$,
  'demande précédente : replaced, inactive, liée à la nouvelle'
);

select results_eq(
  $$ select closed_reason::text, status::text, closed_at is not null from bookings where cal_uid = 'uid-a1' $$,
  $$ values ('replaced'::text, 'pending'::text, true) $$,
  'réservation précédente : fermée (remplacée), statut Cal.com inchangé (à annuler)'
);

select is(
  (select count(*)::int from inquiries i join prospects p on p.id = i.prospect_id
    where lower(p.email) = 'alice@exemple.fr' and i.is_active),
  1,
  'une seule demande active'
);

select results_eq(
  $$ select mode, replaced_inquiry_id
       from ingest_booking_request(pg_temp.booking_input('alice@exemple.fr', 'uid-a2', p_start => interval '5 days')) $$,
  $$ values ('existing'::text, pg_temp.inquiry_of('uid-a1')) $$,
  'remplaçante rejouée : existing, le lien vers la demande remplacée est renvoyé'
);

select is(
  (select status::text from inquiries where id = pg_temp.inquiry_of('uid-a1')),
  'replaced',
  'remplaçante rejouée : rien ne change'
);

-- Un rendez-vous passé n'est jamais remplacé.
select lives_ok(
  $$ select * from ingest_booking_request(pg_temp.booking_input('bruno@exemple.fr', 'uid-b1', p_start => interval '-2 days')) $$,
  'rendez-vous passé ingéré'
);
select lives_ok(
  $$ select * from ingest_booking_request(pg_temp.booking_input('bruno@exemple.fr', 'uid-b2')) $$,
  'nouvelle réservation après un rendez-vous passé'
);
select results_eq(
  $$ select i.status::text, i.is_active, i.replaced_by_id, b.closed_reason::text
       from inquiries i join bookings b on b.inquiry_id = i.id where b.cal_uid = 'uid-b1' $$,
  $$ values ('pending'::text, false, pg_temp.inquiry_of('uid-b2'), null::text) $$,
  'rendez-vous passé : demande désactivée et liée, mais ni remplacée ni fermée'
);

-- ---------------------------------------------------------------------------
-- rescheduled : même demande, nouvelle réservation
-- ---------------------------------------------------------------------------

select lives_ok(
  $$ select * from ingest_booking_request(pg_temp.booking_input('chloe@exemple.fr', 'uid-c1')) $$,
  'réservation à décaler ingérée'
);

select results_eq(
  $$ select mode, created, inquiry_id, rescheduled_from_id
       from ingest_booking_request(pg_temp.booking_input('chloe@exemple.fr', 'uid-c2', 'uid-c1', interval '4 days')) $$,
  $$ values ('rescheduled'::text, true, pg_temp.inquiry_of('uid-c1'), pg_temp.booking_of('uid-c1')) $$,
  'décalage : rescheduled, même demande, lien vers l''ancienne réservation'
);

select results_eq(
  $$ select closed_reason::text, status::text from bookings where cal_uid = 'uid-c1' $$,
  $$ values ('rescheduled'::text, 'cancelled'::text) $$,
  'ancienne réservation : fermée (décalée), annulée par Cal.com'
);

select results_eq(
  $$ select closed_reason::text, status::text, rescheduled_from_id from bookings where cal_uid = 'uid-c2' $$,
  $$ values (null::text, 'pending'::text, pg_temp.booking_of('uid-c1')) $$,
  'nouvelle réservation : ouverte, en attente'
);

select results_eq(
  $$ select mode, rescheduled_from_id
       from ingest_booking_request(pg_temp.booking_input('chloe@exemple.fr', 'uid-c2', 'uid-c1', interval '4 days')) $$,
  $$ values ('existing'::text, pg_temp.booking_of('uid-c1')) $$,
  'décalage rejoué : existing, le lien vers l''ancienne réservation est renvoyé'
);

select is(
  (select count(*)::int from inquiries i join prospects p on p.id = i.prospect_id where lower(p.email) = 'chloe@exemple.fr'),
  1,
  'décalage : toujours une seule demande'
);

select results_eq(
  $$ select mode from ingest_booking_request(
       pg_temp.booking_input('chloe@exemple.fr', 'uid-c3', 'uid-c2', interval '6 days', 'accepted')) $$,
  $$ values ('rescheduled'::text) $$,
  'décalage confirmé d''office (BOOKING_RESCHEDULED)'
);
select is(
  (select status::text from bookings where cal_uid = 'uid-c3'),
  'accepted',
  'décalage confirmé d''office : réservation acceptée'
);

select results_eq(
  $$ select mode, rescheduled_from_id
       from ingest_booking_request(pg_temp.booking_input('denis@exemple.fr', 'uid-d1', 'uid-inconnu')) $$,
  $$ values ('created'::text, null::uuid) $$,
  'décalage d''une réservation inconnue : nouvelle demande'
);

select throws_ok(
  $$ select * from ingest_booking_request(pg_temp.booking_input('denis@exemple.fr', 'uid-d9', p_status => 'cancelled')) $$,
  '22023',
  null,
  'statut d''ingestion autre que pending ou accepted refusé'
);

-- ---------------------------------------------------------------------------
-- Une seule réservation ouverte par demande
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ insert into bookings (inquiry_id, cal_uid, start_at, end_at)
     values (pg_temp.inquiry_of('uid-d1'), 'uid-d2', now() + interval '1 day', now() + interval '1 day 30 minutes') $$,
  '23505',
  null,
  'deuxième réservation ouverte sur la même demande refusée'
);

select lives_ok(
  $$ insert into bookings (inquiry_id, cal_uid, start_at, end_at, closed_reason, closed_at, status)
     values (pg_temp.inquiry_of('uid-d1'), 'uid-d3', now() + interval '1 day', now() + interval '1 day 30 minutes',
             'cancelled', now(), 'cancelled') $$,
  'une réservation fermée de plus est acceptée'
);

-- ---------------------------------------------------------------------------
-- close_booking
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select closed_reason::text, newly_closed from close_booking('uid-d1', 'cancelled') $$,
  $$ values ('cancelled'::text, true) $$,
  'fermeture : nouvelle'
);

select results_eq(
  $$ select closed_reason::text, newly_closed from close_booking('uid-a1', 'cancelled') $$,
  $$ values ('replaced'::text, false) $$,
  'écho d''une annulation faite par Scout : l''intention (remplacée) est conservée'
);

select is(
  (select status::text from bookings where cal_uid = 'uid-a1'),
  'cancelled',
  'écho : statut Cal.com aligné'
);

select results_eq(
  $$ select closed_reason::text, newly_closed from close_booking('uid-d1', 'replaced', 'cancelled') $$,
  $$ values ('cancelled'::text, false) $$,
  'fermeture rejouée : sans effet'
);

select is_empty(
  $$ select * from close_booking('uid-jamais-vu', 'cancelled') $$,
  'uid inconnu : aucune ligne'
);

-- ---------------------------------------------------------------------------
-- resolve_review
-- ---------------------------------------------------------------------------

create function pg_temp.review(p_email text, p_uid text, p_due interval, p_reason_code text, p_alternative text)
returns uuid
language plpgsql
as $$
declare
  v_prompt uuid;
begin
  perform * from public.ingest_booking_request(pg_temp.booking_input(p_email, p_uid));
  update public.inquiries
     set status = 'in_review',
         reason_code = p_reason_code::public.reason_code,
         alternative = p_alternative::public.alternative_kind
   where id = pg_temp.inquiry_of(p_uid);
  insert into public.consultant_prompts (kind, inquiry_id, booking_id, due_at)
  values ('review', pg_temp.inquiry_of(p_uid), pg_temp.booking_of(p_uid), now() + p_due)
  returning id into v_prompt;
  return v_prompt;
end;
$$;

create temp table prompts (name text primary key, id uuid);
insert into prompts values
  ('accept', pg_temp.review('eva@exemple.fr', 'uid-e1', interval '1 hour', 'start_too_far', 'come_back_later')),
  ('refuse', pg_temp.review('fanny@exemple.fr', 'uid-f1', interval '1 hour', null, null)),
  ('default', pg_temp.review('gael@exemple.fr', 'uid-g1', interval '-1 minute', 'unclear_need', 'free_resources')),
  ('closed', pg_temp.review('hugo@exemple.fr', 'uid-h1', interval '1 hour', null, 'free_resources'));

select throws_ok(
  $$ insert into consultant_prompts (kind, inquiry_id, booking_id, due_at)
     values ('review', pg_temp.inquiry_of('uid-e1'), pg_temp.booking_of('uid-e1'), now()) $$,
  '23505',
  null,
  'un seul avis par réservation'
);

select results_eq(
  $$ select outcome, resolution from resolve_review((select id from prompts where name = 'accept'), 'default', pg_temp.booking_of('uid-e1')) $$,
  $$ values ('not_due'::text, null::prompt_resolution) $$,
  'défaut avant l''échéance : rien'
);

select results_eq(
  $$ select outcome, resolution::text from resolve_review((select id from prompts where name = 'accept'), 'accepted') $$,
  $$ values ('resolved'::text, 'accepted'::text) $$,
  'accepter : résolu'
);

select results_eq(
  $$ select status::text, decided_by::text, decided_at is not null, alternative::text
       from inquiries where id = pg_temp.inquiry_of('uid-e1') $$,
  $$ values ('qualified'::text, 'consultant'::text, true, null::text) $$,
  'accepter : demande qualifiée par le consultant'
);

select results_eq(
  $$ select outcome, resolution::text from resolve_review((select id from prompts where name = 'accept'), 'refused') $$,
  $$ values ('already_resolved'::text, 'accepted'::text) $$,
  'second clic : déjà traité, la première réponse l''emporte'
);

select is(
  (select status::text from inquiries where id = pg_temp.inquiry_of('uid-e1')),
  'qualified',
  'second clic : demande inchangée'
);

select results_eq(
  $$ select outcome from resolve_review((select id from prompts where name = 'refuse'), 'refused') $$,
  $$ values ('resolved'::text) $$,
  'refuser : résolu'
);

select results_eq(
  $$ select status::text, decided_by::text, reason_code::text, alternative::text
       from inquiries where id = pg_temp.inquiry_of('uid-f1') $$,
  $$ values ('not_qualified'::text, 'consultant'::text, 'other'::text, 'free_resources'::text) $$,
  'refuser sans motif proposé : motif other, ressources gratuites'
);

select results_eq(
  $$ select outcome from resolve_review((select id from prompts where name = 'default'), 'default', pg_temp.booking_of('uid-e1')) $$,
  $$ values ('mismatch'::text) $$,
  'défaut sur une autre réservation : rien'
);

select results_eq(
  $$ select outcome, resolution::text from resolve_review((select id from prompts where name = 'default'), 'default', pg_temp.booking_of('uid-g1')) $$,
  $$ values ('resolved'::text, 'default'::text) $$,
  'défaut à l''échéance : résolu'
);

select results_eq(
  $$ select status::text, decided_by::text from inquiries where id = pg_temp.inquiry_of('uid-g1') $$,
  $$ values ('qualified'::text, 'default'::text) $$,
  'défaut : demande qualifiée par défaut'
);

select lives_ok($$ select * from close_booking('uid-h1', 'cancelled') $$, 'réservation en doute annulée');

select results_eq(
  $$ select outcome, resolution::text from resolve_review((select id from prompts where name = 'closed'), 'accepted') $$,
  $$ values ('cancelled'::text, 'cancelled'::text) $$,
  'réservation fermée : l''avis est clos sans décision'
);

select is(
  (select status::text from inquiries where id = pg_temp.inquiry_of('uid-h1')),
  'in_review',
  'réservation fermée : demande inchangée'
);

select results_eq(
  $$ select outcome from resolve_review('00000000-0000-0000-0000-000000000000', 'accepted') $$,
  $$ values ('not_found'::text) $$,
  'avis inconnu'
);

select * from finish();
rollback;
