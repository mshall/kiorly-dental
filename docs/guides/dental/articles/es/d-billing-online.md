---
guideId: d-billing-online
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: FINANCIAL
personas: [billing]
lastVerified: origin/main@7221308
---

# Enviar un enlace de pago Kiorly Pay por toda o parte de una factura

## 1. Objetivo

- Quién: Personal de facturación con permiso de gestión, en clínicas con Kiorly Pay activado.
- Resultado: El paciente recibe un enlace a la página de pago segura; la factura muestra el pago solo cuando el servicio de pago lo confirma.

## 2. Dónde empezar

- Ruta: Billing › Invoices
- Acceso directo: `#/billing/invoices`
- En teléfono o tableta: Funciona en el navegador de un teléfono o tableta; un ordenador es más cómodo para formularios largos.

## 3. Antes de empezar

- Kiorly Pay solo está disponible si Kiorly lo activó para su clínica. La pantalla no indica si el servicio está en modo de prueba o real: confirme con Kiorly antes de usarlo con pacientes reales.
- La factura debe estar emitida y con saldo.

## 4. Pasos

1. Seleccione **Billing**. _(se aplica si: `perm:dental.billing.view`)_
2. Seleccione **Pay online**. En la fila de la factura. Indique **Amount**: deje todo el saldo o redúzcalo para un pago parcial. _(se aplica si: `perm:dental.billing.manage AND flag:dental.kiorly_pay AND state:invoice=ISSUED`)_
3. Seleccione **Crear un enlace de pago**. _(se aplica si: `perm:dental.billing.manage AND flag:dental.kiorly_pay`)_
4. Revise **Enlace de pago**. Comparta el enlace con el paciente. Muestra el importe y su estado. _(se aplica si: `flag:dental.kiorly_pay`)_
5. Seleccione **Copiar el enlace**. Alternativa: abra el número de factura, seleccione **Enlace de pago** y copie el enlace. _(se aplica si: `perm:dental.billing.manage AND flag:dental.kiorly_pay`)_

## 5. Qué puede variar en su caso

- **Kiorly Pay desactivado** (`!flag:dental.kiorly_pay`): No se muestran los botones de pago en línea ni de enlace. Registre efectivo, tarjeta o transferencia con la guía de cobro.
- **Pagos parciales** (`flag:dental.kiorly_pay`): Cada pago parcial tiene su propio enlace. Cree otro para el siguiente cuando la factura muestre el primero.

## 6. Qué debe ver si salió bien

El cuadro muestra el enlace con importe y estado. El pagado de la factura cambia solo cuando el servicio confirma; nunca lo marque como pagado usted.

## 7. Corregir, cancelar o revertir

- Si el estado no está claro, no cree un segundo enlace por el mismo importe. Recargue la factura y revise sus recibos; solo si no aparece pago y el paciente no pagó, cree otro enlace.
- Para devolver un pago hecho en línea use **Refund** en la factura.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| Faltan los botones de pago | Kiorly Pay está desactivado en su clínica o su rol no gestiona facturación. | Pida al administrador de la clínica que revise sus accesos. |
| **No tiene permiso para esto.** | Su rol no incluye esta acción. | Pida al administrador de la clínica que revise sus accesos. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-billing-balance`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> Estas etiquetas se muestran en inglés en pantalla (texto pendiente de revisión nativa): "Billing", "Pay online"

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
