// Essai des droits SFEC sur une base PostgreSQL en mémoire (données fictives, aucun réseau).
// Usage : PGLITE=<dossier contenant node_modules/@electric-sql/pglite> node scripts/essais/sfec-droits.mjs
import { readFileSync } from 'node:fs';
import { base, comme, personne } from './piste-audit.mjs';
const migration = readFileSync(new URL('../../supabase/migrations/20261228110000_sfec_coffre_et_droits.sql', import.meta.url), 'utf8');
let n = 0, ko = 0; const ok = (nom, vrai, d) => { n++; if (!vrai) ko++; console.log((vrai ? 'ok   ' : 'ÉCHEC') + ' ' + nom + (vrai || d === undefined ? '' : ' → ' + JSON.stringify(d))); };
const erreur = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const db = await base();
const chefA = await personne(db, 'chef@a.cg'), chefB = await personne(db, 'chef@b.cg'), lecteur = await personne(db, 'lecteur@a.cg');
const a = (await comme(db, chefA, `select creer_agence('A') id`))[0].id, b = (await comme(db, chefB, `select creer_agence('B') id`))[0].id;
await comme(db, chefA, `select inviter_membre($1, $2, 'lecture')`, [a, lecteur.email]);
const numero = p => comme(db, p, `select facture_numero($1, 'FA', current_date) x`, [a]);

// Défaut du VPS : tous les droits rendus à tout le monde.
await db.exec('grant execute on all functions in schema public to public, anon, authenticated');
ok('le défaut est reproduit (numéro pris sans compte)', !(await erreur(() => numero('anon'))));
await db.exec(migration); await db.exec(migration); ok('migration rejouable', true);

for (const [nom, p] of [['anonyme', 'anon'], ['autre agence', chefB], ['administrateur', chefA]]) {
  ok(`facture_numero refusé : ${nom}`, /permission denied/.test(await erreur(() => numero(p))));
  ok(`sfec_http refusé : ${nom}`, /permission denied/.test(await erreur(() => comme(db, p, `select sfec_http($1, 'GET', '/', null, null)`, [a]))));
}
for (const f of [`sfec_regler('${a}','simulation',null,true)`, `sfec_certifier('${a}')`, `sfec_payload('${a}')`, `sfec_controler('${a}')`, `emettre_facture('${a}','{}')`, `emettre_avoir('${a}','x')`])
  ok(`anonyme refusé : ${f.split('(')[0]}`, /permission denied/.test(await erreur(() => comme(db, 'anon', 'select ' + f))));

const regler = (p, ag, cle) => comme(db, p, `select sfec_regler($1, 'sandbox', $2, true)`, [ag, cle]);
ok('un autre administrateur ne règle pas la clé de l’agence', /administrateurs/.test(await erreur(() => regler(chefB, a, 'CLE-ESSAI-AUTRE-0000'))));
ok('un compte en lecture non plus', /administrateurs/.test(await erreur(() => regler(lecteur, a, 'CLE-ESSAI-LECTEUR-00'))));
ok('l’administrateur enregistre sa clé', !(await erreur(() => regler(chefA, a, 'CLE-ESSAI-FICTIVE-1234'))));
ok('la clé ne se lit pas dans la configuration', !JSON.stringify(await comme(db, chefA, 'select * from sfec_config')).includes('FICTIVE'));
ok('la clé n’est pas dans la piste d’audit', !JSON.stringify((await db.query('select * from journal_audit')).rows).includes('FICTIVE'));
ok('l’autre agence ne voit pas la configuration', (await comme(db, chefB, 'select * from sfec_config')).length === 0);

await comme(db, chefA, `select sfec_regler($1, 'simulation', null, true)`, [a]);
const e = await erreur(async () => {
  const f = (await comme(db, chefA, `select emettre_facture($1, $2) id`, [a, JSON.stringify({origine: 'libre', date: '2026-12-28', client: {nom: 'Client fictif', type: 'individual'}, lignes: [{designation: 'Loyer', quantite: 1, prix_unitaire: 100000, taux_tva: 18}]})]))[0].id;
  const r = (await comme(db, chefA, 'select sfec_certifier($1) r', [f]))[0].r; if (!r.ok) throw new Error(JSON.stringify(r));
});
ok('facture émise puis certifiée en simulation', !e, e);
console.log(`${n - ko}/${n} vérifications réussies`); process.exit(ko ? 1 : 0);
