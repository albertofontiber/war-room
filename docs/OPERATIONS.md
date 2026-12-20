# Operación y despliegues seguros

Revisado: **2026-10-25**. Estado de datos y migraciones comprobadas en [Estado actual](PROJECT_STATUS.md). Los comandos de escritura se ejecutan contra el entorno elegido y con el plan de migración/importación revisado.

## Panel de Operación

`/monitoring` muestra las últimas 50 ejecuciones de BORME, resúmenes, tareas, documentación, correo, calendario y registros. `CronRun` guarda duración, estado y contadores; no cuerpos de mensajes, tokens ni errores crudos de proveedores.

- **Correcto:** terminó sin incidencias.
- **Revisar:** terminó con alguna cuenta, fuente o presupuesto de tiempo que requiere atención.
- **Fallido:** no pudo completarse; se genera aviso operativo a admins.
- **En curso:** se inició sin cierre. Si se prolonga, contrastar la duración habitual y el límite de ejecución del proceso con los logs del orquestador; el estado por sí solo no prueba que siga ejecutándose.

Los logs estructurados (`src/lib/logger.ts`) dan el detalle técnico en Vercel. Web Analytics y Speed Insights ya están incorporados. Configurar un proveedor externo adicional de retención o alertas requiere elegir y autorizar ese proveedor.

## Automatizaciones vigentes

Horarios en **UTC**, definidos en `vercel.json` y `.github/workflows/`. En Europe/Madrid sumar una hora en invierno y dos en verano. GitHub Actions no garantiza puntualidad; la frecuencia declarada no acredita una ejecución real.

| Proceso | Orquestador | Programación UTC | Endpoint |
|---|---|---|---|
| BORME del día en curso | Vercel | L–V 20:00 | `/api/cron/borme` |
| Resumen diario | Vercel | Ma–Sa 06:00 | `/api/cron/daily-summary` |
| Digest de tareas | Vercel | L–V 07:00 | `/api/cron/task-digest` |
| Vincular/crear documentación | Vercel | Lunes 07:30 | `/api/cron/target-docs-check` |
| Cepreven, seguridad privada y RIPCI | Vercel | Día 1 de cada mes 08:00 | `/api/cron/registros` |
| Correo de contactos: entrada y salida | GitHub Actions | Cada 15 minutos | `/api/cron/email-tasks` |
| Correo histórico de contactos nuevos | GitHub Actions | Cada 30 minutos | `/api/cron/email-backfill` |
| Calendario | GitHub Actions | Cada 30 minutos | `/api/cron/calendar-tasks` |

Todos exigen bearer `CRON_SECRET` y fallan cerrados si falta la variable. Correo y calendario deduplican por cursores e identificadores de origen. Sus workflows permiten backfill manual con ventana explícita; revisar el alcance antes de dispararlo.

El cron de correo solo ve mensajes posteriores a su cursor. Para no perder lo hablado antes de dar de alta a un interlocutor, `Contacto.emailBackfillAt = null` marca los contactos con el histórico pendiente: los nuevos y aquellos a los que se les cambia el email desde la ficha o el chat. `email-backfill` busca en los buzones de `EMAIL_TASK_OWNER_UPNS` los enviados al contacto y los recibidos de él desde `EMAIL_BACKFILL_SINCE` (por defecto, 1 de enero de 2026), crea las tareas como el cron en vivo y no toca sus cursores. Un contacto solo se marca como sincronizado si todos los buzones se leyeron sin error; si no, se reintenta en la siguiente ronda. Para volver a sincronizar uno, basta con poner su `emailBackfillAt` a `null`. La migración `20261221120000_contacto_email_backfill` deja pendientes todos los contactos existentes: repasarlos es idempotente y recupera lo que faltara de los creados o editados después del backfill de mayo.

El resumen diario se dirige a usuarios activos con `emailDiario=true`; el aviso mensual de registros, a `emailRegistros=true`, la creación de carpetas/páginas (incluido el repaso semanal), a `emailCarpetas=true`, y las propuestas de finders, a `emailPropuestas=true`. Cada usuario los gestiona en Mi cuenta y están apagados para las cuentas nuevas. `SUMMARY_EMAIL_TO` y `NOTIFICATION_EMAIL_TO` ya no gobiernan esa selección. El digest incluye tareas sin asignar cuyo autor sea admin, y puede incluir actividad de finders. No reintroducir Pipedrive ni un cron semanal independiente de Cepreven: ambos modelos de operación quedaron sustituidos.

## Migraciones Prisma

El esquema está versionado en `prisma/migrations/`. No usar `prisma db push` en producción: introduciría diferencias sin historial revisable ni reproducible.

### Estado de adopción

La línea base `20260714093000_baseline` y las migraciones posteriores hasta `20261023140000_proteccion_pasiva` constan aplicadas en el corte de datos. La adopción de migraciones y de `CronRun` ya está resuelta.

Solo si se incorpora otra base **preexistente** que ya contiene exactamente el esquema de la línea base, verificar su equivalencia y respaldo antes de registrar:

```powershell
npx prisma migrate resolve --applied 20260714093000_baseline
npx prisma migrate deploy
```

