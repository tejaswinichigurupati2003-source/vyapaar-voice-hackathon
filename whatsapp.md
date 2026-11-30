# Implement Two-Way WhatsApp Voice Integration

Implement a two-way voice interaction system through WhatsApp for the existing application.

## Objective
Allow users to send voice notes to our WhatsApp Business account. The application should process the voice message, understand the user's intent, execute the required actions using our existing backend/database methods, and respond with a generated voice note on WhatsApp.

## Workflow
1. Receive incoming WhatsApp messages through a webhook.
2. Detect incoming audio/voice-note messages and retrieve the media file.
3. Transcribe the audio into text using an STT service.
4. Pass the transcription, conversation context, and relevant user context to the LLM.
5. Let the LLM determine the required action and call existing backend methods/tools to perform it.
6. Validate arguments and permissions before executing any database modifications. Require confirmation for destructive or sensitive actions.
7. Generate a natural, concise response describing the result using a TTS service.
8. Convert the generated audio into WhatsApp-compatible voice-note format.
9. Upload the audio and send it back to the user through the WhatsApp Business API.
10. Handle errors gracefully and send a voice response explaining failures when possible.

## Implementation Constraints
- Explore the existing codebase and architecture before making changes.
- Reuse existing database operations, service methods, authentication, user models, and AI infrastructure wherever possible.
- Do not duplicate existing business logic or directly expose unrestricted database access to the LLM.
- Associate WhatsApp phone numbers with existing users securely.
- Implement webhook verification and appropriate security checks.
- Handle asynchronous processing for audio/transcription/TTS so webhook requests don't block.
- Implement retries, logging, error handling, and idempotency to avoid duplicate actions when webhook events are retried.
- Keep API keys and tokens in environment variables/secrets management.
- Keep the integration modular so STT, LLM, and TTS providers can be changed independently.

## Deliverables
- Working WhatsApp webhook integration for incoming voice notes.
- Audio download, transcription, agent/tool execution, and TTS pipeline.
- Outgoing WhatsApp voice-note delivery.
- User-phone-number association and consent handling.
- Environment variable documentation and setup instructions.
- Tests for the end-to-end workflow and critical failure cases.
- Minimal changes to existing architecture.

First inspect the codebase, identify the best integration points, then implement the feature. Do not merely provide a plan—make the code changes and ensure the integration works with the existing application.
