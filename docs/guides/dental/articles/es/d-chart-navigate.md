---
guideId: d-chart-navigate
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_READ
personas: [dentist, hygienist, assistant]
lastVerified: origin/main@7221308
---

# Leer el odontograma de un paciente y cambiar la numeración dental

## 1. Objetivo

- Quién: Odontólogo, higienista o asistente dental con acceso a los expedientes.
- Resultado: Ve cada hallazgo registrado por diente y superficie, en el sistema de numeración de su equipo.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Odontograma
- Acceso directo: `#/patients/<patient ref>/chart`
- En teléfono o tableta: El odontograma funciona en teléfono y tableta: toque un diente y luego una superficie. La tabla de hallazgos bajo el gráfico es lo más cómodo en pantallas pequeñas.

## 3. Antes de empezar

- Ha iniciado sesión y la clínica está activa (sin aviso de revisión clínica de seguridad pendiente).
- El paciente ya está registrado. El registro es tarea de recepción.

## 4. Pasos

1. Seleccione **Pacientes**.
2. Complete **Buscar**. Escriba un nombre, teléfono o número y seleccione el nombre del paciente en la lista.
3. Seleccione **Odontograma**.
4. Elija **Numeración dental**. Elija **FDI**, **Universal** o **Palmer**. Solo cambia cómo se muestran los números en su pantalla.
5. Seleccione un diente en el gráfico. Sus hallazgos registrados aparecen en el panel lateral.
6. Revise **Caras**. Las superficies se indican con letras (M, D, B, L, P, O, I). Seleccione una superficie en el gráfico para resaltarla.
7. Revise **Leyenda**. La leyenda explica los colores y símbolos.
8. Revise **Hallazgos en forma de tabla**. Use la tabla para ver todos los hallazgos en texto.

## 5. Qué puede variar en su caso

- **Solo lectura** (`!perm:dental.chart`): Puede consultar pero no modificar. No se muestran los controles para añadir hallazgos.
- **Examen firmado** (`state:exam=SIGNED`): Un examen firmado queda sellado: **Este examen está firmado y no se puede cambiar. Inicie un examen nuevo o enmiéndelo con un motivo.**
- **Sin examen aún** (`state:exam=NONE`): El gráfico muestra **Aún no hay examen**. Un clínico inicia el primero (vea la guía de registro).

## 6. Qué debe ver si salió bien

El gráfico se abre con el número de versión y el estado (borrador o firmado) del último examen; la numeración elegida se aplica a cada diente.

## 7. Corregir, cancelar o revertir

- Leer no modifica nada. Para volver a su numeración habitual, elíjala de nuevo en el mismo control.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **No tiene permiso para esto.** | Su rol no incluye esta acción. | Pida al administrador de la clínica que revise sus accesos. |
| Falta la vista 3D | El detalle 3D es opcional y puede no estar disponible en este dispositivo. | Use el gráfico y la tabla: son el registro. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-chart-record`, `d-plan-build`
- **¿Cómo se leen los números FDI?** Dos dígitos: el primero es el cuadrante (1 superior derecho, 2 superior izquierdo, 3 inferior izquierdo, 4 inferior derecho del paciente), el segundo cuenta desde la línea media.
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
