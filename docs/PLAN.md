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
  - `bookings` — demande, uid Cal.com unique, réservation d'origine (décalage), début, fin, statut Cal.com (`pending` | `accepted` | `rejected` | `cancelled`, ce que Cal.com a fait), intention de fermeture (`cancelled` | `rescheduled` | `replaced` | `declined`, ce que Scout veut), effets déjà faits (rappels démarrés, suivi démarré, fermeture signalée), lien visio, présence (`absent` | `relevant` | `not_relevant`) et sa date
  - `briefs` — fiche préparée avant l'appel, une par réservation : générateur, synthèse en une ligne, 3 questions, notes sur l'entreprise et site lu, erreur éventuelle, sortie brute
  - `consultant_prompts` — sollicitations Telegram (avis, annonce de désinscription, alerte, question de présence, annonce de fiche) : type, demande, réservation, id du message et de la relance, échéance, relance, minuteur démarré, résolution (`accepted` | `refused` | `default` | `cancelled`, avis seulement), message mis à jour. Un avis, une annonce, une question de présence et une annonce de fiche au plus par réservation
  - `outbound_emails` — type, destinataire (`prospect` | `consultant`), prospect, demande, réservation, clé d'idempotence unique, id Resend, statut (`pending` | `sent` | `refused` | `failed` | `rejected`) → garantie « 0 email en double »
  - `webhook_events` — source (`cal` | `telegram`), id externe unique, payload brut
  - Fonctions SQL atomiques : `ingest_booking_request` (nouvelle demande, décalage ou réservation connue ; la demande active précédente est remplacée si son rendez-vous est à venir), `close_booking` (fermeture idempotente), `resolve_review` (un seul gagnant), `record_screening` (écarté du formulaire, idempotent par soumission, réutilisé dans les 24 h), `record_attendance` (premier clic gagnant, réservation fermée exclue). Testées en pgTAP (`supabase/tests`).
- **Réconciliation : les faits d'abord, les effets ensuite.** Les faits sont des écritures SQL atomiques (ingestion, décision, fermeture d'une réservation, résolution d'un avis) suivies de `scout/inquiry.changed`. Une seule fonction agit vers l'extérieur : `reconcile-inquiry`, une exécution à la fois par demande. Elle relit l'état, calcule les actions avec `nextActions` (pure) et les exécute chacune dans son étape, jusqu'à ce que la demande et le monde extérieur concordent. Chaque effet déjà fait est marqué par un horodatage : aucun événement n'est émis deux fois. Quand Cal.com répond « déjà dans cet état », Scout relit la réservation et aligne la base.
- **Événements Inngest** :
  - Webhooks Cal.com : `cal/booking.requested` (y compris un décalage à confirmer), `cal/booking.cancelled`, `cal/booking.rescheduled`, `cal/form.submitted` (id = celui du `webhook_event`).
  - Scout : `scout/inquiry.changed`, `scout/review.requested` (id `review:<bookingId>`), `scout/review.answered`, `scout/booking.confirmed` (id `reminders:<bookingId>`), `scout/booking.followup` (id `followup:<bookingId>`, fiche et présence), `scout/booking.closed` (id `closed:<bookingId>`), `scout/prospect.opted_out` (id `opted_out:<prospectId>`), `scout/telegram.setup` (à la main), `scout/recap.requested` (id `recap:<requestId>`, à la main ou `npm run recap`).
  - Fonctions : `triage-booking`, `screen-form`, `booking-changed`, `reconcile-inquiry`, `review-timer`, `booking-reminders`, `booking-brief`, `booking-attendance`, `opt-out-notice`, `telegram-setup`, `weekly-recap` (cron `TZ=Europe/Paris 0 8 * * 1` et `scout/recap.requested`).
  - Les envois planifiés sont annulables : `cancelOn` sur `scout/booking.closed` (par réservation, jamais par demande : un décalage ne tue pas les minuteurs de la nouvelle réservation), `scout/review.answered` et `scout/prospect.opted_out` (rappels seulement : la fiche et la question de présence sont pour le consultant). Chaque envoi relit l'état avant de partir.
