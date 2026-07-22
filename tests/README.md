# Tests del núcleo del horario

Batería del núcleo lógico (`js/shared/schedule-core.js` y `js/shared/constants.js`)
con el runner nativo de Node: `node:test` + `node:assert/strict`.
Sin dependencias, sin bundler, sin configuración. Node 18 o superior.

Los tests son la red de seguridad del contrato de datos
(`docs/CONTRATO-DATOS.md`): si un cambio rompe la expansión de horarios, las
excepciones, los cierres o la forma de la instantánea publicada, aquí se ve.

## Cómo ejecutarlos

Desde la raíz del repositorio:

```bash
node --test                    # recorre el repositorio y ejecuta los *.test.js
node --test "tests/*.test.js"  # solo esta carpeta
node --test tests/recurrence.test.js   # un archivo suelto
node --test --test-name-pattern "cierre"   # filtrar por nombre
```

> **Aviso sobre `node --test tests/`.** A partir de Node 22 los argumentos de
> `--test` se interpretan como patrones de archivo, no como carpetas: pasar
> `tests/` a secas falla con `Cannot find module …/tests` (comprobado en Node
> 24.18). Funciona en Node 18 y 20, pero no en las versiones actuales. El
> `script` `test` de `package.json` usa esa forma; conviene cambiarlo por
> `node --test "tests/*.test.js"`, que funciona en Node 22+ (el propio Node
> expande el patrón, así que también en Windows).

Salida esperada hoy: **163 tests, 162 en verde y 1 saltado** (el saltado
documenta un fallo del núcleo todavía sin corregir; ver más abajo).

## Qué cubre cada archivo

### `schedule-core.test.js` — calendario y expansión básica
- Utilidades de fecha y hora: `addDays`, `daysBetween`, `isoWeekday`,
  `isValidDateISO`, `normalizeTime`, `timeToMinutes`, `minutesToTime`,
  `sessionEndTime` y los formatos largos y cortos en castellano.
- `expandSchedule`: genera el día ISO correcto, respeta `start_date` y
  `end_date`, ignora las clases pausadas, archivadas o no visibles, descarta las
  que tienen día u hora imposibles, no se sale del rango, ordena por fecha y
  hora, deriva `full` y `waitlist`, y no toca los datos de entrada.
- Forma de la sesión: las 16 claves del contrato §2 e id `clase:fecha`.
- `nextSession`, `weekRange` y `sessionsOfWeek`.
- Bordes: semana que cruza el cambio de año (28 dic 2026 – 3 ene 2027), febrero
  de año bisiesto y de año normal, serie sin `end_date`, horario vacío y tope de
  seguridad de `MAX_SESSIONS_PER_EXPANSION` sesiones.

### `recurrence.test.js` — excepciones, cierres, división y copia
- Excepciones: `cancelled` marca y explica; `moved` cambia la hora y el estado;
  `modified` cambia duración, profesora, aforo, plazas, título o práctica;
  `extra` añade una sesión suelta. Una excepción solo afecta a su fecha y a su
  clase; las huérfanas (clase eliminada), sin fecha válida o de tipo desconocido
  se ignoran sin romper nada.
- Cierres: cancelan todas las sesiones del rango con el motivo, no destruyen la
  serie (al quitar el cierre reaparecen idénticas), los solapados no duplican
  sesiones y manda el que empieza antes, una cancelación previa conserva su
  motivo por ser más concreto, y `applyClosures` devuelve una lista nueva.
- `splitSeriesForFuture`: cierra la serie el día anterior y crea la nueva; edita
  la serie entera si la fecha es su inicio; avisa si la fecha queda fuera. Un
  test comprueba que las dos series juntas cubren el calendario sin huecos ni
  duplicados.
- `planCopyWeek`: propone excepciones `extra`, detecta duplicados y conflictos
  (misma clase a otra hora, hueco ocupado, cambio ya guardado, dos sesiones en
  el mismo hueco), omite las canceladas en origen, filtra por `classIds` y
  **no escribe nada**.

