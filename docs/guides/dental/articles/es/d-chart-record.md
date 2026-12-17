---
guideId: d-chart-record
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist]
lastVerified: origin/main@7221308
---

# Registrar hallazgos en el odontograma, firmar y corregir un error de registro

## 1. Objetivo

- Quién: Clínico con permiso para registrar en el odontograma; clínico con permiso de firma para firmar o enmendar.
- Resultado: Un examen en borrador contiene los hallazgos registrados; una vez firmado queda sellado y toda corrección posterior es una nueva versión con motivo.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Odontograma
- Acceso directo: `#/patients/<patient ref>/chart`
- En teléfono o tableta: Funciona en el navegador de una tableta junto al sillón. Use un ordenador para sesiones largas.

## 3. Antes de empezar

- Tiene permiso de odontograma. El examen debe seguir en borrador para añadir o quitar hallazgos.
- El registro refleja lo que usted observó. Esta guía explica cómo registrar, no qué tratar.

## 4. Pasos

1. Seleccione **Odontograma**.
2. Seleccione **Iniciar examen**. Elija **Dentición** y confirme. _(se aplica si: `perm:dental.chart AND state:exam=NONE`)_
3. Seleccione el diente en el gráfico. _(se aplica si: `perm:dental.chart`)_
4. Elija **Afección**. _(se aplica si: `perm:dental.chart`)_
5. Elija **Caras**. Obligatorio para estados de superficie: seleccione al menos una. _(se aplica si: `perm:dental.chart`)_
6. Elija **Material**. Se muestra para restauraciones y coronas. _(se aplica si: `perm:dental.chart`)_
7. Complete **Nota**. _(se aplica si: `perm:dental.chart`)_
8. Seleccione **Añadir hallazgo**. _(se aplica si: `perm:dental.chart`)_
9. Seleccione **Firmar**. Lea el texto de confirmación y confirme. Firmar sella el examen. _(se aplica si: `perm:dental.sign AND state:exam=DRAFT`)_

## 5. Qué puede variar en su caso

- **Sin firma** (`!perm:dental.sign`): Puede registrar, pero no se muestra **Firmar**. Lo firma un clínico con permiso de firma.
- **Tras firmar** (`state:exam=SIGNED`): Ya no se pueden añadir ni quitar hallazgos. Use **Nuevo examen** para una nueva visita o **Enmendar** para corregir el firmado.
- **Dos personas editando** (`any`): Otra persona modificó este registro. Recargue la página y vuelva a intentarlo; no se perdió nada.

## 6. Qué debe ver si salió bien

Aparece «Guardado» tras cada hallazgo; al firmar aparece «Examen firmado» y el estado pasa a firmado.

## 7. Corregir, cancelar o revertir

- Antes de firmar: seleccione el diente y use **Quitar** junto al hallazgo erróneo, o **Borrar este diente** para vaciar el diente.
- Tras firmar (corrección aprobada): seleccione **Enmendar**, indique el motivo y confirme. Se crea una versión nueva y la firmada se conserva. **Comparar** muestra la diferencia.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **Seleccione primero al menos una cara.** | Un estado de superficie necesita al menos una superficie. | Seleccione una superficie en el gráfico o en las fichas y añada de nuevo. |
| **Otra persona modificó este registro. Vuelva a cargar e inténtelo de nuevo.** | Otro usuario modificó el mismo examen. | Otra persona modificó este registro. Recargue la página y vuelva a intentarlo; no se perdió nada. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-chart-navigate`, `d-notes`, `d-plan-build`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
