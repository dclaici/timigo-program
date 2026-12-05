/**
 * Programul cultural al Timișoarei (src/data/events.json): spectacole, concerte, filme de artă și
 * expoziții, din site-urile oficiale ale instituțiilor. Refăcut zilnic de .github/workflows/events.yml.
 *
 *   npx tsx scripts/build-events.ts <ieșire.json>
 *
 * Fiecare sursă e separată: dacă un site își schimbă pagina, doar programul lui lipsește (și apare un
 * avertisment în GitHub), restul merge mai departe. Respectăm robots.txt și cerem fiecare pagină o dată.
 *
 * Fiecare eveniment:
 *   v loc (cheia din VENUES) · t titlu · s început, ora Timișoarei „2026-11-08T18:00” (fără oră: doar data;
 *   lipsă: expoziție în desfășurare) · k fel (opera | theatre | concert | kids | film | exhibition | tour)
 *   · u pagina evenimentului · b bilete · x notă scurtă (sala, limba, „bilete epuizate”) · a autor/serie
 *   · e ultima zi (expozițiile, „2027-04-11”)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import tls from 'node:tls';
import https from 'node:https';
import { X509Certificate } from 'node:crypto';

type Kind = 'opera' | 'theatre' | 'concert' | 'kids' | 'film' | 'exhibition' | 'tour' | 'sport';
export interface Ev { v: string; t: string; s?: string; k: Kind; u?: string; b?: string; x?: string; a?: string; e?: string;
  /** Discuția de după proiecție (regizor, actori): aplicațiile noi o arată pe rând separat; în x rămâne pentru cele vechi. */
  q?: string;
  /** Titlul în altă limbă, din sursa oficială: en = titlul internațional al filmului, hu = titlul original de la Teatrul Maghiar. */
  tt?: Partial<Record<'en' | 'hu' | 'de', string>>;
  /** Nota scurtă în altă limbă, tot din sursa oficială. */
  tx?: Partial<Record<'en' | 'hu' | 'de', string>> }

/** Locurile: numele afișat, coordonatele și un model după care le găsim printre locurile din ghid. */
export const VENUES: Record<string, { n: string; la: number; lo: number; match: string; web: string; r?: number }> = {
  opera: { n: 'Opera Națională Română', la: 45.7541, lo: 21.22594, match: '^opera|oper[aă] (na[țţt]ional|rom[aâ]n)', web: 'https://www.ort.ro/ro/Spectacole.html' },
  tnt: { n: 'Teatrul Național „Mihai Eminescu”', la: 45.75435, lo: 21.22601, match: 'teatrul na[țţt]ional', web: 'https://www.tntm.ro/' },
  german: { n: 'Teatrul German de Stat', la: 45.75438, lo: 21.22638, match: 'german', web: 'https://teatrulgerman.ro/ro/program/' },
  csiky: { n: 'Teatrul Maghiar „Csiky Gergely”', la: 45.75442, lo: 21.2264, match: 'maghiar|csiky', web: 'https://tm-t.ro/programme' },
  merlin: { n: 'Teatrul Merlin', la: 45.7458, lo: 21.21437, match: 'merlin', web: 'https://www.teatrul-merlin.ro/' },
  fila: { n: 'Filarmonica Banatul', la: 45.75055, lo: 21.22627, match: 'filarmonica', web: 'https://filarmonicabanatul.ro/evenimente/' },
  fitt: { n: 'Casa Tineretului (FITT)', la: 45.74098, lo: 21.2402, match: 'casa tineretului|fitt', web: 'https://fitt.iabilet.ro/' },
  // Doar legătura „Programul” (site-urile nu pot fi citite automat — vezi mai jos).
  mnart: { n: 'Muzeul Național de Artă', la: 45.75735, lo: 21.22929, match: 'muzeul (na[țţt]ional )?de art', web: 'https://mnart.museum/' },
  mina: { n: 'MINA Timișoara (artă imersivă)', la: 45.76507, lo: 21.23037, match: '^mina\\b|immersive new art', web: 'https://www.minamuseum.com/en/mina-tm-en' },
  mnab: { n: 'Muzeul Național al Banatului', la: 45.75706, lo: 21.23258, match: 'muzeul na[țţt]ional al banatului', web: 'https://mnab.ro/exhibition/' },
  ctimis: { n: 'Cinema Timiș', la: 45.75152, lo: 21.22551, match: 'cinema timi', web: 'https://cinema-timisoara.ro/' },
  cstudio: { n: 'Cinema Studio', la: 45.75235, lo: 21.22601, match: 'cinema studio', web: 'https://cinema-timisoara.ro/' },
  cvictoria: { n: 'Cinema Victoria', la: 45.74131, lo: 21.22453, match: 'cinema victoria', web: 'https://cinema-timisoara.ro/' },
  cjohnny: { n: 'Cinema Johnny', la: 45.73326, lo: 21.19088, match: 'cinema johnny', web: 'https://cinema-timisoara.ro/' },
  ccity: { n: 'Cinema City', la: 45.76646, lo: 21.22721, match: 'cinema city', web: 'https://www.cinemacity.ro/', r: 15000 },
};

const UA = 'timiGO/1.0 (ghidul orasului Timisoara; +https://github.com/dclaici)';
const TZ = 'Europe/Bucharest';
const now = new Date();
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(now); // 2026-11-08
const HORIZON_DAYS = 45;
const horizon = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date(now.getTime() + HORIZON_DAYS * 864e5));

