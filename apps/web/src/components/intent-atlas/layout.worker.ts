import { shuffleSnap } from "./shuffleSnap";
self.onmessage = (e: MessageEvent<Parameters<typeof shuffleSnap>[0]>) =>
  self.postMessage(shuffleSnap(e.data));
