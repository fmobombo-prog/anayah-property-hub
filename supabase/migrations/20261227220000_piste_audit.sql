-- =====================================================================
-- Piste d'audit : journal inaltérable des créations, modifications et
-- suppressions, alimenté par des déclencheurs (aucune écriture ne passe
-- à côté, quelle que soit son origine : application, API ou serveur).
-- Peut être relancé sans perte de données.
--
-- Lecture : administrateurs de l'agence pour leur agence ; super
-- administrateurs pour les tables du service (abonnements, équipes,
-- formules, paramètres), jamais pour les données de gestion des agences.
-- Écriture : par les déclencheurs seulement.
-- =====================================================================

create table if not exists public.journal_audit (
  id                 bigint generated always as identity primary key,
  horodatage         timestamptz not null default clock_timestamp(),
  -- Pas de clé étrangère : le journal survit à la suppression d'une agence ou d'un compte.
  agence_id          uuid,
  utilisateur_id     uuid,          -- null = action faite sur le serveur, hors application
  utilisateur_email  text,
  utilisateur_role   text,
  action             text not null check (action in ('creation', 'modification', 'suppression')),
  nom_table          text not null,
  module             text not null, -- collection pour « enregistrements », sinon nom de la table
  enregistrement_id  text,
  libelle            text,
  champs             text[] not null default '{}',
  avant              jsonb,         -- champs modifiés seulement
  apres              jsonb,
  noms               jsonb,         -- noms des fiches liées au moment de l'action {identifiant: nom}
  recherche          text not null default ''
);
create index if not exists journal_audit_agence_idx on public.journal_audit (agence_id, id desc);
create index if not exists journal_audit_table_idx  on public.journal_audit (nom_table, id desc);

-- ---------------------------------------------------------------------
-- 1. Droits : lecture seule, y compris pour la clé de service de l'API
-- ---------------------------------------------------------------------
alter table public.journal_audit enable row level security;
revoke all on public.journal_audit from public, anon, authenticated, service_role;
grant select on public.journal_audit to authenticated, service_role;

create or replace function public.journal_agences() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(agence_id), '{}') from membres where user_id = auth.uid() and role = 'admin';
$$;
revoke all on function public.journal_agences() from public, anon;
grant execute on function public.journal_agences() to authenticated, service_role;

drop policy if exists journal_lecture_agence on public.journal_audit;
create policy journal_lecture_agence on public.journal_audit for select to authenticated
  using (agence_id = any ((select public.journal_agences())::uuid[]));
drop policy if exists journal_lecture_service on public.journal_audit;
create policy journal_lecture_service on public.journal_audit for select to authenticated
  using (nom_table in ('agences', 'membres', 'invitations', 'paiements_abonnement', 'plans', 'parametres', 'super_admins')
         and (select public.est_super_admin()));

-- Verrou supplémentaire : refuse aussi au propriétaire de la base de modifier ou vider le journal.
create or replace function public.journal_inalterable() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'La piste d''audit ne peut être ni modifiée ni effacée.' using errcode = 'P0001';
end $$;
revoke all on function public.journal_inalterable() from public, anon, authenticated, service_role;
drop trigger if exists t_journal_inalterable on public.journal_audit;
create trigger t_journal_inalterable before update or delete on public.journal_audit
  for each row execute function public.journal_inalterable();
drop trigger if exists t_journal_invidable on public.journal_audit;
create trigger t_journal_invidable before truncate on public.journal_audit
  for each statement execute function public.journal_inalterable();

-- ---------------------------------------------------------------------
-- 2. Préparation des valeurs : ni secret, ni contenu volumineux
-- ---------------------------------------------------------------------
create or replace function public.journal_valeur(cle text, v jsonb) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare s text; r jsonb;
begin
  if v is null or jsonb_typeof(v) = 'null' then return v; end if;
  if cle ~* '(password|passwd|mot_?de_?passe|(^|_)mdp(_|$)|secret|token|jeton|api_?key|private_?key|cle_(acces|api|fin|privee|service))' then
    return '"[masqué]"'::jsonb;
  end if;
  case jsonb_typeof(v)
    when 'string' then
      s := v #>> '{}';
      if s ~* '^data:[a-z0-9.+/-]*[;,]' or (length(s) >= 400 and s ~ '^[A-Za-z0-9+/=_\s-]+$' and s !~ '\S \S') then
        return to_jsonb('[contenu non copié : ' || length(s) || ' caractères]');
      elsif length(s) > 1000 then
        return to_jsonb(left(s, 300) || '… [texte de ' || length(s) || ' caractères]');
      end if;
      return v;
    when 'object' then
      select coalesce(jsonb_object_agg(k, journal_valeur(k, x)), '{}') into r from jsonb_each(v) e(k, x);
    when 'array' then
      select coalesce(jsonb_agg(journal_valeur(cle, x) order by n), '[]') into r from jsonb_array_elements(v) with ordinality e(x, n);
    else return v;
  end case;
  if length(r::text) > 20000 then return to_jsonb('[contenu volumineux non copié : ' || length(r::text) || ' caractères]'); end if;
  return r;
