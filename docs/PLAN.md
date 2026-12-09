# Plan : Scout

> PRD source : `docs/PRD.md`

## Décisions architecturales

Décisions durables qui s'appliquent à toutes les phases :

- **Runtime** : Next.js (App Router, TypeScript) déployé sur Vercel. Aucune interface.
- **Routes** :
  - `POST /api/webhooks/cal` — webhooks Cal.com, signature HMAC vérifiée, dédoublonnage par identifiant d'événement
  - `POST /api/webhooks/telegram` — clics sur les boutons Telegram : secret token vérifié en temps constant, discussion du consultant seulement, dédoublonnage par identifiant de clic
  - `/api/inngest` — point de service Inngest
  - `/api/desinscription?t=…` — route unique : le lien « ne plus être contacté » (GET) et le bouton natif du client mail (en-tête `List-Unsubscribe`, POST) désinscrivent au premier clic et renvoient « C'est noté ». Risque connu : un scanner de messagerie d'entreprise peut pré-cliquer le lien ; si des désinscriptions fantômes apparaissent, ajouter une confirmation en un bouton.
  - Liens « je décale / j'annule » = liens natifs Cal.com ; Scout est informé par webhook.
- **Authentification** : aucun compte utilisateur. Liens d'action = jetons signés HMAC (finalité + sujet + expiration). Base accessible uniquement côté serveur (service role) ; RLS activée sur toutes les tables, sans policy.
- **Schéma** (Postgres, migrations SQL versionnées dans `supabase/migrations`) — modèles clés :
  - `prospects` — email unique (insensible à la casse), identité, entreprise, site, rôle, date de désinscription
  - `inquiries` (demande) — prospect, demande qui la remplace, source (`routing_form` | `booking` | `direct_link`), réponses (jsonb), date de consentement, statut (`screened_out` | `pending` | `qualified` | `not_qualified` | `in_review` | `replaced`), motif, raison, alternative, auteur de la décision (`rule` | `scout` | `consultant` | `default`), horodatages (reçue, décidée, verdict envoyé), indicateur de demande active
  - `bookings` — demande, uid Cal.com unique, réservation d'origine (décalage), début, fin, statut Cal.com (`pending` | `accepted` | `rejected` | `cancelled`, ce que Cal.com a fait), intention de fermeture (`cancelled` | `rescheduled` | `replaced` | `declined`, ce que Scout veut), effets déjà faits (rappels démarrés, fermeture signalée), lien visio, présence (`absent` | `relevant` | `not_relevant`)
  - `consultant_prompts` — sollicitations Telegram (avis, annonce de désinscription, alerte ; présence et annonce de fiche en phase 3) : type, demande, réservation, id du message et de la relance, échéance, relance, minuteur démarré, résolution (`accepted` | `refused` | `default` | `cancelled`), message mis à jour. Un avis et une annonce au plus par réservation
  - `outbound_emails` — type, clé d'idempotence unique, id Resend, statut (`pending` | `sent` | `refused` | `failed` | `rejected`) → garantie « 0 email en double »
  - `webhook_events` — source (`cal` | `telegram`), id externe unique, payload brut
  - Fonctions SQL atomiques : `ingest_booking_request` (nouvelle demande, décalage ou réservation connue ; la demande active précédente est remplacée si son rendez-vous est à venir), `close_booking` (fermeture idempotente), `resolve_review` (un seul gagnant). Testées en pgTAP (`supabase/tests`).