### `publication.test.js` — instantánea y diferencias
- `buildSnapshot`: claves exactas del contrato §2 en la instantánea, en cada
  sesión, práctica, cierre y evento; solo publica lo activo y visible; ordena
  prácticas y eventos; recorta los cierres al rango; es JSON puro; tolera rangos
  inválidos y no modifica la entrada.
- `diffAgainstSnapshot`: sin cambios devuelve `hasChanges: false`; detecta
  sesiones y eventos añadidos, eliminados y modificados campo a campo, y los
  cierres añadidos o eliminados; tolera instantáneas nulas.

### `validation.test.js` — formularios y vocabulario
- `validateClass`: obligatorios, día 1–7, duración mayor que cero y dentro de
  los límites, intensidad 1–3, hora `HH:MM`, fechas que existen de verdad, fin
  anterior al inicio, aforo y plazas coherentes, estado válido y topes de texto.
- `validateEvent`: obligatorios, `slug`, marca temporal completa, duración,
  precio en céntimos, enlaces, imagen y estado.
- Ambos aceptan `snake_case` y `camelCase` y no modifican la entrada.
- `constants.js`: días ISO en castellano, intenciones, estados de clase, sesión
  y evento, tipos de excepción, roles y límites.

## Convenciones

- **Datos de demostración.** Todas las clases, prácticas, profesoras y eventos
  de los tests son inventados y no están validados por la propietaria del
  centro: existen solo para ejercitar la lógica.
- **Fechas fijas.** Nada depende del reloj del sistema. La semana de referencia
  es del lunes 20 al domingo 26 de julio de 2026, y los jueves de trabajo son el
  23 y el 30 de julio y el 6, 13 y 20 de agosto de 2026.
- **Módulos ES.** El repositorio declara `"type": "module"`, así que los tests
  importan el núcleo con rutas relativas (`../js/shared/schedule-core.js`).
- **Sin red, sin DOM, sin dependencias.** El núcleo es puro y los tests también.

## Fallo detectado y no corregido

Un test está marcado con `{ skip: 'BUG: …' }`. Describe el comportamiento
correcto, no el actual: quitar el `skip` lo pone en rojo hasta que se arregle
`js/shared/schedule-core.js`. No se corrige desde aquí porque ese archivo lo
mantiene otra parte del equipo.

**`publication.test.js` · «detecta el cambio de motivo de un cierre que mantiene
las fechas».** `diffAgainstSnapshot` compara los cierres pasando
`fields = ['reason']`, una lista plana, mientras que `compareFields` espera pares
`[clave, etiqueta]` y desestructura cada elemento: de la cadena `'reason'` saca
clave `'r'` y etiqueta `'e'`. Termina comparando `before['r']` con `after['r']`,
siempre indefinidos, así que cambiar «Vacaciones» por «Obras» sin tocar las
fechas no se detecta: el panel diría que no hay nada que publicar y la web
seguiría mostrando el motivo antiguo. Arreglo: pasar `[['reason', 'motivo']]`.

Cuidado al escribir este tipo de test: si el cierre pisa una sesión, el cambio se
detecta igualmente por el motivo de **la sesión** y el test pasa sin comprobar la
comparación de cierres. Por eso el cierre de prueba cae en martes y miércoles y
la única sesión de la semana es del jueves.

Ya corregido en el núcleo (el test se queda como red de seguridad): la
instantánea publicaba sesiones cuyo `practiceSlug` no existía en `practices[]`
cuando la práctica estaba marcada como `active = false`; lo cubre «toda sesión
publicada tiene su práctica en la lista de prácticas».

## Añadir tests

Un archivo nuevo tiene que llamarse `*.test.js` dentro de `tests/`. Estructura:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { expandSchedule } from '../js/shared/schedule-core.js';

describe('lo que se prueba', () => {
  it('describe el comportamiento esperado en castellano', () => {
    assert.deepEqual(expandSchedule({ from: '2026-07-20', to: '2026-07-26' }), []);
  });
});
```

Al tocar `schedule-core.js`, ejecutar la batería entera antes de publicar.
