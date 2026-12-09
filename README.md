# Scout

Scout qualifie les demandes d'appel découverte avant qu'elles n'arrivent dans l'agenda du consultant.

C'est un service sans interface. Le prospect ne voit que le lien de prise de rendez-vous Cal.com, puis des emails. Le consultant ne reçoit que des notifications sur Telegram.

## Statut

Phase 1 (le tri automatique) en production sur Vercel depuis le 2026-11-25. Phase 2 (le consultant dans la boucle) terminée et vérifiée en local le 2026-11-26, mise en service à faire (voir [docs/PLAN.md](docs/PLAN.md)). Cal.com garde ses emails au prospect, et ceux de Scout partent de l'expéditeur de test Resend, qui ne livre qu'à l'adresse du compte. Phase 3 à venir.

## Comment ça marche

1. Le prospect remplit le formulaire de routage Cal.com : qui il est, budget, démarrage, qui décide, besoin. Les cas évidemment hors cible sont réorientés sans voir l'agenda.
2. Les autres réservent. Le rendez-vous reste en attente et bloque le créneau.
3. Cal.com prévient Scout par un webhook signé, et Claude analyse les réponses.
4. Trois issues possibles :
   - **qualifié** : le rendez-vous est confirmé dans Cal.com, qui prévient le prospect ;
   - **non qualifié** : le créneau est libéré avec un motif bienveillant, et le prospect reçoit un message avec une alternative ;
   - **doute** : le prospect reçoit un email d'attente avec l'heure limite, et le consultant tranche d'un geste sur Telegram. Sans réponse, relance à 4 h puis confirmation par défaut.
5. Ensuite : rappel la veille (« je décale » / « j'annule ») et 1 h avant avec le lien de l'appel. Annulations, décalages, nouvelle réservation du même prospect et désinscription arrêtent ou replanifient les envois, sans doublon.
6. Phase 3 : fiche sur le prospect envoyée au consultant 1 h avant l'appel, suivi de présence, et récap des prospects écartés chaque lundi.

## Stack

- Next.js (App Router, TypeScript) déployé sur Vercel
- Supabase (Postgres)
- Inngest (événements et envois planifiés)
- Claude via `@anthropic-ai/sdk`
- Cal.com (formulaire de routage, API v2, webhooks)
- Telegram (bot du consultant)
- Resend en production, Mailpit en local

## Démarrage local

Prérequis : Node.js et Docker (Docker est nécessaire à `supabase start`).

```bash
npm install            # installe la CLI Supabase (dépendance de dev)
npx supabase start     # démarre l'environnement local
npx supabase stop      # l'arrête
```

| Service  | URL locale                |
| -------- | ------------------------- |
| API      | http://localhost:54321    |
| Postgres | localhost:54322           |
| Studio   | http://localhost:54323    |
| Mailpit  | http://localhost:54324    |

Base de données :

```bash
npx supabase migration new <nom>   # nouvelle migration dans supabase/migrations
npx supabase db reset              # reconstruit la base locale
npx supabase test db               # tests pgTAP des fonctions SQL (supabase/tests)
```

Application, en local (copier `.env.example` en `.env.local`, modes `fake`, Telegram compris) :

```bash
npm run dev            # Next.js sur http://localhost:3000
npm run dev:inngest    # serveur de dev Inngest sur http://localhost:8288
npm test               # tests unitaires (sans réseau ni base)
```

Rejouer un payload Cal.com enregistré (signé avec `CAL_WEBHOOK_SECRET`) :

```bash
npm run replay:cal -- qualified           # confirmé (simulé), rappels planifiés
npm run replay:cal -- startTooFar         # refus, « revenez quand le projet sera mûr »
npm run replay:cal -- budget              # refus, ressources gratuites
npm run replay:cal -- review --fresh      # doute : email d'attente, avis Telegram journalisé
npm run replay:cal -- qualified --fresh   # nouvelle réservation, même prospect : la précédente est annulée
npm run replay:cal -- qualified --fresh --start-in 62m    # rappel du jour dans 2 min
npm run replay:cal -- --reschedule-of <uid>               # décalage à confirmer
npm run replay:cal -- --cancel <uid>                      # annulation
npm run replay:cal -- qualified --bad-signature           # rejeté en 401
```

Simuler un clic du consultant sur Telegram (id de l'avis dans les logs `telegram.fake.send`) :

```bash
npm run replay:telegram -- accept <promptId>
npm run replay:telegram -- refuse <promptId>
```

Pour voir la relance et le défaut en quelques minutes : `REVIEW_RELAUNCH_MINUTES=1 REVIEW_TIMEOUT_MINUTES=3 npm run dev`.

Fixtures : `test/fixtures/cal/` (`qualified`, `startTooFar`, `budget`, `noConsent`, `review`, `analysisFailure`, `cancelled`, `rescheduled`, `requestedReschedule`).

## Structure

```
docs/PRD.md         besoin, user stories, règles métier
docs/PLAN.md        architecture, schéma, événements, règles temporelles, phases
src/app/api/        routes : webhooks Cal.com et Telegram, Inngest, désinscription
src/lib/            tri, réconciliation, minuteur du doute, rappels, analyse, API Cal.com et Telegram, passerelle d'envoi, base
src/config/         configuration métier versionnée (consultant, champs, critères, motifs de refus)
scripts/            garde de config du build, rejeu des webhooks Cal.com et des clics Telegram
test/fixtures/cal/  payloads Cal.com enregistrés
test/support/       base en mémoire et doublures pour les tests
supabase/           configuration Supabase, migrations et tests pgTAP
CLAUDE.md           consignes pour Claude Code
```

## Feuille de route

1. **Le tri automatique** : réception des réservations, analyse, confirmation ou refus, passerelle d'envoi.
2. **Le consultant dans la boucle** (terminée, mise en service à faire) : doutes sur Telegram, rappels, annulations et décalages.
3. **Avant, après, et le filet** : cas évidents, fiche avant l'appel, suivi de présence, récap du lundi.

Détail et critères d'acceptation : [docs/PLAN.md](docs/PLAN.md).

## Garde-fous

- Tout email passe par une passerelle unique, qui vérifie le consentement, gère la désinscription et impose une clé d'idempotence.
- Une seule fonction agit vers l'extérieur (Cal.com, emails de refus, Telegram, minuteurs) : le réconciliateur, qui compare l'état en base au monde extérieur et ne refait jamais un effet déjà fait.
- Aucun envoi en double, ni après une annulation, un décalage, un remplacement ou une désinscription.
- RLS activée sur toutes les tables, sans policy. La base n'est accessible que côté serveur.
- En cas de doute ou d'échec d'analyse, jamais de refus automatique.

Pour le besoin complet, voir [docs/PRD.md](docs/PRD.md).
