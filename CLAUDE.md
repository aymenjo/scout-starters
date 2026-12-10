# CLAUDE.md

Ce fichier guide Claude Code (claude.ai/code) lorsqu'il travaille sur le code de ce dépôt.

Scout : service sans interface qui qualifie les demandes d'appel découverte d'un consultant (Cal.com → Claude → email / Telegram).

- Besoin et règles métier : `docs/PRD.md`
- Architecture, schéma, événements, règles temporelles et phases : `docs/PLAN.md`

État : phase 1 (le tri automatique) en prod sur Next.js 16 (route handlers uniquement), Supabase, Inngest et Vercel. Phases 2 (le consultant dans la boucle) et 3 (avant, après, et le filet) développées, mises en service à faire ; écarts ouverts et gestes de mise en service dans `docs/PLAN.md`.

## Commandes

- `npm run dev` : serveur Next.js (:3000)
- `npm run dev:inngest` : serveur de dev Inngest (:8288), relié à `/api/inngest`
- `npm run lint`, `npm run typecheck`, `npm test` (Vitest, sans réseau ni base), `npm run build`
- `npm run check` : contrôles rapides (lint + types + tests unitaires)
- `npm run test:e2e` : tests de bout en bout (`e2e/`, un fichier par critère du PLAN) ; lance sa propre pile (next dev + Inngest dev, mode simulé, doute à 30 s / 90 s), Supabase local requis, ports 3000 et 8288 libres. Voir `docs/VERIFICATION.md`
- `npm run replay:cal -- <fixture> [--fresh] [--start-in <durée>] [--duration <durée>] [--direct] [--email <adresse>] [--bad-signature]`, `-- --cancel <uid>`, `-- --reschedule-of <uid> [--auto-confirmed]` : rejoue un payload Cal.com signé sur le webhook local (fixtures dans `test/fixtures/cal/`, formulaires `form*` compris ; `--direct` : event « Rendez-vous direct »)
- `npm run replay:telegram -- accept|refuse|absent|pertinent|pas-pertinent <promptId> [--bad-secret]` : simule un clic du consultant sur Telegram (avis ou présence)
- `npm run recap -- [--previous-week] [--from <iso>] [--to <iso>] [--request-id <id>]` : demande un récap (`scout/recap.requested`)
- `npx supabase start` / `npx supabase stop` : environnement local (Studio :54323, Mailpit :54324)
- `npx supabase migration new <nom>` : nouvelle migration dans `supabase/migrations`
- `npx supabase db reset` : reconstruit la base locale
- `npm run test:db` (`npx supabase test db`) : tests pgTAP des fonctions SQL (`supabase/tests`, en local seulement)
- `npm run db:types` : régénère `src/lib/db/database.types.ts` après une migration

En local : `.env.local` avec `CAL_API_MODE=fake`, `ANALYZER_MODE=fake`, `EMAIL_TRANSPORT=smtp`, `TELEGRAM_MODE=fake`, `CAL_DIRECT_EVENT_TYPE_ID=7654321` (voir `.env.example`). L'analyseur simulé lit un marqueur dans le besoin (`[qualifie]`, `[non-qualifie:<motif>]`, `[doute]`, `[echec]`) ; la fiche simulée, `[fiche-echec]` dans le besoin et un site contenant « injoignable ». Durées du doute raccourcies : `REVIEW_RELAUNCH_MINUTES=1 REVIEW_TIMEOUT_MINUTES=3`.

## Repères

- Parcours du tri : `src/app/api/webhooks/cal/route.ts` → événement `cal/booking.requested` → `src/lib/inngest/functions/triage-booking.ts` → `src/lib/triage/triage.ts` (ingestion, puis règle des cas évidents, rendez-vous direct ou analyse et règle d'absence, décision, puis `scout/inquiry.changed`). Formulaire de routage : `cal/form.submitted` → `src/lib/screening/form.ts`.
- Effets vers l'extérieur : uniquement `src/lib/reconcile/` (`nextActions` pur, exécuteur par passes). Annulations et décalages : `src/lib/booking/changes.ts`. Doute : `src/lib/review/timer.ts` et `src/app/api/webhooks/telegram/route.ts`. Rappels : `src/lib/reminders/`. Fiche : `src/lib/brief/`. Présence : `src/lib/attendance/`. Récap : `src/lib/recap/`. Désinscription : `src/lib/optout/`.
- Règles pures : `src/lib/domain/decision.ts` (décision), `src/lib/domain/screening.ts` (cas évidents), `src/lib/domain/schedule.ts` (échéances, rappels, fiche), `src/lib/recap/stats.ts` (chiffres du récap). Analyse : `src/lib/analyzer/`. API Cal.com : `src/lib/cal/api.ts` et `actions.ts` (« déjà dans cet état »). Telegram : `src/lib/telegram/`.
- Les parcours prennent un `StepRunner` (`src/lib/inngest/steps.ts`) : testés sans Inngest avec la base en mémoire de `test/support/` (même sémantique que les fonctions SQL).
- Configuration métier versionnée : `src/config/` (consultant, champs de réservation Cal.com et du formulaire de routage, critères de qualification, cas évidents, motifs de refus transmis à Cal.com, email « Repêcher »).
- Next.js 16 : lire `node_modules/next/dist/docs/` avant d'écrire du code Next (voir `AGENTS.md`).

## Invariants (détails dans PLAN.md)

- Tout email passe par la passerelle unique (consentement, désinscription, clé d'idempotence).
- Aucun envoi en double, ni après une annulation, un décalage, un remplacement ou une désinscription.
- Les faits d'abord, les effets ensuite : écritures SQL atomiques, puis `scout/inquiry.changed` ; seul le réconciliateur agit vers l'extérieur, et chaque effet fait est marqué en base.
- RLS activée sur toutes les tables, sans policy ; accès à la base côté serveur uniquement, avec la clé service role.
- Doute ou échec d'analyse : jamais de refus automatique.
- Les événements Inngest ne portent que des identifiants ; les données personnelles restent en base.

## Définition de done

- Une phase du PLAN n'est terminée que lorsque `/verifie` est vert.
- N'annonce jamais « c'est fait » sans le rapport de vérification.
- On corrige le code, jamais un test pour le faire passer.
