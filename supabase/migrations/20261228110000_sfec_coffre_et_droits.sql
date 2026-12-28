-- SFEC : coffre chiffré, appel de la DGID et droits des fonctions internes. Rejouable.
--
-- 1. La clé d'accès de chaque agence est rangée dans le coffre (supabase_vault) et la DGID est appelée depuis la base
--    (http), comme dans Ydila. Une base créée hors de Supabase n'a pas ces extensions : on les installe si le serveur les propose.
-- 2. Une base importée peut avoir perdu les REVOKE des migrations d'origine (constaté sur le VPS) : on les repose.
--    Sans eux, sfec_http permettrait à n'importe quel compte d'employer la clé d'une autre agence.

-- Les droits d'abord : aucune clé ne doit pouvoir être enregistrée tant qu'ils ne sont pas en place.
revoke all on function public.facture_numero(uuid, text, date)          from public, anon, authenticated;
revoke all on function public.sfec_http(uuid, text, text, jsonb, uuid)  from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array['emettre_facture(uuid,jsonb)', 'emettre_avoir(uuid,text)', 'sfec_regler(uuid,text,text,boolean)',
                           'sfec_payload(uuid)', 'sfec_controler(uuid)', 'sfec_certifier(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'http') then
    create extension if not exists http with schema extensions;
  else raise warning 'Extension http indisponible : la certification SFEC ne pourra pas joindre la DGID.';
  end if;

  if exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create schema if not exists vault;
    create extension if not exists supabase_vault with schema vault;
    -- Les fonctions SFEC s'exécutent au nom de leur propriétaire : lui seul doit pouvoir lire le coffre.
    if not has_schema_privilege('postgres', 'vault', 'usage') then grant usage on schema vault to postgres; end if;
    if not has_table_privilege('postgres', 'vault.decrypted_secrets', 'select') then grant select on vault.decrypted_secrets to postgres; end if;
    revoke all on schema vault from public, anon, authenticated;
  else raise warning 'Extension supabase_vault indisponible : la clé SFEC ne pourra pas être enregistrée.';
  end if;
end $$;
