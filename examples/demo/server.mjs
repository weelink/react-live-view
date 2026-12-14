import { createServer } from "node:http";
import { resolve } from "node:path";
import { createNodeServerAdapter } from "@react-live-view/vite/node";

const root = import.meta.dirname;

const server = createServer();

const adapter = await createNodeServerAdapter({
  server,
  serverEntry: resolve(root, "dist/server/App.js"),
  clientManifest: resolve(root, "dist/client/.vite/manifest.json"),
  clientAssetsDir: resolve(root, "dist/client"),
  onError(error) {
    console.error("[react-live-view]", error);
  },
});

server.on("request", (request, response) => {
  void adapter
    .handleRequest(request, response)
    .then((handled) => {
      if (!handled && !response.writableEnded) {
        response.writeHead(404, {
          "content-type": "text/plain; charset=utf-8",
        });
        response.end("Not Found");
      }
    })
    .catch((error) => {
      console.error("Request handling failed:", error);

      if (!response.headersSent) {
        response.writeHead(500);
      }

      response.end("Internal Server Error");
    });
});

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";

server.listen(port, host, () => {
  console.info(`React Live View listening on http://${host}:${port}`);
});

let shuttingDown = false;

const shutdown = async () => {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  await adapter.dispose();

  await new Promise((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) {
        rejectClose(error);
      } else {
        resolveClose();
      }
    });
  });
};

process.once("SIGINT", () => {
  void shutdown();
});

process.once("SIGTERM", () => {
  void shutdown();
});
