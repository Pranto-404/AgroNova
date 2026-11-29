export const operations = [
  {
    id: "drive", name: "Navigation", verb: "Scout the plot", title: "Move down a field lane",
    detail: "The wheeled chassis carries the tool modules between work points. In this simulation, a clear lane allows the rover to advance, while an obstacle makes it stop before the next point.",
    evidence: "Prototype chassis · Navigation concept", hardware: "Drive motors, metal chassis, proposed distance sensor",
    input: "Lane clearance", output: "Arrival or obstacle stop",
    control: { label: "Lane condition", choices: [["clear", "Clear lane"], ["blocked", "Obstacle in lane"]] },
    checkpoints: [
      ["Plan", "Select a work point", "The operator chooses a lane and identifies the first work point."],
      ["Scan", "Check the lane ahead", "The simulated range check determines whether the planned path is clear."],
      ["Drive", "Advance or brake", "With a clear path the wheels turn toward the point. An obstacle makes the rover stop short."],
      ["Park", "Record the mobility result", "The work point or stop event is available for the field log."],
    ],
  },
  {
    id: "soil", name: "Soil sensing", verb: "Sample the soil", title: "Take a soil reading",
    detail: "The sensor design combines a soil probe for moisture and NPK with separate air temperature and humidity sensing. The example tests moisture validity before passing the reading to irrigation logic.",
    evidence: "Documented sensor design", hardware: "Moisture and NPK probe concept, temperature and humidity sensor",
    input: "Probe reading", output: "Moisture reading or retry",
    control: { label: "Sample condition", choices: [["dry", "Dry soil · 24%"], ["moist", "Moist soil · 46%"], ["invalid", "Probe disconnected"]] },
    checkpoints: [
      ["Position", "Park before sampling", "The drive pauses so the probe can make contact at a single location."],
      ["Lower", "Bring the probe into contact", "The probe lowers vertically toward the soil surface."],
      ["Read", "Check measurement validity", "Read the sample or flag a disconnected probe. Calibration would be required for field readings."],
      ["Lift", "Retract and report", "The probe returns to its travel position and the reading or fault gets recorded."],
    ],
  },
  {
    id: "seed", name: "Seeding", verb: "Drill and sow", title: "Place a seed at the work point",
    detail: "A belt-driven carriage lowers a rotating drill. Once it clears the opening, the seed metering mechanism releases a seed dose at the point. Change the target depth to see the carriage travel.",
    evidence: "Prototype slide assembly · Seeding design", hardware: "Belt, pulley, guide rods, drill and hopper",
    input: "Planting point and target depth", output: "Seed placement event",
    control: { label: "Example target depth", choices: [["shallow", "Shallow · 2 cm"], ["deep", "Deep · 4 cm"]] },
    checkpoints: [
      ["Align", "Align the drill", "The rover parks and the selector locks the example target depth."],
      ["Drill", "Open a planting hole", "The auger turns as the carriage advances toward the target depth."],
      ["Drop", "Release the seed dose", "The auger retracts and the metering gate lets a seed fall into the opening."],
      ["Finish", "Confirm the placement", "The tools return to their transport position and the dose event is logged."],
    ],
  },
  {
    id: "water", name: "Irrigation", verb: "Decide whether to water", title: "Water only when the reading calls for it",
    detail: "Compare a valid moisture sample with the example threshold. Toggle the reading and change the threshold to see when the nozzle sprays, stays idle, or requests a new reading.",
    evidence: "Documented liquid application design", hardware: "Tank, pump, hose and nozzle",
    input: "Moisture and configured threshold", output: "Water, skip or recheck",
    control: { label: "Moisture input", choices: [["dry", "24% · Dry"], ["moist", "46% · Moist"], ["invalid", "No reading"]] },
    checkpoints: [
      ["Read", "Load the soil sample", "The simulated controller receives the selected moisture value and threshold."],
      ["Compare", "Check the irrigation rule", "A valid reading below the threshold calls for water. A missing reading blocks the pump."],
      ["Apply", "Actuate the nozzle or hold", "The nozzle runs for the simulated dose if watering is needed. Watch the ground footprint."],
      ["Log", "Record the outcome", "The controller stops the pump and records water applied, skipped or recheck requested."],
    ],
  },
  {
    id: "vision", name: "Crop observation", verb: "Inspect a crop", title: "Review a camera observation",
    detail: "The mounted camera gives the operator a view of plants and soil. This example shows a visible candidate or a blocked view so you can see why the next decision needs operator review.",
    evidence: "Prototype camera · Recognition validation pending", hardware: "Mounted pan-tilt camera and review interface",
    input: "Illustrative camera view", output: "Review candidate or retake request",
    control: { label: "Scene visibility", choices: [["visible", "Visible plant"], ["blocked", "Occluded plant"]] },
    checkpoints: [
      ["Aim", "Orient the camera", "The camera head moves toward the inspection area."],
      ["Scan", "Sweep across the crop row", "The 3D view cone indicates the portion of the row being inspected."],
      ["Review", "Check visibility", "A visible plant becomes a review candidate. An occluded view requests another look."],
      ["Capture", "Save the observation", "The example record contains the observation outcome for the operator."],
    ],
  },
  {
    id: "arm", name: "Tool arm", verb: "Handle a marked target", title: "Move the arm through a tool cycle",
    detail: "The photographed articulated arm carries a front attachment. In this guided example the arm lowers toward a marked target only after operator confirmation, then returns to its parked pose.",
    evidence: "Prototype arm · Targeted removal concept", hardware: "Rotating base, arm linkage, end attachment",
    input: "Operator confirmation", output: "Tool cycle or held position",
    control: { label: "Target review", choices: [["confirmed", "Target confirmed"], ["held", "Awaiting confirmation"]] },
    checkpoints: [
      ["Identify", "Align with the selected target", "The reviewed point is marked in front of the tool arm."],
      ["Gate", "Check operator confirmation", "An unconfirmed point keeps the arm parked."],
      ["Actuate", "Lower and operate the attachment", "A confirmed point allows the modeled linkage to approach and tilt the attachment."],
      ["Stow", "Return the arm to travel position", "The arm retracts and the pass records the result."],
    ],
  },
  {
    id: "log", name: "Field log", verb: "Review the record", title: "Collect what every task did",
    detail: "The project dashboard concept lets a reviewer inspect readings, observed outcomes and task events together. Run other lab operations to add records, then export this session as a CSV.",
    evidence: "Documented dashboard concept", hardware: "Proposed controller-to-dashboard data path",
    input: "Completed simulator sessions", output: "Reviewable event history",
    control: null,
    checkpoints: [
      ["Collect", "Gather completed task events", "Each finished trial contributes a named result and its input."],
      ["Package", "Build the field record", "The simulator groups the operation and outcome into a readable row."],
      ["Review", "Review the trial outcomes", "Check successful, skipped and held operations while keeping sample data distinguishable."],
      ["Export", "Download the session", "Use the CSV button below to take the current session records with you."],
    ],
  },
];

