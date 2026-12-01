// =====================================================================
//  AgroNova robot configuration
//  Change the pin numbers here to match YOUR wiring. Everything else
//  (Wi-Fi, broker, camera address) is set from the phone setup portal,
//  so you never need to put passwords in the code.
// =====================================================================
#pragma once

// ---------- Identity & setup portal ----------
#define FIRMWARE_VERSION      "1.0.0"
#define MDNS_NAME             "agronova"            // panel at http://agronova.local
#define ROBOT_AP_NAME         "agromonitor"         // the robot's own hotspot (always on)
#define ROBOT_AP_PASSWORD     "12345678"            // at least 8 characters
#define ROBOT_AP_ALWAYS_ON    true                  // keep the hotspot after joining internet Wi-Fi
#define SETUP_PORTAL_SECONDS  0                     // 0 = keep the setup page open until Wi-Fi is set
#define WIFI_RESET_PIN        0                     // hold the BOOT button 5 s to forget Wi-Fi
#define DEFAULT_DASHBOARD_URL "https://agronova-rover.vercel.app/dashboard.html"

// ---------- Cloud broker (online mode) ----------
// The public HiveMQ broker is free and needs no account. Commands are signed
// with the robot key, so other people on the broker cannot drive your robot.
// For a private broker (HiveMQ Cloud free tier), set it in the setup portal.
#define DEFAULT_MQTT_HOST     "broker.hivemq.com"
#define DEFAULT_MQTT_PORT     1883                  // 8883 = TLS (for HiveMQ Cloud)
#define STATE_INTERVAL_MS     1000                  // how often live data is sent

// ---------- Local control ----------
#define WEBSOCKET_PORT        81
#define LOCAL_ALLOW_UNSIGNED  true   // true: anyone on your Wi-Fi can use the robot panel

// ---------- Wheels: dual H-bridge (L298N / BTS7960 / TB6612) ----------
// Left side = both left wheels in parallel, right side = both right wheels.
#define WHEEL_L_IN1   26
#define WHEEL_L_IN2   27
#define WHEEL_L_PWM   14     // ENA. Use -1 if the driver has no enable pin (jumper fitted)
#define WHEEL_R_IN1   25
#define WHEEL_R_IN2   33
#define WHEEL_R_PWM   32     // ENB
#define WHEEL_L_INVERT false // flip if a side drives backwards
#define WHEEL_R_INVERT false
#define WHEEL_MIN_DUTY 90    // 0..255: lowest duty that still turns the motors
#define DRIVE_TIMEOUT_MS 700 // dead-man: stop if no drive command arrives in time

// ---------- Drill: stepper for vertical travel (A4988 / DRV8825 / TB6600) ----------
#define DRILL_STEP_PIN   18
#define DRILL_DIR_PIN    19
#define DRILL_EN_PIN     23   // -1 if not wired
#define DRILL_DOWN_DIR   HIGH // flip to LOW if "Drill down" moves up
#define DRILL_STEPS_FULL 3200 // steps from top to full depth
#define DRILL_STEP_US    600  // microseconds per step (smaller = faster)
#define DRILL_TOP_SWITCH -1   // GPIO of the top limit switch (to GND), -1 if none

// ---------- Relays / MOSFETs (DC motors and pump) ----------
#define RELAY_ACTIVE_LOW true  // most blue relay boards switch ON with LOW
#define AUGER_PIN   5          // drill/auger spin motor
#define PUMP_PIN    13         // water / fertiliser pump
#define BRUSH_PIN   2          // weeding brush motor

// ---------- Servos ----------
// PCA9685 16-channel board on I2C is recommended for the arm (frees GPIOs and
// gives stable 50 Hz). Set ARM_USE_PCA9685 false to drive servos from GPIOs.
#define ARM_USE_PCA9685  true
#define PCA9685_ADDR     0x40
#define SERVO_BASE_CH     0    // PCA channel (or GPIO when ARM_USE_PCA9685 is false)
#define SERVO_SHOULDER_CH 1
#define SERVO_ELBOW_CH    2
#define SERVO_GRIP_CH     3
#define SERVO_SEED_CH     4    // seed metering servo
#define SEED_CLOSED_DEG   10
#define SEED_OPEN_DEG     70
#define SEED_OPEN_MS      350
#define SERVO_MIN_US      500
#define SERVO_MAX_US      2500

// ---------- Sensors ----------
// 3-probe RS485 soil sensor (moisture, temp, EC, pH, N, P, K) through a MAX485 module.
#define SOIL_RS485_ENABLED true
#define SOIL_RX_PIN   16       // MAX485 RO
#define SOIL_TX_PIN   17       // MAX485 DI
#define SOIL_DE_PIN   4        // MAX485 DE + RE tied together
#define SOIL_BAUD     4800     // most of these sensors ship at 4800 (some 9600)
#define SOIL_ADDRESS  0x01
// Register layout of the common 7-in-1 sensor: 0 moisture x0.1 %, 1 temperature x0.1 C,
// 2 EC uS/cm, 3 pH x0.1, 4 N, 5 P, 6 K mg/kg. Check your sensor's sheet.
#define SOIL_FIRST_REG 0x0000

#define DHT_ENABLED   true
#define DHT_PIN       15
#define DHT_TYPE      DHT22    // DHT11 or DHT22

#define ULTRASONIC_ENABLED true
#define ULTRA_TRIG_PIN 12
#define ULTRA_ECHO_PIN 35      // use a resistor divider: HC-SR04 echo is 5 V
#define OBSTACLE_STOP_CM 20    // forward driving stops closer than this (0 = off)

#define BATTERY_ADC_PIN   34   // -1 if not wired
#define BATTERY_DIVIDER   4.0  // e.g. 30k/10k divider = 4.0
#define BATTERY_CALIBRATE 1.00 // tweak until it matches a multimeter

// ---------- LCD 16x2 with I2C backpack ----------
#define LCD_ENABLED  true
#define LCD_ADDR     0x27      // some boards use 0x3F
#define I2C_SDA      21
#define I2C_SCL      22

// ---------- Automatic watering ----------
#define AUTO_PUMP_MS       4000   // water for this long when the soil is dry
#define AUTO_COOLDOWN_MS   60000  // then wait before checking again
