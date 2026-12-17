---
guideId: d-plan-accept
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CONSENT_FINANCIAL
personas: [coordinator, dentist, billing]
lastVerified: origin/main@7221308
---

# Emitir un presupuesto y registrar la aceptación del plan por el paciente

## 1. Objetivo

- Quién: Coordinador o clínico con permiso de planes. Emitir un presupuesto también es posible con permiso de gestión de facturación.
- Resultado: Un presupuesto versionado para el importe y, por separado, la aceptación registrada del plan presentado respaldada por un consentimiento firmado.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Planes de tratamiento
- Acceso directo: `#/patients/<patient ref>/plans`
- En teléfono o tableta: Funciona en el navegador de un teléfono o tableta; un ordenador es más cómodo para formularios largos.

## 3. Antes de empezar

- El plan se presentó al paciente.
- Aceptar un precio no es aceptar el tratamiento ni consentir. Se registran por separado.

## 4. Pasos

1. Seleccione **Planes de tratamiento**.
2. Seleccione **Presupuestos**. Abre los presupuestos de este plan.
3. Seleccione **Emitir un presupuesto**. Una versión nueva reemplaza a la anterior cuando el plan cambió. _(se aplica si: `any(perm:dental.plan | perm:dental.billing.manage)`)_
4. Seleccione **Aceptar el precio**. O **Rechazar el precio**. Indique quién responde, escriba el nombre del firmante y confirme.
5. Seleccione **Cerrar**.
6. Seleccione **Registrar la aceptación**. Se abre el formulario de consentimiento: complételo como en la guía de consentimientos y, si el paciente es menor, indique al tutor. _(se aplica si: `perm:dental.plan AND state:plan=PRESENTED`)_

## 5. Qué puede variar en su caso

- **El paciente rechaza el plan** (`state:plan=PRESENTED`): Seleccione **Rechazado** en lugar de **Registrar la aceptación**.
- **Precio cambiado** (`state:quotation=PLAN_CHANGED`): El presupuesto indica **El plan cambió: emita uno nuevo**. Emita uno nuevo antes de pedir una decisión.
- **Menor** (`state:minor=true`): Un tutor debe firmar y dar un identificador.

## 6. Qué debe ver si salió bien

El presupuesto muestra su estado; tras aceptar el plan aparece «Plan aceptado» y la tarjeta indica quién aceptó y la fecha.

## 7. Corregir, cancelar o revertir

- Un presupuesto puede retirarse mientras está emitido. Para revertir un consentimiento use el paso de retirada de la guía; el plan puede cerrarse con **Cancelar el plan**.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **No consent form has been approved by legal review yet, so nothing can be signed. Ask the person responsible to approve the forms in Settings.** | No hay plantilla de consentimiento aprobada. | Pida al administrador de la clínica que revise sus accesos. |
| **Otra persona modificó este registro. Vuelva a cargar e inténtelo de nuevo.** | El plan o el presupuesto cambió. | Otra persona modificó este registro. Recargue la página y vuelva a intentarlo; no se perdió nada. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-consent`, `d-plan-build`, `d-billing-balance`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
