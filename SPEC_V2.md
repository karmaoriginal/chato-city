# Chato City V2 — correcciones pedidas por Karma tras jugar la V1

Problemas reportados: ruedas rígidas, hitboxes de casas mal, puertas que no se
pueden abrir, botón de carro visible sin carro cerca, interfaz mala para
celular, sin fullscreen, gráficos y optimización malos, sin armas ni golpes,
ragdoll al atropellar desconocido, IA de NPC/policía sin verificar, sin
destrucción de coches ni entorno, mapa más grande, animaciones malas.

Reglas: mantener compatibilidad con SPEC.md salvo lo que aquí se amplía.
Sin assets externos. Rendimiento Android prioritario. Cada módulo pasa
`node --check` como .mjs y su trabajador lo prueba con harness/mock o Node.

## vehicles.js
- Ruedas VISIBLES girando: radios/spokes asimétricos + marca de color en la
  llanta; nada de tapa simétrica que parezca rígida. Dirección delantera clara.
- Nuevo `vehicle.updateVisual(dt, state)` state {speed, steerAngle, wheelSpin,
  bodyRoll, bodyPitch, suspension} aplica spin, dirección, balanceo y rebote
  de suspensión (carrocería se mueve, ruedas quedan en el suelo).
- Nuevo `vehicle.setDamage(level)` 0..1: abolladuras (escala/desplaza piezas
  del frente/laterales), cristal roto (opacidad/color), humo a partir de 0.55
  y fuego a partir de 0.85 con sprites/partículas propias actualizadas en
  updateVisual o group.userData.update(t). `vehicle.setDestroyed()` ennegrece,
  abre puertas y deja de humear tras unos segundos.
- Nuevo `vehicle.setDriverDoor(t)` 0 cerrado..1 abierto, hoja con pivote real.
- Volante gira con steerAngle. Luces delanteras con cono de luz falso
  (transparente) al encender, sin SpotLight por carro.

## buildings.js
- AUDITORÍA DE HITBOXES: colisionadores ajustados a muros y muebles grandes
  solamente; nada de cajas invisibles en porche/escalones/plantas/buzón.
  Barandillas con hueco alineado a la puerta. El jugador (radio 0.45) debe
  poder entrar por la puerta, recorrer todas las estancias y salir, en TODAS
  las casas y tiendas entrables. Verificar con BFS de navegabilidad desde la
  calle hasta cada estancia, como en V1 pero con radio 0.45 y puerta cerrada
  abierta por el jugador.
- PUERTAS INTERACTIVAS: devuelve `doors: [{pivot, position:{x,z} local,
  width, isOpen, setOpen(t)}]` con la hoja en un pivote real NO fusionado ni
  instanciado; setOpen(0..1) anima el ángulo. Puerta principal cerrada al
  inicio en entrables. El hueco del colisionador de muro queda libre; main.js
  pone el bloqueador cuando está cerrada.
- Todas las casas y tiendas deben ser entrables si main pasa enterable:true;
  si enterable:false, puerta cerrada y aspecto de cerrado (sin interior
  visible engañoso). Main decidirá hacerlas todas entrables.
- Ventanas del frente rompibles: `breakWindowAt(localPos)` opcional si es
  viable sin romper el batch; si no, documentar.

## props.js (personas y props)
- Animación mucho mejor: caminar/correr con balanceo de cadera y hombros,
  flexión de rodilla/codo, inclinación al correr, brazos en sprint, reposo
  con respiración y mirada. `animate(t, speed, pose)` pose opcional
  {punch:0..1, aim:bool, hurt:0..1, carry:bool}.
- RAGDOLL: `person.startRagdoll(velocity {x,y,z}, spin)`,
  `person.updateRagdoll(dt)` con gravedad, rebote en suelo y fricción,
  extremidades articuladas cayendo de forma creíble (verlet simple o
  rotaciones con resortes), `person.ragdollActive`, `person.resetPose()`
  para levantarse/respawn. Debe funcionar atropellado por carro y por golpe.
- `person.setWeapon(groupOrNull)` sujeta el arma en la mano derecha con pose
  de apuntado cuando pose.aim.
- Props destruibles: createLamp/createBench/createHydrant/createTree devuelven
  además `breakApart(impulse)` que tumba/rompe el prop (cae rotando, piezas
  separadas) y `broken` bool; hidrante roto suelta chorro de agua (partículas
  o cono transparente animado en userData.update).