- **Passerelle d'envoi unique** : tout email passe par elle. Au prospect, elle refuse sans consentement ou après désinscription, impose une clé d'idempotence, ajoute le lien « ne plus être contacté » et les en-têtes List-Unsubscribe, et signe du nom du consultant (vouvoiement). Au consultant (fiche, récap, vers `consultant.notificationEmail`), elle impose la même clé d'idempotence, sans contrôle de consentement ni lien de désinscription. Gabarit HTML simple commun. Transport : Resend en prod, SMTP Mailpit (Supabase local) en dev. Un rejet définitif du fournisseur (`validation_error`, 422) passe l'email en `rejected`, sans nouvel essai, et le parcours continue.
- **Frontières tiers** :
  - **Cal.com** — event type trié `rdv-process-calvaires` en confirmation requise avec blocage des créneaux non confirmés, préavis minimum 4 h, questions sur la page de réservation ; Cal.com garde ses emails au prospect (confirmation, refus avec le motif bienveillant de Scout, annulation), faute d'offre Organizations ; API v2 pour confirmer, refuser, annuler et relire une réservation. Formulaire de routage en amont (webhook `FORM_SUBMITTED`, cas évidents réorientés à l'écran) et event type caché « Rendez-vous direct » (`CAL_DIRECT_EVENT_TYPE_ID`, lien « Repêcher », confirmé sans analyse).
  - **Claude** — SDK `@anthropic-ai/sdk`, modèle `claude-opus-5-5` (variable d'env), verdict en JSON structuré (`qualified` | `not_qualified` | `review` + raison + synthèse + alternative), fiche avec lecture du site public via l'outil serveur `web_fetch`, fallback de refus activé. Analyse impossible → doute.
  - **Telegram** — un bot, un chat (le consultant), boutons inline référant une `consultant_prompts` (avis : `rv:a:<uuid>`, `rv:r:<uuid>` ; présence : `at:a|p|n:<uuid>`), message mis à jour après décision. Webhook inscrit par `telegram-setup` avec un secret et les seuls clics.
  - **Resend** — expéditeur de test `onboarding@resend.dev`, sans domaine vérifié (décision du 2026-11-26) : il ne livre qu'à l'adresse du compte Resend, les autres envois sont rejetés (`rejected`).
- **Règles temporelles** (UTC en base, affichage Europe/Paris ; `src/lib/domain/schedule.ts`) : échéance d'un doute = min(réception + 24 h, début − 2 h), relance à + 4 h si avant l'échéance ; rappel de la veille = début − 24 h, sauté si réservé moins de 24 h avant ou après début − 23 h ; rappel du jour = début − 1 h, sauté après début − 30 min ; sommeils par tranches de 6 jours au plus ; fiche préparée à début − 3 h et envoyée à début − 1 h ; question de présence à la fin du créneau. Durées du doute réglables en dev (`REVIEW_*_MINUTES`), refusées en prod.
- **Configuration métier versionnée dans le repo** : correspondance options du formulaire → motifs d'écart (`src/config/screening.ts`, versionnée), ressources gratuites, identité et signature du consultant, email « Repêcher » (`src/config/rescue.ts`). Secrets en variables d'env (Vercel / `.env.local`).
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

### Décisions (2026-12-10)

1. **Emails au consultant** (fiche, récap) : vers `consultant.notificationEmail`, l'adresse du compte Resend, seule livrée par l'expéditeur de test. Ils passent par la passerelle unique en mode « destinataire consultant » : clé d'idempotence, sans contrôle de consentement ni de désinscription, sans lien « ne plus être contacté ».
2. **Repêcher** : un lien `mailto:` ouvre le client mail du consultant avec un email au prospect déjà rédigé (`src/config/rescue.ts`), qui contient le lien de l'event caché « Rendez-vous direct », nom et email pré-remplis ; le lien brut est affiché à côté. Scout n'écrit pas lui-même au prospect.
3. **Event « Rendez-vous direct »** : confirmation requise. Scout le reconnaît à son ID (`CAL_DIRECT_EVENT_TYPE_ID`) et confirme sans analyse, sans règle et sans la règle d'absence : source `direct_link`, statut `qualified`, auteur `consultant`. Le parcours normal suit (rappels, fiche) ; la fiche reprend les réponses de la demande précédente.
4. **Formulaire de routage** : créé par le consultant d'après la spec ci-dessous. Le parseur `FORM_SUBMITTED` (`src/lib/cal/form.ts`) et ses fixtures viennent de la doc Cal.com ; à caler sur un vrai payload capturé (écart ouvert).
5. **Cas évidents** : une règle pure et versionnée (`src/config/screening.ts`) s'applique au formulaire et aux réservations, avant Claude (auteur `rule`, pas d'appel à Claude). « Qui décide » n'écarte jamais. Un cas évident du formulaire donne une demande `screened_out` inactive et sans réservation, qui ne remplace ni n'annule rien, et reçoit un seul email avec l'alternative ; une nouvelle soumission évidente du même prospect dans les 24 h réutilise la demande écartée, sans nouvel email.
6. **Zones grises** : un budget « Je ne sais pas encore » et une taille « 2 à 4 personnes » ne sont pas des cas évidents. Claude décide.
7. **Déjà absent** : la règle se fonde sur la dernière présence renseignée du prospect. Si elle vaut `absent` : un qualifié passe en doute (« absent au rendez-vous du … » dans la raison), un non qualifié reste refusé, un doute reste un doute (avec la mention).
8. **Présence** : à `end_at`, trois boutons Telegram. Le premier clic est définitif ; un second clic répond « Déjà traité ». Sans réponse : ni relance ni valeur par défaut, et le récap compte « non renseigné ». « Absent » envoie exactement un email de reprogrammation vers le lien public : la réservation suivante repasse par le tri et finit en doute. La question est posée même si le prospect s'est désinscrit (l'email est alors refusé par la passerelle).
9. **Fiche** : préparée à début − 3 h (tout de suite si la confirmation est plus tardive) et envoyée à début − 1 h, même si le prospect s'est désinscrit. L'annonce Telegram est condensée : nom, entreprise, heure, synthèse en une ligne, les 3 questions, le lien visio, « fiche complète dans ta boîte mail ». Si Claude ou le site échouent, la fiche part quand même, sans les parties manquantes. Claude ne lit que le domaine du site déclaré (`web_fetch`, 3 pages au plus) ; les notes sur l'entreprise ne sont gardées que si une page a vraiment été lue.
10. **Récap** : chaque lundi à 8 h, heure de Paris, sur la semaine écoulée (clé `recap:week:<lundi>`), et déclenchable à la main (`npm run recap`, clé `recap:manual:<requestId>`). La liste comprend les écartés décidés par `rule` ou `scout` ; en sont exclus les refus du consultant, les désinscrits et les prospects qui ont fait une demande depuis. Il part même si la semaine est vide.
11. **Tests existants modifiés (changement de spec, validé)** : P1-C7 passe sur la fixture `outOfScope` (la fixture `budget` est désormais décidée par `rule`, cas couvert par P3-C1) ; le test de route qui attendait `FORM_SUBMITTED` → `ignored` est adapté ; `scout/attendance.recorded`, inutile, est retiré au profit de `scout/booking.followup`.

