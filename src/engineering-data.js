export const sourceLabels = {
  prototype: "Prototype photo",
  concept: "Concept board",
  design: "Documented design",
  simulation: "Simulator setting",
  pending: "Field measurement pending",
};

export const specifications = {
  drive: [
    ["Chassis", "Metal frame and four wheels", "prototype", "The photos show the wheeled base, mounted components and visible wiring."],
    ["Gear motor", "6 V DC label", "concept", "The concept labels the yellow motor with this nominal voltage. Confirm the installed motor, current and gearing at the bench."],
    ["Obstacle sensing", "Ultrasonic range sensing", "concept", "Measure the trigger distance in cm and response delay in ms. Verify stops for clear and blocked lanes."],
    ["Navigation", "GPS mapping and autonomy planned", "design", "The field lab uses an illustrative operator-selected lane and stop logic."],
    ["Dimensions and mass", "Length × width × height (mm), mass (kg)", "pending", "Measure with the tool stowed and extended. Record the configuration and payload."],
    ["Motion and power", "Speed (m/s), stopping distance (cm), battery (V and Ah), runtime (min)", "pending", "Measure over a marked lane and record the terrain, load and power configuration."],
  ],
  soil: [
    ["Soil moisture", "Moisture reading (%)", "design", "Document the calibrated moisture basis and sampling depth before comparing against a reference."],
    ["Example soil conditions", "24% dry example; 46% moist example", "simulation", "A disconnected probe is the invalid-input case. The percentages are demonstration settings."],
    ["NPK", "N, P and K recorded separately", "concept", "Record each calibrated concentration in the unit supported by the probe and reference. The examples use mg/kg for comparisons."],
    ["Ambient sensing", "Air temperature (°C) and relative humidity (% RH)", "concept", "Record the sensor reading, reference reading, time and conditions; report absolute differences in °C and percentage points."],
    ["Sensor calibration", "Sampling depth (cm), repeat count, and reference error", "pending", "Take paired readings at a fixed depth and compare dry and moist samples; label invalid or missing samples."],
  ],
  seed: [
    ["Lift and tooling", "Belt, pulley and guide rods", "prototype", "The close-up shows the linkage and slide mechanism used as the basis for the 3D drill carriage."],
    ["Drill and metering", "Drill plus seed hopper and dispenser", "concept", "The design lowers the drill, retracts it and places a seed dose at the planting point."],
    ["Illustrative planting settings", "2 cm or 4 cm target depth; one seed per dose", "simulation", "These settings show how target depth changes the carriage motion."],
    ["Placement geometry", "Actual depth and spacing (cm), drop offset (cm)", "pending", "Measure disturbed soil only after exposing the deposited seed without moving it. Compare to the chosen target."],
    ["Capacity and throughput", "Hopper capacity (g or seeds), seeds/drop, cycle time (s)", "pending", "Record the seed type and count correct, missed and extra doses."],
  ],
  water: [
    ["Delivery hardware", "Liquid tank, pump, tube and spray nozzle", "concept", "The concept includes fertilizer and liquid spraying. The simulator demonstrates water delivery based on moisture."],
    ["Decision rule", "Enable pump if valid moisture is below threshold", "design", "A reading at or above the threshold skips watering. A missing reading requests a recheck."],
    ["Illustrative inputs", "24% or 46% moisture, 35% default threshold", "simulation", "The interactive threshold can be adjusted from 15% to 55% in the simulator."],
    ["Hydraulic measurements", "Tank capacity (L), dose (mL), flow (mL/min), spray width (cm)", "pending", "Collect the nozzle output for a timed interval. Measure the coverage width and compare delivered and requested dose."],
    ["Application roadmap", "Variable-rate spraying and field calibration", "design", "Compare water use under matched conditions before reporting savings. Fertilizer and pesticide application are project objectives."],
  ],
  vision: [
    ["Observation camera", "Mounted pan-tilt camera form", "prototype", "The white mounted camera is visible. Confirm the installed camera model and output settings separately."],
    ["Review outcomes", "Visible candidate or occluded view", "simulation", "A visible plant is saved for review. An occluded view requests another frame."],
    ["Vision roadmap", "Crop, weed and disease detection; early alerts", "design", "The project proposes AI-assisted detection. Camera observation can provide frames for future validation."],
    ["Optics and responsiveness", "Resolution (px), rate (frames/s), view angle (°), latency (ms)", "pending", "Record capture settings and independently time capture-to-alert under the tested conditions."],
    ["Recognition validation", "Precision and recall per label (%)", "pending", "Use independently labeled images. Include rows with visible and hidden plants, and report the count for every class."],
  ],
  arm: [
    ["Tool mount", "Articulated linkage and ribbed attachment", "prototype", "The green attachment, linkage and joint housings are visible in the build photos."],
    ["Gating", "Operator confirms target before tool motion", "simulation", "An unconfirmed target keeps the arm parked."],
    ["Intended use", "Targeted weed handling or removal concept", "design", "The camera and arm are treated as separate functions that could be paired after review and validation."],
    ["Mechanical limits", "Reach (cm), joint travel (°), load (g), cycle time (s)", "pending", "Measure workspace and clearance on the physical build before confirming operating limits."],
    ["Repeatability", "Confirmed completions and held commands (%)", "pending", "Use a marked target and record permitted/held cycles, completion and final stow state."],
  ],
  log: [
    ["Controller", "ESP32 labeled in the concept", "concept", "Confirm the installed board variant, power and communication interfaces before publishing pin-level details."],
    ["Remote interface", "Web and mobile monitoring/control concept", "design", "The proposed interface groups plot readings, observations and tool outcomes."],
    ["Event fields", "Run ID, point, time, reading and unit, command, state and outcome", "design", "Also include skip/error reason and an optional photo reference. Retain GPS source when mapping is available."],
    ["Simulation timing and log", "6.4 s illustrative trial; session CSV export", "simulation", "The playback duration is for the website. The CSV records completed sample trials or their hold/skip outcomes."],
    ["Communication and impact", "Latency (ms), record completeness (%), duplicate rate (%), labor (min)", "pending", "Compare recorded results with controller events under repeatable connectivity conditions. Benchmark labor for the same task and plot."],
  ],
};

