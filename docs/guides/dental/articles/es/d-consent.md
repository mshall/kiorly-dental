---
guideId: d-consent
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CONSENT
personas: [coordinator, dentist]
lastVerified: origin/main@7221308
---

# Registrar o retirar el consentimiento de un paciente

## 1. Objetivo

- Quién: Recepción o coordinación con permiso de recepción.
- Resultado: Un registro indica quién consintió, a qué versión aprobada del formulario y cuándo.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Consentimientos
- Acceso directo: `#/patients/<patient ref>/consents`
- En teléfono o tableta: Firmar en una tableta funciona bien con la firma dibujada.

## 3. Antes de empezar

- Debe existir un formulario aprobado por revisión legal. Si no, la firma está bloqueada.
- Para un paciente menor de la edad de consentimiento firma un tutor y necesita su identificador.

## 4. Pasos

1. Seleccione **Consentimientos**.
2. Seleccione **Sign a consent form**. _(se aplica si: `perm:dental.front_desk`)_
3. Elija **Form**. Lea el texto del formulario en **Form text** con el paciente. _(se aplica si: `perm:dental.front_desk`)_
4. Elija **Given by**. _(se aplica si: `perm:dental.front_desk`)_
5. Complete **Name of the person signing**. _(se aplica si: `perm:dental.front_desk`)_
6. Complete **Guardian identifier**. _(se aplica si: `perm:dental.front_desk AND state:minor=true`)_
7. Complete **Witness (optional)**. _(se aplica si: `perm:dental.front_desk`)_
8. Elija **Signature**. **Typed name** o **Drawn on screen**. Si es dibujada, firme antes en el área de firma. _(se aplica si: `perm:dental.front_desk`)_
9. Seleccione **Sign**. _(se aplica si: `perm:dental.front_desk`)_

## 5. Qué puede variar en su caso

- **Sin formulario aprobado** (`state:forms=NONE`): Un aviso indica que no hay formularios aprobados y no se puede firmar. Consulte a quien gestiona las plantillas legales.
- **Retirada** (`perm:dental.front_desk`): En un consentimiento vigente seleccione **Withdraw**, indique el motivo y confirme.

## 6. Qué debe ver si salió bien

Aparece «Consentimiento registrado» y el consentimiento figura como vigente, con versión del formulario y firmante.

## 7. Corregir, cancelar o revertir

- Para revertir, use **Withdraw** con un motivo. El trabajo que dependa de este consentimiento ya no podrá iniciarse. El registro original sigue visible como retirado.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **No consent form has been approved by legal review yet, so nothing can be signed. Ask the person responsible to approve the forms in Settings.** | No hay plantilla aprobada. | Pida al administrador de la clínica que revise sus accesos. |
| **Draw the signature first.** | Se eligió firma dibujada pero el área está vacía. | Dibuje la firma o cambie a nombre escrito. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-plan-accept`, `d-plan-progress`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> Estas etiquetas se muestran en inglés en pantalla (texto pendiente de revisión nativa): "Sign a consent form", "Form", "Given by", "Name of the person signing", "Guardian identifier", "Witness (optional)", "Signature", "Sign"

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
