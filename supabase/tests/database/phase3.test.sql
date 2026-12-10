-- Fonctions SQL de la phase 3 : écarté du formulaire (idempotence, fenêtre
-- de 24 h, rien d'autre touché), présence après l'appel (un seul gagnant),
-- contraintes. En local : `npx supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(29);

create function pg_temp.webhook(p_name text)
returns uuid
language sql
as $$
  insert into public.webhook_events (source, external_id, trigger_event, raw_body, status)
  values ('cal', 'FORM_SUBMITTED:' || p_name, 'FORM_SUBMITTED', '{}', 'dispatched')
  returning id
$$;

create function pg_temp.screening_input(p_email text, p_webhook uuid, p_received interval default interval '0')
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'webhook_event_id', p_webhook,
    'email', p_email,
    'name', 'Prospect Formulaire',
    'company', 'Formulaire SARL',
    'answers', jsonb_build_object('budget', 'Moins de 3 000 € HT'),
    'consent_at', now(),
    'received_at', now() + p_received,
    'reason_code', 'budget_below_minimum',
    'reason', 'Cas évident : budget « Moins de 3 000 € HT ».',
    'alternative', 'free_resources',
    'analysis', jsonb_build_object('analyzer', 'rules')
  );
$$;

create function pg_temp.booking_input(p_email text, p_uid text, p_start interval default interval '3 days')
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'email', p_email,
    'name', 'Prospect Test',
    'source', 'booking',
    'answers', '{}'::jsonb,
    'consent_at', now(),
    'received_at', now(),
    'cal_uid', p_uid,
    'start_at', now() + p_start,
    'end_at', now() + p_start + interval '30 minutes'
  );
$$;

create function pg_temp.inquiry_of(p_uid text)
returns uuid
language sql
as $$ select inquiry_id from public.bookings where cal_uid = p_uid $$;

create function pg_temp.booking_of(p_uid text)
returns uuid
language sql
as $$ select id from public.bookings where cal_uid = p_uid $$;

create temp table hooks (name text primary key, id uuid);
insert into hooks values
  ('s1', pg_temp.webhook('s1')),
  ('s2', pg_temp.webhook('s2')),
  ('s3', pg_temp.webhook('s3')),
  ('s4', pg_temp.webhook('s4')),
  ('s5', pg_temp.webhook('s5'));

create function pg_temp.hook(p_name text)
returns uuid
language sql
as $$ select id from hooks where name = p_name $$;

-- ---------------------------------------------------------------------------
-- record_screening
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select mode from record_screening(pg_temp.screening_input('ines@exemple.fr', pg_temp.hook('s1'))) $$,
  $$ values ('created'::text) $$,
  'soumission évidente : écarté créé'
);

select results_eq(
  $$ select status::text, source::text, decided_by::text, decided_at is not null, is_active,
            reason_code::text, alternative::text, consent_at is not null
       from inquiries where webhook_event_id = pg_temp.hook('s1') $$,
  $$ values ('screened_out'::text, 'routing_form'::text, 'rule'::text, true, false,
             'budget_below_minimum'::text, 'free_resources'::text, true) $$,
  'écarté : inactif, issu du formulaire, décidé par la règle, avec motif et alternative'
);

select results_eq(
  $$ select mode, inquiry_id from record_screening(pg_temp.screening_input('INES@exemple.fr', pg_temp.hook('s1'))) $$,
  $$ select 'existing'::text, id from inquiries where webhook_event_id = pg_temp.hook('s1') $$,
  'même soumission rejouée : existing, même demande'
);

select results_eq(
  $$ select mode, inquiry_id from record_screening(pg_temp.screening_input('ines@exemple.fr', pg_temp.hook('s2'), interval '2 hours')) $$,
  $$ select 'reused'::text, id from inquiries where webhook_event_id = pg_temp.hook('s1') $$,
  'nouvelle soumission évidente dans les 24 h : écarté existant réutilisé'
);

select is(
  (select count(*)::int from inquiries i join prospects p on p.id = i.prospect_id where lower(p.email) = 'ines@exemple.fr'),
  1,
  'dans les 24 h : toujours un seul écarté'
);

select results_eq(
  $$ select mode from record_screening(pg_temp.screening_input('ines@exemple.fr', pg_temp.hook('s3'), interval '25 hours')) $$,
  $$ values ('created'::text) $$,
  'au-delà de 24 h : nouvel écarté'
);

select is(
  (select count(*)::int from prospects where lower(email) = 'ines@exemple.fr'),
  1,
  'un seul prospect, quelle que soit la casse'
);

-- Un écarté ne touche ni la demande active ni le rendez-vous à venir.
select lives_ok(
  $$ select * from ingest_booking_request(pg_temp.booking_input('jules@exemple.fr', 'uid-j1')) $$,
  'rendez-vous à venir ingéré'
);
update inquiries set status = 'qualified', decided_by = 'scout', decided_at = now()
 where id = pg_temp.inquiry_of('uid-j1');

select results_eq(
  $$ select mode from record_screening(pg_temp.screening_input('jules@exemple.fr', pg_temp.hook('s4'))) $$,
  $$ values ('created'::text) $$,
  'prospect avec un rendez-vous à venir : écarté créé à côté'
);

select results_eq(
  $$ select i.status::text, i.is_active, i.replaced_by_id, b.closed_reason::text
       from inquiries i join bookings b on b.inquiry_id = i.id where b.cal_uid = 'uid-j1' $$,
  $$ values ('qualified'::text, true, null::uuid, null::text) $$,
  'demande active et rendez-vous à venir intacts'
);

-- Une réservation qui suit ne remplace jamais l'écarté.
select results_eq(
  $$ select mode, replaced_inquiry_id from ingest_booking_request(pg_temp.booking_input('kim@exemple.fr', 'uid-k1')) $$,
  $$ values ('created'::text, null::uuid) $$,
  'prospect sans demande active : nouvelle demande, rien de remplacé'
);
select lives_ok(
  $$ select * from record_screening(pg_temp.screening_input('kim@exemple.fr', pg_temp.hook('s5'))) $$,
  'écarté du même prospect'
);
select results_eq(
  $$ select mode, replaced_inquiry_id
       from ingest_booking_request(pg_temp.booking_input('kim@exemple.fr', 'uid-k2', interval '4 days')) $$,
  $$ values ('created'::text, pg_temp.inquiry_of('uid-k1')) $$,
  'réservation suivante : remplace la demande active, pas l''écarté'
);
select results_eq(
  $$ select status::text, is_active, replaced_by_id from inquiries where webhook_event_id = pg_temp.hook('s5') $$,
  $$ values ('screened_out'::text, false, null::uuid) $$,
  'écarté inchangé'
);

select throws_ok(
  $$ select * from record_screening(pg_temp.screening_input('', pg_temp.hook('s5'))) $$,
  '22023',
  null,
  'email manquant refusé'
);

-- ---------------------------------------------------------------------------
-- Contraintes
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ update inquiries set is_active = true where webhook_event_id = pg_temp.hook('s3') $$,
  '23514',
  null,
  'écarté actif refusé'
);

select throws_ok(
  $$ update inquiries
        set status = 'screened_out', reason_code = 'other', alternative = 'free_resources',
            decided_by = 'rule', decided_at = now(), is_active = false
      where id = pg_temp.inquiry_of('uid-k2') $$,
  '23514',
  null,
  'écarté issu d''une réservation refusé'
);

select throws_ok(
  $$ insert into outbound_emails (kind, idempotency_key, recipient, prospect_id)
     values ('consultant_brief', 'brief:test-1', 'consultant', (select id from prospects where lower(email) = 'kim@exemple.fr')) $$,
  '23514',
  null,
  'email au consultant avec un prospect refusé'
);

select throws_ok(
  $$ insert into outbound_emails (kind, idempotency_key, recipient) values ('no_show', 'no_show:test-1', 'prospect') $$,
  '23514',
  null,
  'email au prospect sans prospect refusé'
);

select lives_ok(
  $$ insert into outbound_emails (kind, idempotency_key, recipient, booking_id)
     values ('consultant_brief', 'brief:test-2', 'consultant', pg_temp.booking_of('uid-j1')) $$,
  'email au consultant sans prospect accepté'
);

select is(
  (select recipient::text from outbound_emails where idempotency_key = 'brief:test-2'),
  'consultant',
  'destinataire enregistré'
);

-- ---------------------------------------------------------------------------
-- record_attendance
-- ---------------------------------------------------------------------------

update bookings set status = 'accepted' where cal_uid = 'uid-j1';

create temp table attendance_prompts (name text primary key, id uuid);
with created as (
  insert into consultant_prompts (kind, inquiry_id, booking_id)
  values ('attendance', pg_temp.inquiry_of('uid-j1'), pg_temp.booking_of('uid-j1'))
  returning id
)
insert into attendance_prompts select 'open', id from created;

select throws_ok(
  $$ insert into consultant_prompts (kind, inquiry_id, booking_id)
     values ('attendance', pg_temp.inquiry_of('uid-j1'), pg_temp.booking_of('uid-j1')) $$,
  '23505',
  null,
  'une seule question de présence par réservation'
);

select results_eq(
  $$ select outcome, attendance::text, booking_id
       from record_attendance((select id from attendance_prompts where name = 'open'), 'absent') $$,
  $$ values ('recorded'::text, 'absent'::text, pg_temp.booking_of('uid-j1')) $$,
  'premier clic : présence enregistrée'
);

select results_eq(
  $$ select outcome, attendance::text
       from record_attendance((select id from attendance_prompts where name = 'open'), 'relevant') $$,
  $$ values ('already_recorded'::text, 'absent'::text) $$,
  'second clic : déjà traité, le premier choix est conservé'
);

select results_eq(
  $$ select attendance::text, attendance_recorded_at is not null from bookings where cal_uid = 'uid-j1' $$,
  $$ values ('absent'::text, true) $$,
  'présence et date enregistrées sur la réservation'
);

with created as (
  insert into consultant_prompts (kind, inquiry_id, booking_id)
  values ('attendance', pg_temp.inquiry_of('uid-k2'), pg_temp.booking_of('uid-k2'))
  returning id
)
insert into attendance_prompts select 'closed', id from created;
select lives_ok($$ select * from close_booking('uid-k2', 'cancelled') $$, 'réservation annulée');

select results_eq(
  $$ select outcome, attendance from record_attendance((select id from attendance_prompts where name = 'closed'), 'relevant') $$,
  $$ values ('cancelled'::text, null::attendance) $$,
  'réservation fermée : rien n''est enregistré'
);

select results_eq(
  $$ select outcome from record_attendance('00000000-0000-0000-0000-000000000000', 'absent') $$,
  $$ values ('not_found'::text) $$,
  'question inconnue'
);

-- ---------------------------------------------------------------------------
-- Sécurité
-- ---------------------------------------------------------------------------

select ok(
  (select relrowsecurity from pg_class where oid = 'public.briefs'::regclass),
  'RLS activée sur briefs'
);

select * from finish();
rollback;
