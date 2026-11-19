// Faux service Supabase pour les captures du manuel : données fictives, rien n'est envoyé.
(function () {
  const F = window.__FIX;
  const today = new Date().toISOString().slice(0, 10);
  const add = (n) => { const t = new Date(); t.setDate(t.getDate() + n); return t.toISOString().slice(0, 10); };
  const AG = {id: 'ag1', nom: 'Agence Les Manguiers', devise: 'FCFA', tel: '+242 06 000 00 00', adresse: 'Avenue de la Paix, Brazzaville'};
  const PLAN = {code: 'pro', nom: 'Pro', prix_mensuel: 45000, mois_offerts_annuel: 2, max_cites: 5, max_lots: 500, max_utilisateurs: 5, fonctions: ['exports', 'quittances', 'syndic'], ordre: 2, actif: true};
  const PLANS = [{code: 'essentiel', nom: 'Essentiel', prix_mensuel: 20000, mois_offerts_annuel: 2, max_cites: 1, max_lots: 100, max_utilisateurs: 2, fonctions: ['exports'], ordre: 1, actif: true}, PLAN,
    {code: 'entreprise', nom: 'Entreprise', prix_mensuel: 90000, mois_offerts_annuel: 2, max_cites: null, max_lots: null, max_utilisateurs: null, fonctions: ['exports', 'quittances', 'syndic', 'support_prioritaire'], ordre: 3, actif: true}];
  const ETAT = {role: 'admin', statut: 'actif', fin_droits: add(200), fin_essai: add(-60), jours_grace: 7, devise: 'FCFA', plan: PLAN, usage: {cites: 2, lots: 5, utilisateurs: 3}};
  const USER = {id: 'u1', email: 'direction@agence-exemple.cg'};
  const TABLES = {
    enregistrements: F.rows, plans: PLANS,
    paiements_abonnement: [{id: 'p1', plan_code: 'pro', cycle: 'annuel', montant: 450000, mode: 'Mobile money', reference: 'MM-2026-0412', statut: 'valide', declare_le: add(-165) + 'T10:00:00Z', periode_debut: add(-165), periode_fin: add(200)}],
    membres: [{user_id: 'u1', email: USER.email, role: 'admin', ajoute_le: add(-180) + 'T09:00:00Z'}, {user_id: 'u2', email: 'comptable@agence-exemple.cg', role: 'gestionnaire', ajoute_le: add(-120) + 'T09:00:00Z'}, {user_id: 'u3', email: 'associe@agence-exemple.cg', role: 'lecture', ajoute_le: add(-40) + 'T09:00:00Z'}],
    invitations: [{email: 'agent.terrain@agence-exemple.cg', role: 'gestionnaire', invite_le: add(-2) + 'T09:00:00Z'}],
    factures: F.factures, sfec_config: {environnement: 'simulation', actif: true, cle_fin: null},
  };
  let session = window.__SESSION === false ? null : {user: USER, access_token: 'x'};
  let cb = null;
  function q(table) {
    const st = {table, sel: ''};
    const b = {
      select(s) { st.sel = s || ''; return b; }, eq() { return b; }, order() { return b; }, range() { return b; }, limit() { return b; }, match() { return b; },
      maybeSingle() { st.single = true; return b; }, insert() { st.write = true; return b; }, update() { st.write = true; return b; }, upsert() { st.write = true; return b; }, delete() { st.write = true; return b; },
      then(res, rej) {
        let data = TABLES[table];
        if (st.write) data = null;
        else if (table === 'membres' && st.sel.includes('agence:')) data = [{role: 'admin', agence: AG}];
        return Promise.resolve({data, error: null}).then(res, rej);
      },
    };
    return b;
  }
  const RPC = {accepter_invitations: null, est_super_admin: false, etat_agence: ETAT};
  window.supabase = {createClient() {
    return {
      auth: {
        onAuthStateChange(f) { cb = f; return {data: {subscription: {unsubscribe() {}}}}; },
        async getSession() { return {data: {session}, error: null}; },
        async signInWithPassword() { session = {user: USER}; setTimeout(() => cb && cb('SIGNED_IN', session)); return {data: {session}, error: null}; },
        async signOut() { session = null; cb && cb('SIGNED_OUT', null); return {error: null}; },
        async resetPasswordForEmail() { return {error: null}; }, async signUp() { return {data: {}, error: null}; }, async updateUser() { return {error: null}; },
      },
      from: q,
      async rpc(n) { return {data: n in RPC ? RPC[n] : null, error: null}; },
      channel() { const c = {on() { return c; }, subscribe() { return c; }}; return c; }, removeChannel() {},
    };
  }};
})();
