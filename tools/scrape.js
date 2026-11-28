// briçskor vugraph çekici — clubs.vugraph.com (v2) üzerindeki bir sekmede çalıştırılır (Chrome).
// Kullanım (sayfa bağlamında): await bricskorScrape(['major','hosgoru'], {months: 2})
// Node'da: node tools/scrape_cli.mjs (GitHub Actions). Yalnızca skor.bricdersi.net'te henüz olmayan turnuvaları çeker.
window.bricskorScrape = async function (clubs, opts = {}) {
  const months = opts.months || 2, workers = opts.workers || 4, force = opts.force || false, days = opts.days;
  const dec = new TextDecoder('utf-8');
  const get = async u => {
    for (let k = 0; k < 4; k++) {
      try {
        const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return new DOMParser().parseFromString(dec.decode(await r.arrayBuffer()), 'text/html');
      } catch (e) {
        await new Promise(s => setTimeout(s, 1000 * (k + 1)));
      }
    }
    throw new Error('fail ' + u);
  };
  const tx = e => e ? (e.textContent || '').replace(/\s+/g, ' ').trim() : '';
  const normNum = s => String(s || '').replace(/[−–]/g, '-').replace(/%/g, '').trim();
  const TR_MON = { ocak:'01', şubat:'02', subat:'02', mart:'03', nisan:'04', mayıs:'05', mayis:'05', haziran:'06', temmuz:'07', ağustos:'08', agustos:'08', eylül:'09', eylul:'09', ekim:'10', kasım:'11', kasim:'11', aralık:'12', aralik:'12' };
  const DIR_MAP = { K: 'N', G: 'S', D: 'E', B: 'W', N: 'N', S: 'S', E: 'E', W: 'W' };

  function buildTitle(crumb, meta, slug) {
    const m = (meta || '').match(/(\d{1,2})\s+([A-Za-zÇĞİÖŞÜçğıöşü]+)\s+(\d{4})/);
    const tm = (meta || '').match(/(\d{2}:\d{2})/);
    let dd = '01', mm = '01', yyyy = '2026';
    if (m) {
      dd = m[1].padStart(2, '0');
      mm = TR_MON[m[2].toLocaleLowerCase('tr')] || '01';
      yyyy = m[3];
    } else {
      const sm = String(slug).match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (sm) { yyyy = sm[1]; mm = sm[2]; dd = sm[3]; }
    }
    return `${crumb || 'Turnuva'} Sonuçları (${dd}-${mm}-${yyyy} ${tm ? tm[1] : '14:00'})`;
  }

  async function scrape(club, slug) {
    const d = await get('/' + club + '/results/' + slug);
    const jsonEl = d.querySelector('#event-data');
    if (!jsonEl) throw new Error('event-data bulunamadı: ' + slug);
    const ev = JSON.parse(jsonEl.textContent);
    const title = buildTitle(ev.crumb || tx(d.querySelector('.page-head h1')), tx(d.querySelector('.page-head .meta')), slug);

    const dirFromDom = new Map();
    d.querySelectorAll('section').forEach(secEl => {
      const h2 = tx(secEl.querySelector('h2'));
      const dir = /Kuzey/i.test(h2) ? 'NS' : (/Doğu/i.test(h2) ? 'EW' : 'NONE');
      secEl.querySelectorAll('a[href*="/pair/"]').forEach(a => {
        const pm = a.getAttribute('href').match(/\/pair\/(\d+)/);
        if (pm) dirFromDom.set(+pm[1], { dir, grp: dir === 'NS' ? 'Kuzey - Güney' : (dir === 'EW' ? 'Doğu - Batı' : h2) });
      });
    });

    const pairs = [];
    const byNoDir = new Map();
    const byNo = new Map();
    for (const p of (ev.pairs || [])) {
      const domInfo = dirFromDom.get(+p.no);
      const dir = p.dir ? p.dir.toUpperCase() : (domInfo ? domInfo.dir : 'NONE');
      const grp = domInfo ? domInfo.grp : (dir === 'NS' ? 'Kuzey - Güney' : (dir === 'EW' ? 'Doğu - Batı' : ''));
      const names = (p.players || []).map(x => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean).join(' - ');
      const pct = parseFloat(normNum(p.score)) || 0;
      const obj = { sec: 'A', no: +p.no, dir, grp, rank: parseInt(p.place, 10) || 0, names, pct, boards: [] };
      pairs.push(obj);
      byNoDir.set(`${obj.no}|${obj.dir}`, obj);
      if (!byNo.has(obj.no)) byNo.set(obj.no, obj);
    }

    const findPair = (no, preferDir) => byNoDir.get(`${no}|${preferDir}`) || byNoDir.get(`${no}|NONE`) || byNo.get(no);
    const boards = {};
    const hints = {};

    for (const b of (ev.boards || [])) {
      const bno = +b.no;
      const hs = b.hands || ['', '', '', ''];
      const toHand = h => ({ name: '', cards: h ? String(h).split('.').map(x => x === '-' ? '' : x) : ['', '', '', ''] });
      const hands = { N: toHand(hs[0]), E: toHand(hs[1]), S: toHand(hs[2]), W: toHand(hs[3]) };
      const rows = [];

      (b.lines || []).forEach((ln, idx) => {
        const s0 = normNum(ln.s && ln.s[0]);
        const s1 = normNum(ln.s && ln.s[1]);
        const a0 = normNum(ln.a && ln.a[0]);
        const a1 = normNum(ln.a && ln.a[1]);
        const isPass = !ln.c || /^pas/i.test(s0);
        const con = isPass ? 'PASS' : String(ln.c).trim();
        const dec = isPass ? '' : (DIR_MAP[String(ln.by || '').trim().toUpperCase()] || '');
        const res = isPass ? '' : normNum(ln.r);
        const rawLead = isPass ? '' : String(ln.l || '').replace(/10/g, 'T').trim().toUpperCase();
        const lead = rawLead ? (rawLead[0] + '|' + rawLead.slice(1)) : '|';

        let ns = '', ew = '';
        if (isPass) {
          ns = '0';
        } else {
          const nsv = parseInt(s0, 10);
          if (!isNaN(nsv)) {
            if (nsv >= 0) ns = String(nsv);
            else ew = String(-nsv);
          }
        }
        rows.push({ con, dec, res, lead, ns, ew, nsp: a0, ewp: a1 });

        const nsPair = findPair(+ln.ns, 'NS');
        const ewPair = findPair(+ln.ew, 'EW');
        if (nsPair) {
          nsPair.boards.push({ b: bno, opp: ewPair ? ewPair.names : '', score: isPass ? '0' : s0, pct: parseFloat(a0) || 0 });
          const pKey = nsPair.sec + (nsPair.dir === 'NONE' ? 'H' : nsPair.dir[0]) + nsPair.no + '|' + bno;
          hints[pKey] = idx;
        }
        if (ewPair) {
          ewPair.boards.push({ b: bno, opp: nsPair ? nsPair.names : '', score: isPass ? '0' : s1, pct: parseFloat(a1) || 0 });
          const pKey = ewPair.sec + (ewPair.dir === 'NONE' ? 'H' : ewPair.dir[0]) + ewPair.no + '|' + bno;
          hints[pKey] = idx;
        }
      });

      boards['A|' + bno] = { sec: 'A', b: bno, hands, rows };
    }

    return { id: slug, title, pairs, boards, hints };
  }

  const now = new Date(); const out = {}; const jobs = []; const log = []; let takvim = 0;
  let targetDatesByMonth = null;
  if (days && days > 0) {
    targetDatesByMonth = {};
    for (let d = 0; d < days; d++) {
      const dt = new Date(Date.now() - d * 86400000);
      const s = dt.toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
      const [y, m, dayNum] = s.split('-').map(Number);
      const key = `${y}-${m}`;
      (targetDatesByMonth[key] ||= { year: y, month: m, days: new Set() }).days.add(dayNum);
    }
  }

  const parseMonthCalendar = (cal, club, known, knownDateMap, filterDays) => {
    const dayCells = cal.querySelectorAll('table.calendar td:not(.out)');
    let count = 0;
    const h1 = tx(cal.querySelector('.page-head h1'));
    const ym = h1.match(/([A-Za-zÇĞİÖŞÜçğıöşü]+)\s+(\d{4})/);
    const yStr = ym ? ym[2] : String(now.getFullYear());
    const mStr = ym ? (TR_MON[ym[1].toLocaleLowerCase('tr')] || '01') : String(now.getMonth() + 1).padStart(2, '0');
    for (const td of dayCells) {
      const dayNum = +(td.querySelector('.day')?.textContent.trim() || 0);
      if (!dayNum || (filterDays && !filterDays.has(dayNum))) continue;
      const dateStr = `${yStr}-${mStr}-${String(dayNum).padStart(2, '0')}`;
      const slugs = [...new Set([...td.querySelectorAll('a[href*="/results/"]')].map(a => a.getAttribute('href').split('/results/')[1].split('/')[0].split('?')[0]).filter(Boolean))];
      count += slugs.length;
      if (knownDateMap && (knownDateMap[dateStr] || 0) >= slugs.length) continue;
      slugs.filter(s => !known.has(s)).forEach(s => jobs.push([club, s]));
    }
    return count;
  };

  for (const club of clubs) {
    out[club] = {};
    let known = new Set();
    let knownDateMap = (opts.knownDates && opts.knownDates[club]) || null;
    if (opts.known) known = new Set((opts.known[club] || []).map(String));
    else if (!force) {
      try {
        const idx = await (await fetch('https://skor.bricdersi.net/data/' + club + '/index.json', { cache: 'no-store' })).json();
        known = new Set(idx.events.map(e => String(e.id)));
        knownDateMap = {};
        for (const e of idx.events) if (e.date) knownDateMap[e.date] = (knownDateMap[e.date] || 0) + 1;
      } catch (e) { log.push(club + ': mevcut liste alınamadı'); }
    }

    if (targetDatesByMonth) {
      for (const t of Object.values(targetDatesByMonth)) {
        try {
          const ym = `${t.year}-${String(t.month).padStart(2, '0')}`;
          const cal = await get('/' + club + '/calendar/' + ym);
          takvim += parseMonthCalendar(cal, club, known, knownDateMap, t.days);
          log.push(club + ' son ' + days + ' gün (' + t.month + '/' + t.year + ') tarandı');
        } catch (e) {
          log.push(club + ' ' + t.month + '/' + t.year + ': takvim alınamadı (' + e.message + ')');
        }
      }
    } else {
      for (let k = 0; k < months; k++) {
        const dt = new Date(now.getFullYear(), now.getMonth() - k, 1);
        const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        try {
          const cal = await get('/' + club + '/calendar/' + ym);
          const cnt = parseMonthCalendar(cal, club, known, knownDateMap, null);
          takvim += cnt;
          log.push(club + ' ' + (dt.getMonth() + 1) + '/' + dt.getFullYear() + ': takvimde ' + cnt + ' turnuva');
        } catch (e) {
          log.push(club + ' ' + (dt.getMonth() + 1) + '/' + dt.getFullYear() + ': takvim alınamadı (' + e.message + ')');
        }
      }
    }
  }
  let uniq = [...new Map(jobs.map(j => [j.join(':'), j])).values()];
  if (opts.max && uniq.length > opts.max) {
    log.push('sınır: ' + uniq.length + ' turnuvadan ' + opts.max + ' tanesi çekiliyor');
    uniq = uniq.sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, opts.max);
  }
  const q = [...uniq];
  await Promise.all(Array.from({ length: workers }, async () => { while (q.length) { const [c, id] = q.shift(); try { out[c][id] = await scrape(c, id); log.push(c + ' ' + id + ' ok'); } catch (e) { log.push(c + ' ' + id + ' HATA ' + e.message); } } }));
  window.__bricskorOut = out;
  const name = 'bricskor_update_' + now.toISOString().slice(0, 10) + '.json';
  if (uniq.length && opts.download !== false && typeof document !== 'undefined') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  return { yeni: uniq.length, takvim, dosya: uniq.length ? name : null, log: log.slice(-20) };
};
