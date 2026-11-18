// MSJ al día: 3 APIs públicas y gratuitas (sin clave, nada secreto en el código).
//   1) Clima ............ Open-Meteo        https://open-meteo.com          → recomienda qué ponerse hoy.
//   2) Tipo de cambio ... ExchangeRate-API  https://www.exchangerate-api.com → 1 US$ en soles y conversor.
//   3) Feriados del Perú  Nager.Date        https://date.nager.at           → próximo feriado y aviso de pedido.
// Lo carga layout.js en todas las páginas y se dibuja encima del boletín (antes del pie de página).
// Cada respuesta se guarda un tiempo en el navegador para no llamar a la API en cada visita.
(function () {
  'use strict';
  if (document.getElementById('msj-al-dia')) return;

  const API = {
    clima: (lat, lon) => `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=America%2FLima`,
    cambio: 'https://open.er-api.com/v6/latest/USD',
    feriados: 'https://date.nager.at/api/v3/NextPublicHolidays/PE'
  };
  const HOUR = 3600e3;
  const CITIES = {
    lima: ['Lima', -12.05, -77.04], arequipa: ['Arequipa', -16.41, -71.54], cusco: ['Cusco', -13.53, -71.97],
    trujillo: ['Trujillo', -8.11, -79.03], piura: ['Piura', -5.19, -80.63], chiclayo: ['Chiclayo', -6.77, -79.84],
    huancayo: ['Huancayo', -12.07, -75.21], iquitos: ['Iquitos', -3.75, -73.25], puno: ['Puno', -15.84, -70.02],
    tacna: ['Tacna', -18.01, -70.25], ica: ['Ica', -14.07, -75.73]
  };

  const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* modo privado: sin caché */ } }
  };

  // Pide la API con tiempo límite y guarda la respuesta `ttl` milisegundos.
  async function getJson(url, cacheKey, ttl) {
    const cached = store.get(cacheKey);
    if (cached && Date.now() - cached.at < ttl) return cached.data;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      store.set(cacheKey, { at: Date.now(), data });
      return data;
    } catch (error) {
      if (cached) return cached.data; // sin conexión: usa la última respuesta guardada
      throw error;
    } finally { clearTimeout(timer); }
  }

  // ---------- Interfaz ----------
  const cityKey = (store.get('msj-clima-ciudad') in CITIES) ? store.get('msj-clima-ciudad') : 'lima';
  const band = document.createElement('section');
  band.className = 'msj-al-dia';
  band.id = 'msj-al-dia';
  band.setAttribute('aria-label', 'MSJ al día: clima, tipo de cambio y feriados');
  band.innerHTML = `
    <div class="mad-head"><p class="eyebrow">MSJ AL DÍA</p><h2>Clima, dólar y feriados</h2></div>
    <div class="mad-grid">
      <article class="mad-card" id="mad-clima" aria-live="polite">
        <div class="mad-top"><span class="mad-label">Clima de hoy</span>
          <select id="mad-ciudad" aria-label="Ciudad">${Object.entries(CITIES).map(([key, [name]]) => `<option value="${key}"${key === cityKey ? ' selected' : ''}>${name}</option>`).join('')}</select></div>
        <div class="mad-body"><p class="mad-loading">Cargando el clima…</p></div>
        <p class="mad-source">Datos: Open-Meteo</p>
      </article>
      <article class="mad-card" id="mad-cambio" aria-live="polite">
        <div class="mad-top"><span class="mad-label">Tipo de cambio</span></div>
        <div class="mad-body"><p class="mad-loading">Cargando el tipo de cambio…</p></div>
        <p class="mad-source">Datos: ExchangeRate-API · Referencial. En MSJ pagas en soles.</p>
      </article>
      <article class="mad-card" id="mad-feriados" aria-live="polite">
        <div class="mad-top"><span class="mad-label">Próximo feriado</span></div>
        <div class="mad-body"><p class="mad-loading">Cargando los feriados…</p></div>
        <p class="mad-source">Datos: Nager.Date</p>
      </article>
    </div>`;
  const anchor = document.querySelector('.newsletter-band') || document.querySelector('.site-footer');
  if (!anchor) return;
  anchor.before(band);

  const body = id => document.querySelector(`#${id} .mad-body`);
  const fail = (id, text) => { body(id).innerHTML = `<p class="mad-error">${text}</p>`; };

  // ---------- 1) Clima (Open-Meteo) ----------
  // Códigos WMO → descripción e ícono.
  function describeWeather(code, isDay) {
    if (code === 0) return [isDay ? '☀️' : '🌙', 'Despejado'];
    if (code <= 2) return [isDay ? '🌤️' : '☁️', 'Parcialmente nublado'];
    if (code === 3) return ['☁️', 'Nublado'];
    if (code <= 48) return ['🌫️', 'Neblina'];
    if (code <= 57) return ['🌦️', 'Llovizna'];
    if (code <= 67 || (code >= 80 && code <= 82)) return ['🌧️', 'Lluvia'];
    if (code <= 77 || code === 85 || code === 86) return ['🌨️', 'Nieve o granizo'];
    return ['⛈️', 'Tormenta'];
  }
  // Recomendación de MSJ según la temperatura y la lluvia, con enlace al catálogo filtrado.
  function recommend(temp, code) {
    const wet = (code >= 51 && code <= 67) || code >= 80;
    if (wet) return ['Día de lluvia: casaca y calzado cerrado.', 'tienda.html?c=casacas,botas,zapatillas'];
    if (temp >= 25) return ['Hace calor: polos, shorts, vestidos y lentes de sol.', 'tienda.html?c=polos,shorts,vestidos,lentes'];
    if (temp >= 19) return ['Clima templado: camisas, blusas y jeans.', 'tienda.html?c=camisas,blusas,jeans'];
    if (temp >= 13) return ['Está fresco: poleras y casacas ligeras.', 'tienda.html?c=poleras,casacas'];
    return ['Hace frío: chompas, abrigos y botas.', 'tienda.html?c=chompas,abrigos,botas'];
  }
  async function loadWeather(key) {
    const [name, lat, lon] = CITIES[key];
    body('mad-clima').innerHTML = '<p class="mad-loading">Cargando el clima…</p>';
    try {
      const data = await getJson(API.clima(lat, lon), `msj-api-clima-${key}`, HOUR);
      const temp = Math.round(data.current.temperature_2m);
      const code = Number(data.current.weather_code);
      const [icon, text] = describeWeather(code, data.current.is_day);
      const [tip, link] = recommend(temp, code);
      body('mad-clima').innerHTML = `
        <p class="mad-big"><span aria-hidden="true">${icon}</span> ${temp}°C</p>
        <p class="mad-sub">${text} en ${escapeHtml(name)} · máx. ${Math.round(data.daily.temperature_2m_max[0])}° / mín. ${Math.round(data.daily.temperature_2m_min[0])}°</p>
        <a class="mad-link" href="${link}">${tip} Ver prendas →</a>`;
    } catch { fail('mad-clima', 'No pudimos cargar el clima ahora. Intenta más tarde.'); }
  }
  document.getElementById('mad-ciudad').addEventListener('change', event => {
    store.set('msj-clima-ciudad', event.target.value);
    loadWeather(event.target.value);
  });

  // ---------- 2) Tipo de cambio (ExchangeRate-API) ----------
  async function loadRate() {
    try {
      const data = await getJson(API.cambio, 'msj-api-cambio', 6 * HOUR);
      const pen = Number(data?.rates?.PEN);
      if (!pen) throw new Error('Sin PEN');
      const updated = data.time_last_update_unix ? new Date(data.time_last_update_unix * 1000).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' }) : '';
      window.MSJ_USD_RATE = pen; // otras partes de la tienda pueden usarlo para mostrar «≈ US$»
      body('mad-cambio').innerHTML = `
        <p class="mad-big">1 US$ = S/ ${pen.toFixed(3)}</p>
        <p class="mad-sub">${updated ? `Actualizado el ${updated}` : 'Referencial'}</p>
        <label class="mad-convert"><span>S/</span><input id="mad-soles" type="number" min="0" step="0.1" value="150" inputmode="decimal" aria-label="Monto en soles"><output id="mad-usd" for="mad-soles"></output></label>`;
      const input = document.getElementById('mad-soles');
      const output = document.getElementById('mad-usd');
      const update = () => { const soles = Math.max(0, Number(input.value) || 0); output.textContent = `≈ US$ ${(soles / pen).toFixed(2)}`; };
      input.addEventListener('input', update);
      update();
    } catch { fail('mad-cambio', 'No pudimos cargar el tipo de cambio ahora.'); }
  }

  // ---------- 3) Feriados del Perú (Nager.Date) ----------
  async function loadHolidays() {
    try {
      const list = await getJson(API.feriados, 'msj-api-feriados', 24 * HOUR);
      const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Lima' }));
      today.setHours(0, 0, 0, 0);
      const upcoming = (Array.isArray(list) ? list : [])
        .map(item => ({ ...item, day: new Date(`${item.date}T00:00:00`) }))
        .filter(item => item.day >= today)
        .slice(0, 3);
      if (!upcoming.length) throw new Error('Sin feriados');
      const fmt = day => day.toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' });
      const [next, ...rest] = upcoming;
      const days = Math.round((next.day - today) / 864e5);
      const when = days === 0 ? '¡Es hoy!' : days === 1 ? 'Mañana' : `Faltan ${days} días`;
      const orderBy = new Date(next.day); orderBy.setDate(orderBy.getDate() - 3);
      const tip = days > 3
        ? `Pide hasta el ${orderBy.toLocaleDateString('es-PE', { day: 'numeric', month: 'long' })} para tenerlo antes del feriado.`
        : 'Los envíos pueden demorar un día más por el feriado.';
      body('mad-feriados').innerHTML = `
        <p class="mad-big">${escapeHtml(next.localName)}</p>
        <p class="mad-sub">${escapeHtml(fmt(next.day))} · <strong>${when}</strong></p>
        <p class="mad-tip">${tip}</p>
        ${rest.length ? `<ul class="mad-list">${rest.map(item => `<li><span>${escapeHtml(item.localName)}</span><span>${escapeHtml(item.day.toLocaleDateString('es-PE', { day: 'numeric', month: 'short' }))}</span></li>`).join('')}</ul>` : ''}`;
    } catch { fail('mad-feriados', 'No pudimos cargar los feriados ahora.'); }
  }

  // Carga cuando la sección está por verse, para no frenar la apertura de la página.
  let started = false;
  const start = () => { if (started) return; started = true; loadWeather(cityKey); loadRate(); loadHolidays(); };
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); start(); } }, { rootMargin: '400px' });
    observer.observe(band);
  } else start();
})();
