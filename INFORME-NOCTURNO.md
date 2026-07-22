# Informe nocturno · Panel de administración de horarios

> Documento vivo. Se actualiza durante toda la sesión.
> Rama: `feat/admin-horarios` · Base: `main` · Inicio: 2026-07-22

## Estado: EN CURSO

---

## 0. Hallazgo previo que cambió el punto de partida

El `index.html` publicado en `main` (commit `dbd4ec3`, «Add files via upload») era
**anterior a los sprints ya aprobados**. Le faltaban: mandala y logo reales,
navegación radial, tarjetas-pétalo del horario, sección Eventos, microvídeos en
pétalos y tema noche.

El encargo describía todas esas piezas como base existente, así que se había subido
un paquete antiguo por error.

**Acción tomada** (commit `a42537c`): restaurar en la rama la versión aprobada antes
de construir nada encima. No se rediseñó nada; es trabajo ya validado.

---

## 1. Resumen ejecutivo

*(se completa al cierre)*

## 1.b Bitácora en curso

| Hecho | Estado |
|---|---|
| Rama `feat/admin-horarios` creada y subida | ✅ |
| Sitio público restaurado a la versión aprobada | ✅ commit `a42537c` |
| Contrato de datos (normativo) | ✅ `docs/CONTRATO-DATOS.md` |
| Documentación técnica (4 docs) + guía propietaria + README | ✅ |
| Migraciones SQL (esquema, RLS, funciones) + semilla | ✅ |
| Núcleo lógico `schedule-core.js` (1.340 líneas) | ✅ probado con humo |
| Repositorios (interfaz + Supabase + local + demo) | ✅ |
| Web pública consumiendo horario publicado | ✅ commit `fd018be`, verificado en navegador |
| Panel `/admin/` | ⏳ en construcción |
| Capa `js/public/schedule-data.js` | ⏳ |
| Tests | ⏳ |
| CI | ⏳ |

Prueba de humo del núcleo (ejecutada, salida real):

```
1. sesiones generadas: 3 → 2026-07-22, 2026-07-29, 2026-08-05
2. 29-jul estado: cancelled  motivo: Festivo
3. canceladas por cierre: 1 de 3
4. próxima tras 22-jul: "2026-07-22"
5. semana de 2026-07-22: {"from":"2026-07-20","to":"2026-07-26"}
6. validación clase vacía: mensajes en castellano por campo
7. snapshot: version,publishedAt,range,practices,sessions,closures,events
```

---

## 2. Arquitectura implementada

```
Sitio público (raíz · GitHub Pages · estático · sin dependencias)
  index.html
    └── js/public/schedule-data.js
          ├─1─► Supabase REST (solo versión publicada)   fetch directo, sin SDK
          ├─2─► caché localStorage (< 24 h)
          └─3─► data/horario-publicado.json  (fallback versionado)

Panel privado (/admin/ · estático · mismo dominio · NO se carga en la web pública)
  admin/index.html
    ├── admin/js/{app,auth,router,ui}.js
    ├── admin/js/views/{dashboard,classes,calendar,events,publications}.js
    └── js/data/repository.js
          ├── SupabaseScheduleRepository  (PostgREST + sesión + RLS)
          └── LocalScheduleRepository     (localStorage · modo demostración)

Núcleo compartido y testeable
  js/shared/schedule-core.js   ← recurrencias, excepciones, cierres, snapshot, diff
  js/shared/constants.js
```

Decisión central: **no se materializan sesiones futuras en base de datos**. Una clase
recurrente + sus excepciones generan las sesiones al vuelo dentro de una ventana.
Evita millones de filas y hace trivial cambiar una serie entera.

Segunda decisión central: **la web pública no lee las tablas vivas**, sino una
instantánea (`publication_versions.snapshot`) que solo cambia cuando la propietaria
pulsa *Publicar*. Esto da el flujo borrador → publicado sin complejidad añadida y
mantiene la web rápida.

---

## 3. Archivos creados

*(se completa al cierre)*

## 4. Archivos modificados

*(se completa al cierre)*

## 5. Funciones terminadas

*(se completa al cierre)*

## 6. Funciones parciales o pendientes

*(se completa al cierre)*

## 7. Pruebas ejecutadas y resultados

*(se completa al cierre)*

## 8. Decisiones técnicas

*(se completa al cierre)*

## 9. Riesgos conocidos

*(se completa al cierre)*

## 10. Datos de demostración

*(se completa al cierre)*

## 11. Pasos manuales pendientes

*(se completa al cierre)*

## 12. Checklist para revisar por la mañana

*(se completa al cierre)*