const lowerFirst = value => value[0].toLowerCase() + value.slice(1);

const share = (name, a, b, example, protocol) => ({
  name, a, b, example, protocol, kind: "share", unit: "%", whole: true,
  formula: `${a} ÷ ${lowerFirst(b)} × 100`,
});
const mean = (name, a, b, unit, example, protocol) => ({
  name, a, b, example, protocol, kind: "quotient", unit, wholeB: true,
  formula: `${a} ÷ ${lowerFirst(b)}`,
});
const quotient = (name, a, b, unit, example, protocol) => ({
  name, a, b, example, protocol, kind: "quotient", unit,
  formula: `${a} ÷ ${lowerFirst(b)}`,
});
const reduction = (name, a, b, example, protocol) => ({
  name, a, b, example, protocol, kind: "reduction", unit: "%",
  formula: `(${b} − ${lowerFirst(a)}) ÷ ${lowerFirst(b)} × 100`,
});
const relativeError = (name, a, b, example, protocol) => ({
  name, a, b, example, protocol, kind: "relative-error", unit: "%",
  formula: `|${a} − ${lowerFirst(b)}| ÷ ${lowerFirst(b)} × 100`,
});

export const measurements = {
  drive: [
    share("Route completion", "Completed work points", "Planned work points", [18, 20], "Mark the planned work points on the test lane and count the points reached under the defined arrival tolerance."),
    share("Obstacle stop rate", "Stops within the acceptance zone", "Blocked-lane trials", [9, 10], "Place representative obstacles and count successful stops before the marked limit."),
    quotient("Mean travel speed", "Travel distance (m)", "Travel duration (s)", "m/s", [8, 24], "Use a measured lane and record elapsed travel time with the load and surface noted."),
    mean("Mean lateral path deviation", "Sum of absolute offsets (cm)", "Checkpoints", "cm", [48, 12], "Measure perpendicular distances from the marked path at fixed checkpoints."),
  ],
  soil: [
    share("Valid sample rate", "Samples passing validity checks", "Attempted samples", [19, 20], "Count every sampling attempt, including disconnected inputs and rejected readings."),
    mean("Moisture mean absolute error", "Sum of absolute errors (percentage points)", "Paired readings", "pp", [14, 8], "For each pair, subtract the reference moisture reading on the same measurement basis and take the absolute difference."),
    mean("NPK mean absolute error", "Sum of absolute errors (mg/kg)", "Paired readings", "mg/kg", [56, 8], "Calculate once for each nutrient. Compare calibrated readings with the matching nitrogen, phosphorus or potassium reference."),
    mean("Temperature mean absolute error", "Sum of absolute errors (°C)", "Paired readings", "°C", [5.2, 8], "Record readings at the same place and time as the temperature reference."),
    mean("Humidity mean absolute error", "Sum of absolute errors (percentage points)", "Paired readings", "pp", [21, 10], "Compare relative humidity readings against paired reference readings. Report absolute differences in percentage points."),
  ],
  seed: [
    share("Correct seed dose rate", "Dosages matching the seed count", "Attempted planting points", [17, 20], "Count every planned planting point and record the seeds actually delivered, including empty or double doses."),
    share("Depth within tolerance", "Placements inside depth tolerance", "Measured placements", [16, 20], "Set the acceptable range before testing, then measure where the seed landed."),
    mean("Mean seed depth", "Sum of measured depths (cm)", "Measured placements", "cm", [39, 10], "Measure depth from the original soil surface to the deposited seed."),
    mean("Mean spacing error", "Sum of absolute spacing errors (cm)", "Measured seed gaps", "cm", [12, 9], "Measure consecutive seed gaps and compare each gap to the target spacing."),
    share("Missed planting rate", "Points with no seed", "Attempted planting points", [2, 20], "Count empty points separately from multi-seed doses and inaccurate placements."),
  ],
  water: [
    share("Correct irrigation decisions", "Decisions matching the reference rule", "Decision trials", [11, 12], "Include below-threshold, equal-to-threshold, above-threshold and missing-reading cases."),
    reduction("Water savings versus baseline", "Rover water volume (L)", "Baseline water volume (L)", [12, 16], "Compare the same planted area, crop and observation period. A negative result means the rover used more water."),
    reduction("Liquid input savings versus baseline", "Rover liquid input (L)", "Baseline liquid input (L)", [3.2, 4], "Compare the same area and treatment objective. For diluted inputs, log concentration as well as delivered volume."),
    quotient("Measured nozzle flow", "Collected liquid (mL)", "Collection duration (min)", "mL/min", [360, 2], "Collect at the nozzle for a measured duration and note pump settings."),
    relativeError("Absolute dose error", "Delivered volume (mL)", "Requested volume (mL)", [91, 100], "Compare measured output with the intended dose. The target must be greater than zero."),
  ],
  vision: [
    share("Detection precision", "Correct positive detections", "All positive detections", [36, 40], "For a single class, count correct detections and all positive detections, including false alarms."),
    share("Detection recall", "Correct positive detections", "All labeled positives", [36, 45], "Use independent labels for one crop, weed or disease class. Count all actual positives, including missed detections."),
    mean("Mean observation latency", "Sum of capture-to-result times (ms)", "Timed frames", "ms", [2400, 20], "Timestamp the input frame and review result, then sum their delays across frames."),
  ],
  arm: [
    share("Completed tool cycles", "Successful confirmed cycles", "Confirmed commands", [9, 10], "Verify the tool reaches the agreed target and returns to its stowed position."),
    share("Hold compliance", "Unconfirmed commands held", "Unconfirmed commands", [8, 8], "Count how often the tool remains parked when there is no operator confirmation."),
    mean("Mean tool cycle time", "Sum of cycle times (s)", "Timed cycles", "s", [24, 8], "Time each allowed sequence from command to return to the travel position."),
  ],
  log: [
    share("Record completeness", "Complete records", "Expected records", [48, 50], "Compare the field log to a reference event list and confirm each required reading or outcome field."),
    share("Duplicate event rate", "Duplicate records", "Received records", [1, 50], "Use run IDs and event IDs to identify repeated entries in the log after reconnecting."),
    mean("Mean record latency", "Sum of event-to-record times (ms)", "Timed records", "ms", [4550, 20], "Match event and visible record timestamps under the tested network conditions."),
    reduction("Labor time savings versus baseline", "Rover-assisted labor (min)", "Baseline labor (min)", [24, 40], "Compare operator time for the same completed tasks and plot size. Include setup and intervention time in both cases."),
  ],
};
