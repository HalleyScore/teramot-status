const DAYS = 90;
const LABEL = { up: 'Operativo', degraded: 'Degradado', down: 'Caído', unknown: 'Sin datos' };
const BANNER = {
  up: ['Todos los sistemas operativos', 'M8 12l3 3 5-6'],
  degraded: ['Algunos servicios con rendimiento degradado', 'M12 8v4m0 4h.01'],
  down: ['Interrupción en uno o más servicios', 'M15 9l-6 6m0-6l6 6'],
  unknown: ['No pudimos obtener el estado', 'M12 8v4m0 4h.01'],
};

const $ = (id) => document.getElementById(id);
// The state goes into the markup unescaped, so only the ones we know get through.
const known = (state) => (Object.hasOwn(LABEL, state) ? state : 'unknown');
const fmtTime = (iso) => new Date(iso).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
const fmtDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmtMonth = (key) => new Date(key + '-15T12:00:00Z').toLocaleDateString('es-AR', { month: 'short', year: 'numeric' });
const fmtPct = (n) => n == null ? '—' : n.toFixed(3).replace(/\.?0+$/, '') + '%';
function fmtMin(min) {
  if (min < 1) return Math.round(min * 60) + ' s';
  if (min < 60) return Math.round(min) + ' min';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h + ' h' + (m ? ' ' + m + ' min' : '');
}

async function getJson(url) {
  const res = await fetch(url + '?t=' + Date.now(), { cache: 'no-store' });
  if (!res.ok) throw new Error(url + ': HTTP ' + res.status);
  return res.json();
}

function lastDays(n) {
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) out.push(new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10));
  return out;
}

function dayStatus(c) {
  if (!c) return 'unknown';
  const total = c.up + c.degraded + c.down;
  if (!total) return 'unknown';
  if (c.down / total > 0.02) return 'down';
  if (c.down || c.degraded) return 'degraded';
  return 'up';
}

// Degraded counts as available: the service answered, just slowly or partly.
function uptime(perDays, days) {
  let ok = 0, total = 0;
  for (const perDay of perDays) {
    for (const d of days) {
      const c = perDay[d];
      if (!c) continue;
      ok += c.up + c.degraded;
      total += c.up + c.degraded + c.down;
    }
  }
  return total ? (100 * ok / total).toFixed(2).replace(/\.?0+$/, '') + '%' : '—';
}

function render(services, status, history) {
  const days = lastDays(DAYS);
  const latest = Object.fromEntries((status?.services || []).map((s) => [s.id, s]));
  const overall = known(status?.overall);

  $('banner').dataset.status = overall;
  $('banner-title').textContent = BANNER[overall][0];
  $('banner-icon').setAttribute('d', BANNER[overall][1]);
  $('banner-sub').textContent = status ? 'Última verificación: ' + fmtTime(status.checked_at) : '';

  const all = services.map((svc) => history?.days?.[svc.id] || {});
  $('uptime').innerHTML = [['Hoy', 1], ['7 días', 7], ['30 días', 30], ['90 días', 90]].map(([label, n]) => `
    <div class="uptime-tile">
      <div class="label">Uptime · ${label}</div>
      <div class="value">${uptime(all, days.slice(-n))}</div>
    </div>`).join('');

  $('services').innerHTML = services.map((svc) => {
    const now = known(latest[svc.id]?.status);
    const perDay = history?.days?.[svc.id] || {};
    const bars = days.map((d) => {
      const c = perDay[d];
      const st = dayStatus(c);
      const tip = fmtDay(d) + ' · ' + (c ? LABEL[st] + (c.down ? ` (${c.down} fallas)` : '') : 'Sin datos');
      return `<div class="bar" data-status="${st}" data-tip="${esc(tip)}"></div>`;
    }).join('');
    return `
      <div class="service">
        <div class="service-head">
          <div>
            <div class="service-name">${esc(svc.name)}</div>
            <div class="service-desc">${esc(svc.description || '')}</div>
          </div>
          <div class="service-right">
            <div class="service-state" data-status="${now}">${LABEL[now]}</div>
            <div class="service-uptime">
              <span class="full"><strong>${uptime([perDay], days)}</strong> uptime</span>
              <span class="short"><strong>${uptime([perDay], days.slice(-30))}</strong> uptime</span>
            </div>
          </div>
        </div>
        <div class="bars">${bars}</div>
        <div class="bars-legend">
          <span><span class="full">Hace ${DAYS} días</span><span class="short">Hace 30 días</span></span>
          <span>Hoy</span>
        </div>
      </div>`;
  }).join('');
}

