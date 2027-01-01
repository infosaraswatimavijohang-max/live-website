/* OPTIMIZED SUPABASE CLIENT
   - Never uses select * by default (explicit columns via COLUMN_MAP)
   - Column selection explicit
   - Built-in request monitoring
   - Pagination support
   - Request deduplication in flight
   - Missing-column retry for schema drift (strips reported column, incl. *_bs)
*/

const SUPABASE_URL = 'https://amqffyhlutiqarwdzcir.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtcWZmeWhsdXRpcWFyd2R6Y2lyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0NzY1OTMsImV4cCI6MjEwMDA1MjU5M30.lXEfA_k6me8BMZ6jggjQVnU--UzqJLmzoiDgWOazRRQ';

const SPB_MONITOR = {
  requests: 0,
  bytesDown: 0,
  bytesUp: 0,
  cacheHits: 0,
  cacheMisses: 0,
  storageDownloads: 0,
  slowQueries: [],
  log(type, bytes = 0) {
    this.requests++;
    if (type === 'download') this.bytesDown += bytes;
    if (type === 'upload') this.bytesUp += bytes;
  },
  logCacheHit() { this.cacheHits++; },
  logCacheMiss() { this.cacheMisses++; },
  logStorage() { this.storageDownloads++; },
  logSlowQuery(table, ms) {
    this.slowQueries.push({ table, ms, time: new Date().toISOString() });
    if (this.slowQueries.length > 50) this.slowQueries.shift();
  },
  getReport() {
    return {
      requests: this.requests,
      bytesDownKB: Math.round(this.bytesDown / 1024),
      bytesUpKB: Math.round(this.bytesUp / 1024),
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      storageDownloads: this.storageDownloads,
      slowQueries: this.slowQueries.slice(-10)
    };
  }
};

const SUPABASE_MONITOR = SPB_MONITOR;

/* Column maps are "best effort" for live schema compatibility.
   Missing columns are stripped automatically on retry. */
const COLUMN_MAP = {
  site_settings: 'id,schoolName,tagline,established,address,phone,email,logo,facebook,youtube,mapUrl,adminUsername,adminPassword,admissionEnabled,adminRecoveryEmail,section_texts,created_at',
  about: 'id,history,vision,mission,values,principal_name,principal_message,principal_photo,general_block,technical_block',
  stats: 'id,students,teachers,staff,graduates,years',
  slides: 'id,title,subtitle,btn_text,btn_link,image_url,sort_order,created_at',
  // teachers/staff tables are portal-managed on live DB; include both CMS and live names.
  teachers: 'id,full_name,name,subject,appointed_subject,qualification,block,photo_url,designation,status,joining_date_bs,recovery_email,email,created_at',
  staff: 'id,full_name,name,role,position,photo_url,contact,phone,department,email,address,status,created_at',
  gallery: 'id,src,image_url,url,category,caption,title,description,date,created_at',
  student_works: 'id,title,category,author,grade,body,image_url,created_at',
  notices: 'id,title,date,date_bs,content,priority,attachment_url,created_at',
  programs: 'id,name,description,visible,type,sort_order,subjects,created_at',
  events: 'id,title,date,date_bs,end_date,category,description,image_url,created_at',
  testimonials: 'id,name,role,quote,photo_url,created_at',
  marquee: 'id,enabled,items,text,created_at',
  admissions: 'id,studentName,dob,gender,applyClass,prevSchool,fatherName,fatherPhone,fatherOccupation,motherName,motherPhone,motherOccupation,province,district,municipality,ward,tole,status,submitted_at,created_at',
};

const _inFlight = new Map();
function _inflightKey(table, paramsStr) { return table + '|' + paramsStr; }

