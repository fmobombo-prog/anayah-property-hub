// Essai de la piste d'audit sur une base PostgreSQL en mémoire (données fictives, aucun réseau).
// Usage : PGLITE=<dossier contenant node_modules/@electric-sql/pglite> node scripts/essais/piste-audit.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const req = createRequire(join(resolve(process.env.PGLITE || RACINE), 'x.js'));
const charger = n => import(pathToFileURL(req.resolve(n)).href);

export async function base() {
  const {PGlite} = await charger('@electric-sql/pglite'), {pgcrypto} = await charger('@electric-sql/pglite/contrib/pgcrypto');
  const db = await PGlite.create({extensions: {pgcrypto}});
  // Minimum de Supabase, avec les mêmes droits par défaut (tout à anon, authenticated, service_role).
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create schema extensions; create schema vault; grant usage on schema public, auth to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, email_confirmed_at timestamptz default now());
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    create table vault.secrets (id uuid primary key default gen_random_uuid(), secret text);
    create function vault.create_secret(s text, n text, d text) returns uuid language sql as $$ insert into vault.secrets (secret) values (s) returning id $$;
    create function vault.update_secret(i uuid, s text) returns void language sql as $$ update vault.secrets set secret = s where id = i $$;
    create type extensions.http_response as (status int, content_type varchar, headers text[], content varchar);
    create type extensions.http_header as (field varchar, value varchar);
    create type extensions.http_request as (method text, uri varchar, headers extensions.http_header[], content_type varchar, content varchar);
    create publication supabase_realtime;`);
  const lire = f => readFileSync(join(RACINE, 'supabase', f), 'utf8').replace(/^CREATE EXTENSION IF NOT EXISTS http .*$/m, '');
  await db.exec(lire('schema.sql'));
  for (const f of readdirSync(join(RACINE, 'supabase/migrations')).sort()) {
    try { await db.exec(lire('migrations/' + f)); } catch (e) { throw new Error(f + ' : ' + e.message); }
  }
  return db;
}
export const comme = (db, p, sql, v = []) => db.transaction(async t => {
  const role = typeof p === 'string' ? p : 'authenticated';
  await t.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(typeof p === 'string' ? {role} : {sub: p.id, email: p.email, role})]);
  await t.exec('set local role ' + role);
  return (await t.query(sql, v)).rows;
});
export const personne = async (db, email) => (await db.query('insert into auth.users (email) values ($1) returning id, email', [email])).rows[0];

async function essais() {
  const db = await base(); let n = 0, ko = 0;
  const ok = (nom, vrai, detail) => { n++; if (!vrai) ko++; console.log((vrai ? 'ok   ' : 'ÉCHEC') + ' ' + nom + (vrai || detail === undefined ? '' : ' → ' + JSON.stringify(detail))); };
  const refuse = async (nom, f) => { try { const r = await f(); ok(nom, false, r); } catch (e) { ok(nom + ' (' + e.message.slice(0, 60) + ')', true); } };
  const dernier = async (w = 'true') => (await db.query(`select * from journal_audit where ${w} order by id desc limit 1`)).rows[0];
  const compte = async () => Number((await db.query('select count(*) c from journal_audit')).rows[0].c);

  const [chef, agent, lecteur, autre, boss] = await Promise.all(['chef@a.cg', 'agent@a.cg', 'lecteur@a.cg', 'chef@b.cg', 'super@m.cg'].map(e => personne(db, e)));
  await db.query('insert into super_admins values ($1)', [boss.id]);
  const agA = (await comme(db, chef, `select creer_agence('Agence A') id`))[0].id, agB = (await comme(db, autre, `select creer_agence('Agence B') id`))[0].id;
  for (const [p, r] of [[agent, 'gestionnaire'], [lecteur, 'lecture']]) await comme(db, chef, 'select inviter_membre($1, $2, $3)', [agA, p.email, r]);
  const m = await dernier(`nom_table = 'membres'`);
  ok('ajout de membre journalisé avec son auteur', m.action === 'creation' && m.libelle === 'lecteur@a.cg' && m.utilisateur_email === 'chef@a.cg' && m.utilisateur_role === 'admin', m);

  const ecrire = (p, ag, c, id, d) => comme(db, p, `insert into enregistrements (agence_id, collection, id, data) values ($1, $2, $3, $4)
    on conflict (agence_id, collection, id) do update set data = excluded.data`, [ag, c, id, JSON.stringify(d)]);
  await ecrire(agent, agA, 'cites', 'c1', {nom: 'Cité Élan', maj: '1'});
  await ecrire(agent, agA, 'lots', 'l1', {ref: 'A-01', citeId: 'c1', prix: 100, statut: 'Disponible', notes: '', maj: '1'});
  await ecrire(agent, agA, 'tiers', 't1', {nom: 'Awa Mabiala', maj: '1'});
  let j = await dernier();
  ok('création : auteur, module, libellé, pas de « avant »', j.action === 'creation' && j.module === 'tiers' && j.libelle === 'Awa Mabiala' && j.avant === null && j.utilisateur_role === 'gestionnaire' && j.agence_id === agA, j);
  await ecrire(agent, agA, 'lots', 'l1', {ref: 'A-01', citeId: 'c1', prix: 150, statut: 'Disponible', notes: '', maj: '2'});
  j = await dernier();
  ok('modification : seul le champ changé', j.action === 'modification' && JSON.stringify(j.avant) === '{"prix":100}' && JSON.stringify(j.apres) === '{"prix":150}' && j.champs.join() === 'prix', j);
  let c0 = await compte();
  await ecrire(agent, agA, 'lots', 'l1', {ref: 'A-01', citeId: 'c1', prix: 150, statut: 'Disponible', notes: '', maj: '3'});
  ok('réenregistrement à l’identique : aucune ligne', await compte() === c0);
  await ecrire(agent, agA, 'ventes', 'v1', {lotId: 'l1', tiersId: 't1', prix: 150, paiements: [{id: 'p1', montant: 10}, {id: 'p2', montant: 20}]});
  j = await dernier();
  ok('vente : libellé et noms des fiches liées', j.libelle === 'A-01 · Awa Mabiala' && j.noms.l1 === 'A-01' && j.noms.t1 === 'Awa Mabiala', j);
  await ecrire(agent, agA, 'ventes', 'v1', {lotId: 'l1', tiersId: 't1', prix: 150, paiements: [{id: 'p1', montant: 10}, {id: 'p2', montant: 25}, {id: 'p3', montant: 5}]});
  j = await dernier();
  ok('paiements : seulement ceux ajoutés ou changés', JSON.stringify(j.avant.paiements.map(p => p.id)) === '["p2"]' && JSON.stringify(j.apres.paiements.map(p => p.id)) === '["p2","p3"]', j);
  await ecrire(agent, agA, 'tiers', 't1', {nom: 'Awa Mabiala', mot_de_passe: 'azerty', api_key: 'k1', scan: 'data:image/png;base64,' + 'A'.repeat(5000), piece: 'QUJD'.repeat(500), notes: 'mot '.repeat(600), infos: {token: 'zzz'}});
  j = await dernier(); const brut = JSON.stringify(j);
  ok('ni secret ni contenu volumineux', !/azerty|k1"|zzz|AAAA|QUJDQUJD/.test(brut) && brut.length < 4000 && j.apres.mot_de_passe === '[masqué]' && j.apres.infos.token === '[masqué]', brut.length);
  await comme(db, agent, `delete from enregistrements where agence_id = $1 and id = 'v1'`, [agA]);
  j = await dernier();
  ok('suppression : valeurs conservées', j.action === 'suppression' && j.apres === null && j.avant.prix === 150 && j.libelle === 'A-01 · Awa Mabiala', j);
  await comme(db, agent, `update enregistrements set id = 't9' where agence_id = $1 and id = 't1'`, [agA]);
  const deux = (await db.query('select action, enregistrement_id i from journal_audit order by id desc limit 2')).rows;
  ok('changement d’identifiant : suppression + création', deux.map(x => x.action + x.i).join() === 'creationt9,suppressiont1', deux);

  await comme(db, chef, `select sfec_regler($1, 'sandbox', 'CLE-ULTRA-SECRETE-9876', true)`, [agA]);
  j = await dernier(`module = 'sfec_config'`);
  ok('réglage SFEC journalisé, clé masquée', j && !JSON.stringify(j).includes('9876') && !JSON.stringify(j).includes('SECRETE') && j.apres.cle_fin === '[masqué]' && j.apres.environnement === 'sandbox', j);
  await comme(db, chef, `select maj_agence($1, 'Agence Alpha', 'FCFA', '06', '')`, [agA]);
  j = await dernier(); ok('paramètres de l’agence', j.module === 'agences' && j.avant.nom === 'Agence A' && j.apres.nom === 'Agence Alpha', j);
  await comme(db, chef, `insert into paiements_abonnement (agence_id, plan_code, cycle, montant, mode, reference, declare_par) values ($1, 'pro', 'mensuel', 75000, 'Virement', 'VIR-1', $2)`, [agA, chef.id]);
  await comme(db, boss, `select valider_paiement((select id from paiements_abonnement limit 1))`);
  j = await dernier(`module = 'paiements_abonnement'`); ok('validation d’un paiement par le super administrateur', j.apres.statut === 'valide' && j.utilisateur_role === 'super_admin', j);
  await comme(db, boss, `update plans set prix_mensuel = 80000 where code = 'pro'`);
  j = await dernier(); ok('tarif d’une formule', j.module === 'plans' && Number(j.apres.prix_mensuel) === 80000 && j.agence_id === null, j);
  const lignes = JSON.stringify([{designation: 'Loyer', type: 'service', prix_unitaire: 100, quantite: 1, taux_tva: 0}]);
  await db.query(`insert into factures (agence_id, numero, client_nom, client_type, lignes, total_ht, total_tva, total_ttc) values ($1, 'FA-1', 'Awa', 'individual', $2, 100, 0, 100)`, [agA, lignes]);
  j = await dernier(); ok('facture ; écriture serveur sans utilisateur', j.module === 'factures' && j.libelle === 'FA-1' && j.utilisateur_id === null, j);

  const voit = async p => Number((await comme(db, p, 'select count(*) c from journal_audit'))[0].c);
  ok('administrateur : voit son agence', await voit(chef) > 0);
  ok('administrateur : rien d’une autre agence', (await comme(db, autre, 'select 1 from journal_audit where agence_id is distinct from $1', [agB])).length === 0);
  ok('gestionnaire : ne voit rien', await voit(agent) === 0); ok('consultation : ne voit rien', await voit(lecteur) === 0);
  ok('gestionnaire : liste des personnes vide', (await comme(db, agent, 'select * from journal_utilisateurs($1)', [agA])).length === 0);
  ok('administrateur : liste des personnes', (await comme(db, chef, 'select * from journal_utilisateurs($1)', [agA])).some(x => x.utilisateur_email === 'agent@a.cg'));
  const sup = (await comme(db, boss, 'select distinct nom_table t from journal_audit')).map(x => x.t);
  ok('super administrateur : tables du service, jamais les données de gestion', sup.includes('plans') && !sup.some(t => ['enregistrements', 'factures', 'sfec_config'].includes(t)), sup);
  await refuse('visiteur non connecté : lecture refusée', () => comme(db, 'anon', 'select * from journal_audit'));

  for (const [nom, p] of [['administrateur', chef], ['super administrateur', boss], ['clé de service', 'service_role']]) {
    await refuse(`${nom} : modification refusée`, () => comme(db, p, `update journal_audit set libelle = 'x'`));
    await refuse(`${nom} : suppression refusée`, () => comme(db, p, 'delete from journal_audit'));
    await refuse(`${nom} : vidage refusé`, () => comme(db, p, 'truncate journal_audit'));
    await refuse(`${nom} : ajout d’une fausse ligne refusé`, () => comme(db, p, `insert into journal_audit (action, nom_table, module) values ('creation', 'x', 'x')`));
    await refuse(`${nom} : appel direct de l’écriture refusé`, () => comme(db, p, `select journal_ecrire('creation', 'plans', null, '{}')`));
  }
  await refuse('propriétaire de la base : modification refusée', () => db.query(`update journal_audit set libelle = 'x'`));
  await refuse('propriétaire de la base : vidage refusé', () => db.query('truncate journal_audit'));

  c0 = await compte(); const nb = Number((await db.query('select count(*) c from enregistrements where agence_id = $1', [agA])).rows[0].c);
  await db.query('delete from agences where id = $1', [agA]);
  ok('suppression d’une agence : journal conservé et complété en cascade', await compte() >= c0 + nb + 1);
  const pub = (await db.query(`select tablename t from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map(x => x.t);
  ok('temps réel : « enregistrements » toujours publié, journal non diffusé', pub.join() === 'enregistrements', pub);
  const avant = await compte();
  await db.exec(readFileSync(join(RACINE, 'supabase/migrations/20261227220000_piste_audit.sql'), 'utf8'));
  ok('migration rejouable sans perte', await compte() === avant);
  console.log(`\n${n - ko}/${n} vérifications réussies`); process.exit(ko ? 1 : 0);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await essais().catch(e => { console.error('ARRÊT : ' + e.message + (e.query ? ' — ' + e.query : '')); process.exit(1); });
