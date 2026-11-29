// قاعدة بيانات الموقع (MySQL) + مُصدّر SQL
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const { toPanel } = require('./panel');
const { HUBS, SiteError, TYPES, normText, cleanGenres, cleanServers, epNoOfTitle, episodeId, episodeTitle, num, s_, seasonOfTitle, serverName } = require('./util');
// مجموعة اتصالات مشتركة (pool): قبل كده كل عملية كانت بتفتح اتصال TLS جديد للقاعدة (بطيء مع Aiven) — ودلوقتي بيتعاد استخدامه
const pools = new Map();
function connOptions(c) {
  const opt = { host: c.db_host || '127.0.0.1', user: c.db_user || 'root', password: c.db_password || '', database: c.db_name || 'vibehub',
    port: +c.db_port || 3306, charset: 'utf8mb4', connectTimeout: 10000 };
  if (c.db_ca) { try { opt.ssl = { ca: fs.readFileSync(c.db_ca) }; } catch { opt.ssl = { ca: c.db_ca }; } }
  else if (c.db_ssl) {
    // بنتحقق من شهادة السيرفر دايماً (غير كده أي حد في النص يقدر يعترض الاتصال ويسرق باسورد القاعدة).
    // Aiven وأمثالها: نزّل ملف CA من لوحة الخدمة وحط مساره في الإعدادات > «مسار ملف CA». للتجربة المحلية بس: DB_SSL_INSECURE=1
    if (process.env.DB_SSL_INSECURE === '1') { console.warn('⚠ DB_SSL_INSECURE=1: بنتخطى فحص شهادة القاعدة — لا تستخدمها على إنترنت مفتوح.'); opt.ssl = { rejectUnauthorized: false }; }
    else opt.ssl = { rejectUnauthorized: true };
  }
  return opt;
}
function makePool(opt) {
  return mysql.createPool({ ...opt, connectionLimit: 3, maxIdle: 1, idleTimeout: 60000, enableKeepAlive: true, waitForConnections: true });
}
function sharedPool(cfg) {
  const opt = connOptions(cfg), key = JSON.stringify([opt.host, opt.port, opt.user, opt.password, opt.database, !!opt.ssl]);
  let p = pools.get(key);
  if (!p) {
    for (const [k, old] of pools) { pools.delete(k); old.end().catch(() => {}); }      // الإعدادات اتغيّرت: اقفل القديم
    p = makePool(opt); pools.set(key, p);
  }
  return p;
}
async function closePools() { await Promise.all([...pools.values()].map(p => p.end().catch(() => {}))); pools.clear(); }

// رسالة مفهومة من غير ما نسرّب اسم الهوست أو تفاصيل داخلية (التفاصيل الكاملة في لوج السيرفر)
function dbMessage(e) {
  console.error('DB error:', e && (e.code || ''), e && e.message);
  const c = String((e && e.code) || ''), m = String((e && e.message) || '');
  if (c === 'ER_ACCESS_DENIED_ERROR') return 'اسم المستخدم أو الباسورد غلط';
  if (c === 'ER_BAD_DB_ERROR') return 'اسم القاعدة مش موجود';
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'مقدرتش أوصل لعنوان القاعدة (الهوست غلط؟)';
  if (c === 'ECONNREFUSED') return 'القاعدة رافضة الاتصال (البورت أو الهوست غلط؟)';
  if (c === 'ETIMEDOUT' || c === 'PROTOCOL_SEQUENCE_TIMEOUT') return 'القاعدة مردّتش في الوقت المحدد';
  if (/CERT|SELF.SIGNED|UNABLE_TO_VERIFY|certificate/i.test(c + ' ' + m)) return 'شهادة SSL مش موثوقة — حط ملف CA بتاع القاعدة في الإعدادات';
  return 'مقدرتش أتصل بالقاعدة';
}

