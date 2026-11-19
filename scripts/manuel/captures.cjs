// Captures des écrans du manuel : application servie avec le faux Supabase (données fictives).
const { chromium } = require('playwright');
const OUT = process.argv[2];
(async () => {
  const b = await chromium.launch();
  const mk = async (session) => { const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.25 });
    p.on('pageerror', e => console.log('ERR', e.message));
    await p.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
    if (!session) await p.addInitScript(() => { window.__SESSION = false; });
    await p.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
    await p.goto('http://127.0.0.1:' + (process.env.PORT || 8766) + '/'); await p.waitForTimeout(1200); return p; };
  const shot = async (p, n) => { await p.waitForTimeout(450); await p.screenshot({ path: `${OUT}/${n}.png` }); };
  let p = await mk(false); await shot(p, '01-connexion');
  await p.evaluate("showGate('reset')"); await shot(p, '02-mot-de-passe'); await p.close();
  p = await mk(true);
  const ev = s => p.evaluate(s);
  const close = async () => { await ev("UI.drawer=null;renderDrawer();try{closeModal()}catch(e){}"); };
  const V = [['03-tableau-de-bord','dashboard'],['04-cites','cites'],['06-lots','lots'],['07-ventes','ventes'],['10-locations','baux'],['12-factures','factures'],['15-espaces','espaces'],['17-syndic','syndic'],['18-maintenance','interventions'],['19-tiers','tiers'],['21-parametres','params'],['22-equipe','equipe'],['23-abonnement','abonnement']];
  for (const [n, v] of V) { await ev(`go('${v}')`); await shot(p, n); }
  const D = [['05-fiche-cite','cites','cite','ex-cite-1'],['08-fiche-vente','ventes','vente','ex-vente-1'],['11-fiche-bail','baux','bail','ex-bail-1'],['16-fiche-espace','espaces','espace','ex-espace-1'],['20-fiche-tiers','tiers','tiers','ex-tiers-1']];
  for (const [n, v, k, id] of D) { await ev(`go('${v}')`); await ev(`UI.drawer={k:'${k}',id:'${id}'};renderDrawer()`); await shot(p, n); await close(); }
  await ev("go('ventes')"); await ev("openForm('ventes',{lotId:'ex-lot-2'})"); await shot(p, '09-nouvelle-vente'); await close();
  await ev("go('factures')"); await ev("UI.f.factTab='Réglages SFEC';render()"); await shot(p, '13-reglages-sfec'); await ev("UI.f.factTab='Factures';render()");
  await ev("go('baux')"); await ev("const b=byId('baux','ex-bail-1'); openFacturer('loyer','ex-bail-1', b.paiements[b.paiements.length-1].id)"); await shot(p, '14-facturer'); await close();
  await ev("openAide()"); await shot(p, '24-aide'); await close();
  await b.close();
})();