/* --------------------------------- Utilitare --------------------------------- */

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', bdquo: '„', rdquo: '”', ldquo: '“', lsquo: '‘', rsquo: '’', hellip: '…', icirc: 'î', Icirc: 'Î', acirc: 'â', Acirc: 'Â', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ouml: 'ö', uuml: 'ü', auml: 'ä', Aacute: 'Á', Eacute: 'É', odblac: 'ő', udblac: 'ű', raquo: '»', laquo: '«' };
const decode = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? m);
const text = (h: string) => decode(h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const abs = (base: string, h?: string) => { if (!h) return undefined; try { return new URL(decode(h), base).href; } catch { return undefined; } };
const pad = (n: number | string) => String(n).padStart(2, '0');
const MONTHS: Record<string, number> = {
  ian: 1, ianuarie: 1, feb: 2, februarie: 2, mar: 3, martie: 3, apr: 4, aprilie: 4, mai: 5, iun: 6, iunie: 6, iul: 7, iulie: 7,
  aug: 8, august: 8, sep: 9, sept: 9, septembrie: 9, oct: 10, octombrie: 10, noi: 11, nov: 11, noiembrie: 11, dec: 12, decembrie: 12,
};
const month = (s: string) => MONTHS[s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')];
/** Anul pentru o zi-lună fără an: dacă luna a trecut de mult, e anul viitor. */
const yearFor = (m: number) => { const [y, cm] = today.split('-').map(Number); return m < cm - 2 ? y + 1 : y; };
/** O dată UTC („20261108T170000Z”) în ora Timișoarei „2026-11-08T19:00”. */
const fromUtc = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
/** Cuvintele mici din titluri, care rămân cu literă mică în interior („Amintiri din epoca de școală”). */
const SMALL = new Set(['a', 'al', 'ale', 'ai', 'și', 'si', 'de', 'din', 'la', 'în', 'in', 'cu', 'pe', 'pentru', 'despre', 'sau', 'ori', 'prin', 'spre', 'sub', 'după', 'fără', 'un', 'o', 'și-a', 'and', 'the', 'of', 'und', 'der', 'die', 'das', 'és']);
/** Titlurile vin uneori CU MAJUSCULE sau Cu Fiecare Cuvânt Cu Majusculă: le aducem la forma obișnuită. */
const cap = (s: string) => {
  const words = s.split(/\s+/);
  const allCaps = s === s.toUpperCase() && /[A-ZĂÂÎȘȚ]{4}/.test(s);
  const titleCase = words.length >= 3 && words.filter((w) => /^\p{Lu}/u.test(w)).length >= words.length - 1 && words.some((w) => SMALL.has(w.toLowerCase()));
  if (!allCaps && !titleCase) return s;
  return s.replace(/[\p{L}\p{M}'’]+/gu, (w: string, off: number) => {
    const lw = w.toLowerCase();
    const prev = s.slice(0, off);
    const before = prev.trimEnd().slice(-1);
    // Început de propoziție: primul cuvânt sau după : – - . „ ( " (ex. „Giuseppe Verdi: La Traviata”).
    const start = off === 0 || ':–-.„"('.includes(before);
    if (!start && SMALL.has(lw) && prev.slice(-1) !== '-') return lw;
    // Cifre romane (IX), inițiale (W.A.), sigle scurte (ABBA): neatinse.
    if (allCaps && prev.slice(-1) === '-' && w.length <= 2) return lw; // „IX-A” → „IX-a”
    if (!allCaps || /^[IVXLCDM]+$/.test(w) || w.length === 1 || s.charAt(off + w.length) === '.') return w;
    return lw.charAt(0).toUpperCase() + lw.slice(1);
  });
};

/** Ce am primit (pentru diagnostic când o sursă nu dă nimic). */
const lastFetch: string[] = [];
const robotsCache = new Map<string, string[]>();
async function allowed(u: string): Promise<boolean> {
  const { origin, pathname } = new URL(u);
  if (!robotsCache.has(origin)) {
    const dis: string[] = [];
    try {
      const r = await fetch(`${origin}/robots.txt`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      if (r.ok) {
        // Liniile User-agent consecutive formează un singur grup (se adună cu „sau”).
        let applies = false; let inAgents = false;
        for (const line of (await r.text()).split('\n')) {
          const [k, ...rest] = line.split('#')[0].split(':'); const v = rest.join(':').trim(); const key = k.trim().toLowerCase();
          if (key === 'user-agent') { const me = v === '*' || /timigo/i.test(v); applies = inAgents ? applies || me : me; inAgents = true; }
          else if (key) { inAgents = false; if (applies && key === 'disallow' && v) dis.push(v); }
        }
      }
    } catch { /* fără robots.txt */ }
    robotsCache.set(origin, dis);
  }
  return !robotsCache.get(origin)!.some((d) => pathname.startsWith(d.replace(/\*.*$/, '')));
}

async function get(u: string, extraCa?: string): Promise<string> {
  if (!(await allowed(u))) throw new Error(`robots.txt nu permite ${u}`);
  if (extraCa) {
    return new Promise((res, rej) => https.get(u, { headers: { 'User-Agent': UA }, ca: [...tls.rootCertificates, extraCa], timeout: 30000 }, (r) => {
      if ((r.statusCode ?? 0) >= 400) { rej(new Error(`${u}: ${r.statusCode}`)); r.resume(); return; }
      let d = ''; r.setEncoding('utf8'); r.on('data', (c) => (d += c)); r.on('end', () => res(d));
    }).on('error', rej));
  }
  // Câte o încercare în plus: site-urile mici mai cad (sau ne refuză) pentru câteva secunde.
  let r: Response | undefined;
  for (let i = 0; i < 3; i++) {
    try {
      r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept-Language': 'ro-RO,ro;q=0.9' }, signal: AbortSignal.timeout(30000) });
      if (r.ok) break;
    } catch (e) { if (i === 2) throw e; }
    await new Promise((res) => setTimeout(res, 4000 * (i + 1)));
  }
  if (!r?.ok) throw new Error(`${u}: ${r?.status}`);
  const body = await r.text();
  lastFetch.push(`${u} → ${r.status} ${r.headers.get('content-type')} ${body.length}b: ${body.slice(0, 160).replace(/\s+/g, ' ')}`);
  return body;
}

/**
 * Site-urile cu lanțul de certificate incomplet (ort.ro): luăm certificatul intermediar de la adresa
 * indicată chiar de certificatul serverului (AIA) și verificăm conexiunea normal, cu el adăugat.
 */
async function intermediate(host: string): Promise<string> {
  const sock = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false });
  await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
  const aia = sock.getPeerCertificate(true).infoAccess?.['CA Issuers - URI']?.[0];
  sock.end();
  if (!aia) throw new Error(`${host}: fără AIA`);
  const der = Buffer.from(await (await fetch(aia, { signal: AbortSignal.timeout(15000) })).arrayBuffer());
  return new X509Certificate(der).toString();
}

const fold2 = (z: string) => z.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
/** Autorul unei piese, din pagina spectacolului (o dată pe spectacol); fără autor clar, nimic. */
const authorCache = new Map<string, string | undefined>();
async function playAuthor(url: string, pick: (h: string) => string | undefined): Promise<string | undefined> {
  if (authorCache.has(url)) return authorCache.get(url);
  let a: string | undefined;
  try { await new Promise((r) => setTimeout(r, 300)); a = pick(await get(url))?.replace(/\s+/g, ' ').trim(); } catch { /* fără autor */ }
  if (a && (a.length < 3 || a.length > 70)) a = undefined;
  authorCache.set(url, a);
  return a;
}
const plain = (h: string) => decode(h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' | ')).replace(/ /g, ' ').replace(/\s+/g, ' ').replace(/(\|\s*)+/g, '| ');
/** TNT: pagina zilei trimite la pagina spectacolului; sub titlu scrie „de X”, „după romanul lui Y” etc. */
function tntAuthor(h: string): string | undefined {
  const body = plain(/entry-content[^>]*>([\s\S]*?)<\/article>/.exec(h)?.[1] ?? '');
  const head = body.split(/Data premierei|Durata|Distribu/)[0].slice(0, 400);
  return /după (?:romanul|nuvela|piesa|opera|povestea|textul)?\s*(?:lui\s+)?\|?\s*([A-ZĂÂÎȘȚ][^|,;]{2,40})/.exec(head)?.[1]
    ?? /\bde\s+\|?\s*([A-ZĂÂÎȘȚ][^|,;]{2,40})/.exec(head)?.[1]
    ?? /(?:scenariu|text|dramatizare)[^|]{0,30}\bde\s+\|?\s*([A-ZĂÂÎȘȚ][^|,;]{2,40})/.exec(head)?.[1];
}
/** Teatrul Maghiar: „Home / Titlu  Autor  Titlu  Regizor: …”. */
function csikyAuthor(title: string) {
  return (h: string): string | undefined => {
    const t = plain(h).replace(/\|\s*/g, ' ');
    const esc = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`Home / ${esc} (.{3,70}?) ${esc} (?:Regizor|Rendező|Director|Regia)`, 'i').exec(t)?.[1]
      ?? /Home \/ (.{2,80}?) (.{3,70}?) \1 (?:Regizor|Rendező|Director|Regia)/i.exec(t)?.[2];
  };
}

