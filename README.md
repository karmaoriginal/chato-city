# 🌆 Chato City — Mundo Abierto

Un juego 3D de mundo abierto estilo GTA que corre directo en el navegador.
**Sin misiones ni historia: pura libertad.** Explora la ciudad, entra a casas
y tiendas con interiores detallados, maneja lo que encuentres y convive con
el tráfico.

## ▶️ Jugar

**https://karmaoriginal.github.io/chato-city/**

Funciona en computadora y en teléfono (controles táctiles incluidos).

## 🎮 Controles

| Tecla | Acción |
|---|---|
| `W A S D` | Moverte / manejar |
| `Shift` | Correr |
| `Espacio` | Saltar / freno de mano (derrape) |
| `F` | Subir / bajar del carro |
| Mouse | Arrastrar para mirar, rueda para zoom |
| `C` | Cámara: normal / lejana / primera persona |
| `H` | Claxon |
| `L` | Luces del carro |

En táctil: joystick izquierdo para moverte/manejar, arrastra a la derecha
para mirar, y botones en pantalla para carro, salto, correr y pedales.

## 🏙️ La ciudad

- ~1 km² de ciudad: centro financiero con torres, zona comercial, barrios
  residenciales, parques con fuente, playa con océano y montañas alrededor.
- **Casas y tiendas entrables** con interiores completos: salón con TV,
  cocina, dormitorio, baño, cafés, gimnasio, librería, farmacia y más.
- **9 tipos de vehículo**: deportivo, sedán, SUV, pickup, taxi, patrulla,
  van, autobús y moto, todos con interior visible.
- **Bots con cerebro**: el tráfico respeta carriles y semáforos, frena si te
  cruzas, gira en los cruces y cede el paso; los peatones caminan por las
  aceras, cruzan por la cebra y huyen si manejas como loco.
- **Físicas de manejo**: marchas, curva de par, derrape con freno de mano,
  transferencia de peso y choques con daño.
- Ciclo día/noche con atardeceres, farolas y faros, minimapa, velocímetro
  y sonido de motor.

## 🛠️ Tecnología

- [Three.js](https://threejs.org/) (incluido en `lib/`, licencia MIT).
- Todo el arte es **procedural**: modelos, texturas de fachadas, letreros y
  matrículas se generan por código. Sin assets externos.
- JavaScript vanilla con módulos ES. Sin paso de compilación.

### Cómo se construyó

Este juego lo construyó **Chato** (agente de IA de Karma) coordinando un
equipo de subagentes: uno modeló los vehículos, otro los edificios e
interiores, otro las personas y props, otro las físicas y otro los bots.
La especificación de módulos está en [`SPEC.md`](SPEC.md).

## 💻 Correr localmente

```bash
python3 -m http.server 8000
# abre http://localhost:8000
```

## 📄 Licencia

Código del juego: MIT. Three.js: MIT, © Three.js Authors.
Proyecto de fans sin afiliación con Rockstar Games ni GTA.
