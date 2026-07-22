# Ananda Yoga Roses

Web del centro **Ananda Yoga Roses** (Carrer Pescadors 13, Roses · Girona) y su panel
privado de gestión de horarios.

Sitio publicado: <https://terulet.github.io/ananda-yoga/>

Dirección creativa: **Mandala Viva — el portal de la respiración**. El mandala del
logo no es un adorno: es la puerta de entrada, el menú de navegación y el recurso
gráfico que hila toda la experiencia.

---

## Qué hay aquí

| Ruta | Qué es |
|---|---|
| `index.html` | Sitio público. Un solo archivo, sin dependencias externas. |
| `admin/` | Panel privado de gestión (no se carga nunca desde el sitio público). |
| `js/shared/` | Núcleo lógico del horario: recurrencias, excepciones, cierres. |
| `js/data/` | Repositorio de datos con dos implementaciones (Supabase / local). |
| `js/public/` | Capa de lectura del horario publicado para el sitio público. |
| `js/config/` | Configuración de Supabase (sin credenciales en el repositorio). |
| `data/horario-publicado.json` | Copia de seguridad del último horario publicado. |
| `supabase/` | Migraciones SQL, políticas de seguridad y datos de ejemplo. |
| `tests/` | Pruebas del núcleo lógico (runner nativo de Node). |
| `docs/` | Documentación técnica y guía para la propietaria. |
| `ananda-assets/` | Logo, mandala, iconos y microvídeos optimizados. |

---

## Ver el sitio en local

```bash
node servidor-preview.js
# → http://localhost:4173
```

Modos de demostración del sitio público:

- `?quieto=1` — sin animaciones (equivalente a *prefers-reduced-motion*).
- `?noche=1` — tema noche en azul profundo.

El panel privado está en <http://localhost:4173/admin/>.

---

## Pruebas

```bash
npm test          # node --test tests/
```

Sin dependencias: usa el runner de pruebas incluido en Node 18+.

---

## Panel de administración

Permite a la propietaria gestionar el horario sin tocar código: crear y editar
clases, cancelar sesiones sueltas, copiar semanas, marcar festivos y publicar los
cambios cuando estén listos.

Dos ideas sostienen el diseño:

1. **Recurrencia con excepciones.** Una clase semanal es una sola fila; las sesiones
   se calculan al vuelo. Cancelar un martes concreto no toca la serie.
2. **Borrador y publicación.** Lo que se edita en el panel no llega al público hasta
   pulsar *Publicar cambios*. La web lee una instantánea publicada, nunca borradores.

Documentación:

- [Guía para la propietaria](docs/GUIA-PROPIETARIA.md) — sin lenguaje técnico.
- [Arquitectura del panel](docs/ARQUITECTURA-ADMIN.md)
- [Contrato de datos](docs/CONTRATO-DATOS.md) — normativo.
- [Configurar Supabase](docs/CONFIGURAR-SUPABASE.md) — puesta en producción.
- [Seguridad](docs/SEGURIDAD.md)
- [Despliegue](docs/DESPLIEGUE.md)

### Estado actual

El panel funciona en **modo demostración** (los datos se guardan en el propio
navegador) hasta que se cree el proyecto de Supabase y se rellenen sus credenciales
en `js/config/supabase-config.js`. El procedimiento completo, de unos quince minutos,
está en [docs/CONFIGURAR-SUPABASE.md](docs/CONFIGURAR-SUPABASE.md).

---

## Datos pendientes de validar

El horario, los precios, los servicios de terapia, el profesorado y los testimonios
que aparecen hoy son **datos de ejemplo no validados** por la propietaria. Están
marcados como tales en el código y en la interfaz. No deben publicarse como reales
sin confirmación.

Del pack de identidad: el mandala y el logotipo provienen de un JPG reescalado, no de
un vector. Sirven para pantalla; para rotulación, impresión grande o animación por
capas hace falta vectorizarlos.

---

## Despliegue

GitHub Pages sirve la rama `main` desde la raíz. Cualquier cambio se trabaja en una
rama aparte y se integra mediante pull request. Ver
[docs/DESPLIEGUE.md](docs/DESPLIEGUE.md).
