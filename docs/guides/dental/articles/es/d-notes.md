---
guideId: d-notes
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist]
lastVerified: origin/main@7221308
---

# Redactar, firmar y complementar una nota clínica

## 1. Objetivo

- Quién: Clínico con permiso para escribir; clínico con permiso de firma para firmar.
- Resultado: Una nota firmada y sellada en el expediente; los añadidos posteriores son adendas, nunca ediciones silenciosas.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Notas
- Acceso directo: `#/patients/<patient ref>/notes`
- En teléfono o tableta: Funciona en el navegador de un teléfono o tableta; un ordenador es más cómodo para formularios largos.

## 3. Antes de empezar

- El expediente del paciente está abierto y tiene permiso de odontograma.

## 4. Pasos

1. Seleccione **Notas**.
2. Seleccione **Nueva nota**. _(se aplica si: `perm:dental.chart`)_
3. Elija **Tipo**. _(se aplica si: `perm:dental.chart`)_
4. Complete **Motivo de consulta (S)**. Luego **Hallazgos (O)**, **Valoración (A)** y **Plan (P)** según haga falta, o solo **Texto**. _(se aplica si: `perm:dental.chart`)_
5. Seleccione **Guardar**. _(se aplica si: `perm:dental.chart`)_
6. Seleccione **Firmar**. Este botón está en la tarjeta de la nota. Firmar sella la nota. _(se aplica si: `perm:dental.sign AND state:note=DRAFT`)_

## 5. Qué puede variar en su caso

- **Editar un borrador** (`state:note=DRAFT`): **Editar** está disponible en un borrador que usted escribió.
- **Nota firmada** (`state:note=SIGNED`): Una nota firmada no se edita. Use **Añadir un anexo** para añadir.

## 6. Qué debe ver si salió bien

La nota muestra una insignia de borrador o firmada. Al firmar aparece «Nota firmada» y la tarjeta muestra su sello con una marca de validación.

## 7. Corregir, cancelar o revertir

- Borrador: use **Editar**, corrija el texto y **Guardar**.
- Firmada (corrección aprobada): añada **Añadir un anexo** explicando la corrección. El original no cambia.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **Otra persona modificó este registro. Vuelva a cargar e inténtelo de nuevo.** | La nota se modificó en otro lugar. | Otra persona modificó este registro. Recargue la página y vuelva a intentarlo; no se perdió nada. |
| **No tiene permiso para esto.** | Su rol no incluye esta acción. | Pida al administrador de la clínica que revise sus accesos. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-chart-record`, `d-files`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
