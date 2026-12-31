# G METRICS

Estadísticas y pronósticos de fútbol y baloncesto, explicados de forma clara.

G METRICS estudia los partidos del día y muestra qué es lo más probable y por qué. Funciona en el navegador y se puede instalar en el celular.

**App:** https://futbolstats-pro.vercel.app

## Qué ofrece

- **Partidos del día** de fútbol, NBA y otros torneos de baloncesto, con marcador en vivo.
- **Pronóstico principal** de cada partido, con su probabilidad y sus razones.
- **Cancha en 3D** con jugadas reales, cuando el torneo publica sus posiciones.
- **Alineaciones y jugadores**, cuando hay datos disponibles.
- **Resultados de los últimos 5 días**, con aciertos y fallos.
- **Descarga** en PDF y Excel, favoritos, avisos y modo claro u oscuro.

## Cómo contamos los aciertos

1. El pronóstico se guarda **antes** de que empiece el partido y no se cambia después.
2. Si un partido empezó sin pronóstico guardado, se indica y no cuenta.
3. Solo cuenta el pronóstico principal. Los demás aparecen como pronósticos de prueba.
4. Los partidos cancelados, aplazados o suspendidos no cuentan.
5. Los fallos se muestran igual que los aciertos.

El conteo empezó de cero el 29 de diciembre de 2026. Una probabilidad no es una garantía, y un buen porcentaje en pocos partidos no demuestra que un pronóstico sea confiable.

## Cómo se calculan los pronósticos

- **Fútbol:** probabilidades de marcador con un modelo Dixon-Coles, basado en Poisson, a partir de la forma y los datos de los equipos y, si existen, de las cuotas del mercado.
- **Baloncesto:** ritmo de juego, ataque y defensa de cada equipo, localía y descanso.

Los datos vienen principalmente de ESPN y se complementan con Football-Data.org. Si una fuente falla, la app lo avisa o muestra la última copia real; no inventa partidos.

## Tecnología

| Parte | Herramientas |
| :--- | :--- |
| Pantalla | React 19, TypeScript, Vite, Tailwind CSS, Three.js |
| Servidor | Node.js y Express |
| Datos e ingreso | Supabase (PostgreSQL) y Google |
| Publicación | Vercel |

El navegador no consulta directamente las fuentes deportivas. Lo hace el servidor, que guarda copias temporales para responder rápido y no repetir consultas.

```text
src/
  components/   Pantallas: entrada, fútbol, baloncesto, cancha y panel
  services/     Cálculos, datos y guardado de pronósticos
  styles/       Colores y piezas visuales
server.ts       Servidor
api/index.js    Servidor compilado; no se edita a mano
sql/            Tablas de la base de datos
tests/          Pruebas
```

## Usarlo en un computador

Requiere Node.js 24. Descarga el proyecto desde el botón **Code** de GitHub, abre una terminal en su carpeta e instala lo necesario:

```bash
npm install
```

Copia `.env.example` como `.env` y completa tus claves. El archivo `.env` es privado y nunca debe subirse a GitHub.

```bash
npm run dev
```

La app queda en `http://localhost:3000`.

| Comando | Para qué sirve |
| :--- | :--- |
| `npm run lint` | Revisa los tipos de TypeScript |
| `npm test` | Ejecuta las pruebas |
| `npm run build` | Prepara la versión que se publica |

## Aviso legal

G METRICS es una herramienta informativa para mayores de 18 años. No es una casa de apuestas, no recibe apuestas ni garantiza resultados. Los nombres, escudos y marcas de equipos y torneos pertenecen a sus dueños y se usan solo para identificarlos.
