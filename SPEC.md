# Chato City — especificación de módulos

Juego web 3D de mundo abierto estilo GTA (sin misiones ni historia), Three.js por CDN
(importmap: `three` -> https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js).
Sin assets externos: todo procedural con geometrías, materiales y texturas canvas.
Debe rendir en un teléfono Android: comparte materiales/geometrías, limita meshes,
sin sombras por objeto salvo castShadow selectivo (castShadow=true en piezas grandes,
receiveShadow en suelos/piezas grandes). Nada de `Math.random` sin semilla para
elementos estructurales si puede evitarse; usa un RNG con semilla propio.

Convenciones globales:
- Unidades = metros. Eje Y arriba. Suelo en y=0.
- Vehículos y personas miran hacia **+Z** (frente en +Z). heading = atan2(dx, dz),
  group.rotation.y = heading.
- Colisionadores AABB locales: `{minX, maxX, minZ, maxZ, height}` en coordenadas
  locales del grupo (antes de rotar/trasladar). Los edificios solo se rotan en
  múltiplos de 90°.
- Todos los módulos importan `* as THREE from 'three'`.
- Cada archivo debe pasar `node --check` (es módulo ES; usa `node --input-type=module --check < archivo` o copia temporal .mjs).

## js/models/vehicles.js
Exporta `VEHICLE_TYPES` (array de strings) y `createVehicle(type, colorHex)`.
Tipos: sedan, sports, suv, pickup, taxi, police, van, bus, motorcycle.
Devuelve:
```js
{
  group,            // THREE.Group, origen en el suelo, centro del vehículo
  type,
  dimensions: {length, width, height},
  wheels: {fl, fr, rl, rr},   // Groups cuyo eje de giro es X local; rotar .rotation.x = spin
                              // las delanteras además van dentro de un pivote de dirección:
  steerPivots: {fl, fr},      // rotar .rotation.y = ángulo de dirección
  setBrakeLights(on), setHeadlights(on), setReverseLights(on),
  topSpeed,         // m/s aprox según tipo (bus lento, sports rápido)
  acceleration,     // m/s^2 aprox
}
```
Detalle exigido (nada de "cajitas"): carrocería con perfil extruido con bevel o
varias piezas redondeadas (capó, cabina, maletero diferenciados), cristales
semitransparentes con interior visible (asientos, volante, salpicadero),
neumáticos con llantas y radios, faros delanteros/traseros con material emisivo
conmutable, parrilla, espejos, manijas, matrícula con textura canvas, escape,
limpiaparabrisas, alerón en sports, caja abierta con bordes en pickup, letrero
de taxi, barra de luces policial (rojo/azul, parpadeo opcional vía
`group.userData.update(t)` si existe), ventanas en fila y puerta en bus,
motor/ruedas/carénado/manillar en motorcycle (wheels fl/fr = rueda delantera,
rl/rr = trasera; steerPivots ambos a la delantera).
Comparte materiales entre instancias salvo el color de carrocería.

## js/models/buildings.js
Exporta `createTower(opts)`, `createHouse(opts)`, `createShop(opts)`.
opts: `{seed, width, depth, height, color, floors, enterable, signText}` (todos opcionales con defaults sensatos).
Devuelve `{group, colliders, width, depth, height, doorPosition}` donde
doorPosition es `{x, z}` local de la puerta principal (frente = +Z local).
- Tower: fachada detallada (ventanas en rejilla con variación encendida/apagada
  usando InstancedMesh o textura canvas de fachada de alta calidad + marcos),
  cornisa, azotea con AC/antenas/depósitos, planta baja con lobby acristalado,
  toldo de entrada, letrero. No entrable: un solo colisionador macizo.
- House (entrable si enterable): tejado a dos aguas con tejas (textura canvas),
  porche, puerta con hueco real en el muro frontal (colisionadores segmentados
  que dejan paso), ventanas con marcos y cortinas, interior completo: suelo de
  madera, paredes pintadas, sofá, mesa, TV, cocina con encimera/nevera/fogones,
  cama, armario, baño (inodoro, lavabo, ducha), lámparas, alfombras, cuadros.
  Colisionadores para muros y muebles grandes. Techo que no bloquee la vista
  interior desde arriba si la cámara entra: techo visible solo desde fuera
  (material side=FrontSide orientado hacia fuera) o techo a altura suficiente.
- Shop (entrable): escaparate grande acristalado, letrero con texto (canvas),
  toldo, interior según signText (tienda/café/gimnasio genérico): estanterías
  con productos de colores, mostrador, mesas/sillas o máquinas, caja
  registradora, lámparas colgantes. Puerta con hueco y colisionadores segmentados.
Usa texturas canvas para fachadas/letreros/tejados/suelos cuando ahorre meshes.

