import { shuffleSnap } from "./shuffleSnap";
self.onmessage = (e: MessageEvent<Parameters<typeof shuffleSnap>[0]>) =>
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- DedicatedWorkerGlobalScope.postMessage has no targetOrigin parameter
  self.postMessage(shuffleSnap(e.data));
