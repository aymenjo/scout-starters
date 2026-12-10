# Vérification : Scout

> Type : API / backend (service sans interface : webhooks Cal.com et Telegram, fonctions Inngest) · Source des parcours : `docs/PLAN.md`

## Lancer l'app

- Prérequis : `npx supabase start` (base locale et Mailpit sur :54324), `.env.local` rempli (voir `.env.example`), ports 3000 et 8288 libres.
- Pour les tests, `npm run test:e2e` lance lui-même la pile et l'arrête à la fin (`e2e/support/global-setup.ts`) :
  - `next dev` (:3000) et le serveur de dev Inngest (:8288) ;
  - Cal.com, Claude (tri et fiche) et Telegram simulés, emails vers Mailpit ;
  - doute raccourci : relance à 30 s, défaut à 90 s.
- Journaux du serveur de la suite : `test-results/e2e/next.log` et `inngest.log`. Telegram et Cal.com simulés n'y laissent qu'une trace (lignes `telegram.fake.*` et `cal.fake.*`), que les tests lisent.
- À la main : `npm run dev` et `npm run dev:inngest`, puis `npm run replay:cal`, `npm run replay:telegram` et `npm run recap` (voir `CLAUDE.md`).
- Les horaires sont pilotés par la réservation : `startIn` et `durationMs` (fiche à début − 1 h avec un rendez-vous à 1 h 01 min 30 s, question de présence avec un créneau de 60 s).
- Emails au consultant (fiche, récap) : tous à la même adresse, retrouvés dans Mailpit par leur Message-ID (`outbound_emails.provider_message_id`).
- Données de test : les fixtures de `test/fixtures/cal/`, avec une adresse neuve `e2e-…@example.test` et un uid neuf par test. Les parcours ne se croisent pas et aucun nettoyage n'est nécessaire.

## Contrôles rapides

- Commande : `npm run check` (lint, types et tests unitaires Vitest, sans réseau ni base)

## Bout en bout

- `npm run test:db` : tests pgTAP des fonctions SQL (Supabase local).
- `npm run test:e2e` : vrais appels HTTP signés sur la pile locale, puis attente bornée de l'état observable (base, Mailpit, journaux du serveur). Jamais de pause aveugle : on interroge l'état, ou on surveille qu'un envoi n'a pas lieu jusqu'à l'heure où il serait parti.
  - Tous les fichiers tournent en parallèle : la suite dure environ 2 min 40, le temps du plus long parcours (le décalage, rappel environ 2 min 30 après la réservation).

## Couverture des parcours

Le PLAN ne numérote pas encore ses critères : `P<phase>-C<n>` désigne la n-ième case de la liste « Critères d'acceptation » de la phase, dans l'ordre.