`resolve` registra la línea base sin recrear tablas. No ejecutarlo en una base vacía: en ese caso `prisma migrate deploy` debe aplicar también la línea base. No repetir `resolve` en cada despliegue.

```powershell
npx prisma migrate status
```

El resultado esperado es que no haya migraciones pendientes.

### Cambios futuros

1. Cambiar `prisma/schema.prisma` y generar una migración desde una base de desarrollo.
2. Revisar SQL, compatibilidad con la versión desplegada y recuperación del estado previo.
3. La CI debe aplicar todas las migraciones en PostgreSQL temporal, comparar el resultado con el esquema y ejecutar tests, typecheck y build.
4. Planificar el orden de esquema y código. Una migración aditiva que añade columnas leídas por la app debe aplicarse **antes** de promover ese código. Para cambios destructivos, separar expansión, transición y retirada; no borrar una columna todavía utilizada por alguna versión desplegada.
5. Aplicar `npx prisma migrate deploy` en el punto previsto, comprobar estado y verificar el flujo afectado después del despliegue.

### Seguridad de acceso a datos

La app utiliza Prisma en servidor. RLS y la retirada de permisos de `anon`, `authenticated` y `service_role` cierran la Data API sobre las tablas del esquema `public`. No confundir esa barrera con la autorización propia de las rutas de la app.

Una tabla nueva en `public` debe activar RLS explícitamente en su migración. Solo si se decide exponer una función por la Data API se conceden privilegios mínimos y políticas revisadas en esa misma entrega. Revisar también los privilegios por defecto y el Security Advisor después de cambios de acceso.

## Importación SABI

La importación de octubre está integrada en #190 y sus datos se comprobaron en el corte del estado actual. No es una tarea pendiente ni debe repetirse automáticamente en cada despliegue.

Para otra extracción compatible, revisar hoja, fecha y definiciones financieras. Simulación por defecto:

```powershell
node --env-file=.env.local --import tsx scripts/import-sabi-financieros.ts "ruta/extraccion.xlsx" --fecha 2026-10-23 --informe "logs/sabi-simulacion.csv"
```

El comando no escribe en la base; el informe CSV sí se guarda localmente. Revisar CIF sin match, duplicados, estados, cuentas nuevas/actualizadas, empleados y borrados propuestos. La escritura exige añadir `--apply` y utiliza una transacción única. Aplicar antes la migración requerida y disponer de una copia recuperable del estado previo.

Los nulos no pisan cifras previas, los años íntegramente a cero no se cargan y solo se actualizan cuentas de activas o en concurso. La retirada de cuentas `informa_2026` restantes es una regla específica de homogeneización de esa fuente: revisar su efecto antes de reutilizar el importador para otro lote.

## Importación de pasiva

El lote y sus fuentes están en [Protección pasiva](PROTECCION_PASIVA.md). La migración aditiva de pasiva debe estar aplicada antes de desplegar código que lea esas columnas. El script no descubre empresas automáticamente: recibe filas previamente revisadas. Preparar en cada nueva alta un resumen breve de actividad en `descripcion`, basado en las fuentes contrastadas. El importador lo guarda al crear la ficha; sigue siendo opcional para admitir lotes históricos y no sustituye las descripciones al enriquecer.

```powershell
node --env-file=.env.local --import tsx scripts/import-pasiva.ts docs/research/pasiva-validada-ampliacion12-2026-10-25.json
```

Simula por defecto. La escritura requiere `--apply`, revalida el cruce en una transacción y usa un advisory lock para serializar importaciones de pasiva. Si queda una fila `revisar`, se aborta todo el lote. Bloquea CIF duplicados o ambiguos, dominios asociados a otro CIF, leads anónimos y revisiones negativas previas. Las altas exigen identidad fiscal, localización y `permitirAlta=true`; se crean fuera de perímetro y con estado SABI sin consultar.

Una web de grupo puede corresponder a varias sociedades reales, como AMS/ASM en la decimocuarta tanda. Tras contrastar cada identidad y su ejecución, el lote puede declarar `dominioCompartidoValidado: { cifs, fuenteUrl }`: debe enumerar exactamente todos los CIF de ese dominio en la base y el lote, sin repeticiones, con la misma declaración recíproca y fuente corporativa común en todas las filas. Cada alta exige fuente fiscal primaria; no admite `universo_cif_dominio` para suplirla ni el cruce con leads anónimos. La declaración queda en `AuditLog.metadata`. Sin ella se mantiene el bloqueo: compartir marca, región o dominio no autoriza un alta ni una fusión.

Los enriquecimientos conservan sector, perímetro, CRM, cuentas y fuente original. Por defecto cambian solo los cuatro campos de pasiva. `completarVacios=true` permite, con fuente fiscal primaria, completar web, domicilio o localización ausentes; conserva cualquier dato ya presente y completa coordenadas solo como par. El lote del 23/10 lo usó para Armero; el segundo, para las webs de Extinhouse Group y PCI Tudemana 2021 y el domicilio/localización vacíos de Extinhouse Group. La tercera tanda completa las webs de Blinders, Promatec e IPS Incendio y el domicilio/localización vacíos de IPS Incendio. No actualiza la dirección previa de Blinders aunque difiera del aviso fiscal web. Las coordenadas municipales y su procedencia se documentan en cada lote.