- **Réconciliation : les faits d'abord, les effets ensuite.** Les faits sont des écritures SQL atomiques (ingestion, décision, fermeture d'une réservation, résolution d'un avis) suivies de `scout/inquiry.changed`. Une seule fonction agit vers l'extérieur : `reconcile-inquiry`, une exécution à la fois par demande. Elle relit l'état, calcule les actions avec `nextActions` (pure) et les exécute chacune dans son étape, jusqu'à ce que la demande et le monde extérieur concordent. Chaque effet déjà fait est marqué par un horodatage : aucun événement n'est émis deux fois. Quand Cal.com répond « déjà dans cet état », Scout relit la réservation et aligne la base.
- **Événements Inngest** :
  - Webhooks Cal.com : `cal/booking.requested` (y compris un décalage à confirmer), `cal/booking.cancelled`, `cal/booking.rescheduled` ; `cal/form.submitted` en phase 3.
  - Scout : `scout/inquiry.changed`, `scout/review.requested` (id `review:<bookingId>`), `scout/review.answered`, `scout/booking.confirmed` (id `reminders:<bookingId>`), `scout/booking.closed` (id `closed:<bookingId>`), `scout/prospect.opted_out` (id `opted_out:<prospectId>`), `scout/telegram.setup` (à la main) ; `scout/attendance.recorded` en phase 3.
  - Fonctions : `triage-booking`, `booking-changed`, `reconcile-inquiry`, `review-timer`, `booking-reminders`, `opt-out-notice`, `telegram-setup`. Cron : récap du lundi 8 h (Europe/Paris), phase 3.
  - Les envois planifiés sont annulables : `cancelOn` sur `scout/booking.closed` (par réservation, jamais par demande : un décalage ne tue pas les minuteurs de la nouvelle réservation), `scout/review.answered` et `scout/prospect.opted_out`. Chaque envoi relit l'état avant de partir.
