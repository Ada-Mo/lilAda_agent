# Whisper ASR Service

Independent FastAPI service for ARCS Mini raw WAV transcription.

## API

`POST /v1/asr/transcribe`

Required headers:

- `Authorization: Bearer TOKEN`
- `X-Device-Id: arcs-mini-01`
- `Content-Type: audio/wav`

## Server install

```bash
cd Whisper-ASR-Service
sudo bash deploy/install.sh
```

The service listens only on `127.0.0.1:8001`. Nginx exposes the public HTTPS
route.

## Test

```bash
curl -X POST https://adamo-lab.xyz/v1/asr/transcribe \
  -H "Authorization: Bearer TOKEN" \
  -H "X-Device-Id: arcs-mini-01" \
  -H "Content-Type: audio/wav" \
  --data-binary @test.wav
```
