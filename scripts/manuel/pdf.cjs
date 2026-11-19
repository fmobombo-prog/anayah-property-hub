// PDF du manuel (A4, numéros de page) à partir de manuel/index.html.
const { chromium } = require('playwright');
(async () => { const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('http://127.0.0.1:' + (process.env.PORT || 8766) + '/manuel/index.html', {waitUntil: 'networkidle'});
  await p.pdf({ path: process.argv[2], format: 'A4', printBackground: true, displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: '<div style="font-size:8px;color:#5b6965;width:100%;padding:0 15mm;display:flex;justify-content:space-between;font-family:sans-serif"><span>Anayah Gestim — Manuel de l’utilisateur</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
    margin: { top: '16mm', bottom: '18mm', left: '15mm', right: '15mm' }, preferCSSPageSize: false });
  await b.close(); })();
