# Temporal workflow: Messenger inbound message -> AI reply

## What Temporal does

When a step fails, Temporal retries it. When the process crashes, the workflow resumes from the last saved step instead of starting over. Temporal calls this durable execution, and it is open source (MIT).

## The process

Process: handling one incoming Meta Messenger webhook message and answering it.
Code: `src/server/messengerService.ts` (`processMetaMessengerWebhookPayload`) with
helpers in `src/server/channelAdapters.ts`, `src/server/businessAiAssignment.ts`,
`src/server/platformAiManager.ts` and `src/server/superAdminSystem.ts`.

### Steps as activities

1. **resolveMessengerPage** - `findConnectionByPageId('messenger', pageId)`.
   Absorbs transient Firestore errors while looking up the store for the page.
   The stored encrypted page token is removed before the result is saved.
2. **checkDuplicateEvent** - `isWebhookEventHandled(eventKey)`.
   Absorbs read errors on the dedup marker (Meta retries the same event).
3. **loadStoreContext** - `getStoreContext(businessId)`.
   Absorbs Firestore read errors or timeouts on store products, knowledge and AI settings.
4. **loadConversation** - `getBusinessMessengerInbox(businessId)`.
   Absorbs Firestore read errors while loading the conversation history and
   checking whether the event already has a reply.
5. **checkReplyQuota** - `enforceBusinessSubscription(businessId, 'ai_reply')`.
   Absorbs Firestore read errors on the store subscription and plan limits.
6. **generateReply** - `buildGroundedSystemInstruction` +
   `runAssignedBusinessAiChat`, falling back to `runPlatformAiChat`.
   Absorbs provider rate limits, 5xx answers and network timeouts from the LLM API.
7. **sendReply** - `recordAndSendMessengerReply`.
   Absorbs network errors and Meta Graph API 5xx/timeout errors while sending the reply.
8. **markEventHandled** - `registerWebhookEventId(eventKey)`.
   Absorbs write errors on the dedup marker so the event is not processed twice.

Each activity is retried by the workflow's retry policy (1 second initial interval,
backoff coefficient 2, maximum 5 attempts, 2 minutes start-to-close timeout).

## Files

- `temporal/workflows.mjs` - the deterministic workflow `messengerInboundWorkflow`.
  It imports only `@temporalio/workflow`, runs the eight activities in order through
  `proxyActivities` and holds the retry policy.
- `temporal/activities.mjs` - the activities. Each one calls an existing exported
  server function and returns only plain fields (no tokens or encrypted credentials).
- `temporal/worker.mjs` - the worker on task queue `messenger-ai-replies`.
  It connects with `NativeConnection.connect` and `Worker.create`.
- `temporal/start.mjs` - the starter. It creates a `Client` and starts one workflow
  with a sample Messenger webhook payload, then prints the result.
- `temporal/server.mjs` - a local Temporal server with its Web UI, for development
  only. Workflow history stays in memory.
- `temporal/check.mjs` - the `node:test` check. It runs the workflow on a local test
  server with stand-in activities that call no real service. `sendReply` throws once
  and is retried, and the test asserts that the workflow completed and the activity
  ran twice.

## How to run it

Open three terminals in the project folder:

```bash
npm run temporal:server   # terminal 1: local server and Web UI at http://localhost:8233
npm run temporal:worker   # terminal 2: the worker that runs the activities
npm run temporal:start    # terminal 3: starts one workflow
```

Then open http://localhost:8233 to see the workflow, each step, its result and any
retries. `temporal:start` runs the real steps, including any real API calls they make
(Meta Graph API, Firestore and the AI provider). You can pass your own payload as a
JSON argument, or set `META_PAGE_ID` and `SAMPLE_MESSAGE`:

```bash
META_PAGE_ID=123456789 SAMPLE_MESSAGE="هل المنتج متوفر؟" npm run temporal:start
```

Run the check with:

```bash
npm run temporal:test
```

## Idempotency keys

A retry can repeat a step, so any step that calls an API with an idempotency key
should receive one:

- `sendReply` calls the Meta Send API, which has no idempotency key field. A retry
  after a timeout can send the same reply twice. The inbox stores the Meta message
  id (`externalMessageId`) as the message `idempotencyKey`. If you route this step
  through your own send API, pass the webhook `eventKey` there.
- `markEventHandled` uses the webhook `eventKey` (`messenger:mid:<mid>` or a stable
  hash of page, sender, timestamp and text). `registerWebhookEventId` creates the
  marker only if it is absent, so repeating it is safe.
- `generateReply` has no side effect other than AI usage records. A retry can call
  the LLM again and record usage once more.

## Notes

- The app's code does not use the workflow yet. The existing HTTP routes still call
  `processMetaMessengerWebhookPayload` directly. The workflow runs only when you
  start it with `npm run temporal:start`.
- Learn to write your own workflow with Temporal's TypeScript tutorials:
  https://learn.temporal.io/getting_started/typescript/
