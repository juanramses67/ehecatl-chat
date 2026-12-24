# Enlace — Llamadas, Videollamadas y Mensajes con Gmail

Aplicación full-stack lista para GitHub y despliegue en la nube que combina:

- **Mensajería en tiempo real** (salas y mensajes directos) mediante **WebSockets** alojados en tu propio servidor (`server.ts`).
- **Llamadas de voz, videollamadas y pantalla compartida** usando **WebRTC** con servidor de señalización propio (`/ws`), patrón *polite/impolite* sin colisiones SDP y cola *Trickle ICE*.
- **Integración real con Gmail** (lectura de bandeja recibidos/enviados, búsqueda, lectura segura en texto plano y envío de correos o invitaciones con confirmación explícita).
- **Modo red local sin internet + PWA instalable**: permite entrar sin Google cuando el servidor corre en un Wi‑Fi local o hotspot sin salida a internet (WebRTC directo por LAN usando candidatos `host` sin STUN externo), además de instalar la app en Android/iPhone/PC y guardar mensajes en cola cuando se pierde señal.
- **Modo Directo P2P sin internet ni servidor**: conecta dos dispositivos mediante intercambio manual de código SDP/ICE (`RTCDataChannel` + audio/video cifrado) usando hotspot sin datos móviles, Wi‑Fi Direct o cable directo.
- **Infraestructura en la nube** lista con `Dockerfile`, `docker-compose.yml` y configuración opcional de **Coturn (STUN/TURN)** para atravesar redes corporativas o NAT estricto.

---

## Arquitectura de red

```text
Navegador A  ──(WSS /ws: Auth, Chat, SDP, ICE)──►  Servidor Enlace (Express + ws)
Navegador B  ──(WSS /ws: Auth, Chat, SDP, ICE)──►  (Puerto 3000 · Salud /api/health)
     ▲                                                       │
     └────────(P2P cifrado DTLS-SRTP: Audio/Video)───────────┘
                           │
                [Opcional: Coturn STUN/TURN]
               Puertos 3478 / 5349 / UDP 49152-65535
```

### Rutas del servidor (`server.ts`)
- `GET /api/health` — Estado de salud para Cloud Run, Docker o Kubernetes.
- `GET /api/rtc-config` — Entrega servidores STUN/TURN autenticados (mantiene credenciales TURN en el servidor).
- `GET /api/call-logs` — Historial de llamadas del usuario autenticado.
- `GET /api/gmail/messages` — Lista y busca correos de Gmail usando el token Bearer del usuario.
- `GET /api/gmail/messages/:id` — Devuelve el correo decodificado de forma segura en texto plano.
- `POST /api/gmail/send` — Envía correos MIME codificados en UTF-8 tras confirmación explícita en la interfaz.
- `WS /ws` — Señalización WebRTC (`rtc:join`, `rtc:offer`, `rtc:answer`, `rtc:ice-candidate`, `rtc:media-state`), presencia (`presence:update`), salas (`room:*`), chat (`chat:*`) e invitaciones de llamada (`call:*`).

---

## Desarrollo local

1. Instala dependencias:
   ```bash
   npm install
   ```
2. Copia el archivo de variables de entorno:
   ```bash
   cp .env.example .env
   ```
3. Inicia el servidor full-stack (Express + WebSocket + Vite):
   ```bash
   npm run dev
   ```
4. Abre `http://localhost:3000`.

---

## Despliegue en la nube con Docker + Coturn

1. Copia `.env.example` a `.env` y configura tus credenciales `TURN_URLS`, `TURN_USERNAME` y `TURN_CREDENTIAL`.
2. Para activar tu propio servidor STUN/TURN con Coturn:
   ```bash
   cp coturn/turnserver.conf.example coturn/turnserver.conf
   # Edita coturn/turnserver.conf con tu IP pública y contraseña
   docker compose --profile turn up -d --build
   ```
3. Para iniciar solo el servidor de señalización (usando STUN por defecto o un TURN externo):
   ```bash
   docker compose up -d --build
   ```

## Despliegue en Google Cloud Run

```bash
gcloud run deploy enlace-server \
  --source . \
  --port 3000 \
  --allow-unauthenticated \
  --session-affinity
```

Recuerda configurar las variables de entorno en el servicio de Cloud Run si conectas un servidor TURN propio (`TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`) y montar almacenamiento persistente si deseas conservar el historial entre reinicios de contenedor (`DATA_DIR`).

---

## Seguridad incluida

- Los tokens de acceso de Gmail se mantienen únicamente en memoria del navegador (no se guardan en `localStorage` ni `sessionStorage`).
- El servidor valida cada conexión HTTP y WebSocket contra Google antes de permitir acceso a salas, señalización o Gmail.
- Envío de correos protegido con modal de confirmación explícita y saneamiento de encabezados MIME.
- Sin HTML crudo sin sanear al mostrar correos recibidos.
- Las credenciales TURN nunca se incluyen en el código del cliente.
