# Contrato de datos · Ananda Yoga

Documento normativo. Todo el código (SQL, panel, web pública, tests) se ajusta a él.
Idioma del código: identificadores en inglés, textos de interfaz en castellano.

## 1. Tablas

### profiles
Perfil de cada usuario autenticado. No hay registro público.

| columna | tipo | notas |
|---|---|---|
| id | uuid PK | = `auth.users.id` |
| email | text | |
| full_name | text | |
| role | text | `owner` \| `editor` \| `viewer` |
| created_at | timestamptz | default now() |

### practices — catálogo de prácticas
| columna | tipo | notas |
|---|---|---|
| id | uuid PK | default gen_random_uuid() |
| slug | text UNIQUE | `hatha`, `vinyasa`, `flow`, `terapeutico`, `yin`, `restaurativo`, `meditacion`, `nidra`, `sonoterapia` |
| name | text | «Hatha Yoga» |
| short_description | text | |
| full_description | text | |
| intention | text | `activar` \| `equilibrar` \| `cuidar` \| `soltar` \| `calmar` |
| default_intensity | smallint | 1..3 |
| level | text | |
| color_variant | text | |
| active | boolean | default true |
| sort_order | smallint | |
| created_at / updated_at | timestamptz | |

### teachers
`id`, `slug` UNIQUE, `name`, `bio`, `active`, `created_at`, `updated_at`.

### recurring_classes — la serie semanal
| columna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| practice_id | uuid FK → practices | |
| teacher_id | uuid FK → teachers NULL | |
| title | text NULL | si es NULL se usa `practices.name` |
| weekday | smallint | **1=lunes … 7=domingo** (ISO-8601) |
| start_time | time | |
| duration_min | smallint | > 0 |
| intensity | smallint | 1..3 |
| level | text | |
| capacity | smallint NULL | aforo |
| spots_available | smallint NULL | plazas libres (opcional) |
| location | text | |
| color_variant | text | |
| status | text | `active` \| `inactive` \| `archived` |
| visible | boolean | mostrar en web |
| start_date | date | vigencia desde |
| end_date | date NULL | vigencia hasta (NULL = indefinida) |
| notes | text | |
| created_at / updated_at | timestamptz | |
| created_by | uuid NULL | |

Restricciones: `duration_min > 0`, `intensity between 1 and 3`,
`weekday between 1 and 7`, `end_date is null or end_date >= start_date`.

### schedule_exceptions — desvíos de una fecha concreta
| columna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| recurring_class_id | uuid FK NULL | NULL solo si `type='extra'` |
| exception_date | date | |
| type | text | `cancelled` \| `moved` \| `modified` \| `extra` |
| new_start_time | time NULL | |
| new_duration_min | smallint NULL | |
| new_teacher_id | uuid NULL | |
| new_capacity | smallint NULL | |
| new_spots_available | smallint NULL | |
| practice_id | uuid NULL | obligatorio si `type='extra'` |
| title | text NULL | |
| reason | text NULL | motivo visible («festivo», «formación») |
| created_at | timestamptz | |
| created_by | uuid NULL | |

UNIQUE parcial: `(recurring_class_id, exception_date)` cuando `recurring_class_id` no es NULL.

### closures — cierres del centro
`id`, `start_date`, `end_date`, `reason`, `created_at`, `created_by`.
Restricción `end_date >= start_date`. Cancelan las sesiones del rango sin borrar series.

### events
`id`, `title`, `slug` UNIQUE, `summary`, `description`, `starts_at` timestamptz,
`duration_min`, `location`, `capacity`, `price_cents` int NULL, `image_url`,
`booking_url`, `status` (`draft`|`published`|`cancelled`|`archived`), `visible`,
`created_at`, `updated_at`, `created_by`.

### publication_versions
`id`, `version` int (autoincremental), `snapshot` jsonb, `published_by` uuid,
`published_at` timestamptz, `note` text, `is_current` boolean.
Índice único parcial: solo una fila con `is_current = true`.

### audit_log
`id`, `actor_id` uuid NULL, `actor_email` text, `action` text
(`create`|`update`|`delete`|`publish`|`rollback`|`cancel`|`restore`|`copy_week`|`close`),
`entity` text, `entity_id` uuid NULL, `summary` text, `created_at`.
Nunca contraseñas ni tokens.

## 2. Instantánea publicada (`publication_versions.snapshot`)

Es **lo único** que lee la web pública. Contiene sesiones ya expandidas: el sitio
público no ejecuta lógica de recurrencia.

