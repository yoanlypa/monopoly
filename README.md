# Banca Monopoly 8

Banca electrónica para jugar al Monopoly con 2 a 8 jugadores, sincronizada en tiempo real.

- El banquero crea la partida, juega con su propia tarjeta y hace todos los pagos.
- Los demás entran con el código de 5 letras (o el enlace) y ven saldos e historial en directo.
- El enlace de banquero (con `k=`) permite llevar la banca desde otro dispositivo (PC, tablet).

## Técnica
- `server.js`: Node + WebSocket (`ws`). Guarda las partidas en `data/games.json` (`DATA_DIR`).
- `public/index.html`: la app.
- Despliegue: Dockerfile, puerto 3000. En Coolify, montar un volumen persistente en `/app/data`.

```
npm install && npm start   # http://localhost:3000
```
