// oxlint-disable effecttsgo/node-builtin-import -- A loopback forward proxy needs raw HTTP and TCP sockets.
import * as NodeDns from "node:dns";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";

import * as Schema from "effect/Schema";

/**
 * Every request of Atlas Browser goes through this proxy, so what a page may reach is decided here
 * and not in Chromium: a page, a redirect, a subresource and a WebSocket all resolve through
 * `lookup` below, which connects only to the addresses it checked (no DNS rebinding in between).
 */

const CONNECT_TIMEOUT_MS = 15_000;

const privateAddresses = new NodeNet.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  privateAddresses.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  privateAddresses.addSubnet(network, prefix, "ipv6");
}

/** The IPv4 address an IPv6 one stands for (IPv4-mapped, or NAT64's well-known prefix). */
const embeddedIpv4 = (address: string) => {
  let expanded: string;
  try {
    expanded = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  } catch {
    return undefined;
  }
  const match = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(expanded);
  if (!match) return undefined;
  const high = Number.parseInt(match[1]!, 16);
  const low = Number.parseInt(match[2]!, 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
};

export const isPrivateAddress = (address: string): boolean => {
  const bare = address.split("%")[0]!;
  const family = NodeNet.isIP(bare);
  if (family === 0) return true;
  if (family === 4) return privateAddresses.check(bare, "ipv4");
  const embedded = embeddedIpv4(bare);
  return embedded === undefined
    ? privateAddresses.check(bare, "ipv6")
    : privateAddresses.check(embedded, "ipv4");
};

const ownAddresses = () =>
  new Set(
    Object.values(NodeOS.networkInterfaces()).flatMap((entries) =>
      (entries ?? []).map((entry) => entry.address.split("%")[0]!),
    ),
  );

const isOwnAddress = (address: string) => {
  const bare = address.split("%")[0]!;
  const plain = embeddedIpv4(bare) ?? bare;
  return plain.startsWith("127.") || plain === "::1" || plain === "0.0.0.0" || plain === "::"
    ? true
    : ownAddresses().has(plain);
};

export interface AllowedHost {
  readonly host: string;
  readonly port: number | undefined;
}

const bareHost = (host: string) =>
  host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");

/** Reads `ATLAS_BROWSER_ALLOWED_HOSTS`: `homeassistant.local:8123, 192.168.1.20`. */
export const parseAllowedHosts = (value: string | undefined): ReadonlyArray<AllowedHost> =>
  (value ?? "").split(/[\s,]+/).flatMap((entry) => {
    if (entry === "") return [];
    const url = URL.parse(`http://${entry}`);
    if (!url || url.pathname !== "/" || url.search !== "" || url.username !== "") return [];
    const port = /:(\d+)$/.exec(entry.replace(/^\[[^\]]*\]/, ""))?.[1];
    return [{ host: bareHost(url.hostname), port: port === undefined ? undefined : Number(port) }];
  });

export class BlockedAddressError extends Schema.TaggedError<BlockedAddressError>()(
  "BlockedAddressError",
  { host: Schema.String },
) {
  override get message() {
    return `${this.host} is on a private network. Atlas Browser only opens public websites and the hosts listed in ATLAS_BROWSER_ALLOWED_HOSTS.`;
  }
}

const isBlockedAddress = Schema.is(BlockedAddressError);

type Resolve = (host: string) => Promise<ReadonlyArray<NodeDns.LookupAddress>>;

export interface NetworkGuard {
  readonly proxyServer: string;
  /** Rejects with `BlockedAddressError` when the browser may not open this address. */
  readonly check: (url: URL) => Promise<void>;
  readonly close: () => Promise<void>;
}