```json
{
  "version": 3,
  "publishedAt": "2026-07-22T01:00:00.000Z",
  "range": { "from": "2026-07-22", "to": "2026-10-20" },
  "practices": [
    { "slug": "yin", "name": "Yin Yoga", "intention": "soltar", "intensity": 1,
      "shortDescription": "…", "fullDescription": "…", "level": "Todos los niveles" }
  ],
  "sessions": [
    { "id": "uuid:2026-07-23", "classId": "uuid", "date": "2026-07-23",
      "weekday": 4, "startTime": "18:30", "durationMin": 75,
      "practiceSlug": "yin", "title": "Yin Yoga", "intensity": 1,
      "level": "Todos los niveles", "teacher": "Equipo Ananda",
      "capacity": 12, "spotsAvailable": 3, "location": "Sala principal",
      "status": "scheduled", "reason": null }
  ],
  "closures": [ { "from": "2026-08-10", "to": "2026-08-24", "reason": "Vacaciones" } ],
  "events": [ { "slug": "bano-de-sonido", "title": "…", "startsAt": "…",
                "durationMin": 90, "location": "…", "capacity": 20,
                "priceCents": null, "summary": "…", "bookingUrl": null,
                "status": "published" } ]
}
```

`session.status`: `scheduled` | `cancelled` | `moved` | `full` | `waitlist`.
- `full`/`waitlist` se derivan de `spotsAvailable === 0`.
- `cancelled` viene de una excepción o de un cierre (`reason` explica cuál).
- `id` de sesión = `` `${classId}:${date}` `` (o `extra:${exceptionId}` para sueltas).

## 3. API del núcleo (`js/shared/schedule-core.js`)

Funciones **puras**, sin DOM ni red, exportadas como ES modules. Son la base de los tests.

```js
expandSchedule({ classes, exceptions, closures, practices, teachers, from, to })
  // → Session[] ordenadas por date+startTime

nextSession(sessions, nowISO)            // → Session|null (primera futura no cancelada)
weekRange(dateISO)                       // → { from, to } lunes..domingo (ISO)
sessionsOfWeek(sessions, mondayISO)      // → Session[]
planCopyWeek({ classes, exceptions }, { fromMonday, toMonday, classIds })
  // → { creations: [], skipped: [], conflicts: [] }   (previsualización, no escribe)
applyClosures(sessions, closures)        // → Session[] con cancelled+reason
splitSeriesForFuture(cls, fromDateISO, changes)  // → { close: {...}, create: {...} }
buildSnapshot({ practices, teachers, classes, exceptions, closures, events, from, to, version })
  // → objeto snapshot del apartado 2
diffAgainstSnapshot(current, snapshot)   // → { hasChanges, added, removed, changed }
validateClass(input)                     // → { ok, errors: {campo: mensaje} }
validateEvent(input)                     // → { ok, errors }
```

Reglas de expansión (orden estricto):
1. Para cada clase con `status='active'` y `visible`, generar fechas del rango cuyo
   día ISO coincida y estén dentro de `[start_date, end_date]`.
2. Aplicar excepciones de esa clase/fecha: `cancelled` marca; `moved`/`modified`
   sustituyen hora/duración/profesora/plazas.
3. Añadir sesiones `extra`.
4. Aplicar cierres: toda sesión dentro del rango pasa a `cancelled` con el motivo.
5. Derivar `full`/`waitlist` de `spotsAvailable`.
6. Ordenar por `date`, luego `startTime`.

## 4. Repositorio de datos (`js/data/`)

Interfaz única con dos implementaciones intercambiables:

```js
class ScheduleRepository {
  async listPractices() / listTeachers() / listClasses() / listExceptions()
  async listClosures() / listEvents()
  async createClass(input) / updateClass(id, patch) / deleteClass(id)
  async duplicateClass(id) / setClassStatus(id, status)
  async createException(input) / deleteException(id)
  async createClosure(input) / deleteClosure(id)
  async createEvent(input) / updateEvent(id, patch) / deleteEvent(id)
  async publish({ note, from, to }) / listPublications() / rollback(versionId)
  async currentSnapshot()
  async logAudit(entry) / listAudit(limit)
}
```

- `SupabaseScheduleRepository` — PostgREST + sesión autenticada; RLS hace cumplir roles.
- `LocalScheduleRepository` — `localStorage`, para demo sin credenciales. Los datos
  de demostración van marcados con `demo: true` y aviso visible en el panel.

Selección automática: si `js/config/supabase-config.js` define URL y anon key válidas
→ Supabase; si no → local, mostrando un aviso «modo demostración».

## 5. Seguridad (RLS)

| rol | permisos |
|---|---|
| anónimo | `SELECT` solo en `publication_versions where is_current` |
| `viewer` | `SELECT` en todas las tablas de gestión |
| `editor` | + `INSERT/UPDATE/DELETE` en clases, excepciones, cierres, eventos; puede publicar |
| `owner` | + gestión de `profiles`, `practices`, `teachers`, rollback |

`service_role` jamás en el navegador. La `anon key` es pública por diseño.

## 6. Convenciones

- Fechas en ISO `YYYY-MM-DD`; horas `HH:MM` 24 h; zona horaria `Europe/Madrid`.
- Día de la semana ISO: 1 = lunes … 7 = domingo.
- Nada de dependencias externas en el sitio público.
- Los datos de ejemplo se marcan explícitamente como no validados.
