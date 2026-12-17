---
guideId: d-plan-build
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_PLAN_FINANCIAL
personas: [dentist, coordinator]
lastVerified: origin/main@7221308
---

# Crear un plan de tratamiento por fases, ver la estimación y presentarlo

## 1. Objetivo

- Quién: Clínico o coordinador con permiso de planes de tratamiento.
- Resultado: Un plan en borrador con elementos agrupados en fases, con sesiones previstas y dependencias opcionales, y luego presentado al paciente.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Planes de tratamiento
- Acceso directo: `#/patients/<patient ref>/plans`
- En teléfono o tableta: Funciona en el navegador de un teléfono o tableta; un ordenador es más cómodo para formularios largos.

## 3. Antes de empezar

- Los procedimientos y precios vienen de la lista de tarifas. Un procedimiento sin precio se permite, pero la estimación queda incompleta.
- La planificación registra lo propuesto. El pago y el seguro nunca bloquean el trabajo clínico.

## 4. Pasos

1. Seleccione **Planes de tratamiento**.
2. Seleccione **Nuevo plan de tratamiento**. _(se aplica si: `perm:dental.plan`)_
3. Elija **Procedimiento**. Según el procedimiento se pide diente, superficies, cuadrante o arcada. Las indicaciones señalan si necesita consentimiento escrito, imagen o trabajo de laboratorio. _(se aplica si: `perm:dental.plan`)_
4. Complete **Fase**. _(se aplica si: `perm:dental.plan`)_
5. Complete **sesión(es)**. _(se aplica si: `perm:dental.plan`)_
6. Elija **Depende de**. Opcional: elija un elemento que debe hacerse primero. _(se aplica si: `perm:dental.plan`)_
7. Seleccione **Añadir al plan**. Repita los pasos 3 a 7 para cada elemento. La línea de estimación se actualiza. _(se aplica si: `perm:dental.plan`)_
8. Seleccione **Guardar como borrador**. _(se aplica si: `perm:dental.plan`)_
9. Seleccione **Presupuesto**. Abre la estimación con precio por línea y total. _(se aplica si: `any(perm:dental.plan | perm:dental.front_desk | perm:dental.billing.view)`)_
10. Seleccione **Mostrar al paciente**. Muestra el plan al paciente en lenguaje sencillo, sin notas internas. _(se aplica si: `any(perm:dental.plan | perm:dental.front_desk | perm:dental.billing.view)`)_
11. Seleccione **Presentar al paciente**. _(se aplica si: `perm:dental.plan AND state:plan=DRAFT`)_

## 5. Qué puede variar en su caso

- **Precios faltantes** (`state:estimate=INCOMPLETE`): La estimación lista los procedimientos sin precio (**Sin precio definido para**). Pida al administrador fijar la tarifa; la vista del paciente no mostrará precio.
- **Sin permiso de planificación** (`!perm:dental.plan`): Puede leer planes pero no se muestran **Nuevo plan de tratamiento** ni **Presentar al paciente**.

## 6. Qué debe ver si salió bien

Aparece «Guardado»; la tarjeta muestra versión, estado borrador y elementos por fase, con la barra de progreso en cero.

## 7. Corregir, cancelar o revertir

- Antes de guardar, quite un elemento con **Quitar**. Después, apártelo con **Aplazar** (con motivo) o cierre el plan con **Cancelar el plan**. El trabajo ya realizado permanece registrado.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **Aún no hay elementos** | Intentó guardar sin elementos. | Añada antes al menos un elemento. |
| **Otra persona modificó este registro. Vuelva a cargar e inténtelo de nuevo.** | Otra persona modificó el plan. | Otra persona modificó este registro. Recargue la página y vuelva a intentarlo; no se perdió nada. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-plan-accept`, `d-plan-progress`, `d-chart-navigate`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
