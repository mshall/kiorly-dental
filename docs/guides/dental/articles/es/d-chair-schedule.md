---
guideId: d-chair-schedule
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT
riskTier: OPERATIONAL
personas: [coordinator, assistant, dentist]
lastVerified: origin/main@7221308
---

# Reservar un sillón, mover una visita y seguir al paciente durante el día

## 1. Objetivo

- Quién: Recepción reserva y reprograma; recepción, asistentes y clínicos avanzan la visita (llegada, sillón, fin).
- Resultado: La visita ocupa un sillón en un horario libre, con su estado (reservada, confirmada, llegada, en sillón, completada).

## 2. Dónde empezar

- Ruta: Agenda
- Acceso directo: `#/schedule`
- En teléfono o tableta: La agenda es usable en tableta; en teléfono use la vista del día y el botón de reservar.

## 3. Antes de empezar

- Existe al menos un sillón activo. El administrador añade sillones en Ajustes.
- Solo se ofrecen horarios libres: el sistema impide doble reserva de sillón o dentista.

## 4. Pasos

1. Seleccione **Agenda**.
2. Seleccione **Programar una visita**. _(se aplica si: `perm:dental.front_desk`)_
3. Elija **Paciente**. _(se aplica si: `perm:dental.front_desk`)_
4. Elija **Sillón**. _(se aplica si: `perm:dental.front_desk`)_
5. Complete **Fecha**. _(se aplica si: `perm:dental.front_desk`)_
6. Elija **Minutos**. _(se aplica si: `perm:dental.front_desk`)_
7. Elija **Elegir una hora**. Elija uno de los horarios libres mostrados. _(se aplica si: `perm:dental.front_desk`)_
8. Seleccione **Programar una visita**. Use el botón del cuadro de diálogo. _(se aplica si: `perm:dental.front_desk`)_
9. Seleccione **Registrar la llegada**. Seleccione primero la visita en la vista del día. Luego en orden: **Confirmar** (opcional), **Registrar la llegada**, **Sentar en el sillón**, **Completar la visita**. _(se aplica si: `any(perm:dental.front_desk | perm:dental.assist | perm:dental.plan)`)_
10. Seleccione **Cambiar la cita**. Opcional: solo mientras la visita está reservada o confirmada. Indique el nuevo inicio y los minutos. _(se aplica si: `any(perm:dental.front_desk | perm:dental.assist | perm:dental.plan)`)_

## 5. Qué puede variar en su caso

- **Vista calendario** (`perm:dental.view`): En **Calendario** puede arrastrar una visita a otro sillón u hora, o usar **Mover**. Los movimientos inseguros se rechazan con un motivo, p. ej. **Ese sillón está ocupado a esa hora**.
- **Sin sillones** (`state:chairs=NONE`): La agenda muestra **Aún no hay sillones**. El administrador añade uno en **Sillones** de Ajustes.

## 6. Qué debe ver si salió bien

Aparece «Guardado» y la visita se ve en la columna del sillón a la hora elegida con su insignia de estado.

## 7. Corregir, cancelar o revertir

- Seleccione la visita y use **Cancelar la visita** (con motivo; se libera el sillón y cesan los recordatorios) o **Inasistencia a la cita** si no acudió. **Cambiar la cita** mueve una visita reservada.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **No hay hora libre ese día en este sillón** | No hay horario libre ese día en este sillón. | Pruebe otro día, otro sillón o una duración menor. |
| **El dentista está con otro paciente** | El odontólogo ya tiene una visita a esa hora. | Elija otra hora u otro odontólogo. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-plan-progress`, `d-lab-order`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.