## js/models/props.js
Exporta:
- `createPerson(opts)` opts `{seed, shirt, pants, skin, hair, hairStyle}` ->
  `{group, animate(t, speed), height}`. Humanoide detallado (no palitos):
  cabeza con pelo, cara simple (ojos), torso con camisa, brazos con manos,
  piernas con zapatos; animate balancea brazos/piernas según velocidad, respira
  en reposo. Origen en los pies, mira a +Z, altura ~1.75.
- `createTree(seed)` -> `{group, radius}` tronco con ramas y copa de varias
  esferas achatadas con variación de verde (o conífera según semilla).
- `createLamp()` -> `{group, setOn(on)}` poste curvo, cabezal emisivo conmutable.
- `createTrafficLight()` -> `{group, setState(state)}` state: 'green'|'yellow'|'red'|'off';
  poste, caja con 3 luces emisivas según estado.
- `createBench()`, `createHydrant()`, `createSign(text, color)` -> `{group}`.
- `createMountain(seed, radius, height)` -> `{group}` cono irregular con nieve.
- `createCloud(seed)` -> `{group}` esferas blancas achatadas, material transparente suave.

## js/physics.js
Exporta:
- `class VehiclePhysics`:
  constructor `{topSpeed, acceleration, grip}` (opcionales).
  Estado público: `position {x,z}`, `heading`, `speed` (m/s, con signo),
  `steeringAngle`, `wheelSpin` (rad acumulados), `bodyRoll`, `bodyPitch`,
  `rpm` (0..1), `gear` (entero, -1 reversa), `drifting` (bool).
  `update(dt, input)` input `{throttle 0..1, brake 0..1, steer -1..1 (izq=-1, der=1), handbrake bool}`.
  Física arcade-realista: curva de aceleración por marchas, freno y reversa
  (freno con velocidad >0.5 frena; parado o lento, acelera en reversa hasta
  -12 m/s), resistencia aerodinámica y rodadura, dirección sensible a velocidad
  (menos ángulo a alta velocidad), derrape con freno de mano (menos agarre,
  más giro, bodyRoll), transferencia de peso (bodyPitch al acelerar/frenar,
  bodyRoll al girar), wheelSpin según velocidad y radio de rueda 0.35.
  heading: girar a la derecha (steer>0) debe llevar el frente de +Z hacia -X,
  es decir heading disminuye al girar a la derecha avanzando.
  Integración: position.x += sin(heading)*speed*dt; position.z += cos(heading)*speed*dt.
  `applyImpact(normal, severity)` reduce velocidad según impacto.
- `resolveCircleCollisions(position, radius, colliders)` muta position {x,z}
  empujando fuera de cada AABB `{minX,maxX,minZ,maxZ}` (ignora height),
  devuelve `{hit, normal:{x,z}, depth}` del impacto más profundo. Robusto si el
  centro está dentro de la caja (empuja por el eje de menor penetración).
- `clampToBounds(position, bound)` limita a [-bound, bound] en x/z, devuelve hit bool.

## js/bots.js
Exporta `class TrafficController` y `class PedestrianController`.
Red vial: calles rectas en coordenadas `roadCoords` (mismo array para X y Z),
ancho de calle 18, carriles a ±4.5 del centro, circulación por la derecha:
- Sentido +Z: carril x = roadX - 4.5. Sentido -Z: x = roadX + 4.5.
- Sentido +X: carril z = roadZ + 4.5. Sentido -X: z = roadZ - 4.5.
- `new TrafficController(vehicles, roadCoords, opts)` vehicles: objetos de
  createVehicle ya añadidos a la escena. Les asigna carril y posición inicial
  repartida sin solaparse. `update(dt, context)` context:
  `{player:{x,z,speed}, obstacles:[{x,z,radius}], lightForAxis(axis)->'green'|'yellow'|'red'}`
  axis 'ns' para calles verticales (movimiento en Z), 'ew' horizontal (en X).
  Comportamiento: acelera suave hasta su velocidad objetivo (8-14 m/s según
  vehículo), frena si hay obstáculo/vehículo/jugador delante en su carril,
  se detiene ante semáforo en rojo antes del cruce, al llegar a un cruce elige
  seguir o girar (con giro suave interpolando heading y posición al nuevo
  carril), enciende luces de freno al frenar, gira ruedas delanteras y hace
  spin según velocidad, respeta límites del mapa dando la vuelta en el borde.
  Cada vehículo expone en `vehicle.userData.traffic = {speed, heading}`.
  Si `vehicle.group.userData.disabled === true`, el controlador lo ignora por
  completo (el jugador se lo robó). Método `remove(vehicle)` opcional.
- `new PedestrianController(peds, roadCoords, opts)` peds: objetos de
  createPerson. Caminan por aceras (borde de manzana, a 11 m del centro de la
  calle), dan la vuelta a manzanas, a veces cruzan por el paso de cebra,
  huyen corriendo si un coche rápido se acerca, se apartan del jugador.
  `update(dt, context)` context `{player:{x,z,speed}, time}`; llama a
  person.animate(time, velocidadActual). Expone `ped.userData.speed`.
Sin dependencias circulares: bots.js solo importa three.