export const systems = [
  { name: "Mobility platform", type: "Prototype hardware", operation: "drive", detail: "A four-wheel metal tray holds the electronics, camera and front arm. The project concept adds obstacle sensing and GPS mapping for future navigation work.", components: "Metal chassis · four geared wheels · motor driver · proposed obstacle sensor", flow: "Operator command or planned lane → drive controller → motor output", verify: "Confirm repeatable stopping on a clear and a blocked test lane." },
  { name: "Soil & environment", type: "Design", operation: "soil", detail: "Moisture influences irrigation. NPK and ambient measurements give the operator context. A disconnected probe or unstable sample needs a retry.", components: "Soil moisture/NPK probe · air temperature/humidity sensors", flow: "Probe and ambient sensors → validity and calibration check → sample record", verify: "Compare readings against reference samples across soil textures and moisture levels." },
  { name: "Drill & seed dispenser", type: "Prototype mechanism + design", operation: "seed", detail: "The photographed belt and guide rods provide the movement concept for a drill carriage. The seeding design adds a drill and a metered hopper.", components: "Guide rods · belt and pulley · auger · hopper and metering gate", flow: "Plant point → lower carriage → open hole → retract and drop seed", verify: "Measure placement depth, seed count and spacing across repeated passes." },
  { name: "Liquid delivery", type: "Design", operation: "water", detail: "The tank, pump and nozzle represent the project's liquid application path. The lab demonstrates moisture-gated water delivery. Variable-rate spraying remains on the roadmap.", components: "Tank · tubing · pump · nozzle", flow: "Valid sample and threshold → irrigation rule → pump and nozzle", verify: "Measure delivered volume and repeatability before field calibration." },
  { name: "Camera & crop review", type: "Prototype camera + planned detection", operation: "vision", detail: "The white mounted camera is visible on the rover. Image-based crop disease and weed detection would need local images and field validation.", components: "Mounted camera · observation pipeline · proposed review interface", flow: "Camera frame → visibility check → observation for operator review", verify: "Test capture and visibility under shade, occlusion and uneven lighting." },
  { name: "Arm & tool mount", type: "Prototype hardware", operation: "arm", detail: "The olive linkage and green end attachment are visible on the build. A targeted removal sequence is modeled as an operator-confirmed concept.", components: "Actuated joints · linked arm · ribbed end attachment", flow: "Reviewed target → confirmation → linkage and tool movement", verify: "Check clearance, reach and repeatable movement with the chassis stationary." },
  { name: "Control unit & dashboard", type: "Design", operation: "log", detail: "The supplied concept labels an ESP32 control unit and web/mobile interfaces. The design connects sensor checks, actuations and observations to an operator-facing event history.", components: "ESP32 design · local control logic · web/mobile dashboard concept", flow: "Readings and task events → controller decisions → field log and operator review", verify: "Demonstrate event recovery and ordering across a connection interruption." },
];

