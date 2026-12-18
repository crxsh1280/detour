import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { controllerPath } from "@mercuryworkshop/scramjet-controller/path";
import { uvPath } from "@titaniumnetwork-dev/ultraviolet";
import { baremuxPath } from "@mercuryworkshop/bare-mux/node";
import { epoxyPath } from "@mercuryworkshop/epoxy-transport";
import { stompPath } from "@sysce/stomp/path";

const root = dirname(fileURLToPath(import.meta.url));
const publicDir = join(root, "public");
const distOf = (name) => dirname(fileURLToPath(import.meta.resolve(name)));

logging.set_level(logging.WARN);

const app = express();

// Our files first so public/uv/ overrides the stock Ultraviolet files.
app.use(express.static(publicDir));

const mounts = [
	["/scram/", scramjetPath],
	["/controller/", controllerPath],
	["/utils/", distOf("@mercuryworkshop/scramjet-utils")],
	["/libcurl/", distOf("@mercuryworkshop/libcurl-transport")],
	["/epoxy/", epoxyPath],
	["/stomp-epoxy/", distOf("stomp-epoxy")],
	["/baremux/", baremuxPath],
	["/uv/", uvPath],
	["/stomp/", stompPath],
];
for (const [path, dir] of mounts) app.use(path, express.static(dir));

app.use((req, res) => res.status(404).type("text/plain").send("Not found"));

const server = createServer(app);

server.on("upgrade", (req, socket, head) => {
	const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
	if (pathname === "/wisp/" || pathname === "/wisp") {
		wisp.routeRequest(req, socket, head);
		return;
	}
	socket.destroy();
});

const port = Number(process.env.PORT ?? 3007);

server.listen(port, "0.0.0.0", () => {
	console.log(`Detour is running at http://localhost:${port}/`);
});

function shutdown() {
	server.close(() => process.exit(0));
	setTimeout(() => process.exit(0), 2000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
