# Cupo Cali

Demo de reserva de cupos y despacho para recorridos ficticios de Santiago de Cali.

## Arranque

Requiere Node.js 24 o posterior. En Windows, extrae el archivo RAR completo
y haz doble clic en **Iniciar Cupo Cali.cmd**. Deja abierta su ventana
mientras uses la demo. Si prefieres PowerShell, abre una terminal en esta carpeta y ejecuta:

```powershell
node server.mjs
```

Abre [Pasajero](http://127.0.0.1:4173/#pasajero) y [Despacho](http://127.0.0.1:4173/#operador).
La aplicación usa SQLite en `data/cupo.sqlite` y funciona sin instalar paquetes.
Crea salidas de ejemplo en tres rutas para la fecha de Cali.

## Ubicación y rutas

Al abrir Pasajero, la app pide permiso de ubicación, busca la parada más
cercana y la pone como origen. La posición se usa solo en el navegador y no
se envía al servidor. Sin permiso, la parada se elige a mano.

Los navegadores solo entregan la ubicación en `127.0.0.1`, `localhost` o
páginas HTTPS. En un celular conectado por `http://IP-DE-LA-COMPUTADORA:4173`
la app funciona, pero sin ubicación: para tenerla hay que publicarla con HTTPS.

Las paradas, sus coordenadas y las rutas predeterminadas son ficticias. Se
definen en `stops` y `routes`, al inicio de `catalogo.mjs`.

## GitHub Pages

Sin servidor, la app usa `demo-api.mjs` y funciona completa en el navegador,
también con ubicación en el celular porque Pages usa HTTPS. Las reservas se
guardan solo en cada navegador: lo reservado en un celular no aparece en el
Despacho de otro equipo. Para compartirlas se necesita `server.mjs`.

El sitio usa `index.html`, `styles.css`, `app.js`, `catalogo.mjs` y
`demo-api.mjs`. No subas la carpeta `data`.

Para presentar desde un celular, conecta ambos equipos a la misma red privada.
Inicia el servidor con `$env:HOST = '0.0.0.0'` y luego `node server.mjs`.
Consulta la IPv4 de la computadora con `ipconfig` y abre en el celular
`http://IP-DE-LA-COMPUTADORA:4173/#pasajero`. El acceso depende de que la red
y el firewall permitan conexiones locales al puerto. Usa nombres ficticios
como **Camila Demo** y el contacto de prueba **0000000000**. El acceso a
Despacho es abierto en esta demo.

## Guion de tres minutos

| Tiempo | Acción |
| --- | --- |
| 0:00–0:40 | En el celular, abre Pasajero. Elige Mirador del Río, Centro Urbano Valle y la fecha de hoy. Compara Ruta Río y Ruta Expresa, y elige Ruta Río. Señala las salidas con cupos, con un solo cupo y agotada. |
| 0:40–1:20 | Reserva en la salida de las 09:30. Selecciona «Para otra persona», ingresa Camila Demo y muestra el código, la tarifa y la hora de abordaje. |
| 1:20–2:10 | En la computadora, abre Despacho, presiona Actualizar y abre la lista de las 09:30. Busca a Camila Demo bajo Mirador del Río. Muestra que la salida quedó sin cupos. |
| 2:10–2:35 | Desde Pasajero, consulta el código y cancela. Actualiza Despacho y muestra que el cupo volvió a estar disponible. |
| 2:35–3:00 | En la lista de las 09:30, marca el embarque de otro pasajero ficticio y muestra cómo cambia el contador de embarcados. |

## Decisiones antes de operar

- Acordar con el transportador la modalidad aplicable, los soportes operativos y los permisos requeridos para publicar el recorrido.
- Definir estos datos con las comunidades y el operador: puntos de abordaje, franjas, vehículos, capacidades y tarifas.
- Establecer condiciones de cancelación, plazo de reserva, procedimiento para inasistencias y canal de atención.
- Acordar qué datos se recogerán, quién accederá a ellos y cuánto tiempo se conservarán. Incorporar autenticación por roles antes de utilizar datos reales.