/* ---------------------------------- Surse ---------------------------------- */

/** Filarmonica Banatul — WordPress „The Events Calendar”, interfața JSON. */
async function filarmonica(): Promise<Ev[]> {
  const out: Ev[] = [];
  let url: string | undefined = `https://filarmonicabanatul.ro/wp-json/tribe/events/v1/events?per_page=50&start_date=${today}&end_date=${horizon}`;
  for (let page = 0; url && page < 4; page++) {
    const j = JSON.parse(await get(url));
    for (const e of j.events ?? []) {
      const t = text(e.title ?? '');
      const parts = t.split(/\s*\|\s*/);
      out.push({
        v: 'fila', t: parts[0], a: parts.slice(1, 3).join(' · ') || undefined, s: String(e.start_date).slice(0, 16).replace(' ', 'T'),
        k: /copii|educativ|kids|ani\)/i.test(t) ? 'kids' : 'concert', u: e.url, b: e.website || undefined,
        x: e.venue?.venue && !/capitol/i.test(e.venue.venue) ? text(e.venue.venue) : undefined,
      });
    }
    url = j.next_rest_url;
  }
  return out;
}

/** Teatrul Național — calendarul iCal al site-ului (Events Manager). */
async function tnt(): Promise<Ev[]> {
  const ics = (await get('https://www.tntm.ro/events.ics')).replace(/\r?\n[ \t]/g, '');
  const out: Ev[] = [];
  for (const block of ics.split('BEGIN:VEVENT').slice(1)) {
    const f = (k: string) => new RegExp(`^${k}(?:;[^:]*)?:(.*)$`, 'm').exec(block)?.[1]?.replace(/\\([,;\\])/g, '$1').replace(/\\n/g, '\n');
    const ds = f('DTSTART');
    if (!ds) continue;
    const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(ds)!;
    const s = ds.endsWith('Z') ? fromUtc(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]))) : `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
    if (s.slice(0, 10) < today || s.slice(0, 10) > horizon) continue;
    const sum = (f('SUMMARY') ?? '').split(' - ');
    const desc = f('DESCRIPTION') ?? '';
    const ticket = /url="(https:\/\/(?:www\.)?(?:eventim|bilete|iabilet|entertix)[^"]+)"/.exec(desc)?.[1];
    const cat = f('CATEGORIES') ?? '';
    const evUrl = f('URL')?.trim();
    let a: string | undefined;
    if (evUrl) { const page = await get(evUrl).catch(() => ''); const show = /<h4><a[^>]*href="(https?:\/\/[^"]+)"/.exec(page)?.[1]?.replace(/^http:/, 'https:'); if (show) a = await playAuthor(show, tntAuthor); }
    out.push({ v: 'tnt', t: cap(sum[0].trim()), ...(a ? { a } : {}), s, k: /copii/i.test(cat) ? 'kids' : 'theatre', u: f('URL'), b: ticket, x: sum.length > 2 ? sum[1].replace(/"/g, '').trim() : undefined });
  }
  return out;
}

/** Opera Națională Română — pagina „Spectacole”. */
const KNOWN_AUTHORS: [RegExp, string][] = [
  [/sp[ăa]rg[ăa]torul de nuci/i, 'Piotr Ilici Ceaikovski'],
];
async function opera(): Promise<Ev[]> {
  const base = 'https://www.ort.ro';
  const html = await get(`${base}/ro/Spectacole.html`, await intermediate('www.ort.ro'));
  const out: Ev[] = [];
  for (const block of html.split('class="nume-tip-eveniment2').slice(1)) {
    const kind = text(/^[^>]*>([^<]*)</.exec(block)?.[1] ?? '');
    const a = /class="titlu-eveniment2"><a href="([^"]+)">([^<]+)</.exec(block);
    const author0 = text(/class="titlu-eveniment3">([\s\S]*?)<\/div>/.exec(block)?.[1] ?? '');
    // Când site-ul nu scrie compozitorul la un titlu clasic, îl completăm (fapte de enciclopedie, nu presupuneri).
    const author = author0 || (KNOWN_AUTHORS.find(([re]) => re.test(text(/class="titlu-eveniment2"><a[^>]*>([^<]+)</.exec(block)?.[1] ?? '')))?.[1] ?? '');
    const banner = text(/class="data-banner">([\s\S]*?)<\/div>/.exec(block)?.[1] ?? '');
    const d = /(\d{1,2})\s+([A-ZĂÂÎȘȚa-zăâîșț]+)\s+(\d{4}),?\s*Ora\s*:\s*(\d{1,2}):(\d{2})/i.exec(banner);
    if (!a || !d || !month(d[2])) continue;
    const s = `${d[3]}-${pad(month(d[2]))}-${pad(d[1])}T${pad(d[4])}:${d[5]}`;
    if (s.slice(0, 10) < today || s.slice(0, 10) > horizon) continue;
    const k: Kind = /tur/i.test(kind + a[2]) ? 'tour' : /balet|operă|operetă|musical/i.test(kind) ? 'opera' : /concert|recital/i.test(kind + a[2]) ? 'concert' : /copii/i.test(kind) ? 'kids' : 'opera';
    out.push({ v: 'opera', t: text(a[2]), a: [author, kind].map((z) => z.replace(/^[\s,;·–-]+|[\s,;·–-]+$/g, '')).filter(Boolean).join(' · ') || undefined, s, k, u: abs(base, a[1]), x: /epuizat/i.test(banner) ? 'sold' : undefined });
  }
  return out;
}

/** Teatrul German de Stat — pagina „Program”. */
async function german(): Promise<Ev[]> {
  const base = 'https://teatrulgerman.ro/ro/program/';
  const html = await get(base);
  // Linkurile „Info & bilete”, în ordinea reprezentațiilor.
  const infos = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>(?:(?!<\/a>)[\s\S])*?Info\s*(?:&amp;|&)\s*bilete/g)].map((m) => abs(base, m[1]));
  const plain = text(html);
  // „Du, 08.11.2026, 11:00 - 12:45 RO 6+ în sala Teatrului German de Stat Cartea junglei după Rudyard Kipling –– Regia … Info & bilete”
  const re = /(?:Lu|Ma|Mi|Jo|Vi|Sâ|Du),\s*(\d{2})\.(\d{2})\.(\d{4}),\s*(\d{2}):(\d{2})(?:\s*-\s*\d{2}:\d{2})?\s+([\s\S]*?)Info & bilete/g;
  const out: Ev[] = [];
  let i = 0;
  for (const m of plain.matchAll(re)) {
    const link = infos[i++];
    const s = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}`;
    if (s.slice(0, 10) < today || s.slice(0, 10) > horizon) continue;
    let body = m[6].trim();
    const lang = /^((?:RO|DE|EN|HU)(?:\/(?:RO|DE|EN|HU))*)\s+/.exec(body)?.[1];
    if (lang) body = body.slice(lang.length).trim();
    const age = /^(\d{1,2}\+)\s+/.exec(body)?.[1];
    if (age) body = body.slice(age.length).trim();
    // Doar reprezentațiile din Timișoara, în sala teatrului (nu turneele, festivalurile din alte orașe, școlile).
    if (!/^în sala Teatrului German de Stat\s+/.test(body)) continue;
    body = body.replace(/^în sala Teatrului German de Stat\s+/, '');
    const [head, credits] = body.split(/\s*––\s*/);
    const by = /^(.+?)\s+(după|de)\s+(.+)$/.exec(head);
    out.push({
      v: 'german', t: by ? by[1] : head, a: by ? `${by[2]} ${by[3]}` : credits?.slice(0, 80), s,
      k: age && +age.replace('+', '') <= 8 ? 'kids' : 'theatre', u: link ?? base, x: [lang, age].filter(Boolean).join(' · ') || undefined,
    });
  }
  return out;
}