| Critère | Scénario (résumé) | Test |
|---|---|---|
| P1-C1 | Comptes et services tiers configurés | geste manuel, hors suite |
| P1-C2 | Rejeu d'un payload enregistré → bon email dans Mailpit | `e2e/p1-c2-rejeu-email-mailpit.spec.ts` |
| P1-C3 | Signature invalide rejetée ; doublon → un traitement, un email | `e2e/p1-c3-signature-et-doublon.spec.ts` |
| P1-C4 | Qualifiée → confirmée dans Cal.com (Cal.com prévient le prospect, décision du 2026-11-26) | `e2e/p1-c4-qualifiee-confirmee.spec.ts` |
| P1-C5 | Non qualifiée → refusée avec le motif bienveillant, email avec l'alternative | `e2e/p1-c5-non-qualifiee-refusee.spec.ts` |
| P1-C6 | Échec d'analyse → jamais refusé, confirmé par défaut (auteur `default`) | `e2e/p1-c6-echec-analyse-defaut.spec.ts` |
| P1-C7 | Verdict, raison, auteur et horodatages enregistrés | `e2e/p1-c7-tracabilite-decision.spec.ts` |
| P1-C8 | Aucun email Cal.com n'atteint le prospect | critère abandonné (2026-11-26) |
| P1-C9 | Pas d'email sans consentement ; lien et List-Unsubscribe | `e2e/p1-c9-consentement-et-lien.spec.ts` |
| P1-C10 | Après désinscription (lien ou bouton natif), plus aucun email | `e2e/p1-c10-desinscription.spec.ts` |
| P1-C11 | CI verte, migrations et déploiement au merge, démo en prod | geste manuel, hors suite |
| P2-C1 | Doute → email d'attente, Telegram, Accepter / Refuser, message mis à jour, second clic sans effet | `e2e/p2-c1-avis-accepter-refuser.spec.ts` |
| P2-C2 | Sans réponse : relance si avant l'échéance, défaut à l'échéance | `e2e/p2-c2-relance-et-defaut.spec.ts` |
| P2-C3 | Rappel la veille (absent si réservé moins de 24 h avant) et 1 h avant avec le lien visio | `e2e/p2-c3-rappels.spec.ts` |
| P2-C4 | Annulation → aucun rappel ; décalage → rappels au nouvel horaire, jamais en double | `e2e/p2-c4-annulation-decalage.spec.ts` |
| P2-C5 | 2ᵉ réservation → la 1ʳᵉ annulée dans Cal.com avec ses envois, une seule demande active | `e2e/p2-c5-remplacement.spec.ts` |
| P2-C6 | Désinscription avec rendez-vous : envois annulés, rendez-vous maintenu, consultant prévenu une fois | `e2e/p2-c6-desinscription-rdv-prevu.spec.ts` |
| P2-C7 | Webhook Telegram sans le bon secret rejeté | `e2e/p2-c7-jeton-telegram.spec.ts` |
| P2-C8 | Démo en prod sur le téléphone du consultant | geste manuel, hors suite |
| P2-C9 | Mise en service effectuée | geste manuel, hors suite |
| P3-C1 | 6 motifs évidents → écarté, un seul email avec la bonne alternative, rejeu sans doublon ; « Qui décide » seul et cas non évident → rien ; réservation évidente → `rule`, refus Cal.com | `e2e/p3-c1-cas-evidents.spec.ts` |
| P3-C2 | Fiche au plus tard à début − 55 min, toutes les rubriques, lisible sur téléphone, annonce Telegram ; sans site ou site injoignable → sans partie entreprise, même horaire | `e2e/p3-c2-fiche.spec.ts` |
| P3-C3 | Annulé → aucune fiche ; décalé → seule la nouvelle réservation reçoit la sienne | `e2e/p3-c3-fiche-annulee-decalee.spec.ts` |
| P3-C4 | Question à la fin du créneau (60 s) ; Absent → un seul email ; second clic « Déjà traité » ; Présent → aucun email ; désinscrit → question posée, email refusé | `e2e/p3-c4-presence.spec.ts` |
| P3-C5 | Absent puis nouvelle réservation → doute avec la mention ; rendez-vous direct → confirmé | `e2e/p3-c5-absent-doute.spec.ts` |
| P3-C6 | Récap : écartés du formulaire et refus de Scout listés avec `mailto` et lien brut ; refus du consultant, désinscrit et prospect revenu absents ; chiffres ; semaine vide envoyée | `e2e/p3-c6-recap.spec.ts` |
| P3-C7 | Rendez-vous direct sans réponses → confirmé sans analyse, rappel, fiche avec l'historique du formulaire | `e2e/p3-c7-repecher-direct.spec.ts` |
| P3-C8 | `npm run recap` deux fois → deux récaps ; même `requestId` → un seul | `e2e/p3-c8-recap-manuel.spec.ts` |
| P3-C9 | Mise en service effectuée | geste manuel, hors suite |

Couverture : 23/23 parcours automatisables. Cinq critères sont des gestes manuels (P1-C1, P1-C11, P2-C8, P2-C9, P3-C9) et un a été abandonné (P1-C8) : aucun n'est dans la suite.

Changements de spec (2026-12-10, phase 3) : P1-C7 passe sur la fixture `outOfScope`, refusée par Claude, car la fixture `budget` est désormais un cas évident décidé par la règle (couvert par P3-C1). Le test de route qui attendait `FORM_SUBMITTED` → `ignored` vérifie désormais l'envoi de `cal/form.submitted`.

## Parcours

Voir `docs/PLAN.md`.

## Checklist déclenchée par le diff

<!-- Vide au départ. Ne s'alimente qu'à partir de vrais incidents (/investigue, passe exploratoire, demande de l'utilisateur). -->

### C-1 : un script de `scripts/` voit la configuration de `.env.local`
- **Déclencheur** : un script de `scripts/` qui importe un module lisant l'environnement à sa création (client Inngest `src/lib/inngest/client.ts`, `getEnv`, client Supabase).
- **Vérification** : `.env.local` est chargé avant ces imports (import dynamique après `process.loadEnvFile`), et le script est lancé tel quel, sans variable injectée par le test : `npm run recap` doit afficher son `requestId` sans erreur « event key ».
- **Origine** : passe exploratoire de la phase 3 (2026-12-10) : `npm run recap` échouait, l'e2e P3-C8 injectait `INNGEST_DEV=1` et ne le voyait pas.

## Tests retirés

<!-- Test instable dont la cause reste introuvable, supprimé avec l'accord de l'utilisateur : nom, date, pourquoi. -->

Aucun.
