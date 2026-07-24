# Despliegue

Cómo se publica este sitio, cómo se prueba antes, y cómo se vuelve atrás.

Repositorio: `https://github.com/terulet/ananda-yoga`
Sitio publicado: `https://terulet.github.io/ananda-yoga/`
Panel: `https://terulet.github.io/ananda-yoga/admin/`

---

## 1. Cómo funciona GitHub Pages aquí

La configuración es la más simple posible, y es deliberado:

| Ajuste | Valor |
|---|---|
| Source | *Deploy from a branch* |
| Branch | `main` |
| Folder | `/ (root)` |
| Build | Ninguno. No hay Action de build, no hay `dist/` |

Consecuencias prácticas:

- **Lo que hay en `main` es lo que se sirve.** El archivo que ves en el repositorio es
  literalmente el que descarga el navegador. Sin transpilar, sin minificar.
- **Publicar = fusionar en `main`.** No hay más pasos. El despliegue tarda entre 30
  segundos y 2 minutos; el progreso se ve en la pestaña **Actions** (*pages build and
  deployment*).
- **No se puede desplegar desde otra rama.** Trabajar en `feat/…` no afecta al sitio en
  vivo. Es la red de seguridad de todo este flujo.

### `.nojekyll`

El archivo `.nojekyll` en la raíz está **vacío a propósito** y **no se debe borrar**.

Sin él, GitHub Pages procesa el sitio con Jekyll, que:

- ignora carpetas y archivos que empiezan por `_`,
- puede reinterpretar como plantilla cualquier `{{ … }}` que aparezca en el HTML o el JS,
- añade un paso de build que puede fallar por motivos que no tienen nada que ver con
  este proyecto.

Con `.nojekyll`, Pages copia los archivos tal cual. Es la diferencia entre un hosting
estático predecible y uno con sorpresas.

### Rutas y mayúsculas

- Pages sirve `admin/index.html` cuando se pide `/admin/`. Por eso el panel es una
  carpeta con `index.html` dentro y no `admin.html`.
- El servidor de Pages **distingue mayúsculas y minúsculas** en las rutas, aunque Windows
  no lo haga en local. Un `import './Schedule-Core.js'` que funciona en el portátil da 404
  en producción. Todos los nombres de archivo van en minúsculas y con guiones.
- Los `import` deben llevar **extensión `.js`** explícita: los ES modules nativos no
  resuelven extensiones.

---

## 2. Flujo de trabajo

Nunca se commitea directamente en `main`.

```bash
# 1. Partir de main actualizada
git checkout main
git pull origin main

# 2. Rama por tarea
git checkout -b feat/nombre-corto-de-la-tarea

# 3. Trabajar y commitear en pasos pequeños
git add js/admin/view-teachers.js
git commit -m "feat(admin): vista de gestión de profesoras"

# 4. Subir la rama
git push -u origin feat/nombre-corto-de-la-tarea

# 5. Abrir la pull request
gh pr create --base main --fill
#    (o desde la interfaz de GitHub)
```

Convención de nombres de rama: `feat/…` funcionalidad nueva · `fix/…` corrección ·
`docs/…` documentación · `chore/…` mantenimiento.

Mensajes de commit: `tipo(ámbito): descripción en castellano, en imperativo`.

**Fusionar** con *Squash and merge* cuando la rama tiene muchos commits de trabajo, o
*Merge commit* cuando el historial de la rama tiene valor por sí mismo. En cualquier caso,
borrar la rama después.

---

## 3. Probar en local

El repositorio incluye un servidor estático mínimo, `servidor-preview.js`. No tiene
dependencias: solo necesita Node.

```bash
node servidor-preview.js
# Preview en http://localhost:4173
```

| Qué probar | URL |
|---|---|
| Sitio público | <http://localhost:4173/> |
| Panel | <http://localhost:4173/admin/index.html> |

> **Detalle del servidor de preview:** solo resuelve `index.html` automáticamente en la
> raíz. `http://localhost:4173/admin/` devuelve **404**; hay que escribir
> `/admin/index.html`. GitHub Pages sí resuelve `/admin/`, así que esto es una diferencia
> del entorno local, no un fallo del panel.

**Abrir los archivos con doble clic no sirve.** Con el protocolo `file://` el navegador
bloquea los ES modules por CORS y no carga nada. Hace falta el servidor.

Al probar, tener siempre abierta la consola del navegador (`F12`): un `import` mal escrito
o un 404 aparecen ahí y en ningún otro sitio.

Comprobaciones mínimas antes de dar por buena una rama:

- [ ] Consola del navegador **sin errores** en el sitio público y en el panel.
- [ ] Sitio público en móvil: usar el modo dispositivo de las herramientas de desarrollo
      (375 px de ancho) — es el tamaño con el que la propietaria va a usar el panel.
