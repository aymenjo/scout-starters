-- Scout, phase 3 : nouvelles valeurs des types énumérés.
--
-- Fichier à part, comme en phase 2 : une valeur ajoutée par ALTER TYPE …
-- ADD VALUE ne peut pas servir dans la transaction qui l'ajoute. Le schéma
-- de la phase 3, qui les utilise, suit dans la migration suivante.
--
-- Compatible avec le code de la phase 2 (encore en prod pendant le
-- déploiement) : on ajoute des valeurs, sans en retirer.

-- Emails de la phase 3 : écarté par le formulaire, reprogrammation après une
-- absence (au prospect) ; fiche et récap (au consultant).
alter type public.email_kind add value if not exists 'screened_out';
alter type public.email_kind add value if not exists 'no_show';
alter type public.email_kind add value if not exists 'consultant_brief';
alter type public.email_kind add value if not exists 'weekly_recap';

-- Sollicitations Telegram de la phase 3 : question de présence après
-- l'appel, annonce de la fiche avant l'appel.
alter type public.prompt_kind add value if not exists 'attendance';
alter type public.prompt_kind add value if not exists 'brief_notice';