// صفوف الجداول ← شكل العمل (مشترك بين loadWork و loadAll)
function buildWork(m, eps, svs, cast) {
  const work = { id: m.id, hub: m.hub, type: m.type, title: m.title, alt_title: m.alt_title || '', poster: m.poster || '', backdrop: m.backdrop || '',
    year: m.release_year instanceof Date ? String(m.release_year.getFullYear()) : (m.release_year || ''), rating: m.rating || '', studio: m.studio || '', genres: m.genres || '', classification: m.classification || '',
    overview: m.description || '', duration: m.duration || '', download: m.download || '', seasons: [],
    cast: cast.map(c => ({ name: c.name, role: c.role, img: c.img || '' })) };
  if (m.type === 'movie') {
    work.seasons = [{ number: 1, episodes: [{ number: 1, id: '', title: m.title,
      servers: svs.filter(s => s.media_id === m.id && !s.episode_id).map(s => ({ name: s.name, url: s.embed_url })) }] }];
  } else {
    const byEp = new Map();
    for (const s of svs) if (s.episode_id) { if (!byEp.has(s.episode_id)) byEp.set(s.episode_id, []); byEp.get(s.episode_id).push({ name: s.name, url: s.embed_url }); }
    const order = new Map(); let last = 1;
    for (const e of eps) {
      const sn = seasonOfTitle(e.title) || last; last = sn;
      if (!order.has(sn)) order.set(sn, []);
      const lst = order.get(sn);
      lst.push({ id: e.id, number: epNoOfTitle(e.title) || lst.length + 1, title: e.title, servers: byEp.get(e.id) || [] });
    }
    work.seasons = [...order.entries()].sort((a, b) => a[0] - b[0]).map(([number, episodes]) => ({ number, episodes }));
    if (!work.seasons.length) work.seasons = [{ number: 1, episodes: [] }];
  }
  return work;
}

