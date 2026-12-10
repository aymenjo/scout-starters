-- Scout, phase 2 : nouvelles valeurs des types énumérés.
--
-- Fichier à part : une valeur ajoutée par ALTER TYPE … ADD VALUE ne peut pas
-- servir dans la transaction qui l'ajoute. Le schéma de la phase 2, qui les
-- utilise, suit dans la migration suivante.
--
-- Compatible avec le code de la phase 1 (encore en prod pendant le
-- déploiement) : on ajoute des valeurs, sans en retirer.

-- Emails de la phase 2 : attente d'un avis, rappels. `booking_confirmed`
-- reste dans le type (lignes de la phase 1) mais n'est plus envoyé : Cal.com
-- confirme lui-même au prospect.
alter type public.email_kind add value if not exists 'review_pending';
alter type public.email_kind add value if not exists 'reminder_day_before';
alter type public.email_kind add value if not exists 'reminder_hour_before';

-- Rejet définitif du fournisseur (ex. expéditeur de test Resend vers une
-- autre adresse que celle du compte) : jamais réessayé.
alter type public.email_status add value if not exists 'rejected';

-- Clics sur les boutons Telegram, dédoublonnés comme les webhooks Cal.com.
alter type public.webhook_source add value if not exists 'telegram';