/** Teatrul Maghiar „Csiky Gergely” — pagina „Program” (luna curentă și următoarea). */
async function csiky(): Promise<Ev[]> {
  const out: Ev[] = [];
  const [y, m] = today.split('-').map(Number);
  for (const [yy, mm] of [[y, m], m === 12 ? [y + 1, 1] : [y, m + 1]]) {
    const html = await get(`https://tm-t.ro/program?y=${yy}&m=${mm}`).then((h) => (h.includes('type-tribe_events') ? h : get(`https://tm-t.ro/programme?y=${yy}&m=${mm}`)));
    // Aceeași lună în maghiară: titlul original al piesei și nota (supratitrare) pentru vizitatorii maghiari.
    const huByTime = new Map<string, { t: string; x: string }>();
    try {
      const hu = await get(`https://tm-t.ro/hu/program?y=${yy}&m=${mm}`);
      for (const hb of hu.split('class="type-tribe_events').slice(1)) {
        const ht = decode(/title="([^"]+)"/.exec(hb)?.[1] ?? '').trim();
        const hw = /tribe-address">\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/.exec(hb);
        if (!ht || !hw) continue;
        const key = `${hw[1]}T${hw[2]}`; // slugurile diferă între limbi; ora e aceeași. Două piese la aceeași oră: nu ghicim.
        huByTime.set(key, huByTime.has(key) ? { t: '', x: '' } : { t: ht, x: text(/opacity:0\.8;">([\s\S]*?)<\/div>/.exec(hb)?.[1] ?? '') });
      }
    } catch { /* fără maghiară luna asta */ }
    for (const block of html.split('class="type-tribe_events').slice(1)) {
      const title = decode(/title="([^"]+)"/.exec(block)?.[1] ?? '').trim();
      const when = /tribe-address">\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*<\/span>\s*-\s*<a>([^<]*)</.exec(block);
      if (!title || !when) continue;
      const s = `${when[1]}T${when[2]}`;
      if (s.slice(0, 10) < today || s.slice(0, 10) > horizon) continue;
      const details = /class="url" href="([^"]+)"/.exec(block)?.[1];
      const ticket = /href="(https:\/\/[^"]*(?:ticket|qrportal|bilet)[^"]*)"/.exec(block)?.[1];
      const note = text(/opacity:0\.8;">([\s\S]*?)<\/div>/.exec(block)?.[1] ?? '');
      // Turneele (Sibiu, Oradea…) nu sunt în Timișoara: păstrăm doar sălile teatrului și Casa Maghiară.
      const hall = text(when[3]);
      if (!/hall|terem|timi[șş]|sala|casa|house/i.test(hall.split('/')[0])) continue;
      // Autorul stă chiar în listă, deasupra titlului.
      const a = text(/font-size:\s*22px;[^"]*">([^<]{3,80})<\/div>/.exec(block)?.[1] ?? '') || undefined;
      const hu = huByTime.get(s);
      const tt = hu?.t && fold2(hu.t) !== fold2(title) ? { hu: hu.t } : undefined;
      const tx = hu?.x && hu.x.length < 60 ? { hu: [hall.split('/')[0].trim(), hu.x].filter(Boolean).join(' · ') } : undefined;
      out.push({ v: 'csiky', t: title, ...(a ? { a } : {}), ...(tt ? { tt } : {}), ...(tx ? { tx } : {}), s, k: /bábsz|puppet|marionet|copii|gyerek/i.test(block) ? 'kids' : 'theatre', u: details || 'https://tm-t.ro/programme', b: decode(ticket ?? '') || undefined, x: [hall.split('/')[0].trim(), note.length < 60 ? note : ''].filter(Boolean).join(' · ') || undefined });
    }
  }
  return out;
}

/** Teatrul Merlin — programul lunii de pe prima pagină. */
async function merlin(): Promise<Ev[]> {
  const html = await get('https://www.teatrul-merlin.ro/');
  const sec = html.slice(html.indexOf('id="program"'), html.indexOf('id="program"') + 30000);
  const out: Ev[] = [];
  for (const card of sec.split('class="day-card"').slice(1)) {
    const d = /class="dc-date"[^>]*>\s*(\d{1,2})\s+([A-Za-zăâîșțĂÂÎȘȚ]+)/.exec(card);
    if (!d || !month(d[2])) continue;
    const mo = month(d[2]);
    const date = `${yearFor(mo)}-${pad(mo)}-${pad(d[1])}`;
    if (date < today || date > horizon) continue;
    for (const ev of card.split('class="dc-event"').slice(1)) {
      const times = [...text(/class="dc-time[^"]*">([\s\S]*?)<\/div>/.exec(ev)?.[1] ?? '').matchAll(/(\d{1,2}):(\d{2})/g)];
      const show = /class="dc-show">([\s\S]*?)(?:<small>|<\/div>)/.exec(ev)?.[1] ?? '';
      const raw = text(show).replace(/^[^\p{L}\d]+/u, '');
      const title = cap(raw.split(/[,/]/)[0].trim());
      const age = /(\d{1,2}\+|all family)/i.exec(raw)?.[1];
      for (const t of times.length ? times : [null]) {
        out.push({ v: 'merlin', t: title, s: t ? `${date}T${pad(t[1])}:${t[2]}` : date, k: 'kids', u: 'https://www.teatrul-merlin.ro/#program', b: 'https://www.bilete.ro/categorii/pentru-copii/teatrul-merlin/', x: age && !/family/i.test(age) ? age : undefined });
      }
    }
  }
  return out;
}

/** Casa Tineretului (FITT) — pagina proprie de bilete a fundației (iabilet, „white label”). */
async function fitt(): Promise<Ev[]> {
  const base = 'https://fitt.iabilet.ro/';
  const html = await get(base);
  const out: Ev[] = [];
  for (const block of html.split('data-event-list="item"').slice(1)) {
    if (!/event-is-future/.test(block.slice(0, 300))) continue;
    const a = /<div class="desc">\s*<a href="([^"]+)"[^>]*>\s*<h1>([\s\S]*?)<\/h1>/.exec(block);
    const ps = [...block.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
    if (!a || ps.length < 2) continue;
    // Doar concertele din Casa Tineretului (nu cele organizate de FITT în alte locuri).
    if (!/casa tineretului|fitt/i.test(ps[0])) continue;
    const d = /(\d{1,2})\s+([a-zăâîșț]+)(?:\s+(\d{4}))?/i.exec(ps[1]);
    if (!d || !month(d[2])) continue;
    const mo = month(d[2]);
    const date = `${d[3] ?? yearFor(mo)}-${pad(mo)}-${pad(d[1])}`;
    if (date < today || date > horizon) continue;
    // „ora 20:00 · acces de la 19:00” sau doar „acces de la 19:00” (atunci ora e cea a accesului).
    const start = /ora\s*(\d{1,2}):(\d{2})/i.exec(ps[1]);
    const doors = /acces de la\s*(\d{1,2}):(\d{2})/i.exec(ps[1]);
    const t = start ?? doors;
    const url = abs(base, a[1])?.replace(/\?.*$/, '');
    out.push({
      v: 'fitt', t: text(a[2]).replace(/^Timi[sș]oara:\s*/i, ''), s: t ? `${date}T${pad(t[1])}:${t[2]}` : date,
      k: 'concert', u: url, b: url, x: start && doors ? `acces de la ${pad(doors[1])}:${doors[2]}` : !start && doors ? 'ora accesului' : undefined,
    });
  }
  return out;
}

/* --------------------------------- Sport ---------------------------------- */

export interface SportItem { d: string; t?: string; n: string; venue: { n: string; la: number; lo: number }; u?: string; b?: string; x?: string }
/** Stadioanele și sălile din Timișoara, după numele din programele federațiilor. */
const ARENAS: [RegExp, { n: string; la: number; lo: number }][] = [
  [/r[aă]s?[cș]?canu/i, { n: 'Stadionul „Gheorghe Rășcanu”', la: 45.75625, lo: 21.18406 }],
  [/constantin jude|olimpia/i, { n: 'Sala „Constantin Jude”', la: 45.74621, lo: 21.24151 }],
  [/electrica/i, { n: 'Stadionul Electrica', la: 45.76931, lo: 21.25448 }],
];
const arena = (s: string) => ARENAS.find(([re]) => re.test(s))?.[1];

/** Rugby: programul oficial al Federației (SuperLiga și Cupa României) — doar meciurile de acasă ale echipei din Timișoara. */
async function rugby(): Promise<SportItem[]> {
  const out: SportItem[] = [];
  for (const page of ['https://rugbyromania.ro/superliga/program/', 'https://rugbyromania.ro/cupa-romaniei/cupa-romaniei-program-si-rezultate/']) {
    let html = '';
    try { html = await get(page); } catch (e) { console.log(`::warning title=Program rugby::${page} nu răspunde: ${String(e).slice(0, 200)}`); continue; }
    const rows = html.split('<tr ').filter((r) => r.startsWith('class="tr_cu_link"'));
    if (!rows.length) { console.log(`::warning title=Program rugby::${page} s-a citit, dar nu are niciun meci (s-a schimbat pagina?)`); continue; }
    for (const row of rows) {
      const href = /data-href="([^"]*)"/.exec(row)?.[1];
      const when = text(/<td class="data_meci"[^>]*>([\s\S]*?)<\/td>/.exec(row)?.[1] ?? '');
      const stadium = text(/<td class="stadion">([\s\S]*?)<\/td>/.exec(row)?.[1] ?? '');
      const match = text(/<td class="echipe_meci">([\s\S]*?)<\/td>/.exec(row)?.[1] ?? '');
      const d = /(\d{2})\.(\d{2})\.(\d{4})/.exec(when);
      if (!d || !match) continue;
      const date = `${d[3]}-${d[2]}-${d[1]}`;
      if (date < today || date > horizon) continue;
      const teams = match.split(/\s+[–-]\s+/);
      if (teams.length < 2 || !/timi[sș]oara/i.test(teams[0])) continue;
      const a = arena(stadium);
      if (!a) { console.log(`::notice title=Program rugby::meci acasă pe un stadion necunoscut („${stadium}”), sărit: ${match} ${date}`); continue; }
      const t = /(\d{1,2}):(\d{2})/.exec(when);
      out.push({ d: date, t: t ? `${pad(t[1])}:${t[2]}` : undefined, n: `🏉 ${teams[0]} – ${teams[1]}`, venue: a, u: abs(page, href) });
    }
  }
  return out;
}

