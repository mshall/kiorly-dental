---
guideId: d-plan-progress
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, assistant]
lastVerified: origin/main@7221308
---

# Seguir un plan de varias visitas: registrar sesión, consentimiento del elemento y materiales

## 1. Objetivo

- Quién: Odontólogo con permiso de tratar; el asistente con permiso de asistencia puede registrar materiales.
- Resultado: Cada visita avanza el plan, de aceptado a en curso y completado, a medida que terminan los elementos.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Junto al sillón
- Acceso directo: `#/patients/<patient ref>/chairside`
- En teléfono o tableta: Pensado para usar la tableta junto al sillón.

## 3. Antes de empezar

- El plan está aceptado. Los elementos con consentimiento escrito muestran una insignia de sin consentimiento hasta firmarlo.

## 4. Pasos

1. Seleccione **Junto al sillón**.
2. Revise **Tratamiento por hacer**. Cada fila muestra sesiones hechas de las previstas y la insignia de consentimiento.
3. Seleccione **Sign consent**. En la tarjeta del plan dentro de la pestaña de planes. Complete el formulario como en la guía de consentimientos. _(se aplica si: `perm:dental.treat AND state:item=NEEDS_CONSENT`)_
4. Seleccione **Registrar material**. Elija el lote y la cantidad. Un lote retirado o caducado no puede elegirse. _(se aplica si: `any(perm:dental.treat | perm:dental.assist)`)_
5. Seleccione **Completar una sesión**. Úselo una vez por visita, cuando el trabajo esté hecho. _(se aplica si: `perm:dental.treat`)_
6. Seleccione **Aplazar**. Solo si un elemento se aparta; indique el motivo. _(se aplica si: `perm:dental.plan`)_

## 5. Qué puede variar en su caso

- **Asistente** (`perm:dental.assist AND !perm:dental.treat`): Puede registrar materiales. No se muestra **Completar una sesión**: el odontólogo tratante registra la sesión.
- **Plan no aceptado** (`!state:plan=ACCEPTED`): Los botones de sesión solo aparecen en planes aceptados o en curso: la pestaña muestra **No hay nada aceptado en espera**.

## 6. Qué debe ver si salió bien

Aparece «Guardado»; el elemento muestra una sesión más, por ejemplo 1 / 3, y la barra de progreso avanza.

## 7. Corregir, cancelar o revertir

- Una sesión registrada forma parte del expediente y no tiene botón de deshacer. Si se registró por error, avise al odontólogo tratante y al administrador para corregirla según el proceso de su clínica.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **No hay lote utilizable en existencias** | Ningún lote activo, vigente y con existencias. | Pida a quien recibe el stock que añada un lote. |
| **Otra persona modificó este registro. Vuelva a cargar e inténtelo de nuevo.** | Otra persona actualizó el plan. | Otra persona modificó este registro. Recargue la página y vuelva a intentarlo; no se perdió nada. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-plan-build`, `d-consent`, `d-lab-order`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> Estas etiquetas se muestran en inglés en pantalla (texto pendiente de revisión nativa): "Sign consent"

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
