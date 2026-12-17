---
guideId: d-lab-order
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT
riskTier: OPERATIONAL
personas: [assistant, dentist]
lastVerified: origin/main@7221308
---

# Pedir y seguir trabajos de laboratorio (coronas, puentes, prótesis, alineadores)

## 1. Objetivo

- Quién: Asistente o clínico con permiso de laboratorio.
- Resultado: Una orden que se sigue de borrador a envío, producción, envío, recepción y colocación, con retrasos y rehacer.

## 2. Dónde empezar

- Ruta: Trabajos de laboratorio
- Acceso directo: `#/lab`
- En teléfono o tableta: Funciona en el navegador de un teléfono o tableta; un ordenador es más cómodo para formularios largos.

## 3. Antes de empezar

- Solo trabajo de laboratorio dental. Las biopsias van a un laboratorio de patología, nunca por esta pantalla.
- Una impresión física debe desinfectarse antes de salir de la clínica.

## 4. Pasos

1. Seleccione **Trabajos de laboratorio**.
2. Seleccione **Nueva orden de laboratorio**. _(se aplica si: `perm:dental.lab.manage`)_
3. Elija **Paciente**. _(se aplica si: `perm:dental.lab.manage`)_
4. Elija **Tipo de trabajo**. _(se aplica si: `perm:dental.lab.manage`)_
5. Complete **Dientes**. Números FDI separados por comas. _(se aplica si: `perm:dental.lab.manage`)_
6. Elija **Material**. _(se aplica si: `perm:dental.lab.manage`)_
7. Complete **Color**. Necesario para trabajos del color del diente, p. ej. A2. _(se aplica si: `perm:dental.lab.manage`)_
8. Elija **Realizado por**. **Laboratorio externo** o **Propio**, y luego el laboratorio. _(se aplica si: `perm:dental.lab.manage`)_
9. Elija **Impresión**. **Física** o **Escaneo digital**. Para un escaneo indique **Referencia del archivo de escaneo**. _(se aplica si: `perm:dental.lab.manage`)_
10. Seleccione **Registrar la desinfección**. Para una impresión física: indique el desinfectante usado. _(se aplica si: `perm:dental.lab.manage AND state:order=DRAFT`)_
11. Seleccione **Enviar**. _(se aplica si: `perm:dental.lab.manage AND state:order=DRAFT`)_

## 5. Qué puede variar en su caso

- **Seguimiento** (`perm:dental.lab.manage`): En la misma fila use el botón siguiente: **Aceptado por el laboratorio** o **Rechazado por el laboratorio**, luego **En producción**, **Enviado**, **Recibido**, y después **Prueba** o **Colocado, completo**.
- **Sin permiso de laboratorio** (`!perm:dental.lab.manage`): El elemento de trabajos de laboratorio no está en su menú.

## 6. Qué debe ver si salió bien

Aparece «Guardado» y la orden figura con su insignia de estado; la de retraso aparece al pasar la fecha de entrega.

## 7. Corregir, cancelar o revertir

- Si el resultado no es correcto, seleccione **Solicitar repetición** con el motivo: sube el contador de rehacer. **Necesita ajuste** es para pequeños ajustes en la prueba.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **Registre la desinfección de la impresión antes de enviarla.** | La impresión física no tiene registro de desinfección. | Registre la desinfección y envíe de nuevo. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-plan-progress`, `d-chair-schedule`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.