/*
 * Muzeul Național al Banatului (robots.txt nu permite citirea paginii de expoziții) și cinematografele
 * orașului (cinema-timisoara.ro își protejează programul împotriva citirii automate): pentru ele aplicația
 * arată doar legătura „Programul” către site-ul lor (VENUES.web). Muzeul de Artă nu răspunde din afara țării.
 */

/* ---------------------------------- Total ---------------------------------- */

/**
 * Cinema Victoria, Timiș, Studio și Johnny — cinema-timisoara.ro (Centrul de Proiecte), cu acordul lor (4 dec. 2026).
 * Harta site-ului listează fiecare proiecție (/filme/<film>/<AAAA-LL-ZZ-HH-MM>/); pagina ei are datele
 * standard schema.org (Event: nume, oră, cinematograf). Linkul duce chiar la pagina cu bilete.
 */
type Film = { v: string; d: string; t?: string; n: string; a?: string; tt?: Ev['tt']; u?: string; x?: string; b?: string; q?: string; k?: 'film' | 'concert' | 'theatre' | 'kids' };
async function cinemaSite(): Promise<Film[]> {
  const CIN: Record<string, string> = { victoria: 'cvictoria', timis: 'ctimis', studio: 'cstudio', johnny: 'cjohnny' };
  const sm = await get('https://cinema-timisoara.ro/sitemap.xml');
  const urls = [...new Set([...sm.matchAll(/<loc>\s*(https:\/\/cinema-timisoara\.ro\/(filme|evenimente)\/[a-z0-9-]+\/(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})\/)\s*<\/loc>/g)]
    .filter((m) => m[3] >= today && m[3] <= horizon).map((m) => m[1]))].sort();
  const dec = (s: string) => s.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const out: Film[] = [];
  for (const u of urls) {
    await new Promise((r) => setTimeout(r, 300)); // politicos: o pagină pe rând
    let h: string;
    try { h = await get(u); } catch (e) { console.log(`::warning title=Program cinema::${String(e).slice(0, 200)}`); continue; }
    let ev: any;
    for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      try { const j = JSON.parse(m[1]); for (const g of (j['@graph'] ?? [j])) if (g?.['@type'] === 'Event' || g?.['@type'] === 'ScreeningEvent') ev = g; } catch { /* alt bloc */ }
    }
    const start = typeof ev?.startDate === 'string' ? ev.startDate.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/) : null;
    const key = String(ev?.location?.['@id'] ?? ev?.location?.url ?? '').match(/cinematografe\/([a-z]+)/)?.[1];
    const v = key ? CIN[key] : undefined;
    const crumb = [...h.matchAll(/"position":\s*4,\s*"name":\s*"([^"]+)"/g)][0]?.[1];
    const name = dec(String(ev?.name ?? (crumb ? JSON.parse(`"${crumb}"`) : '')).replace(/\s+\d{2}[.-]\d{2}[.-]\d{4}.*$/, ''));
    if (!start || !v || !name) { console.log(`::warning title=Program cinema::pagină fără date: ${u}`); continue; }
    if (/grădiniț|gradinit|clasa |școli|scoli/i.test(name)) continue; // proiecțiile pentru grupuri de școlari
    // Doar partea despre proiecția asta: pagina listează mai jos și alte proiecții („Urmează în program”).
    const cut = h.search(/Urmează în program|Descoperă tot programul/);
    const own = cut > 0 ? h.slice(0, cut) : h;
    const text = dec(own.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' '));
    const talkRaw = own.match(/>\s*Proiecți[ea] urmată de (?:o )?(discuți[ea][^<]{3,220})</)?.[1];
    const talk = talkRaw ? dec(talkRaw).replace(/[.\s]+$/, '') : undefined;
    const at = text.indexOf(name);
    const head = at > 0 ? text.slice(Math.max(0, at - 120), at) : '';
    const label = /Avanpremieră/.test(head) ? 'avanpremieră' : /Premieră/.test(head) ? 'premieră' : undefined;
    const dub = /Dublat în\s*Română/.test(text) || /Dublat în\s*RO\b/.test(text) ? 'dublat în română' : undefined;
    // Regizorul, țara și anul (din fișa filmului): un rând scurt sub titlu, ca la Operă compozitorul.
    const meta = text.match(/Regia (.{2,160}?)(?: Cu .{2,300}?)? Țara (.{2,120}?) Anul (\d{4})/);
    const short = (list: string, n: number) => { const p = list.split(/,\s*/).filter(Boolean); return p.slice(0, n).join(', ') + (p.length > n ? ' …' : ''); };
    const by = meta ? `${short(meta[1], 2)} · ${short(meta[2], 2)}, ${meta[3]}` : undefined;
    const intl = dec(/<p class="is-headline[^"]*">([^<]{2,120})<\/p>/.exec(own)?.[1] ?? '');
    const tt = intl && fold2(intl) !== fold2(name) ? { en: intl } : undefined;
    const isEvent = u.includes('/evenimente/');
    const k: Film['k'] = isEvent ? (/stand-?up|comedy/i.test(name) ? 'theatre' : 'concert') : 'film';
    out.push({ v, d: start[1], t: start[2], n: name, ...(by ? { a: by } : {}), ...(tt ? { tt } : {}), u, b: u, x: [label, dub].filter(Boolean).join(', ') || undefined, ...(talk ? { q: `Urmat de ${talk}` } : {}), k });
  }
  return out;
}