function renderSla(services, sla) {
  const target = sla?.target_pct ?? null;
  $('sla-target').textContent = target != null ? 'Objetivo: ' + fmtPct(target) : '';
  const months = Object.keys(sla?.months || {}).sort().reverse().slice(0, 3);
  if (!months.length) {
    $('sla').innerHTML = '<tbody><tr><td class="empty">Todavía no hay datos de SLA.</td></tr></tbody>';
    return;
  }
  $('raw-link').href = 'data/checks/' + months[0] + '.ndjson';
  const col = (i) => i === 2 ? ' class="old"' : '';
  const head = months.map((m, i) => `<th${col(i)}>${esc(fmtMonth(m))}${sla.months[m].final ? '' : ' · en curso'}</th>`).join('');
  const rows = services
    .filter((svc) => months.some((m) => sla.months[m].services[svc.id]))
    .map((svc) => `
      <tr>
        <td>${esc(svc.name)}</td>
        ${months.map((m, i) => {
          const r = sla.months[m].services[svc.id];
          if (!r) return `<td${col(i)}><span class="meta">—</span></td>`;
          const miss = target != null && r.uptime_pct != null && r.uptime_pct < target;
          return `<td${col(i)}>
            <div class="pct"${miss ? ' data-miss' : ''}>${fmtPct(r.uptime_pct)}</div>
            <div class="meta">${r.downtime_min ? fmtMin(r.downtime_min) + ' caído · ' : ''}cob. ${fmtPct(r.coverage_pct)}</div>
          </td>`;
        }).join('')}
      </tr>`).join('');
  $('sla').innerHTML = `<thead><tr><th>Servicio</th>${head}</tr></thead><tbody>${rows}</tbody>`;
}

// Three sources, one list: incidents written by hand, outages detected from
// the checks, and scheduled maintenance that is upcoming or under way.
function renderIncidents(services, manual, detected, maintenance) {
  const name = Object.fromEntries(services.map((s) => [s.id, s.name]));
  const now = Date.now();
  const items = [
    ...(manual || []).map((i) => ({ date: i.date, title: i.title, body: i.body, state: i.resolved ? 'Resuelto' : 'En curso' })),
    ...(detected?.incidents || []).map((i) => ({
      date: i.start,
      title: (name[i.id] || i.id) + ': caída detectada',
      body: i.end
        ? `Duración ${fmtMin(i.duration_min)} · hasta ${fmtTime(i.end)}`
        : `Sin respuesta desde hace ${fmtMin(i.duration_min)}`,
      state: i.end ? 'Resuelto' : 'En curso',
      tag: ['down', 'Automático'],
    })),
    ...(maintenance || []).filter((w) => Date.parse(w.end) > now).map((w) => ({
      date: w.start,
      title: w.title || 'Mantenimiento programado',
      body: (w.body ? w.body + ' ' : '') + `Hasta ${fmtTime(w.end)}`,
      state: Date.parse(w.start) > now ? 'Programado' : 'En curso',
      tag: ['maintenance', 'Mantenimiento'],
    })),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);

  $('incidents').innerHTML = items.length
    ? items.map((i) => `
        <div class="incident">
          <h3>${esc(i.title)}${i.tag ? `<span class="tag" data-kind="${i.tag[0]}">${i.tag[1]}</span>` : ''}</h3>
          <time datetime="${esc(i.date)}">${fmtTime(i.date)} · ${i.state}</time>
          <p>${esc(i.body)}</p>
        </div>`).join('')
    : '<p class="empty">Sin incidentes en los últimos días.</p>';
}

async function load() {
  const [services, status, history, sla, detected, incidents, maintenance] = await Promise.all([
    getJson('services.json').then((j) => j.services),
    getJson('data/status.json').catch(() => null),
    getJson('data/history.json').catch(() => null),
    getJson('data/sla.json').catch(() => null),
    getJson('data/detected-incidents.json').catch(() => null),
    getJson('incidents.json').catch(() => []),
    getJson('maintenance.json').catch(() => []),
  ]);
  render(services, status, history);
  renderSla(services, sla);
  renderIncidents(services, incidents, detected, maintenance);
}

const tip = $('tooltip');
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('[data-tip]');
  if (!t) { tip.style.display = 'none'; return; }
  tip.textContent = t.dataset.tip;
  tip.style.display = 'block';
});
document.addEventListener('mousemove', (e) => {
  if (tip.style.display === 'none') return;
  const x = Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8);
  tip.style.left = x + 'px';
  tip.style.top = (e.clientY + 16) + 'px';
});

load().catch((err) => { console.error(err); render([], null, null); });
setInterval(() => load().catch(console.error), 60_000);