const supabase = (() => {
  const headers = {
    'apikey': SUPABASE_ANON_KEY,
    'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
    'Content-Type': 'application/json',
    'Prefer': 'return=representation'
  };

  function getColumns(table) { return COLUMN_MAP[table] || '*'; }

  function buildUrl(table, opts = {}) {
    let url = SUPABASE_URL + '/rest/v1/' + table;
    const params = [];
    const selectCols = opts.select || getColumns(table);
    params.push('select=' + encodeURIComponent(selectCols));
    if (opts.order) params.push('order=' + encodeURIComponent(opts.order));
    if (opts.limit) params.push('limit=' + opts.limit);
    if (opts.offset) params.push('offset=' + opts.offset);
    if (opts.range) params.push('offset=' + opts.range.start + '&limit=' + (opts.range.end - opts.range.start + 1));
    if (opts.id !== undefined && opts.id !== null) params.push('id=eq.' + encodeURIComponent(String(opts.id)));
    if (opts.eq) params.push(opts.eq.column + '=eq.' + encodeURIComponent(String(opts.eq.value)));
    if (opts.neq) params.push(opts.neq.column + '=neq.' + encodeURIComponent(String(opts.neq.value)));
    if (opts.in) {
      const vals = opts.in.values.map(v => encodeURIComponent(String(v))).join(',');
      params.push(opts.in.column + '=in.(' + vals + ')');
    }
    if (opts.ilike) params.push(opts.ilike.column + '=ilike.' + encodeURIComponent(String(opts.ilike.value)));
    if (opts.not) params.push(opts.not.column + '=not.is.' + opts.not.value);
    if (params.length) url += '?' + params.join('&');
    return url;
  }

  function _isColumnError(msg) {
    return /(column .* does not exist|could not find the .* column|pgrst204|42703)/i.test(msg || '');
  }
  function _extractMissingColumn(msg) {
    const text = String(msg || '');
    let m = text.match(/Could not find the ['"]([^'"]+)['"] column/i); if (m) return m[1];
    m = text.match(/column\s+["']?([a-zA-Z0-9_]+)["']?\s+does not exist/i); if (m) return m[1];
    m = text.match(/column\s+["']?[a-zA-Z0-9_]*\.([a-zA-Z0-9_]+)["']?\s+does not exist/i); if (m) return m[1];
    return null;
  }
  function _hasBsKey(payload) {
    const keys = Array.isArray(payload) ? Object.keys(payload[0] || {}) : Object.keys(payload || {});
    return keys.some(k => /_bs$/.test(k));
  }
  function _stripBsKeys(payload) {
    if (Array.isArray(payload)) return payload.map(_stripBsKeys).filter(function (r) { return r && Object.keys(r).length; });
    const out = {};
    for (const k in (payload || {})) { if (!/_bs$/.test(k)) out[k] = payload[k]; }
    return out;
  }
  function _stripColumn(payload, col) {
    if (!col) return payload;
    if (Array.isArray(payload)) return payload.map(function (r) { return _stripColumn(r, col); }).filter(function (r) { return r && Object.keys(r).length; });
    const out = {};
    for (const k in (payload || {})) { if (k !== col) out[k] = payload[k]; }
    return out;
  }
  function _stripSelectColumn(select, col) {
    if (!select || !col || select === '*') return select;
    const parts = String(select).split(',').map(function (s) { return s.trim(); }).filter(Boolean).filter(function (s) { return s !== col; });
    return parts.length ? parts.join(',') : 'id';
  }
  async function _readBody(raw) {
    const text = await raw.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
    return { text: text || '', json: json };
  }
  function _err(table, op, status, text) {
    return new Error('Supabase ' + op + ' ' + table + ': ' + status + (text ? ' — ' + text : ''));
  }

  async function api(table, opts) {
    let currentOpts = { ...(opts || {}) };
    let attempts = 0;
    while (attempts < 6) {
      attempts++;
      const url = buildUrl(table, currentOpts);
      const startTime = performance.now();
      try {
        const raw = await fetch(url, { headers });
        const body = await _readBody(raw);
        if (!raw.ok) {
          const msg = body.text || raw.statusText;
          const missing = _extractMissingColumn(msg);
          if (_isColumnError(msg) && missing && currentOpts.select) {
            const next = _stripSelectColumn(currentOpts.select, missing);
            if (next !== currentOpts.select) { currentOpts = { ...currentOpts, select: next }; continue; }
          }
          if (_isColumnError(msg) && /_bs\b/.test(String(missing || '')) && currentOpts.select) {
            const next = _stripSelectColumn(currentOpts.select, missing);
            if (next !== currentOpts.select) { currentOpts = { ...currentOpts, select: next }; continue; }
          }
          throw _err(table, 'select', raw.status + ' ' + raw.statusText, body.text);
        }
        const cl = raw.headers.get('content-length');
        const byteLen = cl ? parseInt(cl) : body.text.length;
        SPB_MONITOR.log('download', byteLen);
        const elapsed = performance.now() - startTime;
        SPB_MONITOR.logSlowQuery(table, elapsed);
        return { data: body.json, error: null };
      } catch (e) {
        return { data: null, error: e };
      }
    }
    return { data: null, error: new Error('Supabase select ' + table + ': too many column retries') };
  }

  async function write(table, url, method, payload) {
    let bodyPayload = payload;
    let attempts = 0;
    while (attempts < 6) {
      attempts++;
      const raw = await fetch(url, { method, headers, body: JSON.stringify(bodyPayload) });
      const body = await _readBody(raw);
      if (raw.ok) {
        SPB_MONITOR.log('upload', JSON.stringify(bodyPayload).length);
        SPB_MONITOR.log('download', body.text.length);
        return body.json;
      }
      const msg = body.text || raw.statusText;
      const missing = _extractMissingColumn(msg);
      if (_isColumnError(msg) && missing) {
        const cleaned = _stripColumn(bodyPayload, missing);
        const same = JSON.stringify(cleaned) === JSON.stringify(bodyPayload);
        if (!same && cleaned && (!Array.isArray(cleaned) || cleaned.length)) { bodyPayload = cleaned; continue; }
      }
      if (_isColumnError(msg) && _hasBsKey(bodyPayload)) {
        const cleaned = _stripBsKeys(bodyPayload);
        const same = JSON.stringify(cleaned) === JSON.stringify(bodyPayload);
        if (!same && cleaned && (!Array.isArray(cleaned) || cleaned.length) && Object.keys(Array.isArray(cleaned) ? cleaned[0] || {} : cleaned).length) { bodyPayload = cleaned; continue; }
      }
      throw _err(table, method.toLowerCase(), raw.status + ' ' + raw.statusText, body.text);
    }
    throw new Error('Supabase ' + method.toLowerCase() + ' ' + table + ': too many column retries');
  }

  return {
    select(table, opts = {}) {
      const key = _inflightKey(table, JSON.stringify(opts));
      if (_inFlight.has(key)) {
        SPB_MONITOR.logCacheMiss();
        return _inFlight.get(key);
      }
      const promise = (async () => {
        try {
          return await api(table, opts);
        } finally {
          _inFlight.delete(key);
        }
      })();
      _inFlight.set(key, promise);
      return promise;
    },

    async get(table, id, columns) {
      return this.select(table, { id, select: columns || getColumns(table) }).then(r => ({
        data: r.data ? r.data[0] || null : null,
        error: r.error
      }));
    },

    async insert(table, record, opts) {
      opts = opts || {};
      const returnCols = opts.returnColumns || getColumns(table);
      const url = buildUrl(table, { select: returnCols });
      const body = Array.isArray(record) ? record : { ...record };
      try {
        const data = await write(table, url, 'POST', body);
        return { data: Array.isArray(data) ? data[0] : data, error: null };
      } catch (err) {
        return { data: null, error: err };
      }
    },

    async update(table, id, updates, opts) {
      opts = opts || {};
      const returnCols = opts.returnColumns || ['id'];
      const url = buildUrl(table, { select: Array.isArray(returnCols) ? returnCols.join(',') : String(returnCols), id });
      try {
        const data = await write(table, url, 'PATCH', updates);
        return { data: (Array.isArray(data) ? data[0] : data) || null, error: null };
      } catch (err) {
        return { data: null, error: err };
      }
    },

    async upsert(table, records, opts) {
      opts = opts || {};
      const returnCols = opts.returnColumns || ['id'];
      const url = buildUrl(table, { select: Array.isArray(returnCols) ? returnCols.join(',') : String(returnCols) });
      const body = Array.isArray(records) ? records : [records];
      try {
        const data = await this._upsertWrite(url, body, table);
        return { data, error: null };
      } catch (err) {
        return { data: null, error: err };
      }
    },

    async _upsertWrite(url, body, table) {
      let bodyPayload = body;
      let attempts = 0;
      while (attempts < 6) {
        attempts++;
        const raw = await fetch(url, {
          method: 'POST',
          headers: { ...headers, 'Prefer': 'return=representation,resolution=merge-duplicates' },
          body: JSON.stringify(bodyPayload)
        });
        const textBody = await _readBody(raw);
        if (raw.ok) {
          SPB_MONITOR.log('upload', JSON.stringify(bodyPayload).length);
          SPB_MONITOR.log('download', textBody.text.length);
          return textBody.json;
        }
        const msg = textBody.text || raw.statusText;
        const missing = _extractMissingColumn(msg);
        if (_isColumnError(msg) && missing) {
          const cleaned = _stripColumn(bodyPayload, missing);
          if (JSON.stringify(cleaned) !== JSON.stringify(bodyPayload) && Array.isArray(cleaned) && cleaned.length) { bodyPayload = cleaned; continue; }
        }
        if (_isColumnError(msg) && _hasBsKey(bodyPayload)) {
          const cleaned = _stripBsKeys(bodyPayload);
          if (Array.isArray(cleaned) && cleaned.length && Object.keys(cleaned[0] || {}).length) { bodyPayload = cleaned; continue; }
        }
        throw _err(table, 'upsert', raw.status + ' ' + raw.statusText, textBody.text);
      }
      throw new Error('Supabase upsert ' + table + ': too many column retries');
    },

    async delete(table, id) {
      const url = buildUrl(table, { id });
      const raw = await fetch(url, { method: 'DELETE', headers });
      const body = await _readBody(raw);
      if (!raw.ok) return { error: _err(table, 'delete', raw.status + ' ' + raw.statusText, body.text) };
      return { error: null };
    },

    async clear(table) {
      const url = SUPABASE_URL + '/rest/v1/' + table + '?id=not.is.null';
      const raw = await fetch(url, { method: 'DELETE', headers: { ...headers, 'Prefer': 'return=minimal' } });
      const body = await _readBody(raw);
      if (!raw.ok) return { error: _err(table, 'clear', raw.status + ' ' + raw.statusText, body.text) };
      return { error: null };
    },

    async count(table, opts) {
      const url = buildUrl(table, { select: 'id', ...(opts || {}) });
      const raw = await fetch(url, { headers: { ...headers, 'Prefer': 'count=exact' }, method: 'HEAD' });
      if (!raw.ok) {
        const body = await _readBody(raw);
        throw _err(table, 'count', raw.status + ' ' + raw.statusText, body.text);
      }
      return parseInt(raw.headers.get('content-range')?.split('/')[1] || raw.headers.get('x-total-count') || '0', 10);
    },

    async countWithFallback(table) {
      try {
        return await this.count(table);
      } catch (e) {
        const keys = ['sss_' + table, 'sss_' + String(table).toUpperCase()];
        for (var i = 0; i < keys.length; i++) {
          try {
            const local = JSON.parse(localStorage.getItem(keys[i]) || 'null');
            if (Array.isArray(local)) return local.length;
          } catch (e2) {}
        }
        return 0;
      }
    },

    async dashboardStats() {
      const tables = ['slides', 'notices', 'programs', 'teachers', 'staff', 'gallery', 'events', 'testimonials'];
      const results = await Promise.allSettled(
        tables.map(t => this.countWithFallback(t).then(c => ({ table: t, count: c })))
      );
      const stats = {};
      results.forEach(r => {
        if (r.status === 'fulfilled') stats[r.value.table] = r.value.count;
        else stats[r.value?.table || 'unknown'] = 0;
      });
      return stats;
    },

    columns(table) { return getColumns(table); },
    listColumns(table) { return getColumns(table); }
  };
})();
