# 🌆 Chato City — Mundo Abierto

Un juego 3D de mundo abierto estilo GTA que corre directo en el navegador.
**Sin misiones ni historia: pura libertad.** Explora la ciudad, entra a casas
y tiendas con interiores detallados, maneja lo que encuentres, y si armas
desorden… prepárate para la policía.

## ▶️ Jugar

**https://karmaoriginal.github.io/chato-city/**

Funciona en computadora y en teléfono. En celular toca **JUGAR** y entra en
pantalla completa horizontal automáticamente.

## 🎮 Controles

| Tecla | Acción |
|---|---|
| `W A S D` | Moverte / manejar |
| `Shift` | Correr |
| `Espacio` | Saltar / freno de mano (derrape) |
| `F` | Subir / bajar del carro |
| `E` | Abrir / cerrar puerta |
| Clic | Golpear / disparar |
| `1`–`5` o `Q` | Cambiar de arma |
| Mouse | Arrastrar para mirar, rueda para zoom |
| `C` | Cámara: normal / cercana / lejana |
| `L` | Luces del carro |
| `P` / `Esc` | Pausa (calidad gráfica y hora del día) |

En táctil: joystick izquierdo para moverte/manejar, arrastra para mirar, y
botones contextuales: 🚗 solo aparece junto a un carro, 🚪 junto a una
puerta, y botones de ataque, salto, correr, arma y pedales.

## 🏙️ La ciudad (V2)

- **Mapa de ~1,3 km**: centro con torres, zona comercial, barrios
  residenciales, suburbios con campos y vallas, playa con océano y
  montañas alrededor.
- **Casas y tiendas entrables** con interiores completos y **puertas que se
  abren**: salón con TV, cocina, dormitorio, baño, cafés, gimnasio,
  librería, farmacia y más.
- **9 tipos de vehículo** con ruedas que giran de verdad, suspensión,
  volante móvil y puerta del conductor: deportivo, sedán, SUV, pickup,
  taxi, patrulla, van, autobús y moto.
- **Armas**: puños, bate, pistola, escopeta y rifle, con auto-apuntado en
  celular, fogonazos y trazadoras.
- **Ragdoll**: atropella o golpea peatones y salen volando con física de
  extremidades; si sobreviven, se levantan.
- **Policía y estrellas**: de 1 a 5 niveles de búsqueda. Las patrullas
  persiguen, embisten, bloquean, te arrestan si te rodean a pie y disparan
  a niveles altos. Si pierdes su rastro, las estrellas bajan.
- **Destrucción**: carros que se abollan, humean, arden y explotan en
  cadena; farolas que caen, hidrantes con chorro de agua, bancos, árboles,
  cajas, vallas y barriles explosivos.
- **Bots con cerebro**: el tráfico respeta carriles y semáforos, toca el
  claxon y entra en pánico con disparos; los peatones cruzan por la cebra,
  huyen de carros y balazos, y levantan las manos si les apuntas.
- **Físicas de manejo**: marchas, derrape lateral real, suspensión con
  rebote, transferencia de peso y choques con daño.
- Ciclo día/noche, minimapa con policía en vivo, salud, dinero,
  velocímetro y sonido sintetizado (motor, sirenas, disparos, explosiones).
- Calidad gráfica adaptativa para que corra bien en teléfonos modestos.

## 🛠️ Tecnología

- [Three.js](https://threejs.org/) (incluido en `lib/`, licencia MIT).
- Todo el arte es **procedural**: modelos, texturas, letreros y matrículas
  se generan por código. Sin assets externos.
- JavaScript vanilla con módulos ES. Sin paso de compilación.

### Cómo se construyó

Este juego lo construyó **Chato** (agente de IA de Karma) coordinando un
equipo de subagentes: vehículos, edificios e interiores, personas y props,
físicas, bots/policía y armas. La especificación está en
[`SPEC.md`](SPEC.md) y [`SPEC_V2.md`](SPEC_V2.md).

## 💻 Correr localmente

```bash
python3 -m http.server 8000
# abre http://localhost:8000
```

## 📄 Licencia

Código del juego: MIT. Three.js: MIT, © Three.js Authors.
Proyecto de fans sin afiliación con Rockstar Games ni GTA.