### Spec du formulaire de routage (à créer dans Cal.com)

Les identifiants des champs sont les slugs de `src/config/booking-fields.ts` : Cal.com transmet ainsi les réponses aux champs cachés de `rdv-process-calvaires`. Les libellés des options doivent être recopiés **à l'identique** ; Scout les reconnaît par `src/config/screening.ts`, en ignorant la casse et les espaces insécables.

| Champ (identifiant) | Type | Options |
|---|---|---|
| `name` Nom et prénom | texte court, requis | |
| `email` Email | email, requis | |
| `entreprise` Entreprise | texte court, requis | |
| `site` Site web | texte court, facultatif | |
| `role` Rôle | texte court, requis | |
| `taille` Taille de l'entreprise | choix unique, requis | Particulier (pas d'entreprise) · Indépendant (je travaille seul) · 2 à 4 personnes · 5 à 10 personnes · 11 à 50 personnes · Plus de 50 personnes |
| `budget` Budget | choix unique, requis | Moins de 3 000 € HT · De 3 000 à 10 000 € HT · Plus de 10 000 € HT · Je ne sais pas encore |
| `demarrage` Démarrage souhaité | choix unique, requis | Dès que possible · Dans les 3 mois · Dans 3 à 6 mois · Dans plus de 6 mois · Je ne sais pas |
| `decideur` Qui décide | choix unique, requis | Moi · Moi avec un associé · Quelqu'un d'autre |
| `besoin` Ce que vous voulez résoudre | texte long, requis | |
| `consentement` « J'accepte d'être recontacté par email au sujet de ma demande. Les demandes sont pré-analysées par un assistant. » | choix unique, requis | Oui |

Routes, dans cet ordre (la priorité de `screening.ts`, pour que l'écran et l'email concordent) : Particulier, Indépendant, Plus de 50 personnes, Moins de 3 000 € HT → message « ressources gratuites » ; Dans plus de 6 mois, Je ne sais pas (démarrage) → message « revenez quand le projet sera mûr » ; sinon → `rdv-process-calvaires`, réponses transmises en champs cachés. Webhook `FORM_SUBMITTED` sur le formulaire, vers `/api/webhooks/cal`, avec le même secret.

Event caché « Rendez-vous direct » : confirmation requise, préavis de 4 h, même durée et même lieu, champ `consentement` visible et requis.

### Ce qu'on livre