export const startNetworkGuard = async (options: {
  readonly allowedHosts: ReadonlyArray<AllowedHost>;
  /** Atlas's own port: never reachable from a page on this machine, whatever is allowed. */
  readonly serverPort: number;
  readonly resolve?: Resolve;
}): Promise<NetworkGuard> => {
  const resolve: Resolve =
    options.resolve ?? ((host) => NodeDns.promises.lookup(host, { all: true }));

  const permits = (host: string, port: number, address: string) => {
    if (!isPrivateAddress(address) && !isOwnAddress(address)) return true;
    const entry = options.allowedHosts.find(
      (allowed) => allowed.host === host && (allowed.port === undefined || allowed.port === port),
    );
    if (entry === undefined) return false;
    // This machine also serves Atlas and its own management ports, so only a named port counts.
    return isOwnAddress(address)
      ? entry.port === port && port !== options.serverPort && port !== 22
      : true;
  };

  /** The addresses `host` may be reached at. */
  const permitted = async (rawHost: string, port: number) => {
    const host = bareHost(rawHost);
    const family = NodeNet.isIP(host);
    const addresses = family === 0 ? await resolve(host) : [{ address: host, family }];
    const open = addresses.filter(({ address }) => permits(host, port, address));
    if (open.length === 0) throw new BlockedAddressError({ host });
    return open;
  };

  const connect = async (host: string, port: number) => {
    const addresses = await permitted(host, port);
    return new Promise<NodeNet.Socket>((resolveSocket, reject) => {
      const socket = NodeNet.connect({
        // A name, so Node asks `lookup` and races the checked addresses.
        host: "checked.invalid",
        port,
        autoSelectFamily: true,
        lookup: (_host, _options, done) => {
          (done as unknown as (error: null, found: typeof addresses) => void)(null, addresses);
        },
      });
      socket.setTimeout(CONNECT_TIMEOUT_MS, () => socket.destroy(new Error("Connect timed out.")));
      socket.once("error", reject);
      socket.once("connect", () => {
        socket.setTimeout(0);
        socket.setNoDelay(true);
        socket.off("error", reject);
        resolveSocket(socket);
      });
    });
  };

  const sockets = new Set<NodeNet.Socket>();
  const track = (socket: NodeNet.Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    // A peer that resets an idle tunnel is ordinary; an unhandled `error` would end the server.
    socket.on("error", () => socket.destroy());
    return socket;
  };

  const statusFor = (cause: unknown) => (isBlockedAddress(cause) ? 403 : 502);

  const server = NodeHttp.createServer((request, response) => {
    const url = URL.parse(request.url ?? "");
    if (url?.protocol !== "http:") {
      response.writeHead(400).end();
      return;
    }
    const port = Number(url.port || 80);
    void connect(url.hostname, port).then(
      (socket) => {
        track(socket);
        const headers = { ...request.headers };
        delete headers["proxy-connection"];
        delete headers["proxy-authorization"];
        const upstream = NodeHttp.request({
          createConnection: () => socket,
          method: request.method,
          path: `${url.pathname}${url.search}`,
          headers: { ...headers, host: url.host, connection: "close" },
          setHost: false,
        });
        upstream.once("response", (answer) => {
          response.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.headers);
          answer.pipe(response);
        });
        // A plain-HTTP WebSocket reaches the proxy as CONNECT, so an upgrade here is unexpected.
        upstream.once("upgrade", (_answer, upgraded) => upgraded.destroy());
        upstream.once("error", () => {
          if (response.headersSent) response.destroy();
          else response.writeHead(502).end();
        });
        response.once("close", () => upstream.destroy());
        request.pipe(upstream);
      },
      (cause: unknown) => {
        response.writeHead(statusFor(cause), { "content-type": "text/plain; charset=utf-8" });
        response.end(isBlockedAddress(cause) ? cause.message : "The site did not answer.");
      },
    );
  });

  server.on("connect", (request, client: NodeNet.Socket, head: Buffer) => {
    track(client);
    const target = URL.parse(`http://${request.url ?? ""}`);
    if (!target) {
      client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    // `URL` drops the default port, so read it from the authority.
    const port = Number(/:(\d+)$/.exec(request.url ?? "")?.[1] ?? 443);
    void connect(target.hostname, port).then(
      (upstream) => {
        track(upstream);
        if (client.destroyed) {
          upstream.destroy();
          return;
        }
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        client.pipe(upstream);
        upstream.pipe(client);
        client.once("close", () => upstream.destroy());
        upstream.once("close", () => client.destroy());
      },
      (cause: unknown) => {
        const status = statusFor(cause);
        client.end(`HTTP/1.1 ${status} ${status === 403 ? "Forbidden" : "Bad Gateway"}\r\n\r\n`);
      },
    );
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  server.on("connection", track);

  await new Promise<void>((resolveListening, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolveListening());
  });
  const address = server.address() as NodeNet.AddressInfo;
  // The browser must not keep the server alive on its own.
  server.unref();

  return {
    proxyServer: `http://127.0.0.1:${address.port}`,
    check: async (url) => {
      const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
      try {
        await permitted(url.hostname, port);
      } catch (cause) {
        // An unknown host is Chromium's to report, with its own error page.
        if (isBlockedAddress(cause)) throw cause;
      }
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolveClosed) => server.close(() => resolveClosed()));
    },
  };
};