- Nuevos: `createCrate()`, `createBarrel(explosive)`, `createFence(length)`
  con breakApart, para destrucción del entorno.

## physics.js
- VehiclePhysics: velocidad lateral y derrape real (el carro se desliza de
  lado con freno de mano), suspensión: `suspension` rebote al chocar/aterrizar
  y en baches según velocidad, `lateralSpeed`, impacto con rebote y pérdida
  de velocidad según ángulo. Mantener marchas/rpm/topSpeed de V1.
- resolveCircleCollisions respeta `collider.disabled === true` (para puertas
  abiertas y props rotos) y sigue robusto en esquinas.
- Exporta `class RagdollBody` (puntos verlet con constraints simples) si
  props.js lo quiere usar; si props hace el suyo, al menos utilidades de
  impulso. No romper tests de V1: 0-100, topSpeed, reversa -12, signos de giro.

## bots.js
- Peatones más listos: huyen de disparos y de carros rápidos, se apartan,
  miran antes de cruzar, algunos se quedan mirando el móvil, corredores,
  reaccionan si les apuntas (manos arriba o huida), no atraviesan edificios.
  Contexto ampliado: {player:{x,z,speed,aiming}, threat:{x,z,until} | null,
  time}. Ignora peatones con userData.dead o ragdollActive.
- Tráfico: frena y toca claxon (callback context.onHonk(vehicle)) si el
  jugador se cruza, huye/acelera si hay disparos cerca, no choca con props
  rotos ni carros destruidos (obstacles ya los trae main), respeta semáforos.
- NUEVO `class PoliceController`: constructor(vehicles, roadCoords, opts);
  update(dt, context {player:{x,z,speed,inCar}, wanted, obstacles,
  onRam(strength), onBust(progress)}) persigue al jugador fuera de la red
  vial cuando hace falta, lo embiste con moderación, lo bloquea, si el
  jugador va a pie y lento cerca de patrullas acumula bust; ruedas y luces
  (userData.update) funcionando; con wanted=0 patrulla normal o se retira.
  Expone `activeCount`. Simulación Node: persecución alcanza a un objetivo
  móvil sin atascarse.

## weapons.js (nuevo, js/weapons.js)
- `WEAPON_TYPES = ['fists','bat','pistol','shotgun','rifle']`
- `createWeapon(type)` -> {group, type, damage, range, fireRate (disp/s),
  pellets, spread, automatic, muzzle: Object3D, recoil}
  Modelos detallados: bate de madera, pistola, escopeta, rifle con mira y
  cargador. fists devuelve group vacío.
- Efectos: `createMuzzleFlash()`, `createTracer(from,to)`,
  `createImpactBurst(color, count)`, `createExplosion()` devuelven
  {group, update(dt), done} con partículas Points/sprites, sin luces dinámicas
  salvo una PointLight breve opcional en explosión.
- Sonido no: lo hace main con WebAudio.

## main.js / UI (lo hace Chato)
- Pantalla de inicio "Toca para jugar" -> fullscreen + landscape en móvil.
- HUD móvil nuevo: salud, estrellas wanted, dinero, arma/munición, minimapa,
  velocímetro, crosshair, hitmarker, botones contextuales (carro solo cerca
  o dentro, puerta solo cerca, golpear/disparar, cambiar arma, salto, correr),
  pausa con calidad gráfica y fullscreen.
- Combate: puñetazo, bate, pistola, escopeta, rifle; auto-apuntado móvil;
  NPC con salud, ragdoll, muerte y respawn; atropello con ragdoll.
- Wanted 0-5, policía persigue/embiste/dispara a wanted alto, bust y wasted
  con respawn y pérdida de dinero.
- Destrucción: daño de carros con humo/fuego/explosión en cadena, props
  rompibles, barriles explosivos, cajas, vallas, hidrantes con agua.
- Mapa más grande: rejilla ampliada con suburbios y campos en el anillo
  exterior, playa y montañas más lejos.
- Gráficos: cielo con degradado, sol y sombras mejores, faros del jugador,
  niebla y color más cuidados. Optimización: zebra instanciada, culling por
  distancia y calidad adaptativa con selector.
- Pruebas con fotos y video por zonas, interiores, armas, policía, ragdoll
  y destrucción antes de publicar.
