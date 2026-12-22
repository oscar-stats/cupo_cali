// API para sitios estáticos como GitHub Pages: responde igual que server.mjs,
// pero guarda salidas y reservas solo en este navegador.
import { urban, stops, routes, examples, today, makeStops, HttpError, check, validDate, validateDeparture, validateBooking } from './catalogo.mjs';

const key = 'cupo-cali-demo-v1';
let memory = { departures: [], reservations: [] };
function load() {
  try { memory = JSON.parse(localStorage.getItem(key)) ?? memory; } catch { /* Sin almacenamiento: usa la memoria de la página. */ }
  return memory;
}
function save(db) {
  memory = db;
  try { localStorage.setItem(key, JSON.stringify(db)); } catch { /* Sin almacenamiento: usa la memoria de la página. */ }
}
const nextId = db => db.departures.reduce((max, row) => Math.max(max, row.id), 0) + 1;
function seed(db, date) {
  for (const route of routes) {
    if (db.departures.some(row => row.date === date && row.route === route.id)) continue;
    const last = route.stops.length - 1;
    for (const [direction, vehicle, capacity, fare, times, count] of examples[route.id] ?? []) {
      const id = nextId(db);
      db.departures.push({ id, date, route: route.id, direction, vehicle, capacity, fare, stops: makeStops(route, direction, times) });
      for (let i = 0; i < count; i++) db.reservations.push({
        code: `D${id.toString(36).toUpperCase()}-${i + 1}`, departure: id, origin: i % last, destination: last,
        name: `Pasajero de prueba ${i + 1}`, phone: '0000000000', relation: 'propia', status: 'reservado'
      });
    }
  }
  save(db);
}
const active = (db, id) => db.reservations.filter(row => row.departure === id && row.status !== 'cancelado');
function summary(db, row) {
  const list = active(db, row.id);
  return { ...row, reserved: list.length, available: row.capacity - list.length, boarded: list.filter(item => item.status === 'embarcado').length };
}
function find(rows, test, message) {
  const row = rows.find(test);
  if (!row) throw new HttpError(404, message);
  return row;
}
function ticket(db, row) {
  const departure = db.departures.find(item => item.id === row.departure);
  return {
    code: row.code, name: row.name, status: row.status, date: departure.date, fare: departure.fare,
    route: routes.find(route => route.id === departure.route)?.name ?? departure.route,
    origin: departure.stops[row.origin], destination: departure.stops[row.destination]
  };
}
export async function demoApi(path, body) {
  const db = load();
  const url = new URL(path, 'http://demo');
  const { pathname } = url;
  if (pathname === '/config') return { today: today(), urban, stops, routes };
  if (pathname === '/salidas' && body) {
    const departure = { id: nextId(db), ...validateDeparture(body) };
    db.departures.push(departure);
    save(db);
    return { id: departure.id };
  }
  if (pathname === '/salidas') {
    const date = url.searchParams.get('fecha');
    check(validDate(date), 'Selecciona una fecha válida.');
    if (date === today()) seed(db, date);
    return db.departures.filter(row => row.date === date).map(row => summary(db, row))
      .sort((a, b) => a.stops[0].time.localeCompare(b.stops[0].time) || a.id - b.id);
  }
  if (pathname === '/reservas' && body) {
    const departure = find(db.departures, row => row.id === body.id, 'La salida no existe.');
    const booking = validateBooking(body, departure);
    if (active(db, departure.id).length >= departure.capacity) {
      throw new HttpError(409, 'Se agotaron los cupos para esta salida. Selecciona otro horario.');
    }
    let code;
    do {
      code = Array.from(crypto.getRandomValues(new Uint8Array(4)), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    } while (db.reservations.some(row => row.code === code));
    const row = { code, departure: departure.id, ...booking, status: 'reservado' };
    db.reservations.push(row);
    save(db);
    return ticket(db, row);
  }
  const manifest = pathname.match(/^\/salidas\/(\d+)\/lista$/);
  if (manifest) {
    const { id } = find(db.departures, row => row.id === Number(manifest[1]), 'La salida no existe.');
    return active(db, id).sort((a, b) => a.origin - b.origin)
      .map(({ code, origin, destination, name, status }) => ({ code, origin, destination, name, status }));
  }
  const match = pathname.match(/^\/reservas\/([A-Z0-9-]{2,20})(?:\/(cancelar|embarcar))?$/);
  if (!match) throw new HttpError(404, 'No encontramos esta página.');
  const row = find(db.reservations, item => item.code === match[1], 'No encontramos ese código.');
  if (match[2]) {
    const desired = match[2] === 'cancelar' ? 'cancelado' : 'embarcado';
    if (row.status !== desired) {
      if (row.status !== 'reservado') throw new HttpError(409, 'La reserva ya cambió de estado.');
      row.status = desired;
      save(db);
    }
  }
  return ticket(db, row);
}
