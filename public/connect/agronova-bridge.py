#!/usr/bin/env python3
"""Relay telemetry from an existing LAN JSON endpoint to the AgroNova dashboard."""
import argparse
import getpass
import hashlib
import http.client
import ipaddress
import json
import os
import re
import ssl
import time
import urllib.error
import urllib.request

RELAY = "https://agronova-robot-relay.onrender.com"
RANGES = {
    "soilMoisturePct": (0, 100), "temperatureC": (-80, 150), "humidityPct": (0, 100),
    "nitrogenMgKg": (0, 1_000_000), "phosphorusMgKg": (0, 1_000_000),
    "potassiumMgKg": (0, 1_000_000), "batteryV": (0, 1000), "distanceCm": (0, 100_000),
}
LAN_NETWORKS = [
    ipaddress.ip_network("10.0.0.0/8"), ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
]


def read_telemetry(host, port, path):
    conn = http.client.HTTPConnection(host, port, timeout=3)
    try:
        conn.request("GET", path, headers={"Accept": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            return {}, "local_http_unreachable"
        raw = response.read(4097)
        if len(raw) > 4096:
            return {}, "invalid_telemetry"
        try:
            value = json.loads(raw)
        except (ValueError, UnicodeError):
            return {}, "invalid_telemetry"
        if not isinstance(value, dict):
            return {}, "invalid_telemetry"
        if not value:
            return {}, "awaiting_sensor_data"
        if any(
            key not in RANGES or type(reading) not in (int, float)
            or not RANGES[key][0] <= reading <= RANGES[key][1]
            for key, reading in value.items()
        ):
            return {}, "invalid_telemetry"
        return value, None
    except (OSError, http.client.HTTPException):
        return {}, "local_http_unreachable"
    finally:
        conn.close()


def publish(key, state):
    payload = json.dumps(state, separators=(",", ":")).encode()
    request = urllib.request.Request(RELAY + "/v1/device", data=payload, headers={
        "Authorization": "Bearer " + key, "Content-Type": "application/json",
    })
    with urllib.request.urlopen(request, timeout=12, context=ssl.create_default_context()) as response:
        return json.load(response).get("command")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ip", required=True, help="Exact private IPv4 address of your rover on this Wi-Fi.")
    parser.add_argument("--port", type=int, default=80, help="Existing rover HTTP port.")
    parser.add_argument("--path", default="/telemetry", help="Existing read-only JSON endpoint, e.g. /telemetry.")
    args = parser.parse_args()
    try:
        address = ipaddress.IPv4Address(args.ip)
    except ipaddress.AddressValueError:
        parser.error("--ip expects an IPv4 address")
    if not any(address in network for network in LAN_NETWORKS):
        parser.error("--ip expects a private LAN address")
    if not 1 <= args.port <= 65535 or not re.fullmatch(r"/[A-Za-z0-9_./-]{0,79}", args.path) or args.path.startswith("//"):
        parser.error("use a valid TCP port and a local endpoint path")
    key = (os.environ.get("AGRONOVA_DEVICE_KEY") or getpass.getpass("Device key from AI Calling: ")).strip().lower()
    if not re.fullmatch(r"[a-f0-9]{64}", key):
        parser.error("enter a 64-character device key from AI Calling")
    code = hashlib.sha256(("agronova operator:" + key).encode()).hexdigest()[:24]
    print(f"Robot IP: {address} | Pairing code: {code.upper()}")
    print(f"Reading http://{address}:{args.port}{args.path}. Keep this window open. Ctrl+C stops the bridge.")
    command = None
    last_notice = None
    backoff = 2.5
    while True:
        telemetry, diagnostic = read_telemetry(str(address), args.port, args.path)
        state = {"ip": str(address), "port": args.port, "label": "AgroNova LAN bridge", "source": "lan-bridge"}
        if telemetry:
            state["telemetry"] = telemetry
        if diagnostic:
            state["diagnostic"] = diagnostic
        if command:
            result = "ok" if command["action"] == "ping" or telemetry else "unavailable"
            state["ack"] = {"id": command["id"], "status": result}
        try:
            command = publish(key, state)
            notice = "Telemetry relayed." if telemetry else "Bridge connected. Robot data unavailable: " + diagnostic
            backoff = 2.5
        except (OSError, urllib.error.URLError, ValueError):
            notice = "Relay unavailable. Retrying."
            backoff = min(20, backoff * 1.7)
        if notice != last_notice:
            print(notice, flush=True)
            last_notice = notice
        time.sleep(backoff)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nBridge stopped.")
