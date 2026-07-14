# Deferred work

A running log of things we deliberately left for later. Whenever we ship a fix
that leaves a known gap, take a shortcut, or spot something that should change
but is out of scope right now, add it here with enough context to act on later.

Format per item: what, why deferred, where in the code, and the fuller fix.
Newest at the top. Check items off when done (keep the line, mark it `[x]`).

---

## Open

### [ ] Server-side answer persistence / resumable generation
- **What:** When a student refreshes or navigates away mid-generation, the answer
  they were watching is lost. Today we only refund the credit (see below), so
  they are not charged, but they still have to ask again.
- **Why deferred:** The nicer behavior (the answer keeps generating server-side,
  is saved, and simply appears on reload) needs server-side message persistence,
  which does not exist yet. Answers are currently persisted only by the client in
  `finalize()` (`frontend/src/App.tsx`), never by the server. That is a real
  change (save the assistant message in the DB from the route, reconcile message
  ids with the client) and was out of scope for the immediate fix.
- **Where:** `backend/src/ai.ts` `/chat` and `/chat/stream`; would add a
  server-side save + a client reconciliation on load.
- **Fix:** Generate to completion server-side even after the client disconnects,
  persist the assistant message, and have the reloaded client show it. Then the
  refund-on-disconnect becomes a fallback for the truly-lost case only.

### [ ] Hide the new-doubt classifier latency on typed follow-ups
- **What:** The per-doubt charge gate runs a ~1.3s Gemini Flash classification
  before the answer starts, on every typed mid-thread message (both free
  follow-ups and new doubts). It adds a noticeable pre-roll to the follow-up
  loop, which is the product's heart.
- **Why deferred:** The immediate metering fix chose the simple, correct,
  synchronous gate. Hiding the latency needs a two-branch flow.
- **Where:** `backend/src/ai.ts` `isNewDoubt` / `decideIsNewQuestion`, called at
  both charge gates.
- **Fix:** For students with quota headroom (remaining > 1 or unlimited), start
  generating immediately and run the classifier concurrently, then settle the
  charge after the answer. Only block synchronously on the classifier when they
  are on their last credit (remaining <= 1).

### [ ] Image-only mid-thread messages are never charged
- **What:** A bare image upload mid-thread with no text is treated as a free
  follow-up, so a new problem photo dropped into an existing chat does not cost a
  credit.
- **Why deferred:** Trust-first choice. The reported leak was typed topics, and a
  clearer re-upload of the same problem must not be wrongly charged. The
  classifier is text-based, so a no-text turn has nothing to classify.
- **Where:** `backend/src/ai.ts` `decideIsNewQuestion` (the `!hasText` branch).
- **Fix:** If this becomes a real leak, treat a fresh image mid-thread as a new
  doubt, or add a lightweight vision check to tell a new problem from a re-upload.

### [ ] Preview harness: new-chat doesn't reliably reach the empty state
- **What:** In `frontend/src/previewMock.ts` (`?preview=1`), clicking "New chat"
  often keeps the seeded conversation on screen instead of switching to the
  fresh empty thread, and console logs come through doubled. Dev-only, but it
  made end-to-end verification of the empty state fiddly.
- **Why deferred:** It is a dev-tooling quirk, not a production bug; the real
  app (real backend, no StrictMode double-invoke of the mock) switches fine.
- **Where:** `frontend/src/previewMock.ts`, and the new-chat / load effects in
  `frontend/src/App.tsx`.
- **Fix:** Check whether the preview double-invokes mount (StrictMode vs a real
  second root), and make `createConversation` + the seeded conversation list
  cooperate so a new chat lands on an empty thread deterministically.

### [ ] Stream keeps running after the client leaves
- **What:** On a mid-stream disconnect the credit is now refunded, but the
  underlying model stream (Kimi / Gemini) keeps being awaited until it yields the
  next chunk or errors. Wasted compute if the model stalls.
- **Why deferred:** Not a correctness or billing issue; the refund and the
  `res.destroyed` loop break already handle the money and the response.
- **Where:** `backend/src/ai.ts` `/chat/stream` generation loop.
- **Fix:** Propagate an `AbortSignal` (from res "close") into `kimiStream` /
  `streamGemini` so generation stops promptly when the student leaves.

---

## Done
