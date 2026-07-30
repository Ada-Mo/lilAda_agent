# Working-chain backup — 2026-07-30

This branch backs up the source files used by the currently working lilAda chain.
Generated builds, runtime logs, local `.env` files, API tokens, Wi-Fi passwords,
MQTT passwords, SSH passwords, and private certificates are intentionally excluded.

## Components

- `firmware/arcs-mini/`: ARCS Mini wake-up, Whisper, Claude bridge, camera capture,
  RGB565-to-JPEG support, and their build/configuration files.
- `server/whisper-asr/`: Whisper HTTP service, nginx configuration, systemd unit,
  requirements, and installer.
- `gateway/`: public HTTP/WebSocket gateway.
- `windows-agent/`: Windows Claude agent and MQTT robot-control tool.
- `scripts/`, `nginx/`, `systemd/`, `docs/`: deployment and operations material.
- `esp32/esp32_dual_motor/`: Arduino Wi-Fi/MQTT dual-motor controller.
- `archive/mqtt-mcp-stage1/`: earlier standalone MQTT MCP prototype.

## Current chain

```text
ARCS Mini wake-up
  -> microphone/WAV
  -> Whisper ASR
  -> Gateway
  -> Windows Claude agent
  -> reply/TTS

Claude robot command
  -> Windows agent robot tool
  -> MQTT over TLS
  -> ESP32
  -> dual motor controller

ARCS Mini camera
  -> GC0328/DVP RGB565
  -> camera bridge
  -> JPEG
```

## Restore configuration

Create local configuration files from:

- `gateway/.env.example`
- `windows-agent/.env.example`
- `server/whisper-asr/deploy/whisper-asr.env.example`

Before flashing the ESP32, replace the `YOUR_*` placeholders in
`esp32/esp32_dual_motor/esp32_dual_motor_test.ino`.

Never commit the resulting credentials.
