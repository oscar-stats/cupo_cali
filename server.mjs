import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

const dataDir = new URL('./data/', import.meta.url);
if (!process.env.DEMO_DB) mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(process.env.DEMO_DB || new URL('cupo.sqlite', dataDir));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS departures (
    id INTEGER PRIMARY KEY, date TEXT NOT NULL, direction TEXT NOT NULL,
    vehicle TEXT NOT NULL, capacity INTEGER NOT NULL, fare INTEGER NOT NULL,
    stops TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS reservations (
    code TEXT PRIMARY KEY, departure INTEGER NOT NULL REFERENCES departures(id),
    origin INTEGER NOT NULL, destination INTEGER NOT NULL,
    name TEXT NOT NULL, phone TEXT NOT NULL, relation TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'reservado'
  );
`);
if (!db.prepare('PRAGMA table_info(departures)').all().some(column => column.name === 'route')) {
  db.exec("ALTER TABLE departures ADD COLUMN route TEXT NOT NULL DEFAULT 'rio'");
}
// Paradas ficticias con coordenadas de referencia. Reemplázalas por los puntos de abordaje acordados.
const urban = 'Centro Urbano Valle';
const stops = [
  { name: 'Mirador del Río', lat: 3.4420, lon: -76.6300 },
  { name: 'La Ceiba Alta', lat: 3.4630, lon: -76.6000 },
  { name: 'Portal del Bosque', lat: 3.4450, lon: -76.5750 },
  { name: 'Loma Verde', lat: 3.4820, lon: -76.5750 },
  { name: urban, lat: 3.4516, lon: -76.5320 }
];
// Rutas predeterminadas: paradas en sentido ida, siempre terminan en el centro urbano. La vuelta las invierte.
const routes = [
  { id: 'rio', name: 'Ruta Río', color: '#2f7d57', stops: ['Mirador del Río', 'La Ceiba Alta', 'Portal del Bosque', urban] },
  { id: 'expresa', name: 'Ruta Expresa', color: '#c2570c', stops: ['Mirador del Río', 'Portal del Bosque', urban] },
  { id: 'loma', name: 'Ruta Loma', color: '#2f5fa8', stops: ['La Ceiba Alta', 'Loma Verde', urban] }
];
const routeStops = (route, direction) => direction === 'ida' ? route.stops : route.stops.toReversed();
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota' }).format(new Date());
const insertDeparture = db.prepare('INSERT INTO departures(date,route,direction,vehicle,capacity,fare,stops) VALUES(?,?,?,?,?,?,?)');
const insertSeed = db.prepare('INSERT INTO reservations(code,departure,origin,destination,name,phone,relation) VALUES(?,?,?,?,?,?,?)');
const makeStops = (route, direction, times) => routeStops(route, direction).map((name, i) => ({ name, time: times[i] }));
function seed(date) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const examples = {
      rio: [
        ['ida', 'Minibús DEMO-19', 19, 6500, ['07:00','07:15','07:30','08:10'], 0],
        ['ida', 'Buseta DEMO-25', 25, 6500, ['09:30','09:45','10:00','10:40'], 24],
        ['ida', 'Bus DEMO-40', 40, 6500, ['11:00','11:15','11:30','12:10'], 40],
        ['vuelta', 'Buseta DEMO-25', 25, 6500, ['16:00','16:40','16:55','17:10'], 0]
      ],
      expresa: [
        ['ida', 'Van DEMO-12', 12, 8000, ['08:00','08:15','08:45'], 5],
        ['ida', 'Van DEMO-12', 12, 8000, ['13:00','13:15','13:45'], 0],
        ['vuelta', 'Van DEMO-12', 12, 8000, ['17:30','18:00','18:15'], 0]
      ],
      loma: [
        ['ida', 'Minibús DEMO-19', 19, 6000, ['06:45','07:00','07:40'], 8],
        ['ida', 'Minibús DEMO-19', 19, 6000, ['12:30','12:45','13:25'], 0],
        ['vuelta', 'Minibús DEMO-19', 19, 6000, ['17:00','17:40','17:55'], 0]
      ]
    };
    for (const route of routes) {
      if (db.prepare('SELECT 1 FROM departures WHERE date=? AND route=? LIMIT 1').get(date, route.id)) continue;
      const last = route.stops.length - 1;
      for (const [direction, vehicle, capacity, fare, times, count] of examples[route.id] ?? []) {
        const { lastInsertRowid: id } = insertDeparture.run(date, route.id, direction, vehicle, capacity, fare, JSON.stringify(makeStops(route, direction, times)));
        for (let i = 0; i < count; i++) insertSeed.run(`D${id.toString(36).toUpperCase()}-${i + 1}`, id, i % last, last, `Pasajero de prueba ${i + 1}`, '0000000000', 'propia');
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
seed(today());

const list = db.prepare(`
  SELECT d.*, COUNT(CASE WHEN r.status != 'cancelado' THEN 1 END) AS reserved,
    COUNT(CASE WHEN r.status = 'embarcado' THEN 1 END) AS boarded
  FROM departures d LEFT JOIN reservations r ON d.id=r.departure
  WHERE d.date=? GROUP BY d.id ORDER BY json_extract(d.stops, '$[0].time'), d.id
`);
const departureQuery = db.prepare('SELECT * FROM departures WHERE id=?');
const manifestQuery = db.prepare("SELECT code, origin, destination, name, status FROM reservations WHERE departure=? AND status != 'cancelado' ORDER BY origin, rowid");
const reservationQuery = db.prepare('SELECT * FROM reservations WHERE code=?');
const reserve = db.prepare(`
  INSERT INTO reservations(code,departure,origin,destination,name,phone,relation)
  SELECT ?, d.id, ?, ?, ?, ?, ? FROM departures d WHERE d.id=?
  AND (SELECT COUNT(*) FROM reservations r WHERE r.departure=d.id AND r.status != 'cancelado') < d.capacity
`);
const changes = {
  cancelar: db.prepare("UPDATE reservations SET status='cancelado' WHERE code=? AND status='reservado'"),
  embarcar: db.prepare("UPDATE reservations SET status='embarcado' WHERE code=? AND status='reservado'")
};

function unpack(row) {
  return { ...row, stops: JSON.parse(row.stops), available: row.capacity - (row.reserved ?? 0) };
}
function reservation(code) {
  const row = reservationQuery.get(code);
  if (!row) throw new HttpError(404, 'No encontramos ese código.');
  const departure = unpack(departureQuery.get(row.departure));
  return {
    code, name: row.name, status: row.status, date: departure.date, fare: departure.fare,
    route: routes.find(route => route.id === departure.route)?.name ?? departure.route,
    origin: departure.stops[row.origin], destination: departure.stops[row.destination]
  };
}
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function check(condition, message) {
  if (!condition) throw new HttpError(400, message);
}
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}
async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new HttpError(413, 'La solicitud es demasiado grande.');
  }
  try {
    const data = JSON.parse(raw);
    check(data && typeof data === 'object' && !Array.isArray(data), 'Solicitud inválida.');
    return data;
  } catch { throw new HttpError(400, 'Solicitud inválida.'); }
}
function publish(data) {
  const { date, direction, capacity, fare, times } = data;
  const vehicle = typeof data.vehicle === 'string' ? data.vehicle.trim() : '';
  const route = routes.find(item => item.id === data.route);
  check(route, 'Selecciona una ruta.');
  check(validDate(date) && date >= today(), 'Selecciona una fecha válida desde hoy.');
  check(direction === 'ida' || direction === 'vuelta', 'Selecciona un sentido.');
  check(vehicle && vehicle.length <= 45, 'Indica el vehículo de ejemplo.');
  check(Number.isInteger(capacity) && capacity >= 1 && capacity <= 100, 'La capacidad debe estar entre 1 y 100.');
  check(Number.isInteger(fare) && fare >= 0 && fare <= 1000000, 'Indica una tarifa válida en pesos.');
  check(Array.isArray(times) && times.length === route.stops.length && times.every(
    (time, i) => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && (!i || times[i - 1] < time)
  ), 'Completa los horarios en orden ascendente.');
  const result = insertDeparture.run(date, route.id, direction, vehicle, capacity, fare, JSON.stringify(makeStops(route, direction, times)));
  return { id: result.lastInsertRowid };
}
function book(data) {
  const row = Number.isInteger(data.id) && departureQuery.get(data.id);
  if (!row) throw new HttpError(404, 'La salida no existe.');
  const departure = unpack(row);
  const { origin, destination, relation } = data;
  check(departure.date >= today(), 'Esta salida corresponde a una fecha anterior.');
  check(Number.isInteger(origin) && Number.isInteger(destination) && origin >= 0 && destination > origin
    && destination < departure.stops.length && (departure.direction === 'ida' ? destination === departure.stops.length - 1 : origin === 0), 'Selecciona paradas válidas.');
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  check(name.length >= 2 && name.length <= 80, 'Escribe un nombre ficticio de 2 a 80 caracteres.');
  check(data.phone === '0000000000', 'Usa el contacto ficticio 0000000000.');
  check(relation === 'propia' || relation === 'otra', 'Indica para quién reservas.');
  let code;
  do { code = randomBytes(4).toString('hex').toUpperCase(); } while (reservationQuery.get(code));
  if (!reserve.run(code, origin, destination, name, data.phone, relation, data.id).changes) {
    throw new HttpError(409, 'Se agotaron los cupos para esta salida. Selecciona otro horario.');
  }
  return reservation(code);
}

const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css']
};
async function api(req, url) {
  const { pathname, searchParams } = url;
  if (req.method === 'GET' && pathname === '/api/config') return { today: today(), urban, stops, routes };
  if (req.method === 'GET' && pathname === '/api/salidas') {
    const date = searchParams.get('fecha');
    check(validDate(date), 'Selecciona una fecha válida.');
    if (date === today()) seed(date);
    return list.all(date).map(unpack);
  }
  if (req.method === 'POST' && pathname === '/api/salidas') return publish(await readBody(req));
  if (req.method === 'POST' && pathname === '/api/reservas') return book(await readBody(req));
  const manifest = pathname.match(/^\/api\/salidas\/(\d+)\/lista$/);
  if (manifest && req.method === 'GET') {
    if (!departureQuery.get(Number(manifest[1]))) throw new HttpError(404, 'La salida no existe.');
    return manifestQuery.all(Number(manifest[1]));
  }
  const ticket = pathname.match(/^\/api\/reservas\/([A-Z0-9-]{2,20})(?:\/(cancelar|embarcar))?$/);
  if (ticket) {
    const [, code, action] = ticket;
    const current = reservation(code);
    if (req.method === 'GET' && !action) return current;
    if (req.method === 'POST' && action) {
      const desired = action === 'cancelar' ? 'cancelado' : 'embarcado';
      if (current.status === desired) return current;
      if (!changes[action].run(code).changes) throw new HttpError(409, 'La reserva ya cambió de estado.');
      return reservation(code);
    }
  }
  throw new HttpError(404, 'No encontramos esta página.');
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const asset = req.method === 'GET' && assets[url.pathname];
    if (asset && Array.isArray(asset)) {
      res.writeHead(200, { 'Content-Type': `${asset[1]}; charset=utf-8` });
      return res.end(readFileSync(new URL(asset[0], import.meta.url)));
    }
    const result = await api(req, url);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(result));
  } catch (error) {
    if (!error.status) console.error(error);
    res.writeHead(error.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: error.status ? error.message : 'Ocurrió un error. Intenta de nuevo.' }));
  }
});
const port = Number(process.env.PORT ?? 4173);
const openOnWindows = process.platform === 'win32' && process.argv.includes('--abrir');
function openBrowser(port) {
  const browser = spawn('explorer.exe', [`http://127.0.0.1:${port}/#pasajero`], {
    detached: true, stdio: 'ignore', windowsHide: true
  });
  browser.on('error', () => console.log(`Abre http://127.0.0.1:${port}/ en tu navegador.`));
  browser.unref();
}
server.on('error', async error => {
  if (error.code === 'EADDRINUSE' && openOnWindows) {
    const config = await fetch(`http://127.0.0.1:${port}/api/config`, { signal: AbortSignal.timeout(3000) })
      .then(response => response.ok ? response.json() : null).catch(() => null);
    if (config?.urban === urban) {
      openBrowser(port);
      return;
    }
  }
  console.error(error.code === 'EADDRINUSE' ? `El puerto ${port} está ocupado por otro programa.` : error.message);
  process.exitCode = 1;
});
server.listen(port, process.env.HOST || '127.0.0.1', () => {
  const { address, port } = server.address();
  console.log(`Cupo Cali · http://${address}:${port}`);
  if (openOnWindows) openBrowser(port);
});