end $$;

create or replace function public.journal_normaliser(t text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select translate(lower(coalesce(t, '')), 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿ’', 'aaaaaaceeeeiiiinooooouuuuyy''');
$$;

-- Liste d'éléments identifiés (paiements, réservations…) : garde ceux de « a » absents ou différents dans « b ».
create or replace function public.journal_ecart_liste(a jsonb, b jsonb) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(x order by n), '[]')
  from jsonb_array_elements(a) with ordinality e(x, n)
  where not exists (select 1 from jsonb_array_elements(b) y where y = x);
$$;

create or replace function public.journal_liste(v jsonb) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(v) = 'array' then not exists (
    select 1 from jsonb_array_elements(v) x where jsonb_typeof(x) <> 'object' or not x ? 'id') else false end;
$$;

-- Nom lisible d'une fiche de gestion (« MAN-A01 · Jean-Pierre Ilunga » pour une vente).
create or replace function public.journal_nom(a uuid, col text, d jsonb) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare lot text; tiers text;
begin
  if col in ('ventes', 'baux', 'cotisations') then
    select e.data ->> 'ref' into lot from enregistrements e where e.agence_id = a and e.collection = 'lots' and e.id = d ->> 'lotId';
  end if;
  if col in ('ventes', 'baux') then
    select e.data ->> 'nom' into tiers from enregistrements e where e.agence_id = a and e.collection = 'tiers' and e.id = d ->> 'tiersId';
  end if;
  return left(nullif(case
    when col in ('ventes', 'baux') then concat_ws(' · ', lot, tiers)
    when col = 'cotisations' then concat_ws(' · ', lot, d ->> 'mois')
    else coalesce(d ->> 'nom', d ->> 'ref', d ->> 'libelle', d ->> 'titre') end, ''), 200);
end $$;

-- ---------------------------------------------------------------------
-- 3. Écriture d'une ligne du journal
-- ---------------------------------------------------------------------
create or replace function public.journal_ecrire(p_action text, p_table text, p_avant jsonb, p_apres jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ref jsonb := coalesce(p_apres, p_avant);
  o jsonb := coalesce(p_avant, '{}'); n jsonb := coalesce(p_apres, '{}');
  uid uuid := auth.uid(); mail text; rol text;
  ag uuid; ident text; lib text; modul text := p_table;
  av jsonb := '{}'; ap jsonb := '{}'; vo jsonb; vn jsonb; lo jsonb; ln jsonb; k text; liens jsonb;
begin
  if p_table = 'agences' then ag := (ref ->> 'id')::uuid;
  elsif ref ? 'agence_id' then ag := (ref ->> 'agence_id')::uuid; end if;

  if p_table = 'enregistrements' then
    modul := ref ->> 'collection'; ident := ref ->> 'id';
    lib := journal_nom(ag, modul, ref -> 'data');
    o := coalesce(p_avant -> 'data', '{}'); n := coalesce(p_apres -> 'data', '{}');
    if jsonb_typeof(o) <> 'object' then o := jsonb_build_object('data', o); end if;
    if jsonb_typeof(n) <> 'object' then n := jsonb_build_object('data', n); end if;
    o := o - 'maj'; n := n - 'maj'; -- horodatage technique, repris par le journal
  else
    ident := case p_table
      when 'membres' then ref ->> 'user_id' when 'super_admins' then ref ->> 'user_id'
      when 'invitations' then ref ->> 'email' when 'plans' then ref ->> 'code'
      when 'sfec_config' then ref ->> 'agence_id' else ref ->> 'id' end;
    lib := case p_table
      when 'agences' then ref ->> 'nom' when 'plans' then ref ->> 'nom'
      when 'membres' then ref ->> 'email' when 'invitations' then ref ->> 'email'
      when 'super_admins' then (select u.email from auth.users u where u.id = (ref ->> 'user_id')::uuid)
      when 'factures' then ref ->> 'numero'
      when 'paiements_abonnement' then concat_ws(' · ', ref ->> 'plan_code', ref ->> 'reference') end;
    o := o - 'agence_id'; n := n - 'agence_id';
  end if;

  for k in select jsonb_object_keys(o) union select jsonb_object_keys(n) order by 1 loop
    vo := nullif(o -> k, 'null'); vn := nullif(n -> k, 'null');
    if vo is not distinct from vn then continue; end if;
    lo := coalesce(vo, '[]'); ln := coalesce(vn, '[]');
    if journal_liste(lo) and journal_liste(ln) then
      vo := nullif(journal_ecart_liste(lo, ln), '[]'); vn := nullif(journal_ecart_liste(ln, lo), '[]');
      if vo is null and vn is null then
        if jsonb_array_length(lo) = 0 and jsonb_array_length(ln) = 0 then continue; end if;
        vn := '"[ordre ou doublons de la liste modifiés]"';
      end if;
    end if;
    av := av || jsonb_build_object(k, journal_valeur(k, vo));
    ap := ap || jsonb_build_object(k, journal_valeur(k, vn));
  end loop;
  if p_action = 'modification' and av = '{}' and ap = '{}' then return; end if; -- rien n'a changé

  -- Fiches liées : leur nom est figé ici, il reste lisible même si elles sont supprimées ensuite.
  if p_table = 'enregistrements' then
    select jsonb_object_agg(e.id, coalesce(e.data ->> 'nom', e.data ->> 'ref')) into liens
      from enregistrements e
     where e.agence_id = ag and e.collection in ('cites', 'lots', 'tiers')
       and e.id in (select x.val from (select * from jsonb_each_text(av) union select * from jsonb_each_text(ap)) x(cle, val)
                    where x.cle in ('citeId', 'lotId', 'tiersId', 'prestataireId'));
  end if;

  if uid is not null then
    select lower(u.email) into mail from auth.users u where u.id = uid;
    mail := coalesce(mail, auth.jwt() ->> 'email');
    rol := coalesce(case when ag is not null then role_dans(ag) end, case when est_super_admin() then 'super_admin' end);
  end if;

  insert into journal_audit (agence_id, utilisateur_id, utilisateur_email, utilisateur_role, action, nom_table, module,
                             enregistrement_id, libelle, champs, avant, apres, noms, recherche)
  values (ag, uid, mail, rol, p_action, p_table, modul, ident, lib,
          array(select jsonb_object_keys(av) order by 1),
          case when p_action <> 'creation' then av end,
          case when p_action <> 'suppression' then ap end,
          liens,
          journal_normaliser(concat_ws(' ', lib, ident, mail, liens::text,
            left(case when p_action <> 'creation' then av::text end, 4000), left(case when p_action <> 'suppression' then ap::text end, 4000))));
end $$;

create or replace function public.journaliser() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if tg_op = 'INSERT' then perform journal_ecrire('creation', tg_table_name, null, n);
  elsif tg_op = 'DELETE' then perform journal_ecrire('suppression', tg_table_name, o, null);
  elsif tg_table_name = 'enregistrements'
        and (o -> 'agence_id', o -> 'collection', o -> 'id') is distinct from (n -> 'agence_id', n -> 'collection', n -> 'id') then
    -- Changement d'identifiant : l'ancienne fiche disparaît, une autre apparaît.
    perform journal_ecrire('suppression', tg_table_name, o, null);
    perform journal_ecrire('creation', tg_table_name, null, n);
  else perform journal_ecrire('modification', tg_table_name, o, n);
  end if;
  return null;
end $$;

revoke all on function public.journal_valeur(text, jsonb)                    from public, anon, authenticated, service_role;
revoke all on function public.journal_normaliser(text)                       from public, anon, authenticated, service_role;
revoke all on function public.journal_ecart_liste(jsonb, jsonb)              from public, anon, authenticated, service_role;
revoke all on function public.journal_liste(jsonb)                           from public, anon, authenticated, service_role;
revoke all on function public.journal_nom(uuid, text, jsonb)                 from public, anon, authenticated, service_role;
revoke all on function public.journal_ecrire(text, text, jsonb, jsonb)       from public, anon, authenticated, service_role;
revoke all on function public.journaliser()                                  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. Personnes présentes dans le journal (filtre de l'écran)
--    a = agence, ou null pour le journal du service. Les règles de lecture s'appliquent.
-- ---------------------------------------------------------------------
create or replace function public.journal_utilisateurs(a uuid) returns table (utilisateur_id uuid, utilisateur_email text)
language sql stable security invoker set search_path = public, pg_temp as $$
  select j.utilisateur_id, max(j.utilisateur_email) from journal_audit j
  where case when a is null then j.nom_table in ('agences', 'membres', 'invitations', 'paiements_abonnement', 'plans', 'parametres', 'super_admins')
             else j.agence_id = a end
  group by j.utilisateur_id order by 2 nulls last;
$$;
revoke all on function public.journal_utilisateurs(uuid) from public, anon;
grant execute on function public.journal_utilisateurs(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. Déclencheurs. Hors journal : factures_compteurs (compteur technique) et
--    sfec_journal (journal des échanges avec la DGID, déjà en lecture seule).
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['enregistrements', 'factures', 'agences', 'membres', 'invitations',
                           'paiements_abonnement', 'sfec_config', 'plans', 'parametres', 'super_admins'] loop
    execute format('drop trigger if exists t_journal on public.%I', t);
    execute format('create trigger t_journal after insert or update or delete on public.%I for each row execute function public.journaliser()', t);
  end loop;
end $$;
