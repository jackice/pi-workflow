# H7-02 Real-Model Start Status

## Authorization

User authorized:

- `openai-codex/gpt-6-luna`
- `openai-codex/gpt-6.1-sol`

## Smoke attempt

Evidence: `h7-02/smoke.json`, per-model session output.

Both RPC prompts were accepted, but both model responses ended with:

- `stopReason: error`
- `provider_transport_failure`
- `WebSocket error`
- connect timeout to `104.244.46.244:443` / `2001::6ca0:a593:443`

No assistant text, zero usage/cost recorded.

## Fixture execution

No H7-02 fixed fixture or routing evaluation was run, because the provider transport check failed before a model response.

## Status

H7-02: **NOT_RUN** (`provider_transport_failure`).

Do not reduce the fixture denominator or treat the RPC acceptance as model success. Retry requires provider connectivity/proxy/auth repair; then rerun smoke before the real fixtures.
