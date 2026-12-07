# Vacaciones 2027

App web para cargar vacaciones desde el 07/12/2026 hasta el 31/12/2027.
La página vive en **GitHub Pages** y los datos en una **planilla de Google Sheets**, que se puede abrir o descargar como Excel cuando quieras.

## Reglas

- Cada solicitud dura como máximo 3 semanas (21 días corridos).
- Dos personas pueden coincidir de vacaciones, pero solo en hasta el **30% de los días de cada solicitud**. La regla vale para las dos solicitudes. Por ejemplo, unas vacaciones de 10 días pueden compartir como máximo 3 días con otra persona, y unas de 3 días no pueden compartir ninguno.
- Nunca puede haber 3 personas de vacaciones el mismo día.
- En el calendario, los días compartidos se ven con los colores de las dos personas.
- Nadie puede usar más días de los que tiene.
- Se descuentan días hábiles (lunes a viernes). El administrador puede cambiarlo a días corridos.

El script de la planilla revisa estas reglas, así que nadie puede saltárselas desde el navegador.

## Roles

| | Administrador | Trabajador |
|---|---|---|
| Cómo entra | Contraseña | Su nombre y un PIN de 4 dígitos |
| Trabajadores, días y PIN | Crea, edita y quita | No puede cambiarlos |
| Vacaciones | Carga, edita y quita las de cualquiera | Carga, edita y quita solo las suyas |
| Excel | Botón **Descargar Excel** | No |

Sin entrar, cualquiera ve el calendario y el listado, pero no puede cambiar nada.
Si alguien falla el PIN 5 veces, su cuenta se bloquea 15 minutos. Si el administrador le asigna un PIN nuevo, se desbloquea al tiro.

## Archivos

- `index.html`: la app.
- `config.js`: la dirección del script de Google.
- `google-apps-script.js`: el código que se pega en la planilla. Es el "servidor" de la app.

## Instalación (una vez, unos 15 minutos)

### 1. Crear la planilla y el script

1. En https://sheets.google.com crea una planilla en blanco, por ejemplo con el nombre "Vacaciones 2027".
2. Ve a **Extensiones > Apps Script**.
3. Borra todo lo que aparece en `Código.gs`, pega el contenido completo de `google-apps-script.js` y guarda con el ícono del disquete.

### 2. Poner la contraseña de administrador

1. En Apps Script, abre **Configuración del proyecto** (el engranaje a la izquierda).
2. Baja a **Propiedades del script**, presiona **Agregar propiedad del script** y escribe:
   - Propiedad: `ADMIN_PASSWORD`
   - Valor: tu contraseña, de 8 caracteres o más.
3. Guarda.

La contraseña queda guardada en el script, no en la planilla ni en GitHub.

### 3. Crear las hojas

1. Vuelve al editor (el ícono `< >`), elige la función **instalar** en el menú de arriba y presiona **Ejecutar**.
2. Google te pedirá permisos: **Revisar permisos**, elige tu cuenta y luego **Configuración avanzada > Ir a (proyecto)** y **Permitir**. El aviso aparece porque el script es tuyo y Google no lo ha revisado.
3. En la planilla aparecen las hojas **Trabajadores** y **Vacaciones**.

### 4. Publicar el script

1. Presiona **Implementar > Nueva implementación**.
2. En el engranaje de "Seleccionar tipo", elige **Aplicación web**.
3. En **Ejecutar como** elige **Yo**, y en **Quién tiene acceso** elige **Cualquier usuario**.
4. Presiona **Implementar** y copia la **URL de la aplicación web**. Termina en `/exec`.
5. Pégala en `config.js`:
   ```js
   window.VAC_CONFIG = {
     appsScriptUrl: 'https://script.google.com/macros/s/XXXXXXXX/exec'
   };
   ```

"Cualquier usuario" significa que la página puede hablar con el script sin que cada trabajador tenga una cuenta de Google. Los cambios igual exigen el PIN o la contraseña.

### 5. Publicar la página en GitHub Pages

1. Sube `index.html`, `config.js` y los demás archivos a un repositorio de GitHub.
2. En el repositorio, ve a **Settings > Pages**, elige **Deploy from a branch**, la rama `main` y la carpeta `/ (root)`, y guarda.
3. En un par de minutos la app queda en `https://TU-USUARIO.github.io/NOMBRE-REPO/`.

### 6. Empezar a usarla

1. Entra como administrador y agrega a cada trabajador con su nombre, sus días y su PIN.
2. Entrega a cada trabajador su PIN en persona.
3. Cada trabajador entra con su nombre y su PIN, y carga sus fechas.

## La planilla

- **Trabajadores**: nombre, días que tiene, días usados y días que le quedan. Las columnas de ID, PIN cifrado e intentos están ocultas.
- **Vacaciones**: trabajador, desde, hasta, días descontados, cuándo se cargó y quién la cargó.
- Para tener un Excel, usa **Archivo > Descargar > Microsoft Excel (.xlsx)** en la planilla, o el botón **Descargar Excel** de la app.

**Importante:** carga y cambia los datos desde la app, no escribiendo directo en la planilla. Si escribes a mano, las reglas no se revisan y puedes romper los ID. No ordenes las hojas ni borres las columnas ocultas.

## Si cambias el script

Después de pegar una versión nueva de `google-apps-script.js`, ve a **Implementar > Administrar implementaciones**, edita la implementación (el lápiz), elige **Versión: Nueva versión** e **Implementar**. Así la URL no cambia y no tienes que tocar `config.js`.

## Modo demostración

Mientras `config.js` no tenga la URL, la app funciona sola y guarda los datos solo en ese navegador. Sirve para probarla:

- Contraseña de administrador: `demo`
- PIN de los trabajadores de ejemplo: Ana `1111`, Carlos `2222`, Daniela `3333`

## Bueno saber

- **Todos ven el calendario.** Quien tenga el enlace ve los nombres y las fechas de vacaciones, pero no los PIN.
- **Cada acción tarda uno o dos segundos.** Es lo normal de un script de Google. La app se actualiza sola cada minuto.
- **El período y el tope están fijos en el código.** Para cambiarlos, edita `START`, `END`, `MAXCAL` y `MAX_SHARE` (el 30%) en `index.html`, y `PERIODO_INICIO`, `PERIODO_FIN`, `MAX_CORRIDOS` y `MAX_CRUCE` en `google-apps-script.js`.