- **Passerelle d'envoi unique** : tout email passe par elle. Elle refuse sans consentement ou après désinscription, impose une clé d'idempotence, ajoute le lien « ne plus être contacté » et les en-têtes List-Unsubscribe, et signe du nom du consultant (vouvoiement). Gabarit HTML simple commun. Transport : Resend en prod, SMTP Mailpit (Supabase local) en dev. Un rejet définitif du fournisseur (`validation_error`, 422) passe l'email en `rejected`, sans nouvel essai, et le parcours continue.
- **Frontières tiers** :
  - **Cal.com** — event type trié `rdv-process-calvaires` en confirmation requise avec blocage des créneaux non confirmés, préavis minimum 4 h, questions sur la page de réservation ; Cal.com garde ses emails au prospect (confirmation, refus avec le motif bienveillant de Scout, annulation), faute d'offre Organizations ; API v2 pour confirmer, refuser, annuler et relire une réservation. Formulaire de routage et event type caché « Rendez-vous direct » : phase 3.
  - **Claude** — SDK `@anthropic-ai/sdk`, modèle `claude-opus-5-5` (variable d'env), verdict en JSON structuré (`qualified` | `not_qualified` | `review` + raison + synthèse + alternative), fiche avec lecture du site public via l'outil serveur `web_fetch`, fallback de refus activé. Analyse impossible → doute.
  - **Telegram** — un bot, un chat (le consultant), boutons inline référant une `consultant_prompts` (`rv:a:<uuid>`, `rv:r:<uuid>`), message mis à jour après décision. Webhook inscrit par `telegram-setup` avec un secret et les seuls clics.
  - **Resend** — expéditeur de test `onboarding@resend.dev`, sans domaine vérifié (décision du 2026-11-26) : il ne livre qu'à l'adresse du compte Resend, les autres envois sont rejetés (`rejected`).
- **Règles temporelles** (UTC en base, affichage Europe/Paris ; `src/lib/domain/schedule.ts`) : échéance d'un doute = min(réception + 24 h, début − 2 h), relance à + 4 h si avant l'échéance ; rappel de la veille = début − 24 h, sauté si réservé moins de 24 h avant ou après début − 23 h ; rappel du jour = début − 1 h, sauté après début − 30 min ; sommeils par tranches de 6 jours au plus ; fiche préparée à début − 3 h et envoyée à début − 1 h ; question de présence à la fin du créneau. Durées du doute réglables en dev (`REVIEW_*_MINUTES`), refusées en prod.
- **Configuration métier versionnée dans le repo** : correspondance options du formulaire → motifs d'écart, ressources gratuites, identité et signature du consultant. Secrets en variables d'env (Vercel / `.env.local`).
- **Tests et CI** : Vitest sur les règles pures (motifs, horaires, jetons, clés d'idempotence) ; tests de bout en bout en local en rejouant des payloads Cal.com et Telegram enregistrés. GitHub Actions sur PR : lint, typecheck, tests unitaires. Au merge sur `main` : `supabase db push` en prod, déploiement Vercel prod, synchronisation Inngest via l'intégration Vercel. Fonctions SQL testées en pgTAP en local (`npx supabase test db`), la CI n'ayant pas de base. Parcours testés sans Inngest grâce à `StepRunner` et à une base en mémoire (`test/support`).
- **Environnements** : local (Supabase Docker, serveur de dev Inngest, Mailpit) et prod. Pas de staging.

---

## Phase 1 : Le tri automatique

**User stories** : US-1, US-3, US-4, US-8, US-9

### Ce qu'on livre

Point de départ : le projet de démarrage Scout (PRD, PLAN, dossier `supabase`). Première étape, la mise en place des comptes et services tiers :

- Projet Supabase prod ; projet Vercel relié au repo GitHub ; app Inngest reliée à Vercel
- Resend : domaine ajouté, vérification DNS lancée en premier (expéditeur de test en attendant)
- Clé API Claude
- Bot Telegram créé, chat_id du consultant récupéré
- Cal.com : formulaire de routage, event type « Appel découverte » (confirmation requise, emails participants coupés), event type caché « Rendez-vous direct », webhook vers `/api/webhooks/cal` (BOOKING_REQUESTED, BOOKING_CANCELLED, BOOKING_RESCHEDULED, FORM_SUBMITTED) avec secret, clé API
- Le lien public actuel du consultant reste inchangé jusqu'à la mise en service (fin de phase 2)

Puis le parcours : le prospect remplit le formulaire de routage Cal.com puis réserve ; la réservation arrive en attente et bloque le créneau. Scout reçoit le webhook signé, enregistre prospect, demande et réservation, fait analyser les réponses par Claude, puis confirme le rendez-vous dans Cal.com et envoie l'email de confirmation (qualifié), ou le refuse — créneau libéré — et envoie un message bienveillant avec l'alternative adaptée : « revenez quand le projet sera mûr » pour un démarrage lointain, les ressources gratuites sinon (non qualifié). En attendant la phase 2, un doute ou une analyse impossible est confirmé par défaut. Tous les emails passent par la passerelle unique ; le lien « ne plus être contacté » désinscrit au premier clic. Le socle (Next.js, migrations, Inngest, CI, déploiement) est posé au passage.

### Critères d'acceptation

- [ ] Comptes et services tiers configurés, secrets en place en local et sur Vercel.
  - Fait le 2026-11-25 : Supabase prod (Paris), secrets GitHub, Vercel (`scout-five-tau.vercel.app`), intégration Inngest, clés Claude, Resend et Cal.com, webhook Cal.com. L'event type de tri est `rdv-process-calvaires` (ID 8039614), avec les questions sur la page de réservation.
  - Reste, pour la mise en service de la phase 2 : bot Telegram et chat_id. Domaine Resend abandonné le 2026-11-26 : Scout garde l'expéditeur de test `onboarding@resend.dev`, qui n'envoie qu'à l'adresse du compte Resend.
  - Reporté en phase 3 : formulaire de routage (réorientation des cas évidents) et event type « Rendez-vous direct » (repêchage).
- [x] En local (`supabase start`, serveur de dev Inngest, `next dev`), rejouer un payload Cal.com enregistré produit le bon email dans Mailpit.
- [x] Un webhook à la signature invalide est rejeté ; un webhook reçu deux fois ne produit qu'un seul traitement et un seul email.
- [x] Réservation qualifiée → confirmée dans Cal.com + email de confirmation au prospect.
- [x] Réservation non qualifiée → refusée dans Cal.com (créneau de nouveau disponible) + email bienveillant avec l'alternative correspondant au motif.
- [x] Doute ou échec d'analyse → confirmé par défaut, auteur `default` enregistré.
- [x] Verdict, raison, auteur et horodatages (reçue, décidée, verdict envoyé) enregistrés pour chaque demande.
- [ ] Aucun email Cal.com n'atteint le prospect.
  - ⚠️ Écart accepté le 2026-11-25 : couper les emails standard d'un event type personnel exige l'offre Cal.com Organizations (l'API v2 répond « Disabling standard booking emails requires an organization »).
  - Tranché le 2026-11-26 : Cal.com garde ses emails. Scout retire son email de confirmation et l'invitation .ics, et transmet à Cal.com un motif de refus bienveillant (le seul message que verra un vrai prospect refusé tant que les emails de Scout partent de l'expéditeur de test). Critère abandonné.
- [x] Aucun email sans consentement enregistré ; 100 % des emails contiennent le lien « ne plus être contacté » et l'en-tête List-Unsubscribe.
- [x] Après un clic sur le lien « ne plus être contacté » ou sur le bouton natif du client mail, plus aucun email n'est envoyé à ce prospect.
- [x] CI verte sur la PR ; au merge, migrations appliquées et Scout déployé en prod. Démo : réservation réelle → email de verdict en moins de 5 minutes.
  - Démo du 2026-11-25 : réservation qualifiée confirmée en 13 s, réservation non qualifiée refusée en 11 s.

## Bloquée par

Aucune — démarrable immédiatement à partir du projet de démarrage.

---

## Phase 2 : Le consultant dans la boucle

**User stories** : US-5, US-6, US-7, US-10 (+ compléments de US-8)

### Décisions (2026-11-26)

1. **Cal.com garde ses emails** (pas d'offre Organizations). Scout retire sa confirmation et le `.ics` ; il n'écrit au prospect que pour l'attente d'un doute, le refus bienveillant et les rappels. Après un décalage, Scout n'envoie pas d'email : il reconfirme dans Cal.com et replanifie les rappels.
2. **Pas de domaine Resend** : expéditeur de test conservé. Un rejet Resend définitif passe l'email en `rejected`, sans nouvel essai, et le parcours continue ; 401, 429 et 5xx restent réessayables.
3. **Motif de refus Cal.com bienveillant** (`src/config/decline-reasons.ts`) : deux textes fixes selon l'alternative, avec le lien, jamais le motif interne. L'annulation d'une réservation remplacée cite la nouvelle réservation.
4. **Doute** : boutons « Accepter » / « Refuser ». « Refuser » reprend le motif proposé par Claude (et son alternative), sinon `other` avec les ressources gratuites.
5. **Message Telegram complet** : identité, créneau, échéance du défaut, raison du doute, réponses fermées, besoin tronqué à 400 caractères, « Si refus : … », puis les boutons.
6. **Pas d'heures calmes.**
7. **Telegram en local** : `TELEGRAM_MODE=fake` (messages journalisés) et `npm run replay:telegram` pour simuler les clics.
8. **Mise en service sans formulaire de routage** : le lien public pointe vers l'event trié `rdv-process-calvaires`, `consultant.bookingUrl` bascule vers cet event, l'ancien event `30min` est masqué.

### Ce qu'on livre

Quand Claude hésite ou que l'analyse échoue, la demande passe en doute : le prospect reçoit un email d'attente qui annonce l'heure limite de réponse, puis le consultant reçoit sur Telegram la demande complète avec deux boutons. « Accepter » confirme le rendez-vous dans Cal.com, qui prévient le prospect ; « Refuser » le refuse avec le motif bienveillant, et Scout envoie son message avec l'alternative. Sans réponse : relance à 4 h (si avant l'échéance), puis confirmation par défaut à l'échéance. Le message Telegram affiche ensuite la décision prise et perd ses boutons ; un second clic répond « Déjà traité ».

Chaque rendez-vous confirmé reçoit un rappel la veille avec les liens Cal.com « je décale » / « j'annule », puis 1 h avant avec le lien de l'appel relu dans Cal.com. Annulation, décalage, remplacement et désinscription arrêtent ou replanifient les envois, sans jamais de doublon ; un décalage est reconfirmé sans nouvelle analyse. Une nouvelle réservation d'un même prospect remplace la précédente, annulée dans Cal.com. Désinscription avec rendez-vous prévu : rendez-vous maintenu, consultant prévenu une fois sur Telegram. Un échec définitif du tri ou d'une action déclenche une alerte Telegram.

### Critères d'acceptation

Vérifiés en local le 2026-11-26 (Cal.com, Claude et Telegram simulés, durées du doute à 1 et 3 min), en plus des tests unitaires et pgTAP :

- [x] Doute → email d'attente avec l'heure limite, puis notification Telegram avec la demande et les boutons ; « Accepter » confirme le rendez-vous dans Cal.com ; « Refuser » le refuse avec le motif bienveillant et envoie le message avec l'alternative ; le message Telegram est mis à jour ; un second clic est sans effet.
- [x] Sans réponse : relance à 4 h (si avant l'échéance), confirmation par défaut à l'échéance.
- [x] Rappel à début − 24 h (absent si réservé moins de 24 h avant) et à début − 1 h avec le lien visio.
- [x] Après une annulation, aucun rappel ; après un décalage, les rappels suivent le nouvel horaire, jamais en double.
- [x] Une 2ᵉ réservation du même prospect annule la 1ʳᵉ dans Cal.com et tous ses envois planifiés ; une seule demande active.
- [x] Désinscription : envois planifiés annulés, rendez-vous maintenu, consultant prévenu sur Telegram.
- [x] Un appel au webhook Telegram sans le bon secret est rejeté.
- [ ] Démo en prod : une réservation en doute donne une notification sur le téléphone du consultant, le clic fonctionne et le message se met à jour.
- [ ] Mise en service effectuée.

### Écarts ouverts

- Payloads Cal.com d'annulation et de décalage : les fixtures `cancelled`, `rescheduled` et `requestedReschedule` sont construites d'après la doc des webhooks Cal.com. À remplacer par des captures réelles anonymisées (une annulation, le décalage d'une réservation en attente, le décalage d'une réservation acceptée), en notant le déclencheur que Cal.com envoie pour un décalage qui exige une confirmation.
- Les emails de Scout n'arrivent qu'à l'adresse du compte Resend (expéditeur de test) ; les autres sont enregistrés `rejected`.

### Mise en service (gestes du consultant)

1. **Avant le merge** : créer le bot avec BotFather et récupérer le `chat_id`, puis saisir directement dans Vercel (production) `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` et `TELEGRAM_WEBHOOK_SECRET` (1 à 256 caractères parmi A-Z, a-z, 0-9, `_` et `-`). Sans elles, la configuration de prod est refusée au démarrage et le webhook Cal.com cesse de répondre.
2. Après le merge et le déploiement : envoyer `scout/telegram.setup` depuis le tableau de bord Inngest, puis faire la démo (réservation en doute → notification → clic).
3. Basculer `consultant.bookingUrl` vers l'event `rdv-process-calvaires` (commit), masquer l'event `30min`, et faire pointer le lien public vers l'event trié.
4. Cocher « Mise en service effectuée ».

## Bloquée par

- Phase 1

---

## Phase 3 : Avant, après, et le filet

**User stories** : US-2, US-11, US-12, US-13

### Ce qu'on livre

Les cas évidents, déjà réorientés à l'écran par Cal.com, sont reconnus par Scout à partir des réponses du formulaire, enregistrés comme écartés avec leur motif, et reçoivent un email reprenant l'alternative. Trois heures avant chaque rendez-vous confirmé, Scout prépare une fiche (réponses, synthèse du besoin, raison du verdict, 3 questions à poser, quelques lignes sur l'entreprise lues sur son site public, historique éventuel), envoyée par email 1 h avant et annoncée sur Telegram. À la fin du créneau, le consultant indique en un geste « Absent » / « Présent – pertinent » / « Présent – pas pertinent » ; « Absent » déclenche un seul email de reprogrammation, et un prospect déjà absent qui réserve à nouveau passe en doute. Chaque lundi, le consultant reçoit un récap des écartés de la semaine avec leur motif et un lien « Repêcher » (réservation directe, confirmée d'office), et les chiffres de la semaine.

### Critères d'acceptation

- [ ] Pour chaque motif (budget, particulier, indépendant seul, plus de 50 personnes, démarrage lointain ou inconnu), un cas évident est enregistré écarté avec le bon motif et reçoit un seul email avec l'alternative ; « Qui décide » n'écarte jamais ; une soumission non évidente ne crée pas d'écarté.
- [ ] Fiche reçue au moins 55 min avant chaque rendez-vous confirmé, lisible sur téléphone, avec toutes ses rubriques ; site absent ou injoignable → fiche sans la partie entreprise, sans retard ; annonce Telegram envoyée.
- [ ] Rendez-vous annulé ou décalé → fiche annulée ou replanifiée.
- [ ] Question de présence à la fin du créneau ; choix enregistré ; « Absent » → exactement un email de reprogrammation.
- [ ] Prospect déjà marqué absent qui réserve → passe en doute.
- [ ] Le lundi 8 h (Europe/Paris), le récap liste les écartés de la semaine (cas évidents et non qualifiés) avec motif et lien « Repêcher », sauf pour les désinscrits, plus les chiffres : demandes, qualifiés, écartés, avis demandés, présence et pertinence, délai de verdict.
- [ ] Une réservation via un lien « Repêcher » est confirmée sans analyse et suit le parcours normal (rappels, fiche).
- [ ] Le récap est déclenchable à la main en local pour la démo.

## Bloquée par

- Phase 2