class SiteDB {
  // ephemeral=true: اختبار إعدادات (مسودة) — بنفتح pool مؤقت ونقفله بعد الفحص
  constructor(cfg, ephemeral = false) { this.cfg = cfg; this.ephemeral = ephemeral; this._pool = null; }
  async connect() {
    try {
      if (this.ephemeral) { this._pool = this._pool || makePool(connOptions(this.cfg)); return await this._pool.getConnection(); }
      return await sharedPool(this.cfg).getConnection();
    } catch (e) { throw new SiteError('قاعدة البيانات مش بترد: ' + dbMessage(e)); }
  }
  async close() { if (this._pool) { await this._pool.end().catch(() => {}); this._pool = null; } }
  async ping() {
    const conn = await this.connect();
    try {
      for (const t of ['media', 'episodes', 'servers', 'cast_members']) {
        const [r] = await conn.query('SHOW TABLES LIKE ?', [t]);
        if (!r.length) throw new SiteError(`جدول «${t}» مش موجود — شغّل موقع VibeHub مرة واحدة على نفس القاعدة الأول`);
      }
      return true;
    } finally { conn.release(); }
  }
  async listWorks() {
    const conn = await this.connect();
    try {
      // joins على جداول مجمّعة (GROUP BY مرة واحدة) بدل subqueries متداخلة بتتنفّذ لكل عمل
      const [rows] = await conn.query(`SELECT m.id, m.hub, m.type, m.title, m.alt_title, m.poster, m.release_year, m.rating,
        COALESCE(ec.c, 0) AS eps, COALESCE(sc.c, 0) AS srv, COALESCE(en.c, 0) AS eps_no_srv
        FROM media m
        LEFT JOIN (SELECT media_id, COUNT(*) c FROM episodes GROUP BY media_id) ec ON ec.media_id = m.id
        LEFT JOIN (SELECT COALESCE(s.media_id, e.media_id) mid, COUNT(*) c FROM servers s LEFT JOIN episodes e ON e.id = s.episode_id GROUP BY mid) sc ON sc.mid = m.id
        LEFT JOIN (SELECT e.media_id, COUNT(*) c FROM episodes e WHERE NOT EXISTS (SELECT 1 FROM servers s WHERE s.episode_id = e.id) GROUP BY e.media_id) en ON en.media_id = m.id
        ORDER BY m.hub, m.type, m.title`);
      return rows.map(r => ({ id: r.id, hub: r.hub, type: r.type, title: r.title, alt_title: r.alt_title || '', poster: r.poster || '',
        year: r.release_year || '', rating: r.rating || '', episodes: +r.eps, servers: +r.srv,
        missing: r.type === 'movie' ? (+r.srv ? 0 : 1) : +r.eps_no_srv }));
    } finally { conn.release(); }
  }
  async loadWork(sid) {
    const conn = await this.connect();
    try {
      const [[m]] = await conn.query('SELECT * FROM media WHERE id=?', [sid]);
      if (!m) throw new SiteError('العمل مش موجود');
      const [eps] = await conn.query('SELECT * FROM episodes WHERE media_id=? ORDER BY sort_order, id', [sid]);
      const [svs] = await conn.query('SELECT id, media_id, episode_id, name, embed_url, sort_order FROM servers WHERE media_id=? OR episode_id IN (SELECT id FROM episodes WHERE media_id=?) ORDER BY sort_order, id', [sid, sid]);
      const [cast] = await conn.query('SELECT name, role, img FROM cast_members WHERE media_id=? ORDER BY sort_order, id', [sid]);
      return buildWork(m, eps, svs, cast);
    } finally { conn.release(); }
  }
  // كل أعمال الموقع بتفاصيلها (حلقات + سيرفرات + كاست) بـ4 استعلامات بس بدل استعلامات لكل عمل — بيستخدمها مزامنة «الموقع ← قائمتي»
  async loadAll() {
    const conn = await this.connect();
    try {
      const [media] = await conn.query('SELECT * FROM media ORDER BY sort_order, id');
      const [eps] = await conn.query('SELECT * FROM episodes ORDER BY sort_order, id');
      const [svs] = await conn.query('SELECT s.id, COALESCE(s.media_id, e.media_id) AS media_id, s.episode_id, s.name, s.embed_url, s.sort_order FROM servers s LEFT JOIN episodes e ON e.id = s.episode_id ORDER BY s.sort_order, s.id');
      const [cast] = await conn.query('SELECT media_id, name, role, img FROM cast_members ORDER BY sort_order, id');
      const group = (rows, key) => { const g = new Map(); for (const r of rows) { const k = r[key]; if (!g.has(k)) g.set(k, []); g.get(k).push(r); } return g; };
      const E = group(eps, 'media_id'), V = group(svs, 'media_id'), C = group(cast, 'media_id');
      return media.map(m => buildWork(m, E.get(m.id) || [], V.get(m.id) || [], C.get(m.id) || []));
    } finally { conn.release(); }
  }
  // لو العمل متنشر قبل كده في الموقع (من غير ما يكون مربوط بقائمتك) نرجّع الـID بتاعه عشان نحدّثه بدل ما نعمل نسخة تانية
  async findMatch(w) {
    const conn = await this.connect();
    try {
      const [rows] = await conn.query('SELECT id, title, alt_title, release_year FROM media WHERE type=?', [w.type]);
      const nt = normText(w.title), na = normText(w.alt_title || ''), y = String(num(w.year, true) || '').slice(0, 4);
      const ry = r => r.release_year instanceof Date ? String(r.release_year.getFullYear()) : String(r.release_year || '').slice(0, 4);
      const c = rows.filter(r => { const t = normText(r.title), a = normText(r.alt_title || ''); return (t && (t === nt || t === na)) || (a && (a === nt || (na && a === na))); });
      const hit = c.find(r => y && ry(r) === y) || c.find(r => !y || !ry(r));
      return hit ? hit.id : '';
    } finally { conn.release(); }
  }
  async deleteWork(sid) {
    const conn = await this.connect();
    try {
      const [r] = await conn.query('DELETE FROM media WHERE id=?', [sid]); // الحلقات والسيرفرات والكاست بتتمسح بالـ CASCADE
      if (!r.affectedRows) throw new SiteError('العمل مش موجود');
    } finally { conn.release(); }
  }
  static async nextSid(conn, hub, typ) {
    const prefix = `${hub}-${typ}`;
    const [rows] = await conn.query('SELECT id FROM media WHERE id LIKE ?', [prefix + '-%']);
    let top = 1000;
    for (const r of rows) { const m = r.id.match(/-(\d+)$/); if (m) top = Math.max(top, +m[1]); }
    return `${prefix}-${top + 1}`;
  }
  async saveWork(w, deleteMissing = true) {
    const title = s_(w.title, 255);
    if (!title) throw new SiteError('اسم العمل مطلوب');
    if (!TYPES.includes(w.type)) throw new SiteError('النوع لازم يكون series أو movie');
    if (!HUBS.includes(w.hub)) throw new SiteError('القسم (Hub) غير صحيح');
    const conn = await this.connect();
    let locked = false;
    try {
      await conn.beginTransaction();
      let sid = String(w.id || ''), ex = [];
      if (sid) [ex] = await conn.query('SELECT id, type FROM media WHERE id=? FOR UPDATE', [sid]);
      const created = !ex.length;
      if (created) {
        // قفل على مستوى القاعدة لحد الـcommit: لو نشرت من مكانين مع بعض مفيش اتنين ياخدوا نفس الـID
        const [[lk]] = await conn.query("SELECT GET_LOCK('vhub_next_sid', 15) AS l");
        if (!lk || +lk.l !== 1) throw new SiteError('القاعدة مشغولة — جرّب تاني');
        locked = true;
        sid = await SiteDB.nextSid(conn, w.hub, w.type);
        if (!/^[\w\-]{1,100}$/.test(sid)) throw new SiteError('ID غير صالح');
      }
      const y = num(w.year, true);
      const vals = [w.hub, w.type, title, s_(w.alt_title, 200), s_(w.poster, 600), s_(w.backdrop, 600), y ? y.slice(0, 10) : null,
        s_(num(w.rating), 10), s_(w.studio, 150), s_(cleanGenres(w.genres), 255), s_(w.classification, 10), s_(w.overview, 20000),
        s_(w.duration, 40), s_(w.download, 600)];
      if (created) {
        const [[{ mx }]] = await conn.query('SELECT COALESCE(MAX(sort_order),0) mx FROM media');
        await conn.query('INSERT INTO media (id,hub,type,title,alt_title,poster,backdrop,release_year,rating,studio,genres,classification,description,duration,download,sort_order) VALUES (' + Array(16).fill('?').join(',') + ')', [sid, ...vals, +mx + 1]);
      } else {
        await conn.query('UPDATE media SET hub=?,type=?,title=?,alt_title=?,poster=?,backdrop=?,release_year=?,rating=?,studio=?,genres=?,classification=?,description=?,duration=?,download=? WHERE id=?', [...vals, sid]);
      }
      if (Array.isArray(w.cast)) {
        await conn.query('DELETE FROM cast_members WHERE media_id=?', [sid]);
        let i = 0;
        for (const c of w.cast.slice(0, 80)) {
          const n = s_(c && typeof c === 'object' ? c.name : c, 120);
          if (n) await conn.query('INSERT INTO cast_members (media_id,name,role,img,sort_order) VALUES (?,?,?,?,?)',
            [sid, n, (c && typeof c === 'object' ? s_(c.role, 40) : null) || 'Main', c && typeof c === 'object' ? s_(c.img, 500) : null, i++]);
        }
      }
      const stats = { episodes: 0, servers: 0 };
      if (w.type === 'movie') {
        const eps = ((w.seasons || [{}])[0] || {}).episodes || [{}];
        await conn.query('DELETE FROM servers WHERE media_id=? AND episode_id IS NULL', [sid]);
        await conn.query('DELETE FROM episodes WHERE media_id=?', [sid]);
        let k = 0;
        for (const sv of cleanServers((eps[0] || {}).servers)) {
          await conn.query('INSERT INTO servers (media_id,episode_id,name,embed_url,sort_order) VALUES (?,NULL,?,?,?)', [sid, sv.name || serverName(sv.url), sv.url, k++]);
          stats.servers++;
        }
      } else {
        const [oldRows] = await conn.query('SELECT id FROM episodes WHERE media_id=?', [sid]);
        const old = oldRows.map(r => r.id), used = new Set(old), keep = new Set();
        const fallback = s_(w.backdrop, 600) || s_(w.poster, 600);
        for (const s of w.seasons || []) {
          const sn = Math.max(1, Math.min(99, +s.number || 1));
          for (const e of s.episodes || []) {
            const n = Math.max(1, Math.min(999, +e.number || 1));
            const servers = cleanServers(e.servers);
            const isOld = !!e.id && used.has(String(e.id));
            if (!servers.length && !isOld) continue;
            const eid = isOld ? String(e.id) : episodeId(sid, sn, n);
            if (!isOld && keep.has(eid)) continue;
            const etitle = isOld ? (s_(e.title, 255) || eid) : episodeTitle(sn, n, e.customTitle ?? e.title);
            const order = (sn - 1) * 1000 + n - 1;
            if (isOld || used.has(eid)) await conn.query('UPDATE episodes SET title=?, sort_order=? WHERE id=? AND media_id=?', [etitle, order, eid, sid]);
            else await conn.query('INSERT INTO episodes (id,media_id,title,image,sort_order) VALUES (?,?,?,?,?)', [eid, sid, etitle, s_(e.image, 600) || fallback, order]);
            keep.add(eid); stats.episodes++;
            await conn.query('DELETE FROM servers WHERE episode_id=?', [eid]);
            let k = 0;
            for (const sv of servers) {
              await conn.query('INSERT INTO servers (media_id,episode_id,name,embed_url,sort_order) VALUES (?,?,?,?,?)', [sid, eid, sv.name || serverName(sv.url), sv.url, k++]);
              stats.servers++;
            }
          }
        }
        const gone = old.filter(i => !keep.has(i));
        if (gone.length && deleteMissing) await conn.query(`DELETE FROM episodes WHERE media_id=? AND id IN (${gone.map(() => '?').join(',')})`, [sid, ...gone]);
      }
      await conn.commit();
      return { id: sid, created, stats };
    } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
    finally { if (locked) { try { await conn.query("SELECT RELEASE_LOCK('vhub_next_sid')"); } catch (_) { /* الاتصال وقع: القفل بيتحرر لوحده */ } } conn.release(); }
  }
}