Les cas évidents, déjà réorientés à l'écran par Cal.com, sont reconnus par Scout à partir des réponses du formulaire, enregistrés comme écartés avec leur motif, et reçoivent un email reprenant l'alternative. Trois heures avant chaque rendez-vous confirmé, Scout prépare une fiche (réponses, synthèse du besoin, raison du verdict, 3 questions à poser, quelques lignes sur l'entreprise lues sur son site public, historique éventuel), envoyée par email 1 h avant et annoncée sur Telegram. À la fin du créneau, le consultant indique en un geste « Absent » / « Présent – pertinent » / « Présent – pas pertinent » ; « Absent » déclenche un seul email de reprogrammation, et un prospect déjà absent qui réserve à nouveau passe en doute. Chaque lundi, le consultant reçoit un récap des écartés de la semaine avec leur motif et un lien « Repêcher » (réservation directe, confirmée d'office), et les chiffres de la semaine.

### Critères d'acceptation

Vérifiés en local le 2026-12-10 (Cal.com, Claude, fiche et Telegram simulés, emails dans Mailpit), en plus des tests unitaires et pgTAP :

- [x] Pour chaque motif (budget, particulier, indépendant seul, plus de 50 personnes, démarrage lointain ou inconnu), un cas évident est enregistré écarté avec le bon motif et reçoit un seul email avec l'alternative ; « Qui décide » n'écarte jamais ; une soumission non évidente ne crée pas d'écarté.
- [x] Fiche reçue au moins 55 min avant chaque rendez-vous confirmé, lisible sur téléphone, avec toutes ses rubriques ; site absent ou injoignable → fiche sans la partie entreprise, sans retard ; annonce Telegram envoyée.
- [x] Rendez-vous annulé ou décalé → fiche annulée ou replanifiée.
- [x] Question de présence à la fin du créneau ; choix enregistré ; « Absent » → exactement un email de reprogrammation.
- [x] Prospect déjà marqué absent qui réserve → passe en doute.
- [x] Le lundi 8 h (Europe/Paris), le récap liste les écartés de la semaine (cas évidents et non qualifiés) avec motif et lien « Repêcher », sauf pour les désinscrits, plus les chiffres : demandes, qualifiés, écartés, avis demandés, présence et pertinence, délai de verdict.
- [x] Une réservation via un lien « Repêcher » est confirmée sans analyse et suit le parcours normal (rappels, fiche).
- [x] Le récap est déclenchable à la main en local pour la démo.
- [ ] Mise en service effectuée.

### Écarts ouverts

- Payload `FORM_SUBMITTED` : parseur et fixtures construits d'après la doc Cal.com. À caler sur une vraie soumission capturée (le webhook de prod l'enregistre dans `webhook_events`).
- Expéditeur de test Resend : les emails `screened_out` et `no_show` adressés à de vrais prospects restent `rejected`. Les emails au consultant (fiche, récap) sont livrés.
- Générateur de fiche Claude (`BRIEF_MODE=live`) testé avec un client simulé seulement : à observer sur les premières fiches réelles (lecture du site, ton des questions).
- Décalage d'un rendez-vous dont la fiche est déjà partie : la nouvelle réservation reçoit sa propre fiche (clé différente), c'est accepté.

### Mise en service (gestes du consultant, après celle de la phase 2)

1. **Avant le merge** : créer l'event caché « Rendez-vous direct » et saisir dans Vercel (production) `CAL_DIRECT_EVENT_TYPE_ID` (sans lui, la configuration de prod est refusée au démarrage), puis vérifier que `web_fetch` est activé pour l'organisation dans la Claude Console.
2. Créer le formulaire de routage selon la spec, passer les questions de `rdv-process-calvaires` en champs cachés (mêmes slugs), ajouter le webhook `FORM_SUBMITTED`, et saisir `CAL_ROUTING_FORM_ID` dans Vercel.
3. Faire une soumission de test, puis caler le parseur et la fixture sur le payload capturé.
4. Basculer `consultant.bookingUrl` vers l'URL du formulaire et vérifier `directBookingUrl` (commit) ; pointer le lien public vers le formulaire.
5. Rattrapage des rendez-vous déjà confirmés (sans fiche ni question de présence) : depuis le tableau de bord Inngest, envoyer `scout/inquiry.changed` pour chaque demande renvoyée par cette requête (Studio) :
   ```sql
   select distinct b.inquiry_id from bookings b join inquiries i on i.id = b.inquiry_id
   where i.status = 'qualified' and b.status = 'accepted' and b.closed_reason is null
     and b.start_at > now() and b.followup_started_at is null;
   ```
6. Démo : envoyer `scout/recap.requested` (`{"requestId": "demo-1"}`) depuis le tableau de bord, puis cocher « Mise en service effectuée ».

## Bloquée par

- Phase 2
