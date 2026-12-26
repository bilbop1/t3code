import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { readIntents } from "./query.ts";

export const intentAtlasRoute = HttpRouter.add(
  "GET",
  "/api/intent-atlas",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
    if (session._tag === "None" || !session.value.scopes.includes(AuthOrchestrationReadScope))
      return HttpServerResponse.empty({ status: 403 });
    const query = new URLSearchParams(request.url.split("?", 2)[1]);
    const before = Number(query.get("before") ?? Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(before) || before < 1)
      return HttpServerResponse.empty({ status: 400 });
    const page = yield* readIntents(before).pipe(Effect.option);
    if (page._tag === "None") return HttpServerResponse.empty({ status: 500 });
    return HttpServerResponse.jsonUnsafe(page.value, {
      headers: { "cache-control": "private, no-store" },
    });
  }),
);