La octava tanda completa solo la web vacía de Samuel Martínez Arriero / Conesam (4078), con identidad pública contrastada. Se conservan Argés y sus coordenadas frente a las direcciones comerciales de Talavera/Pepino; no se traslada la ficha por descubrir una web alternativa.

La novena tanda completa únicamente la web vacía de Ignisvérica (3057), con CIF del aviso corporativo. Se conservan Carcaixent y sus coordenadas frente a la dirección comercial de Almussafes. La búsqueda en otras 15 fichas sin web no escribe pasiva ni completa dominios cuando no acredita actividad e identidad suficientes.

La décima tanda no completa campos ajenos a pasiva en las seis existentes. Puertas y cortinas cortafuegos irrigadas se registran con `puertas`; conductos resistentes al fuego, con `conductos`. Extracción, exutorios o cortinas de humo genéricos no confirman pasiva sin evidencia específica. Se admite fabricante con instalación propia acreditada. Los centros municipales y, para Portes Bisbal, el centro de localidad de Cruïlles tienen precisión documentada; no son coordenadas de portal. Ver [alcance técnico](PROTECCION_PASIVA.md#alcance-de-cierres-y-conductos).

La undécima tanda añade siete entidades y enriquece tres fichas existentes sin completar campos ajenos a pasiva. Las siete altas llevan `descripcion` inicial; las descripciones previas se conservan exactamente. Todas incluyen web, titular fiscal y domicilio contrastados y centro municipal documentado; estado SABI null y fuera de perímetro. REVES se resuelve bajo la denominación BORME Ebroplac Spain, mismo CIF B99329781. Lodipar usa el NIF público profesional de su titular. El [seguimiento](research/pasiva-ampliacion9-seguimiento-2026-10-25.json) conserva las discrepancias y los límites de acceso, sin convertir plantillas fiscales o páginas regionales en otras empresas.

La duodécima tanda aplica tres altas y tres enriquecimientos. Las altas llevan descripción inicial; Fugoroba se cruza por CIF con la ficha 995 existente y su resumen vacío se completa mediante [lote separado](research/descripciones-pasiva-ampliacion10-2026-10-25.json). Solo esa descripción cambia fuera de los campos de pasiva. El [seguimiento](research/pasiva-ampliacion10-seguimiento-2026-10-25.json) recoge las quince pendientes anteriores: tres pasan a alta, nueve requieren validación adicional y tres quedan fuera del alta inmediata en este corte, sin actividad negativa ni estado SABI inferido. Redepesa distingue domicilio registral publicado en 2022 en Sevilla y contacto comercial en Osuna.

Cada escritura deja `AuditLog` con valores anteriores y posteriores, lote e identidad de fuente. Disponer de un respaldo de los campos afectados y revisar el informe antes de aplicar. Repetir la misma versión del lote debe devolver `sin_cambios` para todas las filas; no ejecutar la importación como cron. En el corte actual el duodécimo lote ya está aplicado: seis auditorías de actividad y una de descripción, con repeticiones `sin_cambios=6` y `sin_cambios=1`. Se verifican seis fichas y sus descripciones en la API de producción. Las 317 confirmadas tienen resumen inicial.

Alberto confirma continuar con los campos actuales de actividad, servicios y fuentes. Se retira la propuesta de extender la clasificación de especialización/oferta diversificada; sus metadatos de la sexta tanda quedan como histórico, sin continuación ni nuevo filtro. La información de tamaño y cuentas queda para una carga SABI específica.

El identificador admite CIF y NIF, como el universo de PCI activa. La séptima tanda resuelve Ignifugados Borja como negocio de su titular persona física: una sola ficha bajo su NIF público profesional, sin crear una SL ficticia ni confundirlo con QDQ, proveedor de la web.

### Complementos de descripciones de empresa

Los complementos de resumen son independientes de la importación de actividad de pasiva. El [lote histórico de descripciones](research/descripciones-pasiva-historicas-2026-10-25.json) completa 173 valores vacíos; conserva 130 textos existentes. Antes de escribir se contrastan ID y CIF/NIF, se guarda respaldo y se aborta ante una descripción concurrente diferente. La escritura modifica únicamente `descripcion`, registra `AuditLog` con texto anterior, posterior y fuentes, y comprueba que repetir no cree más cambios ni auditorías. Se verifican los 303 resúmenes en la API de producción. No se ejecuta como cron ni reescribe fichas de PCI activa que ya tengan descripción.

## Configuración del chat

`CHAT_READONLY_DATABASE_URL` debe apuntar al rol de lectura del chat en cada entorno. No registrar la URL en logs. El rol y sus exclusiones están definidos en `scripts/create-chat-readonly-role.ts`; su creación ya se realizó (#187).

Después de añadir columnas a `User` o `Finder`, revisar los grants por columna sin conceder acceso a hashes. La existencia del rol no prueba que un entorno nuevo tenga configurada su URL. Sin ella, `execute_sql` queda deshabilitado.
