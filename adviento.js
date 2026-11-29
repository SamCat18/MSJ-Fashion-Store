// Calendario de Adviento MSJ (database/adviento-2026.sql): 24 puertas del 1 al 24 de diciembre (hora de Lima).
// Cada día el cliente abre la puerta de hoy y recibe SU cupón personal para los productos que elija (hoy y mañana).
// Los socios Privilège reciben un descuento mayor. Se dibuja en #advent-slot (inicio y navidad.html).
(() => {
  'use strict';
  const app = () => window.MSJApp || {};
  const escape = value => (app().escapeHtml || (text => String(text ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]))))(value);
  const money = value => (app().money || (amount => `S/ ${Number(amount || 0).toFixed(2)}`))(value);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let data = null, busy = false;

  const prize = day => day.tipo === 'amount' ? `${money(day.valor)} de descuento` : `${Number(day.valor)}% de descuento`;
  const until = iso => iso ? new Intl.DateTimeFormat('es-PE', {weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'America/Lima'}).format(new Date(iso)) : '';
  const daysLeft = iso => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 864e5));

  function door(day) {
    const number = `<span class="advent-num">${day.dia}</span>`;
    if (day.estado === 'abierto') return `<button type="button" class="advent-door open${day.usado ? ' used' : ''}" data-advent-day="${day.dia}" aria-label="Día ${day.dia}: ${escape(day.titulo)}. Ver tu cupón">${number}<span class="advent-emoji" aria-hidden="true">${escape(day.emoji)}</span><span class="advent-prize">${day.usado ? 'Usado ✓' : escape(prize(day))}</span></button>`;
    if (day.estado === 'hoy') return `<button type="button" class="advent-door today" data-advent-day="${day.dia}" aria-label="Día ${day.dia}: abrir el regalo de hoy">${number}<span class="advent-bow" aria-hidden="true">🎀</span><span class="advent-cta">¡Ábreme!</span></button>`;
    if (day.estado === 'pasado') return `<div class="advent-door past" role="img" aria-label="Día ${day.dia}: ya pasó">${number}<span class="advent-emoji" aria-hidden="true">${escape(day.emoji || '')}</span><span class="advent-prize">Ya pasó</span></div>`;
    return `<div class="advent-door locked" role="img" aria-label="Día ${day.dia}: se abre el ${day.dia} de diciembre">${number}<span class="advent-lock" aria-hidden="true">❄</span></div>`;
  }

  function status() {
    if (data.termino) return '¡Gracias por acompañarnos este Adviento! Nos vemos el próximo diciembre. 🎄';
    if (!data.hoy) return `Desde el <strong>1 de diciembre</strong>, una puerta nueva cada día con un descuento solo para ti. Faltan <strong>${daysLeft(data.empieza)} ${daysLeft(data.empieza) === 1 ? 'día' : 'días'}</strong>.`;
    const today = data.dias.find(day => day.dia === data.hoy);
    if (today?.estado === 'abierto') return `Ya abriste el regalo de hoy (día ${data.hoy}). ¡Vuelve mañana por otra puerta!`;
    return `Hoy es el <strong>día ${data.hoy}</strong>: abre tu puerta y llévate un descuento para los productos que elijas. 🎁`;
  }

  function render() {
    const slot = document.getElementById('advent-slot');
    if (!slot || !data) return;
    const vipNote = data.vip
      ? '<p class="advent-vip">✦ Eres socio Privilège: tus regalos traen un descuento mayor.</p>'
      : '<p class="advent-vip">✦ Los socios <a href="vip.html">Privilège</a> reciben descuentos aún mayores en cada puerta.</p>';
    slot.innerHTML = `<section class="advent" id="adviento" aria-labelledby="advent-title">
      <div class="advent-head"><p class="eyebrow">DEL 1 AL 24 DE DICIEMBRE</p><h2 id="advent-title">Calendario de Adviento MSJ</h2>
        <p class="advent-status" role="status">${status()}</p>${vipNote}
        ${data.sesion ? '' : '<button type="button" class="advent-login" data-advent-login>Inicia sesión para abrir tus regalos</button>'}</div>
      <div class="advent-grid">${data.dias.map(door).join('')}</div>
      <p class="advent-note">Un regalo por día y por cuenta. Cada cupón es personal, se usa una vez y vale hoy y mañana en «Cupón de descuento» al pagar.</p>
    </section>`;
  }

  function reveal(day) {
    const code = escape(day.cupon || '');
    app().openDialog?.(`<button class="dialog-close" data-close aria-label="Cerrar">×</button>
      <div class="advent-reveal"><span class="advent-reveal-emoji" aria-hidden="true">${escape(day.emoji || '🎁')}</span>
        <p class="eyebrow">ADVIENTO · DÍA ${Number(day.dia)}</p><h2 class="dialog-heading">${escape(day.titulo || 'Tu regalo')}</h2>
        <p class="advent-reveal-value">${escape(prize(day))}</p>
        ${day.vip || day.cupon_vip ? '<p class="advent-reveal-vip">✦ Descuento Privilège: tu regalo es más grande</p>' : ''}
        <p>En los productos que elijas${Number(day.minimo) > 0 ? `, con una compra desde ${escape(money(day.minimo))}` : ''}.</p>
        <div class="advent-code"><code>${code}</code><button type="button" class="secondary-button compact" data-advent-copy="${code}">Copiar cupón</button></div>
        <p class="dialog-note">Es solo para ti y se usa una vez. Escríbelo en «Cupón de descuento» al pagar.${day.vence ? ` Vence el ${escape(until(day.vence))}.` : ''}</p>
        <a class="primary-button" href="tienda.html">Elegir mis productos</a></div>`, 'auth-dialog advent-dialog');
    if (!reduceMotion) burst();
  }

  // Pequeña lluvia de copos y destellos al abrir una puerta.
  function burst() {
    const box = document.createElement('div');
    box.className = 'advent-burst'; box.setAttribute('aria-hidden', 'true');
    box.innerHTML = Array.from({length: 18}, (_, index) => `<i style="--x:${Math.round(Math.cos(index / 18 * 6.283) * (90 + Math.random() * 90))}px;--y:${Math.round(Math.sin(index / 18 * 6.283) * (90 + Math.random() * 90))}px;--d:${(Math.random() * .2).toFixed(2)}s">${index % 3 ? '❄' : '✨'}</i>`).join('');
    document.body.append(box);
    setTimeout(() => box.remove(), 1400);
  }

  async function load() {
    const client = app().client;
    if (!client) return;
    const {data: result, error} = await client.rpc('advent_calendar');
    if (error || !result) { document.getElementById('advent-slot')?.replaceChildren(); return; } // SQL pendiente
    data = result;
    render();
  }

  async function openDoor(button) {
    if (busy || !data) return;
    const number = Number(button.dataset.adventDay);
    const day = data.dias.find(item => item.dia === number);
    if (!day) return;
    if (day.estado === 'abierto') { reveal(day); return; }
    if (!data.sesion) { app().showToast?.('Inicia sesión para abrir tu regalo del día 🎁'); app().renderAccount?.(); return; }
    busy = true;
    button.classList.add('opening');
    const {data: opened, error} = await app().client.rpc('advent_open', {p_day: number});
    busy = false;
    if (error) { button.classList.remove('opening'); app().showToast?.(error.message || 'No se pudo abrir la puerta. Inténtalo otra vez.'); return; }
    await load();
    reveal({...opened, dia: number});
  }

  document.addEventListener('click', async event => {
    const doorButton = event.target.closest('[data-advent-day]');
    if (doorButton) { openDoor(doorButton); return; }
    if (event.target.closest('[data-advent-login]')) { app().renderAccount?.(); return; }
    const copy = event.target.closest('[data-advent-copy]');
    if (copy) {
      try { await navigator.clipboard.writeText(copy.dataset.adventCopy); copy.textContent = 'Copiado ✓'; app().showToast?.('Cupón copiado. Pégalo en «Cupón de descuento» al pagar.'); }
      catch { app().showToast?.(`Tu cupón es ${copy.dataset.adventCopy}`); }
    }
  });
  // Al iniciar o cerrar sesión, o al cambiar la membresía, se vuelve a pedir el calendario.
  ['msj:session', 'msj:vip'].forEach(name => document.addEventListener(name, () => load()));

  function start(attempt = 0) {
    if (!document.getElementById('advent-slot')) return;
    if (!app().client) { if (attempt < 20) setTimeout(() => start(attempt + 1), 250); return; }
    load();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => start()); else start();
})();