- [ ] Panel probado en Safari si hay Mac o iPhone a mano: es el navegador con el soporte
      más justo de los que hay que cubrir (Safari iOS 15+).
- [ ] Modo demostración: renombrar temporalmente los valores de
      `js/config/supabase-config.js` y comprobar que el panel arranca igualmente con el
      aviso de demo. Deshacer el cambio antes de commitear.

---

## 4. Checklist previa a fusionar

**Contenido de la rama**

- [ ] El diff es el esperado: `git diff main...HEAD --stat` no incluye archivos que no
      tocaba esta tarea.
- [ ] No hay archivos temporales, copias de seguridad (`*.bak`, `index copia.html`) ni
      `node_modules`.
- [ ] No hay binarios pesados nuevos. Comprobar lo que se ha añadido:

```bash
git diff main...HEAD --name-only | xargs -r ls -l 2>/dev/null | sort -k5 -n | tail -5
```

**Seguridad** — la lista completa está en `docs/SEGURIDAD.md` §9. Como mínimo:

- [ ] `git grep -nE "service_role|postgresql://" -- . ':!docs/'` no devuelve nada.
- [ ] `js/config/supabase-config.js` contiene únicamente URL + anon key.

**Funcionamiento**

- [ ] Los tests pasan.
- [ ] Probado en local con `servidor-preview.js`, sin errores en consola.
- [ ] `index.html` no importa nada de `js/admin/` y no carga el SDK de Supabase.
- [ ] Si se ha tocado el modelo de datos: `docs/CONTRATO-DATOS.md` actualizado y migración
      escrita.

**Documentación**

- [ ] Si cambia el procedimiento de instalación o despliegue, los documentos de `docs/`
      reflejan el cambio.

**Después de fusionar**

- [ ] Esperar a que termine *pages build and deployment* en la pestaña **Actions**.
- [ ] Abrir <https://terulet.github.io/ananda-yoga/> con recarga forzada (`Ctrl` + `F5`)
      y comprobar que carga el horario.
- [ ] Abrir el panel y comprobar que se puede iniciar sesión.

---

## 5. Cómo revertir

Hay **dos** cosas que pueden salir mal, y se arreglan de forma distinta. Identificar cuál
es antes de tocar nada.

### Caso A · El horario publicado está mal (no el código)

Alguien publicó una versión incorrecta. **No se toca git.** Se arregla desde el panel:

1. Entrar en `/admin/` con un usuario `owner`.
2. Ir a **Publicaciones**.
3. Elegir la versión anterior correcta y pulsar **Restaurar**.

El sitio público vuelve al horario anterior en la siguiente carga. La versión errónea no
se borra: queda en el historial junto al registro de auditoría.

### Caso B · El código desplegado está roto

Se revierte el commit de fusión en `main`. Revertir es preferible a `reset --hard`:
conserva el historial y se puede volver a aplicar cuando el fallo esté corregido.

```bash
git checkout main
git pull origin main

# Ver los últimos commits e identificar el de la fusión
git log --oneline -10

# Revertir. Para un commit de fusión hace falta -m 1 (volver al estado de main)
git revert -m 1 <hash-de-la-fusion>

# Para un commit normal (por ejemplo tras un squash merge)
git revert <hash>

git push origin main
```

Pages reconstruye solo. En 1–2 minutos el sitio vuelve al estado anterior.

Si la urgencia es máxima y no hay tiempo de razonar sobre el historial, una alternativa
válida es restaurar los archivos afectados desde un commit conocido y bueno:

```bash
git checkout <hash-bueno> -- index.html js/
git commit -m "fix: restaura la versión estable del sitio"
git push origin main
```

Después, con calma, se corrige el problema en una rama nueva.

### Si Pages no refleja el cambio

1. Comprobar en **Actions** que el despliegue terminó en verde.
2. Recarga forzada (`Ctrl` + `F5`) o ventana de incógnito: casi siempre es caché del
   navegador.
3. Comprobar en **Settings → Pages** que la rama sigue siendo `main` y la carpeta `/ (root)`.
4. Comprobar que `.nojekyll` sigue en la raíz.

### Qué NO hacer

- **No editar archivos directamente en la interfaz web de GitHub sobre `main`.** Se salta
  la revisión y las pruebas locales, y es la forma más habitual de romper un sitio
  estático un viernes por la tarde.
- **No hacer `push --force` a `main`.** Rompe los clones de los demás y puede dejar Pages
  sirviendo un estado que ya no existe en el historial.
- **No revertir un commit de base de datos con git.** Las migraciones ya aplicadas en
  Supabase no se deshacen borrando el archivo SQL del repositorio: hace falta una
  migración nueva que revierta el cambio.