export const defaultSettings = { drive: "clear", soil: "dry", seed: "shallow", water: "dry", vision: "visible", arm: "confirmed", threshold: 35 };
export const sampleMoisture = value => ({ dry: 24, moist: 46 }[value] ?? null);

export function getTrial(id, settings, eventCount = 0) {
  const { threshold } = settings;
  const condition = settings[id];
  const moisture = sampleMoisture(condition);
  const depth = condition === "deep" ? 4 : 2;
  const sprays = id === "water" && moisture !== null && moisture < threshold;
  const outputs = {
    drive: condition === "blocked"
      ? { input: "Obstacle in sample lane", result: "Stopped before obstacle", tone: "hold" }
      : { input: "Clear sample lane", result: "Arrived at work point", tone: "pass" },
    soil: moisture === null
      ? { input: "Probe disconnected", result: "Invalid reading · retry requested", tone: "hold" }
      : { input: "Probe connected", result: `${moisture}% sample moisture`, tone: "pass" },
    seed: { input: `${depth} cm example depth`, result: "One seed placed in simulation", tone: "pass" },
    water: {
      input: `${moisture === null ? "No reading" : `${moisture}% moisture`} / ${threshold}% threshold`,
      result: moisture === null ? "Pump held · recheck reading" : sprays ? "Water delivered in simulation" : "Water skipped · moisture sufficient",
      tone: sprays ? "pass" : "hold",
    },
    vision: condition === "blocked"
      ? { input: "Occluded camera view", result: "Retake requested", tone: "hold" }
      : { input: "Visible plant", result: "Candidate saved for review", tone: "pass" },
    arm: condition === "held"
      ? { input: "Awaiting operator confirmation", result: "Arm held in parked position", tone: "hold" }
      : { input: "Operator confirmed target", result: "Tool reached target and returned", tone: "pass" },
    log: { input: `${eventCount} completed ${eventCount === 1 ? "trial" : "trials"}`, result: eventCount ? "Session records ready to export" : "Run a field trial to add a record", tone: eventCount ? "pass" : "hold" },
  };
  const traces = {
    drive: condition === "blocked" ? "Path blocked → brake before the work point" : "Path clear → advance toward the work point",
    soil: moisture === null ? "Missing reading → repeat the sample" : `Valid example reading → ${moisture}% moisture`,
    seed: `Target depth ${depth} cm → drill travel → one seed dose`,
    water: moisture === null ? "Invalid sample → pump interlock" : `${moisture}% ${sprays ? "<" : "≥"} ${threshold}% → ${sprays ? "enable pump" : "keep pump idle"}`,
    vision: condition === "blocked" ? "View blocked → return for another frame" : "Plant visible → save for operator review",
    arm: condition === "held" ? "Unconfirmed target → hold position" : "Confirmed target → permit tool movement",
    log: `${eventCount} completed ${eventCount === 1 ? "trial" : "trials"} → session history`,
  };
  return { ...outputs[id], condition, depth, sprays, trace: traces[id] };
}
