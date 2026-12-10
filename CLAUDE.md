# CLAUDE.md

Ce fichier guide Claude Code (claude.ai/code) lorsqu'il travaille sur le code de ce dépôt.

Scout : service sans interface qui qualifie les demandes d'appel découverte d'un consultant (Cal.com → Claude → email / Telegram).

- Besoin et règles métier : `docs/PRD.md`
- Architecture, schéma, événements, règles temporelles et phases : `docs/PLAN.md`

État : phase 1 (le tri automatique) en prod sur Next.js 16 (route handlers uniquement), Supabase, Inngest et Vercel ; écarts ouverts listés dans `docs/PLAN.md`. Phases 2 et 3 à venir.

## Commandes

- `npm run dev` : serveur Next.js (:3000)
- `npm run dev:inngest` : serveur de dev Inngest (:8288), relié à `/api/inngest`
- `npm run lint`, `npm run typecheck`, `npm test` (Vitest, sans réseau ni base), `npm run build`
- `npm run replay:cal -- <fixture> [--fresh] [--email <adresse>] [--bad-signature]` : rejoue un payload Cal.com signé sur le webhook local (fixtures dans `test/fixtures/cal/`)
- `npx supabase start` / `npx supabase stop` : environnement local (Studio :54323, Mailpit :54324)
- `npx supabase migration new <nom>` : nouvelle migration dans `supabase/migrations`
- `npx supabase db reset` : reconstruit la base locale
- `npm run db:types` : régénère `src/lib/db/database.types.ts` après une migration

En local : `.env.local` avec `CAL_API_MODE=fake`, `ANALYZER_MODE=fake`, `EMAIL_TRANSPORT=smtp` (voir `.env.example`). L'analyseur simulé lit un marqueur dans le besoin (`[qualifie]`, `[non-qualifie:<motif>]`, `[doute]`, `[echec]`).

## Repères

- Parcours du tri : `src/app/api/webhooks/cal/route.ts` → événement `cal/booking.requested` → `src/lib/inngest/functions/triage-booking.ts` → orchestration testable dans `src/lib/triage/triage.ts`.
- Règles de décision pures : `src/lib/domain/decision.ts`. Analyse : `src/lib/analyzer/`. API Cal.com : `src/lib/cal/api.ts`.
- Configuration métier versionnée : `src/config/` (consultant, champs de réservation Cal.com, critères de qualification).
- Next.js 16 : lire `node_modules/next/dist/docs/` avant d'écrire du code Next (voir `AGENTS.md`).

## Invariants (détails dans PLAN.md)

- Tout email passe par la passerelle unique (consentement, désinscription, clé d'idempotence).
- Aucun envoi en double, ni après une annulation, un décalage, un remplacement ou une désinscription.
- RLS activée sur toutes les tables, sans policy ; accès à la base côté serveur uniquement, avec la clé service role.
- Doute ou échec d'analyse : jamais de refus automatique.
- Les événements Inngest ne portent que des identifiants ; les données personnelles restent en base.
