// Rutas, salidas de ejemplo y reglas que comparten el servidor (server.mjs) y la demo sin servidor (demo-api.mjs).
// Paradas ficticias con coordenadas de referencia. Reemplázalas por los puntos de abordaje acordados.
export const urban = 'Centro Urbano Valle';
export const stops = [
  { name: 'Mirador del Río', lat: 3.4420, lon: -76.6300 },
  { name: 'La Ceiba Alta', lat: 3.4630, lon: -76.6000 },
  { name: 'Portal del Bosque', lat: 3.4450, lon: -76.5750 },
  { name: 'Loma Verde', lat: 3.4820, lon: -76.5750 },
  { name: urban, lat: 3.4516, lon: -76.5320 }
];
// Rutas predeterminadas: paradas en sentido ida, siempre terminan en el centro urbano. La vuelta las invierte.
export const routes = [
  { id: 'rio', name: 'Ruta Río', color: '#2f7d57', stops: ['Mirador del Río', 'La Ceiba Alta', 'Portal del Bosque', urban] },
  { id: 'expresa', name: 'Ruta Expresa', color: '#c2570c', stops: ['Mirador del Río', 'Portal del Bosque', urban] },
  { id: 'loma', name: 'Ruta Loma', color: '#2f5fa8', stops: ['La Ceiba Alta', 'Loma Verde', urban] }
];
export const routeStops = (route, direction) => direction === 'ida' ? route.stops : route.stops.toReversed();
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota' }).format(new Date());
export const makeStops = (route, direction, times) => routeStops(route, direction).map((name, i) => ({ name, time: times[i] }));
// Por ruta: sentido, vehículo, capacidad, tarifa, horarios y reservas de prueba.
export const examples = {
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
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function check(condition, message) {
  if (!condition) throw new HttpError(400, message);
}
export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}
export function validateDeparture(data) {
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
  return { date, route: route.id, direction, vehicle, capacity, fare, stops: makeStops(route, direction, times) };
}
export function validateBooking(data, departure) {
  const { origin, destination, relation } = data;
  check(departure.date >= today(), 'Esta salida corresponde a una fecha anterior.');
  check(Number.isInteger(origin) && Number.isInteger(destination) && origin >= 0 && destination > origin
    && destination < departure.stops.length && (departure.direction === 'ida' ? destination === departure.stops.length - 1 : origin === 0), 'Selecciona paradas válidas.');
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  check(name.length >= 2 && name.length <= 80, 'Escribe un nombre ficticio de 2 a 80 caracteres.');
  check(data.phone === '0000000000', 'Usa el contacto ficticio 0000000000.');
  check(relation === 'propia' || relation === 'otra', 'Indica para quién reservas.');
  return { origin, destination, name, phone: data.phone, relation };
}
