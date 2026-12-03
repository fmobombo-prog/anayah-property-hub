// Captures des vidéos de formation : vrais écrans d'Anayah Gestim sur le faux Supabase (agence fictive).
// Usage : node captures.cjs <url> <dossier de sortie>   → <dossier>/<nom>.png + zones.json (zone à mettre en valeur)
const { chromium } = require('playwright');
const fs = require('fs');
const [URL, OUT] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const zones = {};
(async () => {
  // la langue du navigateur fixe le format des champs date (jj/mm/aaaa)
  const b = await chromium.launch({ args: ["--lang=fr-FR"], env: { ...process.env, LANG: "fr_FR.UTF-8", LANGUAGE: "fr" } });
  const mk = async (session) => {
    const p = await b.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3, locale: 'fr-FR', timezoneId: 'Africa/Brazzaville' });
    p.on('pageerror', e => console.log('ERR', e.message));
    await p.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
    await p.clock.setFixedTime(new Date('2026-11-26T10:00:00'));
    if (!session) await p.addInitScript(() => { window.__SESSION = false; });
    await p.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
    await p.goto(URL + '/'); await p.waitForTimeout(1200); return p;
  };
  // zone : sélecteur CSS, texte d'un titre (« txt:… ») ou null (écran entier)
  const shot = async (p, n, zone) => {
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${OUT}/${n}.png` });
    if (!zone) return;
    let box = null;
    if (zone.startsWith('txt:')) {
      const h = p.getByText(zone.slice(4), { exact: false }).first();
      box = await h.evaluate(el => { let e = el; while (e && !(e.classList.contains('panel') || e.classList.contains('card'))) e = e.parentElement; const r = (e || el).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }).catch(() => null);
    } else {
      const el = p.locator(zone).first();
      if (await el.count()) { const r = await el.boundingBox(); if (r) box = { x: r.x, y: r.y, w: r.width, h: Math.min(r.height, 810 - r.y) }; }
    }
    if (box) zones[n] = [box.x, box.y, box.w, box.h].map(v => Math.round(v * 4 / 3));
    else console.log('zone introuvable', n, zone);
  };
  let p = await mk(false);
  await shot(p, 'connexion', null);
  await p.evaluate("showGate('reset')"); await shot(p, 'mot-de-passe', null); await p.close();

  p = await mk(true);
  const ev = s => p.evaluate(s);
  const fermer = async () => { await ev("UI.drawer=null;renderDrawer();try{closeModal()}catch(e){}"); await p.waitForTimeout(200); };
  const vue = async v => { await fermer(); await ev(`go('${v}')`); await p.waitForTimeout(300); };
  const fiche = async (k, id) => { await ev(`UI.drawer={k:'${k}',id:'${id}'};renderDrawer()`); };
  const clic = async sel => { await p.locator(sel).first().click(); await p.waitForTimeout(300); };

  // 1. Prise en main
  await vue('dashboard'); await shot(p, 'tableau-de-bord', null);
  await shot(p, 'menu', '.side');
  await shot(p, 'relancer', 'txt:À relancer');
  await ev('openAide()'); await shot(p, 'aide', '.mbox'); await fermer();

  // 2. Cités & lots
  await vue('cites'); await shot(p, 'cites', null);
  await ev("openForm('cites',{nom:'Cité Les Palmiers',ville:'Pointe-Noire',quartier:'Mpita',superficie:8,statut:'Viabilisation',promoteur:'Groupe Horizon',cotisation:20000})"); await shot(p, 'nouvelle-cite', '.mbox'); await fermer();
  await fiche('cite', 'ex-cite-1'); await shot(p, 'fiche-cite', '.drawer'); await fermer();
  await vue('lots'); await shot(p, 'lots', null);
  await ev("openForm('lots',{ref:'MAN-C07',citeId:'ex-cite-1',ilot:'Îlot C',type:'Terrain viabilisé',surface:500,titre:'TF 4610/KN',prix:45000000,loyer:'',statut:'Disponible'})"); await shot(p, 'nouveau-lot', '.mbox'); await fermer();

  // 3. Ventes
  await vue('ventes'); await shot(p, 'ventes', null);
  await ev("openForm('ventes',{lotId:'ex-lot-2',tiersId:'ex-tiers-1',prix:175000000,mode:'Échelonné',acompte:35000000,nbEcheances:24,premiere:'2027-01-05',notaire:'Me Kabongo — Acte 2026-131'})"); await shot(p, 'nouvelle-vente', '.mbox'); await fermer();
  await fiche('vente', 'ex-vente-1'); await shot(p, 'fiche-vente', '.drawer');
  await p.locator('.drawer').evaluate(d => { const s = d.querySelector('.body') || d; s.scrollTop = 420; d.scrollTop = 420; }); await shot(p, 'echeancier', '.drawer');
  await clic('.drawer [data-a=payvente]'); await shot(p, 'paiement-vente', '.mbox'); await fermer();

  // 4. Locations
  await vue('baux'); await shot(p, 'baux', null);
  await ev("openForm('baux',{lotId:'ex-lot-5',tiersId:'ex-tiers-3',debut:'2026-12-01',duree:36,loyer:900000,charges:60000,caution:1800000,statut:'Actif'})"); await shot(p, 'nouveau-bail', '.mbox'); await fermer();
  await fiche('bail', 'ex-bail-1'); await shot(p, 'fiche-bail', '.drawer');
  await clic('.drawer [data-a=payrent]'); await shot(p, 'encaisser-loyer', '.mbox'); await fermer();

  // 5. Factures & SFEC
  await vue('factures'); await shot(p, 'factures', null);
  await ev("const b=byId('baux','ex-bail-1'); openFacturer('loyer','ex-bail-1', b.paiements[b.paiements.length-1].id)"); await shot(p, 'facturer', '.mbox'); await fermer();
  await ev("UI.f.factTab='Réglages SFEC';render()"); await shot(p, 'reglages-sfec', null); await ev("UI.f.factTab='Factures';render()");

  // 6. Espaces communs
  await vue('espaces'); await shot(p, 'espaces', null);
  await fiche('espace', 'ex-espace-1'); await shot(p, 'fiche-espace', '.drawer');
  await clic('.drawer [data-a=resa]'); await shot(p, 'reservation', '.mbox'); await fermer();

  // 7. Syndic & charges
  await vue('syndic'); await shot(p, 'syndic', null);
  await shot(p, 'situation-syndic', 'txt:Situation des syndics');
  await ev("openForm('cotisations',{citeId:'ex-cite-1',lotId:'ex-lot-1',mois:'2026-12',montant:25000,mode:'Mobile money'})"); await shot(p, 'cotisation', '.mbox'); await fermer();
  await ev("openForm('charges',{libelle:'Gardiennage novembre',citeId:'ex-cite-1',categorie:'Gardiennage & sécurité',montant:450000,fournisseur:'Sécuritas RDC',statut:'À payer'})"); await shot(p, 'depense', '.mbox'); await fermer();

  // 8. Maintenance
  await vue('interventions'); await shot(p, 'maintenance', '.kanban');
  await ev("openForm('interventions',{titre:'Portail principal bloqué',citeId:'ex-cite-1',lieu:'Entrée principale',categorie:'Serrurerie',priorite:'Urgente',statut:'Signalée'})"); await shot(p, 'nouvelle-intervention', '.mbox'); await fermer();

  // 9. Clients & tiers
  await vue('tiers'); await shot(p, 'tiers', null);
  await fiche('tiers', 'ex-tiers-1'); await shot(p, 'fiche-tiers', '.drawer'); await fermer();
  await ev("openForm('tiers',{nom:'SARL Atlantique Services',categorie:'Locataire',tel:'+242 06 555 12 34',email:'contact@atlantique.example.com',piece:'RCCM CG/PNR/2025-B-1234',typeDest:'Entreprise',niu:'M2025010000456',assujetti:'Oui',adresse:'Pointe-Noire, Centre-ville'})"); await shot(p, 'nouveau-tiers', '.mbox'); await fermer();

  // 10. Paramètres & équipe
  await vue('params'); await shot(p, 'parametres', null);
  await vue('equipe'); await shot(p, 'equipe', null);

  fs.writeFileSync(`${OUT}/zones.json`, JSON.stringify(zones, null, 1));
  await b.close();
})();