async function main() {
  const output = process.argv[2];
  if (!output) { console.error('Folosire: build-events.ts <ieșire.json>'); process.exit(2); }
  const sources: [string, string, () => Promise<Ev[]>][] = [
    ['Opera', 'opera', opera], ['Teatrul Național', 'tnt', tnt], ['Teatrul German', 'german', german], ['Teatrul Maghiar', 'csiky', csiky],
    ['Teatrul Merlin', 'merlin', merlin], ['Filarmonica', 'fila', filarmonica], ['Casa Tineretului (FITT)', 'fitt', fitt],
  ];
  // Programul de ieri (--prev): dacă o sursă nu răspunde azi, îi păstrăm spectacolele care încă urmează.
  const pi = process.argv.indexOf('--prev');
  const prev: Ev[] = pi > 0 && existsSync(process.argv[pi + 1]) ? (JSON.parse(readFileSync(process.argv[pi + 1], 'utf8')).events ?? []) : [];
  const all: Ev[] = [];
  const report: string[] = [];
  for (const [name, key, fn] of sources) {
    lastFetch.length = 0;
    try {
      const ev = (await fn()).filter((e) => e.t && e.t.length > 1);
      all.push(...ev);
      report.push(`${name}: ${ev.length}`);
      if (!ev.length) { const kept = prev.filter((e) => e.v === key && (e.s ?? '') >= today); all.push(...kept); report.push(`${name}: păstrate ${kept.length}`); }
      if (!ev.length) console.log(`::warning title=Program ${name}::nimic găsit — poate s-a schimbat pagina · ${lastFetch.join(' | ').slice(0, 600)}`);
      for (const e of ev.slice(0, 3)) console.log(`::notice title=${name}::${JSON.stringify(e)}`);
    } catch (e) {
      const kept = prev.filter((x) => x.v === key && (x.s ?? '') >= today);
      all.push(...kept);
      report.push(`${name}: eroare, păstrate ${kept.length}`);
      console.log(`::warning title=Program ${name}::${String(e).slice(0, 300)} · ${lastFetch.join(' | ').slice(0, 500)}`);
    }
  }
  // Programul scenelor de la festivaluri (Târgul de Crăciun, JAZZx, Plai…), din festivals.json (ținut de mână):
  // fiecare moment apare în Program, în ziua lui, cu locul festivalului ca „loc”.
  type FestItem = { d: string; t?: string; n: string; k?: Kind; v?: number; x?: string; p?: boolean };
  type Fest = { id: string; n: string; web?: string; program?: string; venues: { n: string; la: number; lo: number }[]; prog?: FestItem[] };
  const festFile = new URL('../festivals.json', import.meta.url);
  const readJson = <T,>(file: URL, key: string): T[] => {
    if (!existsSync(file)) return [];
    try { const v = JSON.parse(readFileSync(file, 'utf8'))[key]; return Array.isArray(v) ? v : []; }
    catch (e) { console.log(`::warning title=Program::${file.pathname.split('/').pop()} nu e JSON valid, ignorat: ${String(e).slice(0, 200)}`); return []; }
  };
  const okDay = (i: { d?: unknown; t?: unknown; n?: unknown }) =>
    /^\d{4}-\d{2}-\d{2}$/.test(String(i?.d)) && (i.t === undefined || /^\d{2}:\d{2}$/.test(String(i.t))) && typeof i.n === 'string';
  const fests: Fest[] = readJson<Fest>(festFile, 'festivals').filter((f) => f && typeof f.id === 'string' && Array.isArray(f.venues));
  let festCount = 0;
  for (const f of fests) {
    for (const it of Array.isArray(f.prog) ? f.prog : []) {
      if (!okDay(it)) { console.log(`::warning title=Program::moment greșit în festivals.json (${f.id}): ${JSON.stringify(it).slice(0, 150)}`); continue; }
      if (it.d < today || it.d > horizon) continue;
      if (it.p === false) continue; // doar în cardul festivalului („Azi pe scenă”), nu și în Program
      const vi = it.v ?? 0;
      const venue = f.venues[vi] ?? f.venues[0];
      if (!venue) continue;
      const key = `f_${f.id}_${vi}`;
      VENUES[key] ??= { n: `${venue.n} · ${f.n}`, la: venue.la, lo: venue.lo, match: '^$', web: f.program ?? f.web ?? '' };
      all.push({ v: key, t: it.n, s: it.t ? `${it.d}T${it.t}` : it.d, k: it.k ?? 'concert', u: f.program ?? f.web, x: it.x });
      festCount++;
    }
  }
  report.push(`Festivaluri: ${festCount}`);
  // Expozițiile (ținute de mână în exhibitions.json): în desfășurare = fără „s”, cu „e” = ultima zi;
  // cele care încep în următoarele zile apar în Program în ziua deschiderii.
  type Exh = { v: string; t: string; from: string; to?: string; u?: string; b?: string; x?: string };
  const day = (x: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(x));
  let exhCount = 0;
  for (const x of readJson<Exh>(new URL('../exhibitions.json', import.meta.url), 'items')) {
    if (!x || typeof x.t !== 'string' || !VENUES[x.v] || !day(x.from) || (x.to !== undefined && !day(x.to))) {
      console.log(`::warning title=Program::expoziție greșită în exhibitions.json: ${JSON.stringify(x).slice(0, 150)}`); continue;
    }
    if ((x.to && x.to < today) || x.from > horizon) continue;
    all.push({ v: x.v, t: x.t, ...(x.from > today ? { s: x.from } : {}), k: 'exhibition', u: x.u ?? VENUES[x.v].web, b: x.b, x: x.x, ...(x.to ? { e: x.to } : {}) });
    exhCount++;
  }
  report.push(`Expoziții: ${exhCount}`);
  // Filmele de la Victoria, Timiș, Studio și Johnny (cinema.json), din newsletterul oficial „Cinefil de Cimișoara”,
  // cu acordul Centrului de Proiecte (4 dec. 2026); „u” = linkul de bilete.
  let filmCount = 0;
  const seenFilm = new Set<string>(); // site-ul și cinema.json (completări de mână) se pot suprapune
  let fromSite: Film[] = [];
  try { fromSite = await cinemaSite(); report.push(`Cinema (site): ${fromSite.length}`); }
  catch (e) { console.log(`::warning title=Program cinema::${String(e).slice(0, 300)}`); report.push('Cinema (site): eroare'); }
  if (!fromSite.length) { // site-ul n-a răspuns: păstrăm proiecțiile publicate deja
    const kept = prev.filter((e) => ['cvictoria', 'ctimis', 'cstudio', 'cjohnny'].includes(e.v) && (e.s ?? '') >= today);
    all.push(...kept); report.push(`Cinema: păstrate ${kept.length}`);
    for (const e of kept) seenFilm.add(`${e.v}|${(e.s ?? '').slice(0, 10)}|${(e.s ?? '').slice(11, 16)}|${e.t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')}`);
  }
  for (const x of [...fromSite, ...readJson<Film>(new URL('../cinema.json', import.meta.url), 'items')]) {
    if (!x || typeof x.n !== 'string' || !VENUES[x.v] || !day(x.d) || (x.t !== undefined && !/^\d{2}:\d{2}$/.test(x.t))) {
      console.log(`::warning title=Program::film greșit în cinema.json: ${JSON.stringify(x).slice(0, 150)}`); continue;
    }
    if (x.d < today || x.d > horizon) continue;
    const fk = `${x.v}|${x.d}|${x.t ?? ''}|${x.n.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')}`;
    if (seenFilm.has(fk)) continue;
    seenFilm.add(fk);
    all.push({ v: x.v, t: x.n, ...(typeof x.a === 'string' ? { a: x.a.slice(0, 120) } : {}), ...(x.tt?.en ? { tt: { en: String(x.tt.en).slice(0, 120) } } : {}), s: x.t ? `${x.d}T${x.t}` : x.d, k: x.k && ['film', 'concert', 'theatre', 'kids'].includes(x.k) ? x.k : 'film', u: x.u ?? VENUES[x.v].web, b: x.b, x: [x.x, x.q].filter(Boolean).join(' · ') || undefined, ...(x.q ? { q: x.q } : {}) });
    filmCount++;
  }
  report.push(`Filme: ${filmCount}`);
  // Meciurile de acasă și cursele: listă separată „sport” (versiunile vechi ale aplicației n-o citesc).
  const sportFile = new URL('../sport.json', import.meta.url);
  const sportIn: SportItem[] = readJson<SportItem>(sportFile, 'items').filter((it) => {
    const ok = okDay(it) && it.venue && typeof it.venue.n === 'string' && typeof it.venue.la === 'number' && typeof it.venue.lo === 'number';
    if (!ok) console.log(`::warning title=Program::intrare greșită în sport.json: ${JSON.stringify(it).slice(0, 150)}`);
    return ok;
  });
  try { const r = await rugby(); sportIn.push(...r); report.push(`Rugby: ${r.length}`); } catch (e) { console.log(`::warning title=Program rugby::${String(e).slice(0, 300)}`); }
  const sport: Ev[] = [];
  for (const it of sportIn) {
    if (it.d < today || it.d > horizon) continue;
    const key = `s_${it.venue.n.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_')}`;
    VENUES[key] ??= { n: it.venue.n, la: it.venue.la, lo: it.venue.lo, match: '^$', web: it.u ?? '' };
    sport.push({ v: key, t: it.n, s: it.t ? `${it.d}T${it.t}` : it.d, k: 'sport', u: it.u, b: it.b, x: it.x });
  }
  // Dacă azi nu avem nimic din surse automate, păstrăm meciurile de ieri care încă urmează.
  if (!sport.some((e) => e.t.startsWith('🏉')) && pi > 0 && existsSync(process.argv[pi + 1])) {
    const prevSport: Ev[] = JSON.parse(readFileSync(process.argv[pi + 1], 'utf8')).sport ?? [];
    const prevVen = JSON.parse(readFileSync(process.argv[pi + 1], 'utf8')).venues ?? {};
    for (const e of prevSport) if (e.t.startsWith('🏉') && (e.s ?? '') >= today) { sport.push(e); if (prevVen[e.v]) VENUES[e.v] ??= { n: prevVen[e.v].n, la: prevVen[e.v].la, lo: prevVen[e.v].lo, match: '^$', web: prevVen[e.v].w ?? '' }; }
  }
  sport.sort((a, b) => (a.s ?? '9').localeCompare(b.s ?? '9'));
  report.push(`Sport: ${sport.length}`);
  // Același spectacol, la aceeași oră, o singură dată.
  const seen = new Set<string>();
  const events = all.filter((e) => { const k = `${e.v}|${e.t.toLowerCase()}|${e.s}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.s ?? '9').localeCompare(b.s ?? '9') || a.t.localeCompare(b.t));
  for (const e of events) {
    e.t = cap(e.t);
    for (const k of Object.keys(e) as (keyof Ev)[]) if (e[k] === undefined || e[k] === '') delete e[k];
  }
  for (const e of sport) for (const k of Object.keys(e) as (keyof Ev)[]) if (e[k] === undefined || e[k] === '') delete e[k];
  writeFileSync(output, JSON.stringify({ v: 1, at: now.toISOString(), venues: Object.fromEntries(Object.entries(VENUES).map(([k, v]) => [k, { n: v.n, la: v.la, lo: v.lo, m: v.match, w: v.web, ...(v.r ? { r: v.r } : {}) }])), events, sport }));
  console.log(`::notice title=Program::${events.length} evenimente — ${report.join(', ')}`);
}

main();
