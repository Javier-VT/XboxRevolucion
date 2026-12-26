# Xbox Revolución · v2.8

## Cambios de la 2.8

**Sincronización**
- Si ocurrían dos cambios mientras la Caja estaba guardando (p. ej. aviso + autocobro), el segundo no llegaba a Firebase y el propietario veía la consola "en uso" indefinidamente. Corregido, y cada 30 s la Caja compara su estado con la nube y lo corrige.
- Rentas que quedan abiertas al cerrar el local (6 h sin sistema, o 1 h o más con cambio de día): el tiempo se detiene en la última señal, la consola se apaga y la tarjeta dice "Falta cobrar".
- Los cortes por tiempo y por Promo siguen funcionando aunque el cajero haya cerrado sesión.
- Más de 14 horas seguidas: la tarjeta avisa "Revisar".

**Traspaso PC ↔ consola:** la Promo conserva su precio fijo de $120 en PC, conserva las pausas, y ya se puede iniciar en una PC. Una renta terminada no se puede traspasar.

**Permisos sin cobro:** el propietario usa "Encender sin cobro" en una terminal libre, o "Crear código de permiso" (6 dígitos, un uso, 12 h), que el empleado escribe en la Caja con "Usar permiso". Quedan en el historial como "Permiso · nombre" con $0.

**Datos:** códigos y órdenes viven en `xbox_rev_presence/permits` y `xbox_rev_presence/commands`. En `xbox_rev_db` solo se añaden el campo `courtesy` a la terminal mientras dura un permiso y `permiso` en su registro del historial.

Un solo repositorio para las dos versiones:

| Carpeta | Qué es | Dónde se usa |
|---|---|---|
| `/` (raíz) | Panel del propietario (supervisión remota) | Teléfono del dueño, misma URL de Render de siempre |
| `/local/` | Sistema de la caja (controla los ESP32) | Lo descarga el cargador de la caja; no se abre directo |
| `/instalar-en-local/` | Cargador que se copia **una sola vez** a la PC del local | Computadora de la caja |

## Por qué el sistema del local necesita un cargador

Las órdenes a los relevadores son `http://192.168.1.x/on|off`. Un navegador **no** deja que una página `https://` (como Render) envíe esas órdenes. Por eso el sistema de la caja se sigue abriendo como archivo (`file://`), pero ese archivo ya no contiene la app: la descarga de Render cada vez que se abre y guarda una copia para trabajar sin Internet. También conserva los respaldos locales que el navegador ya tiene guardados.

Si alguien abre `https://…onrender.com/local/` directamente, la app muestra un aviso y no opera, para no marcar todas las consolas como “sin conexión”.

## Pasos de despliegue (una sola vez)

1. **Subir este repositorio** al GitHub conectado a Render (reemplaza el contenido actual).
2. **En Render** (sitio estático actual):
   - *Settings → Build & Deploy → Build Command:* `sh scripts/build-manifest.sh`
   - *Publish directory:* `.`
   - *Settings → Headers:* ruta `/local/*`, encabezado `Access-Control-Allow-Origin`, valor `*`
   (o usa `render.yaml` si el sitio se maneja como Blueprint).
3. **Editar `instalar-en-local/index.html`**: cambiar `REMOTE_BASE` por `https://<tu-sitio>.onrender.com/local/`.
4. **En la PC del local** (última visita): copiar la carpeta `instalar-en-local` (por ejemplo a `C:\XboxRevolucion`), abrir `index.html` con Chrome y crear un acceso directo en el escritorio a ese archivo. Reemplaza al acceso directo anterior.

Después de esto, cada `git push` llega solo a la caja: en máximo 5 minutos aparece “Nueva versión disponible · Actualizar ahora”. Al recargar se pide de nuevo el PIN del cajero; las rentas activas no se pierden (viven en Firebase).

Si no hay Internet al abrir, se usa la última copia guardada. Si es la primera vez y no hay Internet, el cargador ofrece `respaldo/index.html`.

## Corrección de sincronización (consola “encendida” con el local cerrado)

Causas encontradas:

1. El panel web no tenía forma de saber si la caja seguía abierta: si cerraban el navegador con rentas abiertas, Firebase seguía diciendo `running: true` y el teléfono seguía contando.
2. Los cortes automáticos (tiempo agotado, Promo 8 PM) solo los ejecuta la caja; con la caja cerrada nadie los aplica.
3. Los tiempos los marca el reloj de la PC del local y el teléfono los comparaba con su propio reloj: si uno está adelantado, los minutos no coinciden.

Solución:

- La caja publica su **presencia** en un nodo nuevo e independiente, `xbox_rev_presence/local`, cada 20 s. Además deja registrada en el servidor de Firebase una marca `onDisconnect`: si se apaga la PC, se cierra Chrome o se cae Internet, **Firebase mismo** marca el local como cerrado.
- El panel web muestra “Local en línea / Local cerrado desde las …”. Las rentas que quedaron abiertas aparecen como **Sin confirmar**, con el tiempo congelado a la hora del cierre, y no cuentan como “En uso”.
- Ambos lados usan la hora del servidor de Firebase; la caja reporta el desfase de su reloj y el teléfono lo corrige.
- Al cerrar la caja con rentas sin cobrar, el navegador pide confirmación.

**Base de datos:** no se modificó `xbox_rev_db` ni su estructura. El único dato nuevo es el nodo `xbox_rev_presence`. Si las reglas de Firebase solo permiten escribir en `xbox_rev_db`, hay que permitir también `xbox_rev_presence` (sin esto, el panel mostrará “El local aún no reporta su estado” y funcionará como antes).

## Otras mejoras

- Tarjetas (2.7.1): cada estado tiñe toda la tarjeta: fondo, borde grueso, franja superior y etiqueta sólida. Verde = en uso, ámbar = por terminar, rojo = tolerancia/agotado/sin conexión, naranja = mantenimiento, gris punteado = sin confirmar; las disponibles quedan neutras para que lo ocupado resalte.
- Tarjetas: tiempo restante como número principal, barra de progreso, hora de término, colores por fase (en uso → por terminar → tolerancia → agotado).
- Caja: botones rápidos 15m / 30m / 1h / 1½h / 2h / Libre; el botón dice exactamente qué se va a iniciar.
- Panel web: filtros Todas / En uso / Atención / Libres.
- Corregido: los avisos (toasts) se mostraban una palabra por línea.
- Corregido (web): una ruta genérica de guardado podía reemplazar el historial y la caja completos con la copia del teléfono. Ya no se usa y ahora se rechaza.

## ESP32

El firmware no requiere cambios. El archivo `.ino` contiene la contraseña del Wi-Fi: no lo subas a este repositorio.
