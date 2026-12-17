---
guideId: d-files
product: dental
locale: es
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist, assistant, coordinator]
lastVerified: origin/main@7221308
---

# Adjuntar fotos, radiografías y documentos a un paciente

## 1. Objetivo

- Quién: Clínicos y asistentes con permiso de registro; recepción también puede subir.
- Resultado: El archivo queda en el expediente con su tipo, dientes y una huella de verificación.

## 2. Dónde empezar

- Ruta: Pacientes › <patient> › Imágenes y archivos
- Acceso directo: `#/patients/<patient ref>/files`
- En teléfono o tableta: Funciona en el teléfono: el selector puede tomar una foto o elegir de la galería.

## 3. Antes de empezar

- Formatos JPEG, PNG, WebP, PDF, DICOM o STL, máximo 6 MB.
- Suba los archivos del paciente solo en la cuenta de la clínica donde está registrado.

## 4. Pasos

1. Seleccione **Imágenes y archivos**.
2. Seleccione **Subir**. _(se aplica si: `perm:dental.chart`)_
3. Elija **Archivo**. _(se aplica si: `perm:dental.chart`)_
4. Elija **Clase**. _(se aplica si: `perm:dental.chart`)_
5. Complete **Dientes**. Opcional: números FDI separados por comas, por ejemplo 16, 17. _(se aplica si: `perm:dental.chart`)_
6. Complete **Nota**. _(se aplica si: `perm:dental.chart`)_
7. Seleccione **Subir**. Use el botón dentro del cuadro de diálogo. _(se aplica si: `perm:dental.chart`)_
8. Seleccione **Solicitar imagen**. Opcional, solo si las solicitudes de imagen están activadas en su clínica. Indique un motivo; cada imagen lo necesita. _(se aplica si: `perm:dental.imaging.request AND flag:dental.imaging`)_

## 5. Qué puede variar en su caso

- **Imagen desactivada** (`!flag:dental.imaging`): El botón **Solicitar imagen** está desactivado y un aviso lo explica. Subir archivos sigue funcionando.
- **Solo lectura** (`!perm:dental.chart`): Puede abrir y ver los archivos, pero el botón de subida está oculto.

## 6. Qué debe ver si salió bien

El archivo aparece en la tabla con su tipo, dientes y fecha. Seleccione su nombre para verlo con huella y tamaño.

## 7. Corregir, cancelar o revertir

- Esta pantalla no tiene control para eliminar archivos. Si se subió uno equivocado, suba el correcto con una nota clara e informe al administrador.

## 8. Problemas frecuentes

| Qué ve | Causa probable | Siguiente paso seguro |
|---|---|---|
| **El archivo supera los 6 MB.** | El archivo supera el tamaño máximo. | Exporte una copia más pequeña (por ejemplo, imagen reducida) y suba de nuevo. |
| **Este tipo de archivo no se acepta.** | El contenido no es de un tipo aceptado, sea cual sea su nombre. | Guárdelo como JPEG, PNG, WebP o PDF e inténtelo de nuevo. |

## 9. Relacionado, preguntas, versión

- Guías relacionadas: `d-notes`, `d-chart-record`
- Última verificación sobre: origin/main@7221308 (verificado con el código y los recursos de idioma entregados; captura local sintética solo donde se indica una captura)
- Comentarios: Use el enlace de comentarios del panel de la guía para indicar cualquier diferencia con la pantalla.

> NEEDS_NATIVE_REVIEW: pasos clínicos, financieros o de consentimiento; traducción automática, debe revisarla un hablante nativo antes de publicarse.
