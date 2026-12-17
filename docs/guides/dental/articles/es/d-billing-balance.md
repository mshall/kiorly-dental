---
guideId: d-billing-balance
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: FINANCIAL
personas: [billing, coordinator]
lastVerified: origin/main@7221308
---

# Facturar un plan, cobrar en pagos parciales y leer el saldo

## 1. Objetivo

- Quién: Personal de facturación con permiso de gestión; quienes tienen permiso de lectura solo consultan.
- Resultado: Una factura emitida, cada pago en su propia línea y un saldo igual a facturas emitidas menos pagos.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Billing
- Acceso directo: `#/patients/<patient ref>/billing  (all invoices: #/billing)`
- En teléfono o tableta: Funciona en el navegador de un teléfono o tableta; un ordenador es más cómodo para formularios largos.

## 3. Antes de empezar

- Un plan aceptado, en curso o completado con precios en la tarifa.
- Este es el registro de pagos de la clínica. Kiorly Dental no informa a ninguna autoridad fiscal.

## 4. Pasos

1. Seleccione **Billing**. _(se aplica si: `perm:dental.billing.view`)_
2. Seleccione **Invoice from plan**. Elija **Plan**, marque los elementos a facturar y seleccione **Create invoice**. Los elementos sin precio no se facturan. _(se aplica si: `perm:dental.billing.manage`)_
3. Seleccione **Issue**. _(se aplica si: `perm:dental.billing.manage AND state:invoice=DRAFT`)_
4. Seleccione **Take payment**. Indique **Amount** (propone todo el saldo: cámbielo para un pago parcial), elija **Method** y, si lo tiene, **Reference**. _(se aplica si: `perm:dental.billing.manage AND state:invoice=ISSUED`)_
5. Revise **Balance**. Abra el número de factura para ver total, pagado, saldo y cada recibo. El **Balance** del paciente está en la pestaña de resumen.
6. Seleccione **Export CSV for your accountant**. Opcional: un CSV para su contable. _(se aplica si: `perm:dental.billing.view`)_

## 5. Qué puede variar en su caso

- **Pagos a plazos** (`any`): Hoy la aplicación web no tiene pantalla de calendario de pagos. Registre cada pago recibido con **Take payment**; el saldo baja con cada uno.
- **Solo lectura** (`!perm:dental.billing.manage`): Puede leer facturas y saldos. No se muestran **Invoice from plan** ni **Take payment**.

## 6. Qué debe ver si salió bien

Aparece «Guardado»; la factura muestra el nuevo importe pagado y un saldo menor, con el pago en la tabla de recibos. Una factura saldada muestra estado pagado.

## 7. Corregir, cancelar o revertir

- Un pago registrado por error se revierte con **Refund** (requiere un pago); el reembolso aparece en su propia línea. Una factura sin pagos puede anularse con **Void**; permanece archivada.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **There is no accepted plan to invoice.** | No hay plan aceptado para facturar. | Presente y acepte el plan primero (vea las guías de planes). |
| **Otra persona modificó este registro. Vuelva a cargar e inténtelo de nuevo.** | Otra persona modificó la factura, p. ej. registró un pago. | Recargue y revise los recibos antes de registrar de nuevo: evita un pago duplicado. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-billing-online`, `d-plan-accept`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> Estas etiquetas se muestran en inglés en pantalla (texto pendiente de revisión nativa): "Billing", "Invoice from plan", "Issue", "Take payment", "Balance", "Export CSV for your accountant"

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
