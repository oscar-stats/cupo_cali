import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { urban, stops, routes, examples, today, makeStops, HttpError, check, validDate, validateDeparture, validateBooking } from './catalogo.mjs';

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
const insertDeparture = db.prepare('INSERT INTO departures(date,route,direction,vehicle,capacity,fare,stops) VALUES(?,?,?,?,?,?,?)');
const insertSeed = db.prepare('INSERT INTO reservations(code,departure,origin,destination,name,phone,relation) VALUES(?,?,?,?,?,?,?)');
function seed(date) {
  db.exec('BEGIN IMMEDIATE');
  try {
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
  const { date, route, direction, vehicle, capacity, fare, stops } = validateDeparture(data);
  const result = insertDeparture.run(date, route, direction, vehicle, capacity, fare, JSON.stringify(stops));
  return { id: result.lastInsertRowid };
}
function book(data) {
  const row = Number.isInteger(data.id) && departureQuery.get(data.id);
  if (!row) throw new HttpError(404, 'La salida no existe.');
  const { origin, destination, name, phone, relation } = validateBooking(data, unpack(row));
  let code;
  do { code = randomBytes(4).toString('hex').toUpperCase(); } while (reservationQuery.get(code));
  if (!reserve.run(code, origin, destination, name, phone, relation, data.id).changes) {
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