// ====================================================================== SQL export
// بيطلّع SQL على نفس جداول موقع VibeHub (media / episodes / servers / cast_members) — مش جداول منفصلة.
// الجداول لازم تكون موجودة (شغّل الموقع مرة على القاعدة). الاستيراد آمن لو اتكرر: العمل بيتحدّث (ON DUPLICATE KEY) وحلقاته وسيرفراته بتتبدّل.
const sq = v => "'" + String(v ?? '').replace(/\0/g, '').replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";
const q = v => v === null || v === undefined ? 'NULL' : sq(v);
function exportId(pw) {
  if (/^[\w\-]{1,100}$/.test(pw.id)) return pw.id;                       // منشور قبل كده: نفس الـID
  const h = crypto.createHash('sha1').update([normText(pw.title), pw.year, pw.type].join('|')).digest('hex').slice(0, 10);
  return `${pw.hub}-${pw.type}-x${h}`;                                    // ثابت لنفس العمل، وحرف x بيمنع تعارضه مع أرقام الموقع
}
function buildSql(works) {
  const L = [`-- تم التصدير من V+HUB بتاريخ ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    '-- بيشتغل على جداول VibeHub الموجودة (media / episodes / servers / cast_members). خد نسخة احتياطية من القاعدة قبل الاستيراد.',
    'SET NAMES utf8mb4;', 'SET @so = (SELECT COALESCE(MAX(sort_order), 0) FROM media);', ''];
  let n = 0;
  const seen = new Set();
  for (const w of works) {
    const pw = toPanel(w), title = s_(pw.title, 255);
    if (!title || !TYPES.includes(pw.type) || !HUBS.includes(pw.hub)) continue;
    const sid = exportId(pw);
    if (seen.has(sid)) continue;
    seen.add(sid);
    const y = num(pw.year, true);
    const m = [sid, pw.hub, pw.type, title, s_(pw.alt_title, 200), s_(pw.poster, 600), s_(pw.backdrop, 600), y ? y.slice(0, 10) : null, s_(num(pw.rating), 10),
      s_(pw.studio, 150), s_(cleanGenres(pw.genres), 255), s_(pw.classification, 10), s_(pw.overview, 20000), s_(pw.duration, 40), s_(pw.download, 600)];
    const cols = ['id', 'hub', 'type', 'title', 'alt_title', 'poster', 'backdrop', 'release_year', 'rating', 'studio', 'genres', 'classification', 'description', 'duration', 'download'];
    const eps = [], srv = [], fallback = s_(pw.backdrop, 600) || s_(pw.poster, 600);
    if (pw.type === 'movie') {
      let k = 0;
      for (const sv of cleanServers((((pw.seasons || [{}])[0] || {}).episodes || [{}])[0]?.servers)) srv.push(`(${sq(sid)},NULL,${sq(sv.name || serverName(sv.url))},${sq(sv.url)},${k++})`);
    } else {
      const keep = new Set();
      for (const s of pw.seasons || []) {
        const sn = Math.max(1, Math.min(99, +s.number || 1));
        for (const e of s.episodes || []) {
          const en = Math.max(1, Math.min(999, +e.number || 1)), servers = cleanServers(e.servers);
          if (!servers.length) continue;
          const eid = episodeId(sid, sn, en);
          if (keep.has(eid)) continue;
          keep.add(eid);
          eps.push(`(${sq(eid)},${sq(sid)},${sq(episodeTitle(sn, en, e.customTitle))},${q(fallback)},${(sn - 1) * 1000 + en - 1})`);
          let k = 0;
          for (const sv of servers) srv.push(`(${sq(sid)},${sq(eid)},${sq(sv.name || serverName(sv.url))},${sq(sv.url)},${k++})`);
        }
      }
    }
    L.push('-- ' + title.replace(/[\r\n]+/g, ' '));
    L.push(`DELETE FROM \`servers\` WHERE media_id = ${sq(sid)};`, `DELETE FROM \`episodes\` WHERE media_id = ${sq(sid)};`, `DELETE FROM \`cast_members\` WHERE media_id = ${sq(sid)};`);
    L.push('SET @so = @so + 1;');
    L.push(`INSERT INTO \`media\` (${cols.map(c => '`' + c + '`').join(',')},\`sort_order\`) VALUES (${m.map(q).join(',')},@so)\n  ON DUPLICATE KEY UPDATE ` +
      cols.slice(1).map(c => `\`${c}\`=VALUES(\`${c}\`)`).join(',') + ';');
    const cast = (pw.cast || []).slice(0, 80).map((c, i) => ({ n: s_(c.name, 120), r: s_(c.role, 40) || 'Main', img: s_(c.img, 500), i })).filter(c => c.n);
    if (cast.length) L.push('INSERT INTO `cast_members` (`media_id`,`name`,`role`,`img`,`sort_order`) VALUES\n' + cast.map(c => `(${sq(sid)},${sq(c.n)},${sq(c.r)},${q(c.img)},${c.i})`).join(',\n') + ';');
    if (eps.length) L.push('INSERT INTO `episodes` (`id`,`media_id`,`title`,`image`,`sort_order`) VALUES\n' + eps.join(',\n') + ';');
    if (srv.length) L.push('INSERT INTO `servers` (`media_id`,`episode_id`,`name`,`embed_url`,`sort_order`) VALUES\n' + srv.join(',\n') + ';');
    n += srv.length;
    L.push('');
  }
  return { sql: L.join('\n'), n };
}

module.exports = { closePools, SiteDB, sq, buildSql };
