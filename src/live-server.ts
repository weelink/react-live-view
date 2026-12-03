import type { IncomingMessage, ServerResponse } from "node:http";
import { Context, Effect, Layer, type Scope } from "effect";
import type { ReactNode } from "react";
import type { NodePollingOptions } from "./node-polling";
import { createNodePollingRequestListener } from "./node-polling";
import type { NodeSseOptions } from "./node-sse";
import { createNodeSseRequestListener } from "./node-sse";
import type {
  PollingServerTransport,
  PollingServerTransportOptions,
} from "./polling-transport";
import { makePollingServerTransport } from "./polling-transport";
import type { ServerWireMessage } from "./protocol";
import type { SessionClosedError } from "./session";
import type { ManagedLiveSession } from "./session-store";
import {
  LiveSessionStore,
  type SessionExpiredError,
  type SessionLimitError,
  type SessionNotFoundError,
  type SessionStoreClosedError,
} from "./session-store";
import type { SessionTransportAttachment } from "./session-transport";
import { attachSessionTransport } from "./session-transport";
import type {
  SseServerTransport,
  SseServerTransportOptions,
} from "./sse-transport";
import { makeSseServerTransport } from "./sse-transport";
import type { ConnectionTransport, TransportError } from "./transport";
import type {
  WebSocketAdapterOptions,
  WebSocketLike,
} from "./websocket-transport";
import { makeServerWebSocketTransport } from "./websocket-transport";

export type LiveServerError =
  | SessionStoreClosedError
  | SessionLimitError
  | SessionNotFoundError
  | SessionExpiredError
  | SessionClosedError
  | TransportError;

export interface RoutedTransport<T extends ConnectionTransport> {
  readonly sessionId: string;
  readonly resumeToken: string;
  readonly transport: T;
  readonly attachment: SessionTransportAttachment;
}

export interface RoutedSseConnection
  extends RoutedTransport<SseServerTransport> {
  readonly listener: (
    request: IncomingMessage,
    response: ServerResponse,
  ) => void;
}

export interface RoutedPollingConnection
  extends RoutedTransport<PollingServerTransport> {
  readonly listener: (
    request: IncomingMessage,
    response: ServerResponse,
  ) => void;
}

export interface LiveServerOptions {
  /** Creates the root element for each new application session. */
  readonly element: () => ReactNode;
  readonly webSocket?: WebSocketAdapterOptions;
  readonly sseTransport?: SseServerTransportOptions;
  readonly pollingTransport?: PollingServerTransportOptions;
  readonly sseListener?: NodeSseOptions;
  readonly pollingListener?: NodePollingOptions;
}

/** Creates and resumes application sessions across supported transports. */
export class LiveServer extends Context.Service<
  LiveServer,
  {
    create: () => Effect.Effect<
      ManagedLiveSession,
      SessionStoreClosedError | SessionLimitError
    >;
    resume: (
      resumeToken: string,
    ) => Effect.Effect<
      ManagedLiveSession,
      SessionStoreClosedError | SessionNotFoundError | SessionExpiredError
    >;
    webSocket: (
      socket: WebSocketLike,
      resumeToken?: string,
    ) => Effect.Effect<
      RoutedTransport<ConnectionTransport>,
      LiveServerError,
      Scope.Scope
    >;
    sse: (
      resumeToken?: string,
    ) => Effect.Effect<RoutedSseConnection, LiveServerError, Scope.Scope>;
    polling: (
      resumeToken?: string,
    ) => Effect.Effect<RoutedPollingConnection, LiveServerError, Scope.Scope>;
  }
>()("react-live-view/live-server/LiveServer") {
  static layerWith(
    options: LiveServerOptions,
  ): Layer.Layer<LiveServer, never, LiveSessionStore> {
    return Layer.effect(
      LiveServer,
      Effect.gen(function* () {
        const store = yield* LiveSessionStore;

        const create = () => store.create(options.element());
        const resume = (resumeToken: string) => store.resume(resumeToken);
        const resolve = (resumeToken: string | undefined) =>
          resumeToken === undefined ? create() : resume(resumeToken);

        const attach = Effect.fnUntraced(function* <
          T extends ConnectionTransport,
        >(managed: ManagedLiveSession, transport: T) {
          const routedTransport: ConnectionTransport = {
            incoming: transport.incoming,
            send: (message: ServerWireMessage) => {
              if (message.type !== "snapshot") {
                return transport.send(message);
              }

              return transport.send({
                ...message,
                sessionId: managed.id,
                resumeToken: managed.resumeToken,
              });
            },
          };
          const attachment = yield* attachSessionTransport(
            managed.session,
            routedTransport,
          );

          return {
            sessionId: managed.id,
            resumeToken: managed.resumeToken,
            transport,
            attachment,
          } satisfies RoutedTransport<T>;
        });

        return LiveServer.of({
          create,
          resume,

          webSocket: (socket, resumeToken) =>
            Effect.gen(function* () {
              const managed = yield* resolve(resumeToken);
              const transport = yield* makeServerWebSocketTransport(
                socket,
                options.webSocket,
              );
              return yield* attach(managed, transport);
            }),

          sse: (resumeToken) =>
            Effect.gen(function* () {
              const managed = yield* resolve(resumeToken);
              const transport = yield* makeSseServerTransport(
                options.sseTransport,
              );
              const routed = yield* attach(managed, transport);

              return {
                ...routed,
                listener: createNodeSseRequestListener(
                  transport,
                  options.sseListener,
                ),
              };
            }),

          polling: (resumeToken) =>
            Effect.gen(function* () {
              const managed = yield* resolve(resumeToken);
              const transport = yield* makePollingServerTransport(
                options.pollingTransport,
              );
              const routed = yield* attach(managed, transport);

              return {
                ...routed,
                listener: createNodePollingRequestListener(
                  transport,
                  options.pollingListener,
                ),
              };
            }),
        });
      }),
    );
  }
}
