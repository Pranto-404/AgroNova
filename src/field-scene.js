import * as THREE from 'three'

const fit = (value, start, end) => THREE.MathUtils.smoothstep(value, start, end)
const surface = (color, roughness = 0.86) => new THREE.MeshStandardMaterial({ color, roughness })
const signal = (color, opacity = 1) => new THREE.MeshBasicMaterial({
  color, opacity, transparent: opacity < 1, depthWrite: opacity === 1, side: THREE.DoubleSide,
})

export function createField(scene) {
  const plot = new THREE.Group()
  scene.add(plot)

  const add = (geometry, material, x, y, z, parent = plot) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    parent.add(mesh)
    return mesh
  }
  const soil = surface(0x353426)
  const lowerSoil = surface(0x1c2520)
  const mulch = surface(0x514837)
  const edge = surface(0x364842)
  const green = signal(0xcbf563, 0.62)
  const aqua = signal(0x77e9ce, 0.65)
  const gold = signal(0xffcf7d, 0.78)
  const warning = signal(0xed974e, 0.85)
  const water = signal(0x7ce5e7, 0.79)
  const slab = add(new THREE.BoxGeometry(7.32, 0.16, 6.08), lowerSoil, 0, -0.19, 0.12)
  slab.receiveShadow = true
  const top = add(new THREE.BoxGeometry(7.28, 0.10, 6.04), soil, 0, -0.064, 0.12)
  top.receiveShadow = true

  const railX = new THREE.BoxGeometry(7.38, 0.031, 0.034)
  const railZ = new THREE.BoxGeometry(0.034, 0.031, 6.09)
  for (const side of [-1, 1]) {
    add(railX, edge, 0, -0.02, 0.12 + side * 3.05)
    add(railZ, edge, side * 3.67, -0.02, 0.12)
  }

  const grains = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.04, 0), mulch, 210)
  const stamp = new THREE.Object3D()
  for (let index = 0; index < grains.count; index++) {
    const x = ((index * 83) % 211) / 211 * 7.1 - 3.55
    const z = ((index * 151) % 211) / 211 * 5.82 - 2.76
    const scale = 0.27 + (index % 8) * 0.08
    stamp.position.set(x, -0.016, z)
    stamp.rotation.set(0.2 * index, index * 2.4, index)
    stamp.scale.set(scale * 1.4, scale * 0.55, scale)
    stamp.updateMatrix()
    grains.setMatrixAt(index, stamp.matrix)
  }
  plot.add(grains)

  const furrow = new THREE.BoxGeometry(0.078, 0.035, 5.62)
  for (const x of [-3.19, -2.91, -2.67, 2.63, 2.89, 3.18]) add(furrow, mulch, x, 0, 0.12)
  const stems = new THREE.CylinderGeometry(0.018, 0.022, 0.34, 5)
  const leaf = new THREE.SphereGeometry(0.108, 8, 5)
  const plants = [surface(0x638640), surface(0x789f4d), surface(0x446e4c)]
  function sprout(x, z, height = 1, material = plants[0]) {
    const plant = new THREE.Group()
    plot.add(plant)
    plant.position.set(x, 0.015, z)
    plant.scale.setScalar(height)
    add(stems, material, 0, 0.17, 0, plant)
    for (let index = 0; index < 4; index++) {
      const yaw = index * 2.4
      const branch = add(leaf, material, Math.sin(yaw) * 0.103, 0.12 + index * 0.056, Math.cos(yaw) * 0.103, plant)
      branch.rotation.set(0.43, yaw, 0.29)
      branch.scale.set(0.48, 0.23, 1.55)
    }
    return plant
  }
  for (const x of [-3.03, 3.02]) {
    for (let row = 0; row < 10; row++) sprout(x, -2.36 + row * 0.55, 0.76 + (row % 4) * 0.12, plants[row % plants.length])
  }

  const horizontal = (geometry, material, x, y, z, parent = plot) => {
    const part = add(geometry, material, x, y, z, parent)
    part.rotation.x = -Math.PI / 2
    return part
  }
  const markerRing = new THREE.RingGeometry(0.24, 0.265, 40)
  const waypoint = horizontal(markerRing, green, 0, 0.019, 2.12)
  const sampleRing = horizontal(markerRing, aqua, -0.75, 0.023, 1.6)
  const target = sprout(0.47, 2.20, 0.82, plants[1])
  const targetRing = horizontal(markerRing, gold, 0.47, 0.024, 2.2)
  const inspectionPlant = sprout(-0.75, 2.26, 1.23, plants[1])
  const inspectionRing = horizontal(markerRing, aqua, -0.75, 0.022, 2.26)
  const rock = add(new THREE.DodecahedronGeometry(0.31, 0), surface(0x815b3e), 0, 0.17, 2.02)
  rock.scale.set(1.4, 0.81, 1)
  rock.rotation.set(0.2, 0.4, 0.25)
  const obstacleRing = horizontal(new THREE.RingGeometry(0.39, 0.42, 40), warning, 0, 0.022, 2.03)
  const cover = add(new THREE.BoxGeometry(0.72, 0.42, 0.14), surface(0x71634b), -0.72, 0.22, 1.94)

  const lane = new THREE.Group()
  plot.add(lane)
  for (const x of [-1.63, 1.63]) for (let i = 0; i < 13; i++) {
    add(new THREE.BoxGeometry(0.024, 0.004, 0.151), green, x, 0.018, -2.73 + i * 0.425, lane)
  }
  const hole = horizontal(new THREE.CircleGeometry(0.108, 28), signal(0x0e1510), -0.45, 0.018, -1.67)
  const holeLip = horizontal(new THREE.RingGeometry(0.105, 0.137, 28), gold, -0.45, 0.019, -1.67)
  const fallingSeed = add(new THREE.SphereGeometry(0.043, 9, 7), gold, -0.45, 0.65, -1.67)
  const damp = horizontal(new THREE.CircleGeometry(1, 52), signal(0x64acaa, 0.34), -1.75, 0.019, -1.63)
  damp.scale.set(0.82, 0.58, 1)

  const spray = new THREE.InstancedMesh(new THREE.SphereGeometry(0.025, 6, 4), water, 44)
  spray.frustumCulled = false
  plot.add(spray)
  const beamVertices = new Float32Array(5 * 3)
  const beamGeometry = new THREE.BufferGeometry()
  beamGeometry.setAttribute('position', new THREE.BufferAttribute(beamVertices, 3))
  beamGeometry.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1])
  const scanBeam = add(beamGeometry, signal(0x82e9ca, 0.15), 0, 0, 0)
  scanBeam.frustumCulled = false
  const cameraOrigin = new THREE.Vector3()

  function render({ mode, time, trial, cameraHead }) {
    const drives = mode === 'drive'
    const blocks = drives && trial.condition === 'blocked'
    const seeds = mode === 'seed'
    const waters = mode === 'water' && trial.sprays
    const inspects = mode === 'vision'
    const usesTool = mode === 'arm'
    lane.visible = drives
    rock.visible = obstacleRing.visible = blocks
    waypoint.visible = drives && !blocks
    sampleRing.visible = mode === 'soil'
    target.visible = targetRing.visible = usesTool
    target.scale.y = (usesTool && trial.condition === 'confirmed' && time > 2.65) ? 0.29 : 0.82
    inspectionPlant.visible = inspectionRing.visible = inspects
    cover.visible = inspects && trial.condition === 'blocked'
    hole.visible = holeLip.visible = seeds && time >= 1.7
    fallingSeed.visible = seeds && time >= 2.5
    fallingSeed.position.y = THREE.MathUtils.lerp(0.68, 0.054, fit(time, 2.48, 2.9))
    damp.visible = waters && time > 2.06
    damp.scale.set(0.14 + 0.71 * fit(time, 2.05, 2.9), 0.13 + 0.49 * fit(time, 2.05, 2.9), 1)
    spray.visible = waters && time >= 2 && time < 3
    if (spray.visible) {
      for (let i = 0; i < spray.count; i++) {
        const t = (i / spray.count + (time - 2) * 4) % 1
        stamp.position.set(-1.26 + (-0.72 + 0.56 * Math.sin(i * 2.4)) * t, 0.89 * (1 - t * t), -1.36 + (0.38 * Math.cos(i * 2.4) - 0.25) * t)
        const size = 0.38 + 0.65 * t
        stamp.scale.setScalar(size)
        stamp.updateMatrix()
        spray.setMatrixAt(i, stamp.matrix)
      }
      spray.instanceMatrix.needsUpdate = true
    }
    scanBeam.visible = inspects && time >= 0.65 && time < 3.3
    if (scanBeam.visible) {
      cameraHead.getWorldPosition(cameraOrigin)
      const sweepX = -0.75 + Math.sin(time * Math.PI) * 0.55
      beamVertices.set([
        cameraOrigin.x, cameraOrigin.y, cameraOrigin.z + 0.26,
        sweepX - 0.60, 0.02, 1.80,
        sweepX + 0.60, 0.02, 1.80,
        sweepX + 0.80, 0.02, 2.55,
        sweepX - 0.80, 0.02, 2.55,
      ])
      beamGeometry.attributes.position.needsUpdate = true
    }
  }

  return { render }
}
