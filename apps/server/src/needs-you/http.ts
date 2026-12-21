import { AuthFilesystemReadScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { readCards } from "./ledger.ts";

export const needsYouRoute = HttpRouter.add(
  "GET",
  "/api/needs-you",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
    if (
      session._tag === "None" ||
      !session.value.scopes.includes(AuthFilesystemReadScope) ||
      !session.value.scopes.includes(AuthOrchestrationReadScope)
    )
      return HttpServerResponse.empty({ status: 403 });
    const path = process.env.T3_NEEDS_YOU_LEDGER?.trim();
    const fs = yield* FileSystem.FileSystem;
    const cards = path
      ? yield* fs.readFileString(path).pipe(
          Effect.flatMap((raw) => Effect.try(() => readCards(JSON.parse(raw)))),
          Effect.orElseSucceed(() => []),
        )
      : [];
    return HttpServerResponse.jsonUnsafe(cards, {
      headers: { "cache-control": "private, no-store" },
    });
  }),
);
