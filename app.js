const main = document.querySelector('main');
const dialog = document.querySelector('dialog');
const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const dateLabel = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const formatDate = date => dateLabel.format(new Date(date));
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const formData = form => Object.fromEntries(new FormData(form));
const selection = { origin: '', destination: '', date: '', route: '' };
const nearbyKm = 40;
const place = { state: 'idle', message: '', position: null };
let config;
let trips = [];
let originChosen = false;
let demoApi;
let operatorDate;
let openId;
let requestNumber = 0;

// Un sitio estático, como GitHub Pages, no tiene /api: la demo funciona entonces dentro del navegador.
async function start() {
  const response = await fetch('/api/config');
  if (response.status === 404) {
    ({ demoApi } = await import('./demo-api.mjs'));
    document.querySelector('.notice span').textContent += ' Las reservas se guardan solo en este navegador.';
  }
  return api('/config');
}
async function api(path, body) {
  if (demoApi) return demoApi(path, body);
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  };
  const response = await fetch('/api' + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
const options = values => values.map(value => `<option>${escape(value)}</option>`).join('');
const status = value => ({ reservado: 'Reservado', cancelado: 'Cancelado', embarcado: 'Embarcado' })[value];
const routeById = id => config.routes.find(route => route.id === id);
const routeStops = (route, way) => way === 'ida' ? route.stops : route.stops.toReversed();
const minutes = time => time.split(':').reduce((hours, mins) => hours * 60 + +mins, 0);
const duration = trip => minutes(trip.stops[trip.to].time) - minutes(trip.stops[trip.from].time);
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const kilometers = km => km < 1 ? `${Math.round(km * 100) * 10} m` : `${km.toLocaleString('es-CO', { maximumFractionDigits: 1 })} km`;
const direction = value => value === 'ida' ? 'Ida' : 'Vuelta';
const formError = message => `<p class="error" role="alert">${escape(message)}</p>`;
const blank = message => `<p class="panel subtle">${escape(message)}</p>`;

function showDialog(title, content) {
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${escape(title)}</h2>
    <button type="button" class="secondary" data-action="close">Cerrar</button></div>${content}`;
  if (!dialog.open) dialog.showModal();
}
function setFeedback(container, message, error = true) {
  const feedback = container.querySelector('.feedback');
  feedback.classList.toggle('error', error);
  feedback.textContent = message;
}
function destinationOptions(form) {
  const origin = form.elements.origin.value;
  const allowed = origin === config.urban ? config.stops.map(stop => stop.name).filter(name => name !== config.urban) : [config.urban];
  form.elements.destination.innerHTML = options(allowed);
  if (allowed.includes(selection.destination)) form.elements.destination.value = selection.destination;
}
function distanceKm(a, b) {
  const rad = degrees => degrees * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
function renderPlace() {
  const box = main.querySelector('#place');
  if (!box) return;
  box.querySelector('p').textContent = place.message;
  const button = box.querySelector('button');
  button.disabled = place.state === 'locating';
  button.textContent = place.state === 'located' ? 'Actualizar ubicación' : 'Usar mi ubicación';
}
function setPlace(state, message, position = null) {
  Object.assign(place, { state, message, position });
  renderPlace();
}
// La posición se usa solo en este navegador: nunca se envía al servidor.
function locate(replaceOrigin) {
  const manual = 'Elige tu parada de origen en el buscador.';
  if (!window.isSecureContext || !navigator.geolocation) {
    setPlace('failed', `Este navegador solo comparte la ubicación en conexiones seguras (HTTPS). ${manual}`);
    return;
  }
  setPlace('locating', 'Buscando tu ubicación…');
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    const position = { lat: coords.latitude, lon: coords.longitude };
    const [nearest] = config.stops.map(stop => ({ name: stop.name, km: distanceKm(position, stop) })).sort((a, b) => a.km - b.km);
    if (nearest.km > nearbyKm) {
      setPlace('located', `Estás a ${kilometers(nearest.km)} de la parada más cercana, fuera de la zona de servicio. ${manual}`);
    } else {
      const approximate = coords.accuracy > 1000 ? ` Ubicación aproximada, con margen de ${kilometers(coords.accuracy / 1000)}.` : '';
      setPlace('located', `Tu parada más cercana es ${nearest.name}, a ${kilometers(nearest.km)} en línea recta.${approximate}`, position);
      if (replaceOrigin || !originChosen) selection.origin = nearest.name;
    }
    const form = main.querySelector('#search');
    if (!form) return;
    if (replaceOrigin || !originChosen) {
      form.elements.origin.value = selection.origin;
      destinationOptions(form);
      selection.destination = form.elements.destination.value;
      originChosen = false;
    }
    loadPassenger();
  }, error => {
    setPlace('failed', `${error.code === 1 ? 'No diste permiso para usar tu ubicación.' : 'No pudimos obtener tu ubicación.'} ${manual}`);
    loadPassenger();
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}
function routeMap(routes) {
  const width = 400, height = 250, padX = 34, padY = 40;
  const points = place.position ? [...config.stops, place.position] : config.stops;
  const lats = points.map(point => point.lat), lons = points.map(point => point.lon);
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const scale = Math.min((width - padX * 2) / (east - west), (height - padY * 2) / (north - south));
  const project = ({ lat, lon }) => [
    width / 2 + (lon - (west + east) / 2) * scale, height / 2 - (lat - (south + north) / 2) * scale
  ].map(value => +value.toFixed(1));
  const at = Object.fromEntries(config.stops.map(stop => [stop.name, project(stop)]));
  const active = selection.route ? routes.filter(route => route.id === selection.route) : routes;
  const lines = config.routes.map((route, i) => ({ route, shift: (i - 1) * 4, on: active.includes(route) }))
    .sort((a, b) => a.on - b.on)
    .map(({ route, shift, on }) => `<polyline points="${route.stops.map(name => at[name].map(value => value + shift).join()).join(' ')}"
      stroke="${on ? route.color : '#c3cec2'}" stroke-width="${on ? 4 : 2}"/>`).join('');
  const middle = config.stops.reduce((sum, stop) => sum + stop.lat, 0) / config.stops.length;
  const userAbove = place.position && project(place.position)[1] < at[selection.origin][1];
  const marks = config.stops.map(({ name, lat }) => {
    const [x, y] = at[name];
    const below = place.position && name === selection.origin ? userAbove : lat < middle;
    const anchor = x < width * .25 ? 'start' : x > width * .75 ? 'end' : 'middle';
    const key = name === selection.origin || name === selection.destination;
    return `<circle cx="${x}" cy="${y}" r="${key ? 8 : 6}" class="stop${key ? ' key' : ''}"/>
      <text x="${x + (anchor === 'start' ? -8 : anchor === 'end' ? 8 : 0)}" y="${below ? y + 24 : y - 15}" text-anchor="${anchor}">${escape(name)}</text>`;
  }).join('');
  let user = '';
  if (place.position) {
    const [x, y] = project(place.position);
    const [ox, oy] = at[selection.origin];
    user = `<line x1="${x}" y1="${y}" x2="${ox}" y2="${oy}" class="walk"/><circle cx="${x}" cy="${y}" r="7" class="user"/>
      <text x="${x}" y="${userAbove ? y - 13 : y + 23}" text-anchor="middle" class="user-label">Tú</text>`;
  }
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Esquema de las rutas entre ${escape(selection.origin)} y ${escape(selection.destination)}">
    <g fill="none" stroke-linejoin="round" stroke-linecap="round">${lines}</g>${marks}${user}</svg>`;
}
function renderRoutes() {
  const { origin, destination } = selection;
  const routes = config.routes.filter(route => route.stops.includes(origin) && route.stops.includes(destination));
  const way = destination === config.urban ? 'ida' : 'vuelta';
  if (!routes.some(route => route.id === selection.route)) selection.route = '';
  const card = (id, name, color, detail, info) => `<button type="button" class="route-card" data-action="route" data-route="${id}"
    aria-pressed="${selection.route === id}" style="--route:${color}"><strong>${escape(name)}</strong>
    ${detail ? `<span class="small">${detail}</span>` : ''}<span class="small subtle">${info}</span></button>`;
  main.querySelector('#routes').innerHTML = `<figure class="panel route-map">${routeMap(routes)}
      <figcaption class="small subtle">Esquema con posiciones de ejemplo. No muestra vías reales.</figcaption></figure>
    <div class="route-list" role="group" aria-label="Elige una ruta">
      ${routes.length > 1 ? card('', 'Todas las rutas', 'var(--forest)', '', `${routes.length} alternativas para este viaje`) : ''}
      ${routes.map(route => {
        const own = trips.filter(trip => trip.route === route.id);
        const names = routeStops(route, way);
        const leg = names.slice(names.indexOf(origin), names.indexOf(destination) + 1);
        const seats = own.reduce((sum, trip) => sum + trip.available, 0);
        return card(route.id, route.name, route.color, leg.map(escape).join(' → '), own.length
          ? [`${Math.min(...own.map(duration))} min`, `desde ${money.format(Math.min(...own.map(trip => trip.fare)))}`,
            plural(own.length, 'salida', 'salidas'), seats ? plural(seats, 'cupo', 'cupos') : 'agotada'].join(' · ')
          : 'Sin salidas en esta fecha');
      }).join('')}
    </div>`;
}
function renderTrips() {
  const { destination, route } = selection;
  main.querySelector('#results').innerHTML = trips.filter(trip => !route || trip.route === route).map(trip => `<article class="panel trip">
      <div><div class="time">${trip.stops[trip.from].time}</div><span class="small subtle">Abordaje</span></div>
      <div><h3>${escape(destination)}</h3><div class="small subtle">${escape(routeById(trip.route)?.name ?? trip.route)} · Llega ${trip.stops[trip.to].time} · ${escape(trip.vehicle)}</div>
        <span class="badge ${trip.available ? '' : 'full'}">${trip.available ? plural(trip.available, 'cupo', 'cupos') : 'Agotada'}</span></div>
      <div class="price">${money.format(trip.fare)}<div class="small subtle">COP</div></div>
      <button data-action="book" data-id="${trip.id}" ${trip.available ? '' : 'disabled'}>${trip.available ? 'Reservar' : 'Agotada'}</button>
    </article>`).join('') || blank('No hay salidas para esta búsqueda. Prueba con otra ruta o fecha.');
}
function showPassenger() {
  main.innerHTML = `
    <section class="hero" aria-labelledby="headline">
      <div><h1 id="headline">Reserva tu cupo<br><em>hacia Cali.</em></h1>
      <p>Viaja en una salida compartida desde una parada de tu corregimiento.</p></div>
      <div class="place" id="place"><h2>Tu ubicación</h2><p role="status"></p>
        <button type="button" data-action="locate">Usar mi ubicación</button></div>
    </section>
    <section class="panel search" aria-labelledby="search-title">
      <h2 id="search-title">Busca tu salida</h2>
      <form class="search-grid" id="search">
        <label>Parada de origen<select name="origin">${options(config.stops.map(stop => stop.name))}</select></label>
        <label>Destino<select name="destination"></select></label>
        <label>Fecha<input name="date" type="date" required min="${config.today}"></label>
        <button>Buscar salidas</button>
      </form>
    </section>
    <section aria-labelledby="routes-title">
      <div class="section-head"><h2 id="routes-title">Rutas disponibles</h2></div>
      <div id="routes" class="routes"></div>
    </section>
    <section aria-labelledby="results-title">
      <div class="section-head"><h2 id="results-title">Salidas</h2>
        <button type="button" class="secondary" data-action="lookup">Consultar reserva</button></div>
      <div id="results" class="results" aria-live="polite"></div>
    </section>`;
  const form = main.querySelector('#search');
  form.elements.origin.value = selection.origin;
  form.elements.date.value = selection.date;
  destinationOptions(form);
  form.elements.origin.addEventListener('change', () => {
    originChosen = true;
    destinationOptions(form);
  });
  renderPlace();
  loadPassenger();
  if (place.state === 'idle') locate(false);
}
async function loadPassenger() {
  const results = main.querySelector('#results');
  if (!results) return;
  const request = ++requestNumber;
  const { date, origin, destination } = selection;
  results.innerHTML ||= '<p class="subtle">Buscando salidas…</p>';
  try {
    const rows = await api(`/salidas?fecha=${date}`);
    if (request !== requestNumber || !results.isConnected) return;
    trips = rows.flatMap(row => {
      const from = row.stops.findIndex(stop => stop.name === origin);
      const to = row.stops.findIndex(stop => stop.name === destination);
      return from >= 0 && to > from && (row.direction === 'ida' ? to === row.stops.length - 1 : from === 0)
        ? [{ ...row, from, to }] : [];
    }).sort((a, b) => a.stops[a.from].time.localeCompare(b.stops[b.from].time));
    renderRoutes();
    renderTrips();
  } catch (error) {
    if (request === requestNumber && results.isConnected) results.innerHTML = formError(error.message);
  }
}
function bookDialog(id) {
  const trip = trips.find(row => row.id === id);
  if (!trip) return;
  const from = trip.stops[trip.from];
  showDialog('Reserva un cupo', `<form id="book" class="stack" data-id="${id}" data-origin="${trip.from}" data-destination="${trip.to}">
    <p class="subtle">${escape(routeById(trip.route)?.name ?? trip.route)} · ${escape(from.name)} · ${from.time} · ${formatDate(trip.date)} · ${money.format(trip.fare)} COP</p>
    <label>¿Para quién reservas?<select name="relation"><option value="propia">Para mí</option><option value="otra">Para otra persona</option></select></label>
    <label>Nombre ficticio del pasajero<input name="name" placeholder="Ej. Camila Demo" minlength="2" maxlength="80" required autocomplete="off"></label>
    <label>Teléfono ficticio de contacto<input name="phone" value="0000000000" readonly inputmode="numeric"></label>
    <p class="feedback" role="status"></p><button>Confirmar reserva</button>
  </form>`);
}
function ticketDialog(ticket, title = 'Tu reserva') {
  const { code, name, date, origin, destination, fare } = ticket;
  const details = [
    ['Pasajero', name], ['Estado', status(ticket.status)], ['Ruta', ticket.route], ['Fecha', formatDate(date)],
    ['Hora estimada', origin.time], ['Parada', origin.name],
    ['Destino', destination.name], ['Tarifa', `${money.format(fare)} COP`]
  ];
  showDialog(title, `<div class="stack"><p>Código de reserva</p><div><strong class="code">${escape(code)}</strong></div>
    <dl class="ticket-detail">${details.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
    <p class="feedback" role="status"></p>
    ${ticket.status === 'reservado' ? `<button class="secondary danger" data-action="ask-cancel" data-code="${escape(code)}">Cancelar reserva</button>` : ''}
  </div>`);
}
function showOperator() {
  main.innerHTML = `
    <header class="operator-head"><h1>Panel de despacho</h1><p class="subtle">Salidas y listas de embarque</p></header>
    <section class="panel operator-controls" aria-label="Controles de despacho">
      <label>Fecha<input id="operator-date" type="date" value="${operatorDate}" required></label>
      <button class="secondary" data-action="refresh">Actualizar</button>
      <button data-action="publish">Publicar salida</button>
    </section>
    <div class="section-head"><h2 id="operator-title">Salidas del día</h2></div>
    <section id="operator-results" class="results" aria-labelledby="operator-title"></section>`;
  main.querySelector('#operator-date').addEventListener('change', event => {
    if (!event.target.value) return;
    operatorDate = event.target.value;
    openId = undefined;
    loadOperator();
  });
  loadOperator();
}
async function loadOperator() {
  const results = main.querySelector('#operator-results');
  if (!results) return;
  const request = ++requestNumber;
  results.innerHTML ||= '<p class="subtle">Cargando salidas…</p>';
  try {
    const rows = await api(`/salidas?fecha=${operatorDate}`);
    if (request !== requestNumber || !results.isConnected) return;
    const selected = rows.find(row => row.id === openId);
    const passengers = selected ? await api(`/salidas/${openId}/lista`) : [];
    if (request !== requestNumber || !results.isConnected) return;
    results.innerHTML = rows.map(row => {
      const expanded = row.id === openId;
      return `<article class="panel"><div class="operator-trip"><div>
        <h3>${row.stops[0].time} · ${escape(routeById(row.route)?.name ?? row.route)} · ${direction(row.direction)}</h3>
        <p class="subtle small">${escape(row.stops[0].name)} a ${escape(row.stops.at(-1).name)} · ${escape(row.vehicle)}</p>
        <div class="metrics"><span><b>${row.capacity}</b> capacidad</span><span><b>${row.reserved}</b> reservados</span>
          <span><b>${row.available}</b> disponibles</span><span><b>${row.boarded}</b> embarcados</span></div>
        </div><button class="secondary" data-action="manifest" data-id="${row.id}" aria-expanded="${expanded}">
        ${expanded ? 'Cerrar lista' : 'Ver lista'}</button></div>
        ${expanded ? manifest(row, passengers) : ''}</article>`;
    }).join('') || blank('No hay salidas publicadas para esta fecha.');
  } catch (error) {
    if (request === requestNumber && results.isConnected) results.innerHTML = formError(error.message);
  }
}
function manifest(trip, passengers) {
  const stops = trip.direction === 'ida' ? trip.stops.slice(0, -1) : trip.stops.slice(0, 1);
  return `<section class="manifest" aria-label="Lista de embarque"><p class="feedback" role="status"></p>
    ${stops.map((stop, index) => {
      const group = passengers.filter(person => person.origin === index);
      return `<details class="stop-group" ${group.length <= 6 || group.some(person => !person.code.startsWith('D') || !person.code.includes('-')) ? 'open' : ''}>
        <summary>${stop.time} · ${escape(stop.name)} (${group.length})</summary>
        ${group.map(person => `<div class="passenger"><div><strong>${escape(person.name)}</strong>
          <div class="subtle small">${escape(person.code)} · ${status(person.status)} · ${escape(trip.stops[person.destination].name)}</div></div>
          ${person.status === 'reservado' ? `<button class="secondary" data-action="board" data-code="${escape(person.code)}" aria-label="Marcar embarque de ${escape(person.name)}">Embarcar</button>` : ''}</div>`).join('') || '<p class="subtle small">Sin reservas</p>'}</details>`;
    }).join('')}</section>`;
}
function publishDialog() {
  showDialog('Publicar salida simulada', `<form id="publish" class="stack">
    <div class="publish-grid">
      <label>Fecha<input name="date" type="date" min="${config.today}" value="${operatorDate < config.today ? config.today : operatorDate}" required></label>
      <label>Ruta<select name="route">${config.routes.map(route => `<option value="${route.id}">${escape(route.name)}</option>`).join('')}</select></label>
      <label>Sentido<select name="direction"><option value="ida">Ida</option><option value="vuelta">Vuelta</option></select></label>
      <label>Vehículo de ejemplo<input name="vehicle" maxlength="45" value="Minibús DEMO-19" required></label>
      <label>Capacidad<input name="capacity" type="number" min="1" max="100" value="19" required></label>
      <label>Tarifa en COP<input name="fare" type="number" min="0" max="1000000" value="6500" required></label>
    </div><div id="publish-times" class="publish-grid"></div>
    <p class="feedback" role="status"></p><button>Publicar salida</button></form>`);
  const form = dialog.querySelector('form');
  const update = () => {
    form.querySelector('#publish-times').innerHTML = routeStops(routeById(form.elements.route.value), form.elements.direction.value).map((stop, i) =>
      `<label>${escape(stop)}<input type="time" name="time${i}" required></label>`).join('');
  };
  form.elements.direction.addEventListener('change', update);
  form.elements.route.addEventListener('change', update);
  update();
}
async function handleAction(button) {
  const { action, code } = button.dataset;
  const id = Number(button.dataset.id);
  switch (action) {
    case 'close': dialog.close(); break;
    case 'book': bookDialog(id); break;
    case 'locate': locate(true); break;
    case 'route':
      selection.route = button.dataset.route;
      renderRoutes();
      renderTrips();
      main.querySelector(`[data-action="route"][data-route="${selection.route}"]`)?.focus();
      break;
    case 'lookup': showDialog('Consultar reserva', `<form id="lookup" class="stack">
      <label>Código de reserva<input name="code" required maxlength="20" autocapitalize="characters" autocomplete="off"></label>
      <p class="feedback" role="status"></p><button>Consultar</button></form>`); break;
    case 'ask-cancel': showDialog('¿Cancelar este cupo?', `<div class="stack"><p>El cupo volverá a estar disponible para otro pasajero.</p>
      <div class="section-actions"><button data-action="cancel" data-code="${escape(code)}">Sí, cancelar</button>
      <button class="secondary" data-action="keep" data-code="${escape(code)}">Conservar reserva</button></div>
      <p class="feedback" role="status"></p></div>`); break;
    case 'keep': ticketDialog(await api(`/reservas/${code}`)); break;
    case 'cancel':
      ticketDialog(await api(`/reservas/${code}/cancelar`, {}), 'Reserva cancelada');
      await loadPassenger();
      break;
    case 'publish': publishDialog(); break;
    case 'refresh': await loadOperator(); break;
    case 'manifest':
      openId = openId === id ? undefined : id;
      await loadOperator();
      main.querySelector(`[data-action="manifest"][data-id="${id}"]`)?.focus();
      break;
    case 'board':
      await api(`/reservas/${code}/embarcar`, {});
      await loadOperator();
      const feedback = main.querySelector('.manifest .feedback');
      if (feedback) feedback.textContent = `Embarque registrado para ${code}.`;
      break;
  }
}
document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  button.disabled = true;
  try { await handleAction(button); }
  catch (error) {
    const container = dialog.open ? dialog : main.querySelector('.manifest');
    if (container?.querySelector('.feedback')) setFeedback(container, error.message);
  }
  finally { button.disabled = button.dataset.action === 'locate' && place.state === 'locating'; }
});
document.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const data = formData(form);
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (form.id === 'search') {
      Object.assign(selection, data);
      await loadPassenger();
    }
    if (form.id === 'lookup') {
      const code = data.code.trim().toUpperCase();
      if (!/^[A-Z0-9-]{2,20}$/.test(code)) throw new Error('Escribe un código válido.');
      ticketDialog(await api(`/reservas/${code}`));
    }
    if (form.id === 'book') {
      const { id, origin, destination } = form.dataset;
      const ticket = await api('/reservas', { ...data, id: +id, origin: +origin, destination: +destination });
      ticketDialog(ticket, 'Cupo confirmado');
      await loadPassenger();
    }
    if (form.id === 'publish') {
      await api('/salidas', { ...data, capacity: +data.capacity, fare: +data.fare,
        times: routeById(data.route).stops.map((_, i) => data['time' + i]) });
      operatorDate = data.date;
      openId = undefined;
      dialog.close();
      showOperator();
      main.querySelector('#operator-title').textContent = 'Salida publicada · Salidas del día';
    }
  } catch (error) {
    if (form.querySelector('.feedback')) setFeedback(form, error.message);
    if (form.id === 'book') await loadPassenger();
  } finally { button.disabled = false; }
});
function render() {
  if (dialog.open) dialog.close();
  const view = location.hash === '#operador' ? 'operador' : 'pasajero';
  document.querySelectorAll('[data-view]').forEach(link => {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (view === 'operador') showOperator();
  else showPassenger();
}
try {
  config = await start();
  Object.assign(selection, { date: config.today, origin: config.stops[0].name, destination: config.urban });
  operatorDate = config.today;
  window.addEventListener('hashchange', render);
  window.addEventListener('focus', () => {
    if (!dialog.open) {
      if (location.hash === '#operador') loadOperator();
      else loadPassenger();
    }
  });
  render();
} catch (error) { main.innerHTML = formError(error.message); }
finally { main.removeAttribute('aria-busy'); }
