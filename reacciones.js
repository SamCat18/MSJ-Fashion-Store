// «Me gusta / Me encanta / No es de mi agrado» en cada producto y registro de visitas (database/automatico-2026.sql).
// Cada navegador tiene un código anónimo (msj-visitor) para votar una vez por producto y para contar visitantes únicos.
// No se guarda nombre, correo ni IP. Si las funciones SQL aún no existen, la tienda funciona igual sin los botones.
(() => {
  'use strict';
  const app = () => window.MSJApp || {};
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const totals = new Map(); // product_id → {likes, loves, dislikes}
  const mine = new Map();   // product_id → 1 | 2 | -1
  let ready = false;

  const visitor = (() => {
    const fresh = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
    try {
      let id = localStorage.getItem('msj-visitor');
      if (!uuid.test(id || '')) { id = fresh(); localStorage.setItem('msj-visitor', id); }
      return id;
    } catch { return fresh(); }
  })();

  const count = value => Number(value || 0).toLocaleString('es-PE');
  const escape = value => (app().escapeHtml || (text => String(text ?? '')))(value);

  // Tres reacciones: el valor que se guarda, el campo del total, el emoji y el texto.
  const REACTIONS = [
    {value: 1, key: 'likes', css: 'like', emoji: '👍', label: 'Me gusta'},
    {value: 2, key: 'loves', css: 'love', emoji: '😍', label: 'Me encanta'},
    {value: -1, key: 'dislikes', css: 'dislike', emoji: '👎', label: 'No es de mi agrado'}
  ];
  const empty = () => ({likes: 0, loves: 0, dislikes: 0});
  const keyOf = value => REACTIONS.find(reaction => reaction.value === value)?.key;

  function barMarkup(id, name) {
    const total = totals.get(id) || empty();
    const vote = mine.get(id) || 0;
    return `<div class="reaction-bar" data-react-product="${id}" role="group" aria-label="¿Te gusta ${escape(name)}?">`
      + REACTIONS.map(reaction => `<button type="button" class="react-btn ${reaction.css}${vote === reaction.value ? ' active' : ''}" data-react="${reaction.value}" aria-pressed="${vote === reaction.value}" title="${reaction.label}" aria-label="${reaction.label} (${total[reaction.key]})">${reaction.emoji}${total[reaction.key] > 0 ? ` <span>${count(total[reaction.key])}</span>` : ''}</button>`).join('')
      + '</div>';
  }
  function refreshBars(id) {
    document.querySelectorAll(`.reaction-bar[data-react-product="${id}"]`).forEach(bar => { bar.outerHTML = barMarkup(id, bar.getAttribute('aria-label').replace(/^¿Te gusta |\?$/g, '')); });
  }

  // Pone la barra en las tarjetas de producto y en la ficha abierta.
  function decorate() {
    if (!ready) return;
    document.querySelectorAll('.product-card[data-product]').forEach(card => {
      if (card.querySelector('.reaction-bar')) return;
      const product = app().findProduct?.(card.dataset.product);
      if (!product || !uuid.test(String(product.id))) return;
      card.querySelector('.product-info')?.insertAdjacentHTML('beforeend', barMarkup(String(product.id), product.name));
    });
    const detail = document.querySelector('.product-detail');
    const product = app().state?.dialogProduct;
    if (detail && !detail.querySelector('.reaction-bar') && product && uuid.test(String(product.id))) {
      (detail.querySelector('.detail-price') || detail.querySelector('h2'))?.insertAdjacentHTML('afterend', barMarkup(String(product.id), product.name));
    }
  }

  async function vote(button) {
    const bar = button.closest('.reaction-bar');
    const id = bar?.dataset.reactProduct;
    const client = app().client;
    if (!id || !client || button.disabled) return;
    const value = Number(button.dataset.react);
    const previous = mine.get(id) || 0;
    const next = previous === value ? 0 : value;
    const before = {...(totals.get(id) || empty())};
    // Se ve al instante; si el servidor falla, se deshace.
    const optimistic = {...before};
    if (keyOf(previous)) optimistic[keyOf(previous)]--;
    if (keyOf(next)) optimistic[keyOf(next)]++;
    totals.set(id, optimistic); next ? mine.set(id, next) : mine.delete(id); refreshBars(id);
    const {data, error} = await client.rpc('react_product', {p_product: id, p_visitor: visitor, p_value: next});
    if (error) {
      totals.set(id, before); previous ? mine.set(id, previous) : mine.delete(id); refreshBars(id);
      app().showToast?.(/Demasiados/.test(error.message) ? error.message : 'No se pudo guardar tu voto. Inténtalo otra vez.');
      return;
    }
    totals.set(id, {likes: Number(data?.likes || 0), loves: Number(data?.loves || 0), dislikes: Number(data?.dislikes || 0)}); refreshBars(id);
  }

  // Captura antes que la tarjeta: votar no abre la ficha del producto.
  window.addEventListener('click', event => {
    const button = event.target.closest?.('[data-react]');
    if (!button) return;
    event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation();
    vote(button);
  }, true);
  window.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.closest?.('[data-react]')) event.stopPropagation();
  }, true);

  async function start(attempt = 0) {
    const client = app().client;
    if (!client) { if (attempt < 20) setTimeout(() => start(attempt + 1), 250); return; }
    // Visita: una por página y visitante cada 30 minutos (lo controla el servidor).
    const page = location.pathname.split('/').pop() || 'index.html';
    const referrer = document.referrer && !document.referrer.startsWith(location.origin) ? document.referrer : '';
    client.rpc('log_visit', {p_visitor: visitor, p_page: page, p_referrer: referrer}).then(() => {}, () => {});

    const {data, error} = await client.rpc('product_reactions_summary', {p_visitor: visitor});
    if (error || !data) return; // SQL pendiente: sin botones.
    Object.entries(data.totales || {}).forEach(([id, row]) => totals.set(id, {likes: Number(row.likes || 0), loves: Number(row.loves || 0), dislikes: Number(row.dislikes || 0)}));
    Object.entries(data.mios || {}).forEach(([id, value]) => mine.set(id, Number(value)));
    ready = true;
    decorate();
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; decorate(); });
    }).observe(document.body, {childList: true, subtree: true});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => start()); else start();
})();
