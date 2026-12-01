import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { createField } from './field-scene.js'

const viewAngles = {
  drive: [5.8, 3.5, 6.7],
  soil: [-5.6, 3.1, 6.7],
  seed: [-6.1, 3.6, -5.9],
  water: [-7.8, 3.3, -1.1],
  vision: [0.2, 3.9, 8.0],
  arm: [5.1, 3.4, 6.2],
  log: [5.5, 7.1, 5.2],
}

const vector = values => new THREE.Vector3(...values)

export function initRover(container, { field = false, showcase = false, onProject } = {}) {
  const rendererOptions = { alpha: true, antialias: true, powerPreference: 'low-power' }
  let renderer
  try {
    renderer = new THREE.WebGLRenderer(rendererOptions)
  } catch {
    return null
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, field ? 1.5 : 2))
  renderer.setClearColor(0x000000, 0)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = showcase ? 1.18 : 1.28
  renderer.domElement.tabIndex = 0
  renderer.domElement.setAttribute('aria-label', 'AgroNova 3D illustration. Drag or use the arrow keys to orbit.')
  renderer.domElement.style.display = 'block'
  renderer.domElement.style.width = '100%'
  renderer.domElement.style.height = '100%'
  container.append(renderer.domElement)

  const scene = new THREE.Scene()
  const environmentGenerator = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const environment = environmentGenerator.fromScene(room, 0.045)
  scene.environment = environment.texture
  scene.environmentIntensity = 0.65
  room.dispose()
  environmentGenerator.dispose()

  const camera = new THREE.OrthographicCamera(-3.5, 3.5, 2.7, -2.7, 0.1, 100)
  const target = vector(field ? [0, 0.53, 0.05] : showcase ? [0, 0.92, 0.1] : [0, 1.06, 0.1])
  camera.position.copy(vector(viewAngles.drive)).add(target)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.copy(target)
  controls.enableDamping = true
  controls.enablePan = false
  controls.enableZoom = false
  controls.rotateSpeed = 0.64
  controls.minPolarAngle = Math.PI / 5
  controls.maxPolarAngle = Math.PI / 2.13
  controls.autoRotateSpeed = 0.38
  controls.update()
  renderer.domElement.style.touchAction = 'pan-y'

  const key = new THREE.DirectionalLight(0xf4ffea, 3.05)
  key.position.set(-3.5, 7, 5.2)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.camera.top = 5
  key.shadow.camera.bottom = -5
  key.shadow.camera.left = -5
  key.shadow.camera.right = 5
  key.shadow.normalBias = 0.025
  key.shadow.bias = -0.0002
  scene.add(key)
  scene.add(new THREE.HemisphereLight(0xe2ffdc, 0x374242, 2.1))
  const side = new THREE.DirectionalLight(0xb7ff83, 2.05)
  side.position.set(4.9, 3.0, -6)
  scene.add(side)
  const fill = new THREE.DirectionalLight(0x9eadc3, 0.58)
  fill.position.set(6, 2, 5)
  scene.add(fill)
  // A cool rim light from behind separates the silhouette from the dark page.
  const rim = new THREE.DirectionalLight(0xd6ffe9, 1.6)
  rim.position.set(-2, 4.5, -7)
  scene.add(rim)

  const workPlot = field ? createField(scene) : null
  const rover = new THREE.Group()
  scene.add(rover)
  const metal = (color, metalness = 0.4, roughness = 0.5) => (
    new THREE.MeshStandardMaterial({ color, metalness, roughness })
  )
  // Glossy coated parts (paint, plastic shells, lenses) use a clear coat.
  const coated = (color, metalness, roughness, clearcoat = 0.7, clearcoatRoughness = 0.22) => (
    new THREE.MeshPhysicalMaterial({ color, metalness, roughness, clearcoat, clearcoatRoughness })
  )
  const painted = coated(0x6f8a55, 0.42, 0.42, 0.55, 0.3)
  const edge = metal(0xadb789, 0.6, 0.35)
  const steel = metal(0x8e9a93, 0.76, 0.34)
  const darkSteel = metal(0x303d39, 0.76, 0.37)
  const black = metal(0x19221e, 0.35, 0.63)
  const battery = metal(0x24342e, 0.54, 0.43)
  const rubber = metal(0x151916, 0.02, 0.88)
  const tread = metal(0x252c27, 0.06, 0.81)
  const glass = coated(0x122421, 0.6, 0.12, 1, 0.04)
  const lens = coated(0x0f3f3a, 0.5, 0.1, 1, 0.03)
  const white = coated(0xe4ebdd, 0.08, 0.34, 1, 0.12)
  const gold = metal(0xa68045, 0.75, 0.35)
  const lime = coated(0x9fcf3a, 0.28, 0.38, 0.8, 0.18)
  const limeEdge = coated(0xc8f05a, 0.22, 0.4, 0.8, 0.2)
  const wireOrange = metal(0xd77835, 0.28, 0.54)
  const wireBlue = metal(0x4d8792, 0.27, 0.47)
  const led = new THREE.MeshStandardMaterial({ color: 0xa6ea66, emissive: 0x79dd38, emissiveIntensity: 2.2 })

  const mesh = (parent, geometry, material, position) => {
    const part = new THREE.Mesh(geometry, material)
    part.position.set(...position)
    part.castShadow = true
    part.receiveShadow = true
    parent.add(part)
    return part
  }
  const box = (parent, dimensions, position, material) => (
    mesh(parent, new THREE.BoxGeometry(...dimensions), material, position)
  )
  const drum = (parent, radius, depth, position, material, axis = 'y', facets = 28) => {
    const part = mesh(parent, new THREE.CylinderGeometry(radius, radius, depth, facets), material, position)
    if (axis === 'x') part.rotation.z = Math.PI / 2
    if (axis === 'z') part.rotation.x = Math.PI / 2
    return part
  }
  const ball = (parent, radius, position, material, scale = [1, 1, 1]) => {
    const part = mesh(parent, new THREE.SphereGeometry(radius, 28, 16), material, position)
    part.scale.set(...scale)
    return part
  }
  const bolt = (parent, position, axis = 'y', radius = 0.033) => (
    drum(parent, radius, 0.028, position, steel, axis, 6)
  )
  const beam = (parent, start, end, width, thickness, material) => {
    const a = vector(start)
    const b = vector(end)
    const delta = b.clone().sub(a)
    const part = box(parent, [width, delta.length(), thickness], a.add(b).multiplyScalar(0.5).toArray(), material)
    part.quaternion.setFromUnitVectors(vector([0, 1, 0]), delta.normalize())
    return part
  }
  const tube = (parent, points, radius, material) => {
    const curve = new THREE.CatmullRomCurve3(points.map(vector))
    return mesh(parent, new THREE.TubeGeometry(curve, 24, radius, 6, false), material, [0, 0, 0])
  }

  const plate = (parent, points, depth, position, material) => {
    const outline = new THREE.Shape(points.map(point => new THREE.Vector2(...point)))
    const geometry = new THREE.ExtrudeGeometry(outline, {
      depth, bevelEnabled: true, bevelSize: 0.018, bevelThickness: 0.018, bevelSegments: 2,
    })
    const part = mesh(parent, geometry, material, position)
    part.rotation.y = Math.PI / 2
    return part
  }

  // Frame, electronics enclosure and side motors.
  box(rover, [2.43, 0.17, 3.09], [0, 0.68, 0], darkSteel)
  box(rover, [2.52, 0.102, 3.14], [0, 0.80, 0], steel)
  box(rover, [2.34, 0.048, 2.95], [0, 0.87, -0.02], black)
  box(rover, [2.53, 0.28, 0.14], [0, 0.73, 1.54], steel)
  box(rover, [2.53, 0.26, 0.14], [0, 0.72, -1.54], steel)
  box(rover, [1.88, 0.49, 1.22], [0.02, 1.11, -0.55], battery)
  box(rover, [1.94, 0.055, 1.27], [0.02, 1.378, -0.55], steel)
  box(rover, [1.91, 0.30, 0.06], [0.02, 1.12, 0.078], darkSteel)
  for (const x of [-0.86, 0.92]) {
    for (const z of [-1.07, -0.04]) bolt(rover, [x, 1.423, z], 'y')
  }
  for (const sideSign of [-1, 1]) {
    box(rover, [0.09, 0.31, 3.0], [sideSign * 1.22, 0.68, 0], steel)
    box(rover, [0.073, 0.06, 2.94], [sideSign * 1.265, 0.607, 0], painted)
    for (const z of [-1.40, -0.72, 0.72, 1.40]) bolt(rover, [sideSign * 1.29, 0.73, z], 'x')
    for (let vent = 0; vent < 7; vent++) {
      box(rover, [0.018, 0.14, 0.043], [sideSign * 0.982, 1.151, -0.98 + vent * 0.10], black)
    }
  }
  for (const x of [-1.10, 1.10]) {
    box(rover, [0.18, 0.09, 0.035], [x, 0.76, 1.62], glass)
    box(rover, [0.116, 0.022, 0.036], [x, 0.76, 1.63], led)
    for (const z of [-1.38, 1.38]) bolt(rover, [x * 1.02, 0.909, z])
  }
  drum(rover, 0.083, 0.025, [0, 0.725, 1.618], black, 'z')
  drum(rover, 0.045, 0.025, [0, 0.725, 1.634], glass, 'z')

  const wheels = []
  function addWheel(x, z) {
    const wheel = new THREE.Group()
    wheel.position.set(x, 0.516, z)
    rover.add(wheel)
    wheels.push(wheel)
    const outside = Math.sign(x)
    drum(rover, 0.133, 0.40, [x - outside * 0.22, 0.516, z], painted, 'x', 16)
    drum(wheel, 0.498, 0.30, [0, 0, 0], rubber, 'x', 48)
    drum(wheel, 0.47, 0.36, [0, 0, 0], rubber, 'x', 48)
    drum(wheel, 0.367, 0.373, [0, 0, 0], tread, 'x', 40)
    drum(wheel, 0.305, 0.385, [0, 0, 0], darkSteel, 'x', 32)
    drum(wheel, 0.251, 0.393, [0, 0, 0], painted, 'x', 32)
    drum(wheel, 0.193, 0.405, [0, 0, 0], black, 'x', 28)
    drum(wheel, 0.108, 0.43, [0, 0, 0], steel, 'x', 24)
    drum(wheel, 0.053, 0.44, [0, 0, 0], gold, 'x', 10)
    for (let lug = 0; lug < 6; lug++) {
      const angle = (lug / 6) * Math.PI * 2
      bolt(wheel, [outside * 0.209, 0.147 * Math.cos(angle), 0.147 * Math.sin(angle)], 'x', 0.023)
    }
    const grips = new THREE.InstancedMesh(new THREE.BoxGeometry(0.178, 0.045, 0.072), tread, 40)
    grips.castShadow = true
    grips.receiveShadow = true
    wheel.add(grips)
    const row = new THREE.Object3D()
    const grip = new THREE.Object3D()
    const transform = new THREE.Matrix4()
    for (let index = 0; index < 20; index++) {
      const angle = (index / 20) * Math.PI * 2
      row.rotation.x = angle
      row.updateMatrix()
      for (const gripSide of [-1, 1]) {
        grip.position.set(gripSide * 0.084, 0.501, 0)
        grip.rotation.y = gripSide * 0.43
        grip.updateMatrix()
        transform.multiplyMatrices(row.matrix, grip.matrix)
        grips.setMatrixAt(index * 2 + (gripSide + 1) / 2, transform)
      }
    }
  }
  for (const x of [-1.39, 1.39]) {
    for (const z of [-1.02, 1.02]) addWheel(x, z)
  }

  // The electronics bay carries a component plate, wiring and the real project's white camera form.
  const electronics = new THREE.Group()
  electronics.position.set(-0.60, 0.92, 0.63)
  rover.add(electronics)
  box(electronics, [0.71, 0.11, 0.75], [0, 0, 0], painted)
  box(electronics, [0.64, 0.027, 0.68], [0, 0.072, 0], metal(0x234c3b, 0.3, 0.5))
  box(electronics, [0.28, 0.035, 0.36], [-0.06, 0.101, -0.032], black)
  for (let pin = 0; pin < 9; pin++) {
    for (const sideSign of [-1, 1]) {
      box(electronics, [0.071, 0.013, 0.015], [-0.06 + sideSign * 0.162, 0.10, -0.18 + pin * 0.037], steel)
    }
  }
  for (const x of [-0.28, 0.28]) for (const z of [-0.28, 0.28]) bolt(electronics, [x, 0.10, z])
  for (const x of [-0.17, 0.17]) drum(electronics, 0.036, 0.075, [x, 0.12, 0.25], gold, 'y', 16)
  box(electronics, [0.15, 0.036, 0.11], [0.21, 0.107, -0.13], darkSteel)
  box(electronics, [0.033, 0.013, 0.034], [0.215, 0.133, 0.17], led)
  // Wi-Fi antenna for the ESP32 controller link.
  drum(electronics, 0.022, 0.05, [0.27, 0.13, -0.3], black, 'y', 12)
  drum(electronics, 0.011, 0.42, [0.27, 0.36, -0.3], darkSteel, 'y', 10)
  const antennaTip = ball(electronics, 0.024, [0.27, 0.58, -0.3], led)
  antennaTip.castShadow = false
  tube(rover, [[-0.87, 1.01, 0.66], [-1.025, 1.2, 0.50], [-0.96, 1.26, 0.23], [-0.58, 1.08, 0.08]], 0.025, wireOrange)
  tube(rover, [[-0.88, 1.01, 0.81], [-1.01, 1.16, 0.65], [-1.01, 1.20, 0.35], [-0.76, 1.12, 0.12]], 0.021, black)
  tube(rover, [[-0.35, 1.01, 0.80], [-0.28, 1.14, 0.69], [-0.14, 1.11, 0.47], [0.12, 1.03, 0.37]], 0.019, wireOrange)

  const cameraMount = new THREE.Group()
  cameraMount.position.set(-0.69, 1.40, -0.36)
  rover.add(cameraMount)
  drum(cameraMount, 0.234, 0.057, [0, 0.021, 0], darkSteel, 'y', 28)
  drum(cameraMount, 0.18, 0.26, [0, 0.164, 0], white)
  ball(cameraMount, 0.193, [0, 0.25, 0], white, [1, 0.67, 1])
  const cameraHead = new THREE.Group()
  cameraHead.position.set(0, 0.47, 0)
  cameraMount.add(cameraHead)
  ball(cameraHead, 0.247, [0, 0, 0], white, [1.01, 1.06, 0.94])
  ball(cameraHead, 0.202, [0, 0, 0.14], black, [0.89, 1.02, 0.56])
  drum(cameraHead, 0.099, 0.035, [0, 0, 0.249], darkSteel, 'z', 32)
  drum(cameraHead, 0.077, 0.033, [0, 0, 0.273], lens, 'z', 32)
  ball(cameraHead, 0.067, [0, 0, 0.291], glass, [1, 1, 0.47])
  ball(cameraHead, 0.024, [-0.021, 0.023, 0.318], white, [1, 0.54, 0.3])
  for (const x of [-0.061, 0.061]) drum(cameraHead, 0.008, 0.007, [x, -0.107, 0.237], led, 'z', 12)
  cameraHead.rotation.y = 0.21

  const fan = new THREE.Group()
  fan.position.set(0.67, 1.43, -0.91)
  rover.add(fan)
  box(fan, [0.46, 0.087, 0.41], [0, 0, 0], black)
  drum(fan, 0.172, 0.095, [0, 0.012, 0], darkSteel)
  const fanRotor = new THREE.Group()
  fan.add(fanRotor)
  for (let blade = 0; blade < 6; blade++) {
    const rad = (blade / 6) * Math.PI * 2
    const louver = box(fanRotor, [0.100, 0.018, 0.055], [0.089 * Math.sin(rad), 0.066, 0.089 * Math.cos(rad)], painted)
    louver.rotation.y = rad + 0.59
  }
  drum(fanRotor, 0.048, 0.04, [0, 0.075, 0], steel)
  for (const x of [-0.185, 0.185]) for (const z of [-0.16, 0.16]) bolt(fan, [x, 0.06, z], 'y', 0.024)

  // Paired structural arm plates, brace, and a ribbed scoop based on the prototype.
  const arm = new THREE.Group()
  arm.position.set(0.47, 0.92, 0.48)
  rover.add(arm)
  drum(arm, 0.375, 0.075, [0, 0, 0], painted, 'y', 38)
  drum(arm, 0.309, 0.10, [0, 0.068, 0], darkSteel, 'y', 38)
  box(arm, [0.32, 0.24, 0.29], [0, 0.174, 0.02], black)
  for (const x of [-0.21, 0.18]) {
    plate(arm, [[0.22, 0.04], [-0.20, 0.04], [-0.20, 0.36], [-0.09, 0.55], [0.17, 0.42]], 0.069, [x, 0, 0], painted)
  }
  drum(arm, 0.083, 0.62, [0, 0.42, 0.031], steel, 'x', 18)
  const armLink = new THREE.Group()
  armLink.position.set(0, 0.41, 0.03)
  arm.add(armLink)
  const armOutline = [[0.10, -0.04], [0.14, 0.31], [0.16, 0.68], [0.05, 0.99], [-0.11, 1.02], [-0.27, 0.89], [-0.58, 0.54], [-0.80, 0.22], [-0.78, 0.14], [-0.63, 0.16], [-0.38, 0.49], [-0.12, 0.75], [-0.018, 0.81], [0.029, 0.68], [0.011, 0.42], [-0.055, 0.045]]
  for (const x of [-0.20, 0.15]) {
    plate(armLink, armOutline, 0.054, [x, 0, 0], painted)
    beam(armLink, [x + 0.021, 0.05, 0.03], [x + 0.021, 0.84, 0.12], 0.055, 0.075, edge)
    beam(armLink, [x + 0.021, 0.18, 0.06], [x + 0.021, 0.68, 0.38], 0.055, 0.066, painted)
    beam(armLink, [x + 0.021, 0.43, 0.04], [x + 0.021, 0.43, 0.43], 0.055, 0.055, edge)
    for (const [y, z] of [[0.14, 0.035], [0.96, 0.095], [0.25, 0.70]]) {
      bolt(armLink, [x + (x < 0 ? -0.014 : 0.071), y, z], 'x', 0.041)
    }
  }
  drum(armLink, 0.062, 0.48, [0, 0.94, 0.077], steel, 'x', 20)
  drum(armLink, 0.042, 0.42, [0, 0.57, 0.40], steel, 'x', 20)
  tube(armLink, [[-0.29, 0.12, 0.04], [-0.32, 0.48, -0.06], [-0.30, 0.89, 0.075], [-0.26, 0.94, 0.27], [-0.23, 0.58, 0.58], [-0.18, 0.26, 0.73]], 0.017, wireOrange)
  tube(armLink, [[-0.27, 0.11, 0.055], [-0.29, 0.47, -0.035], [-0.27, 0.86, 0.10], [-0.24, 0.90, 0.28], [-0.21, 0.55, 0.59], [-0.16, 0.23, 0.74]], 0.014, black)

  const scoop = new THREE.Group()
  scoop.position.set(0, 0.22, 0.75)
  armLink.add(scoop)
  drum(scoop, 0.061, 0.48, [0, 0.013, 0], steel, 'x', 18)
  box(scoop, [0.44, 0.22, 0.26], [0, -0.008, 0.076], black)
  box(scoop, [0.465, 0.054, 0.285], [0, 0.117, 0.076], darkSteel)
  box(scoop, [0.71, 0.09, 0.24], [0, -0.195, 0.12], lime)
  const bucketFloor = box(scoop, [0.716, 0.065, 0.65], [0, -0.261, 0.416], lime)
  bucketFloor.rotation.x = 0.17
  box(scoop, [0.723, 0.053, 0.086], [0, -0.308, 0.737], limeEdge)
  for (const x of [-0.344, 0.344]) {
    plate(scoop, [[-0.066, -0.137], [-0.21, -0.126], [-0.71, -0.281], [-0.747, -0.323], [-0.10, -0.266]], 0.032, [x - 0.016, 0, 0], lime)
  }
  for (let rib = 0; rib < 6; rib++) {
    const x = (rib - 2.5) * 0.112
    const grip = box(scoop, [0.031, 0.023, 0.55], [x, -0.219, 0.425], limeEdge)
    grip.rotation.x = 0.17
  }
  for (const x of [-0.183, 0.183]) {
    for (const z of [-0.025, 0.19]) bolt(scoop, [x, 0.152, z], 'y', 0.029)
  }

  // Component illustrations at the rear share the prototype's guide rods and belt drive.
  const seedModule = new THREE.Group()
  seedModule.position.set(-0.45, 0.93, -1.36)
  rover.add(seedModule)
  box(seedModule, [0.64, 0.12, 0.38], [0, -0.029, -0.088], black)
  box(seedModule, [0.59, 0.075, 0.40], [0, 0.71, -0.11], darkSteel)
  box(seedModule, [0.54, 0.67, 0.07], [0, 0.339, -0.021], battery)
  for (const x of [-0.235, 0.235]) {
    drum(seedModule, 0.031, 0.68, [x, 0.35, -0.253], steel, 'y', 20)
    drum(seedModule, 0.056, 0.063, [x, 0.685, -0.253], gold, 'y', 16)
  }
  drum(seedModule, 0.091, 0.096, [0, 0.56, -0.234], gold, 'z', 26)
  drum(seedModule, 0.035, 0.105, [0, 0.56, -0.27], steel, 'z', 10)
  const seedCarriage = new THREE.Group()
  seedCarriage.position.set(0, 0.18, -0.24)
  seedModule.add(seedCarriage)
  box(seedCarriage, [0.56, 0.09, 0.23], [0, 0, -0.03], darkSteel)
  drum(seedCarriage, 0.081, 0.19, [0, -0.10, -0.079], black, 'y', 20)
  const drill = new THREE.Group()
  drill.position.set(0, -0.18, -0.078)
  seedCarriage.add(drill)
  drum(drill, 0.035, 0.42, [0, -0.21, 0], steel, 'y', 16)
  const spiral = Array.from({ length: 40 }, (_, index) => {
    const t = index / 39
    const angle = t * 5.5 * Math.PI
    return [0.069 * Math.cos(angle), -0.45 * t, 0.069 * Math.sin(angle)]
  })
  tube(drill, spiral, 0.028, darkSteel)
  const point = mesh(drill, new THREE.ConeGeometry(0.044, 0.13, 16), steel, [0, -0.46, 0])
  point.rotation.z = Math.PI
  const hopper = new THREE.Group()
  hopper.position.set(0.57, 0.19, -0.101)
  seedModule.add(hopper)
  mesh(hopper, new THREE.CylinderGeometry(0.151, 0.112, 0.32, 30, 1, true), darkSteel, [0, 0.18, 0])
  const hopperRim = mesh(hopper, new THREE.TorusGeometry(0.142, 0.019, 8, 32), steel, [0, 0.342, 0])
  hopperRim.rotation.x = Math.PI / 2
  drum(hopper, 0.14, 0.073, [0, 0.044, 0], black)
  for (let i = 0; i < 12; i++) {
    const angle = i * 2.4
    const r = 0.086 * Math.sqrt(i / 11)
    ball(hopper, 0.022, [Math.sin(angle) * r, 0.21 + 0.015 * (i % 3), Math.cos(angle) * r], gold, [1, 0.8, 1])
  }

  const soilProbe = new THREE.Group()
  soilProbe.position.set(-0.75, 0.74, 1.49)
  rover.add(soilProbe)
  box(soilProbe, [0.22, 0.18, 0.13], [0, 0.018, 0.08], darkSteel)
  for (const x of [-0.045, 0.045]) drum(soilProbe, 0.013, 0.35, [x, -0.19, 0.10], gold, 'y', 12)
  tube(rover, [[-0.76, 0.82, 1.58], [-0.79, 1.01, 1.38], [-0.84, 1.08, 1.15], [-0.83, 1.03, 0.96]], 0.015, black)
  const pump = new THREE.Group()
  pump.position.set(-0.93, 0.91, -0.99)
  rover.add(pump)
  drum(pump, 0.11, 0.28, [0, 0.11, 0], white, 'y', 24)
  drum(pump, 0.13, 0.085, [0, 0.02, 0], darkSteel, 'y', 24)
  drum(pump, 0.052, 0.093, [0, 0.29, 0], gold, 'y', 18)
  tube(pump, [[0, 0.32, 0], [-0.09, 0.43, -0.03], [-0.25, 0.35, -0.10], [-0.32, 0.13, -0.18], [-0.33, 0.013, -0.36]], 0.024, wireBlue)
  drum(pump, 0.035, 0.085, [-0.33, 0.001, -0.37], gold, 'y', 16)

  const graphic = document.createElement('canvas')
  graphic.width = 536
  graphic.height = 120
  const graphicContext = graphic.getContext('2d')
  graphicContext.font = '700 64px sans-serif'
  graphicContext.textBaseline = 'middle'
  graphicContext.fillStyle = '#101c12'
  graphicContext.fillText('A G R O N O V A', 11, 55)
  const decal = new THREE.CanvasTexture(graphic)
  decal.colorSpace = THREE.SRGBColorSpace
  const graphicMaterial = new THREE.MeshStandardMaterial({ map: decal, transparent: true, depthWrite: false, roughness: 0.78 })
  for (const sign of [-1, 1]) {
    const mark = mesh(rover, new THREE.PlaneGeometry(0.68, 0.152), graphicMaterial, [sign * 1.271, 0.75, 0])
    mark.rotation.y = sign * Math.PI / 2
    mark.castShadow = false
  }

  const softShadow = document.createElement('canvas')
  softShadow.width = 128
  softShadow.height = 128
  const context = softShadow.getContext('2d')
  const gradient = context.createRadialGradient(64, 64, 9, 64, 64, 63)
  gradient.addColorStop(0, 'rgba(0,0,0,.52)')
  gradient.addColorStop(0.49, 'rgba(0,0,0,.31)')
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 128, 128)
  const shadowTexture = new THREE.CanvasTexture(softShadow)
  const shadowMaterial = new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false })
  const contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(5.9, 6.5), shadowMaterial)
  contactShadow.rotation.x = -Math.PI / 2
  contactShadow.position.y = -0.031
  scene.add(contactShadow)
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(13, 13), new THREE.ShadowMaterial({ opacity: 0.12 }))
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = -0.023
  shadow.receiveShadow = true
  scene.add(shadow)

  // Landing-page showcase: a lit turntable, a camera vision cone and sensing pulses.
  const fx = []
  let visionCone = null
  let scanRing = null
  let soilPulses = []
  if (showcase) {
    const accent = 0xc8f560
    const platform = drum(scene, 3.0, 0.07, [0, -0.075, 0], new THREE.MeshStandardMaterial({
      color: 0x0b120e, metalness: 0.15, roughness: 0.9, envMapIntensity: 0.2,
    }), 'y', 120)
    platform.castShadow = false
    const glowLine = (radius, opacity, width = 0.012) => {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(radius, width, 8, 180),
        new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity, depthWrite: false }),
      )
      ring.rotation.x = Math.PI / 2
      ring.position.y = -0.04
      scene.add(ring)
      fx.push(ring)
      return ring
    }
    glowLine(3.02, 0.28, 0.006)
    glowLine(2.62, 0.08, 0.004)
    const grid = new THREE.PolarGridHelper(2.9, 16, 6, 96, accent, accent)
    grid.material.transparent = true
    grid.material.opacity = 0.035
    grid.material.depthWrite = false
    grid.position.y = -0.036
    scene.add(grid)
    fx.push(grid)
    const ringMaterial = () => new THREE.MeshBasicMaterial({
      color: accent, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    })
    scanRing = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 160), ringMaterial())
    scanRing.rotation.x = -Math.PI / 2
    scanRing.position.y = -0.03
    scene.add(scanRing)
    fx.push(scanRing)
    soilPulses = [0, 1, 2].map(() => {
      const pulse = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), ringMaterial())
      pulse.rotation.x = -Math.PI / 2
      pulse.position.set(-0.75, -0.02, 1.59)
      scene.add(pulse)
      fx.push(pulse)
      return pulse
    })
    // The camera's field of view, drawn as a soft cone from the lens.
    const coneGeometry = new THREE.ConeGeometry(0.48, 1.4, 40, 1, true)
    coneGeometry.rotateX(-Math.PI / 2)
    coneGeometry.translate(0, 0, 0.7 + 0.3)
    visionCone = new THREE.Mesh(coneGeometry, new THREE.MeshBasicMaterial({
      color: accent, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide,
    }))
    visionCone.rotation.x = 0.32
    cameraHead.add(visionCone)
  }

  const anchorPoints = {
    drive: [rover, [1.1, 0.72, 1.62]],
    soil: [soilProbe, [0, -0.03, 0.11]],
    seed: [seedModule, [0, 0.57, -0.25]],
    water: [pump, [-0.30, 0.1, -0.37]],
    vision: [cameraHead, [0, 0.02, 0.25]],
    arm: [scoop, [0, 0.08, 0.08]],
    log: [electronics, [0, 0.15, 0]],
  }
  const projected = new THREE.Vector3()
  function projectAnchors() {
    if (!onProject) return
    for (const [id, [group, coordinates]] of Object.entries(anchorPoints)) {
      projected.set(...coordinates)
      group.localToWorld(projected).project(camera)
      onProject(id, (projected.x + 1) / 2, (1 - projected.y) / 2)
    }
  }

  let trialPose = { time: 0, trial: {} }
  const ramp = (time, start, end) => THREE.MathUtils.smoothstep(time, start, end)
  function applyTrialPose() {
    const { time, trial } = trialPose
    const active = mode => currentMode === mode
    const travel = active('drive') ? ramp(time, 1.23, trial.condition === 'blocked' ? 2.13 : 2.94) : 0
    rover.position.z = active('drive') ? -0.76 + travel * (trial.condition === 'blocked' ? 0.42 : 1.52) : 0
    for (const wheel of wheels) wheel.rotation.x = travel * (trial.condition === 'blocked' ? 0.85 : 3.05)
    const drilling = ramp(time, 1, 1.87) * (1 - ramp(time, 1.91, 2.3))
    seedCarriage.position.y = 0.18 - (active('seed') ? (trial.depth === 4 ? 0.315 : 0.244) * drilling : 0)
    drill.rotation.y = active('seed') ? Math.max(0, Math.min(2.26, time) - 1) * 17 : 0
    soilProbe.position.y = 0.74 - (active('soil') ? 0.409 * ramp(time, 0.95, 1.88) * (1 - ramp(time, 2.92, 3.65)) : 0)
    const sweep = ramp(time, 0, 1) * (1 - ramp(time, 2.88, 3.62))
    cameraHead.rotation.y = active('vision') ? 0.15 + 0.76 * sweep * Math.sin(time * 1.67) : 0.21
    cameraHead.rotation.x = active('vision') ? 0.28 * sweep : 0
    const reach = active('arm') && trial.condition === 'confirmed' ? ramp(time, 1.87, 2.48) * (1 - ramp(time, 2.83, 3.58)) : 0
    arm.rotation.y = -0.035 * reach
    armLink.rotation.x = 0.52 * reach
    scoop.rotation.x = -0.42 * reach + (active('arm') ? 0.32 * ramp(time, 2.48, 2.72) * reach : 0)
    led.emissiveIntensity = time >= 2 && time < 3 ? 2.5 : 1.55
    workPlot.render({ mode: currentMode, time, trial, cameraHead })
  }

  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
  let currentMode = 'drive'
  let userHasOrbited = false
  let resumeAutoOrbit = false
  let animation = 0
  let transition = null
  let previousTime = 0
  let inViewport = true
  let needsRender = true
  function stopAutoOrbit() {
    resumeAutoOrbit = false
    controls.autoRotate = false
    transition = null
    userHasOrbited = true
  }
  controls.addEventListener('start', stopAutoOrbit)

  function resize() {
    const { clientWidth: width, clientHeight: height } = container
    if (!width || !height) return
    const aspect = width / height
    const halfHeight = field ? Math.max(2.76, 3.88 / aspect)
      : showcase ? Math.max(2.45, 3.55 / aspect) : Math.max(1.99, 2.83 / aspect)
    camera.left = -halfHeight * aspect
    camera.right = halfHeight * aspect
    camera.top = halfHeight
    camera.bottom = -halfHeight
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    needsRender = true
  }
  const sizeObserver = new ResizeObserver(resize)
  sizeObserver.observe(container)
  resize()

  function draw(time) {
    animation = requestAnimationFrame(draw)
    if (!inViewport) return
    const delta = Math.min((time - previousTime) / 1000, 0.055)
    previousTime = time
    if (transition) {
      const progress = Math.min((time - transition.start) / transition.duration, 1)
      const blend = progress * progress * (3 - 2 * progress)
      const spherical = new THREE.Spherical(
        THREE.MathUtils.lerp(transition.from.radius, transition.to.radius, blend),
        THREE.MathUtils.lerp(transition.from.phi, transition.to.phi, blend),
        THREE.MathUtils.lerp(transition.from.theta, transition.to.theta, blend),
      )
      camera.position.setFromSpherical(spherical).add(controls.target)
      if (progress === 1) transition = null
    }
    if (transition === null && resumeAutoOrbit) {
      resumeAutoOrbit = false
      userHasOrbited = false
    }
    controls.autoRotate = !field && currentMode === 'drive' && !userHasOrbited && !motionPreference.matches && !transition
    const cameraMoved = controls.update(delta)
    if (showcase && !motionPreference.matches) {
      animateShowcase(time / 1000)
      needsRender = true
    }
    if (field && needsRender) applyTrialPose()
    if (!field && !showcase && needsRender) {
      seedCarriage.position.y = currentMode === 'seed' ? 0.085 : 0.18
      soilProbe.position.y = currentMode === 'soil' ? 0.55 : 0.74
      cameraHead.rotation.y = currentMode === 'vision' ? 0.02 : 0.21
      armLink.rotation.x = currentMode === 'arm' ? 0.14 : 0
    }
    if (cameraMoved || needsRender || transition) {
      renderer.render(scene, camera)
      projectAnchors()
    }
    needsRender = false
  }
  // Gentle idle motion for the showcase: every module shows what it does.
  const ease = value => value * value * (3 - 2 * value)
  function animateShowcase(t) {
    const focus = mode => currentMode === mode
    fanRotor.rotation.y = t * 9
    const scan = focus('vision') ? 0.75 : 0.42
    cameraHead.rotation.y = 0.12 + scan * Math.sin(t * 0.7)
    cameraHead.rotation.x = 0.06 + 0.05 * Math.sin(t * 0.45)
    visionCone.material.opacity = (focus('vision') ? 0.13 : 0.05) + 0.025 * Math.sin(t * 3)
    led.emissiveIntensity = 1.6 + 0.9 * (0.5 + 0.5 * Math.sin(t * 2.4))
    // Drill dips into the soil and rises again.
    const drillCycle = (t % 5) / 5
    const dip = drillCycle < 0.5 ? ease(Math.min(1, drillCycle * 4)) * (1 - ease(Math.max(0, drillCycle * 4 - 1.2))) : 0
    seedCarriage.position.y = 0.18 - (focus('seed') ? 0.26 : 0.1) * dip
    drill.rotation.y = t * (focus('seed') ? 14 : 5)
    // Soil probe and its reading pulses.
    soilProbe.position.y = focus('soil') ? 0.58 + 0.04 * Math.sin(t * 1.4) : 0.74
    soilPulses.forEach((pulse, index) => {
      const phase = (t * 0.55 + index / 3) % 1
      pulse.scale.setScalar(0.05 + phase * (focus('soil') ? 0.75 : 0.45))
      pulse.material.opacity = (1 - phase) * (focus('soil') ? 0.75 : 0.35)
    })
    // Arm nods slowly; it reaches further when it is the focus.
    const reach = focus('arm') ? 0.32 : 0.08
    armLink.rotation.x = reach * (0.5 + 0.5 * Math.sin(t * 0.9))
    scoop.rotation.x = -0.18 * reach * (0.5 + 0.5 * Math.sin(t * 0.9 + 0.6))
    // A field-scan ring sweeps out across the turntable.
    const sweep = (t * 0.22) % 1
    scanRing.scale.setScalar(0.4 + sweep * 2.55)
    scanRing.material.opacity = Math.sin(sweep * Math.PI) * (focus('log') ? 0.35 : 0.12)
  }

  const visibilityObserver = new IntersectionObserver(([entry]) => {
    inViewport = entry.isIntersecting
    if (inViewport) needsRender = true
  })
  visibilityObserver.observe(container)
  animation = requestAnimationFrame(draw)

  function moveCamera(to, duration) {
    stopAutoOrbit()
    needsRender = true
    if (motionPreference.matches) {
      camera.position.setFromSpherical(to).add(controls.target)
      controls.update()
      return
    }
    const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
    to.theta = from.theta + THREE.MathUtils.euclideanModulo(to.theta - from.theta + Math.PI, Math.PI * 2) - Math.PI
    transition = { from, to, duration, start: performance.now() }
  }

  function setMode(mode) {
    if (!Object.hasOwn(viewAngles, mode)) return
    currentMode = mode
    const to = new THREE.Spherical().setFromVector3(vector(viewAngles[mode]))
    if (showcase) to.radius *= 1.05
    moveCamera(to, field ? 680 : showcase ? 1100 : 850)
    if (showcase && mode === 'drive') resumeAutoOrbit = true
  }

  function adjustView(action) {
    if (action === 'in' || action === 'out') {
      const factor = action === 'in' ? 1.16 : 1 / 1.16
      camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, 0.75, 1.58)
      camera.updateProjectionMatrix()
      needsRender = true
      return
    }
    const angles = { left: [-0.37, 0], right: [0.37, 0], up: [0, -0.16], down: [0, 0.16] }
    if (!Object.hasOwn(angles, action)) return
    const to = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
    const [azimuth, elevation] = angles[action]
    to.theta += azimuth
    to.phi = THREE.MathUtils.clamp(to.phi + elevation, controls.minPolarAngle, controls.maxPolarAngle)
    moveCamera(to, 370)
  }

  function reset() {
    camera.zoom = 1
    camera.updateProjectionMatrix()
    setMode(currentMode)
  }

  function handleKeys(event) {
    const action = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', '+': 'in', '=': 'in', '-': 'out' }[event.key]
    if (action) adjustView(action)
    else if (event.key === 'Home') reset()
    else return
    event.preventDefault()
  }
  renderer.domElement.addEventListener('keydown', handleKeys)

  return {
    setMode,
    setTrial(time, trial) {
      trialPose = { time, trial }
      needsRender = true
    },
    adjustView,
    reset,
    destroy() {
      cancelAnimationFrame(animation)
      sizeObserver.disconnect()
      visibilityObserver.disconnect()
      controls.dispose()
      scene.traverse(part => {
        if (!part.isMesh && !part.isLineSegments) return
        part.geometry.dispose()
        part.material.dispose()
      })
      decal.dispose()
      shadowTexture.dispose()
      environment.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
