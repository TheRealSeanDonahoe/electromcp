/**
 * T5.1 — Fake update server.
 *
 * HTTP server that serves fabricated `latest.yml` / `latest-mac.yml` /
 * `latest-linux.yml` (electron-updater format) AND `RELEASES`
 * (Squirrel.Windows format) for an arbitrary version + channel.
 *
 * Configurable scenarios:
 *   - 'normal'           — serve correct payload + correct hashes
 *   - 'corrupt'          — return wrong SHA-512 in latest.yml
 *   - 'partial_download' — close socket mid-stream during payload fetch
 *   - 'signature_mismatch' — manifest reports a sha that diverges from payload
 *   - 'unavailable'      — return 404 on manifest endpoints
 *
 * No external deps — uses Node's built-in `http` and `crypto`.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

export type UpdateScenario =
  | 'normal'
  | 'corrupt'
  | 'partial_download'
  | 'signature_mismatch'
  | 'unavailable';

export type Channel = 'latest' | 'beta' | 'alpha';

export interface UpdateFileSpec {
  /** Filename as advertised in the manifest, e.g. `MyApp-1.2.3-mac.zip`. */
  filename: string;
  /** Optional override of the payload bytes. Defaults to a 22-byte empty zip. */
  payload?: Buffer;
}

export interface StartOptions {
  /** Port to listen on. Defaults to ephemeral (0). */
  port?: number;
  /** Version string advertised in manifests. */
  version: string;
  /** Release channel; defaults to 'latest'. */
  channel?: Channel;
  /** Files to advertise. Defaults to a single zip named `update-<version>.zip`. */
  files?: UpdateFileSpec[];
  /** Initial scenario. Defaults to 'normal'. */
  scenario?: UpdateScenario;
  /** Optional release notes / date overrides. */
  releaseDate?: string;
  releaseNotes?: string;
}

export interface StartedServer {
  /** Bound port. */
  port: number;
  /** Base URL the consumer app should point `setFeedURL` at. */
  url: string;
}

interface InternalFile {
  filename: string;
  payload: Buffer;
  sha512: string;
  sha1: string;
  size: number;
  /** Synthetic blockmap (sha256 chunked manifest) — see renderBlockmap(). */
  blockmap: Buffer;
  blockmapSha256: string;
}

/**
 * Snapshot of an HTTP request received by the fake update server.
 * Used by `app_update_assert_called` (T5.3) to verify routing.
 */
export interface RequestLogEntry {
  /** Wall-clock millisecond timestamp the request was received. */
  at: number;
  /** Full request URL path including query string, e.g. `/latest.yml?channel=beta`. */
  url: string;
  /** Path-only component, e.g. `/latest.yml`. */
  path: string;
  /** HTTP method. */
  method: string;
  /** Channel inferred from path or `?channel=` query, defaults to 'latest'. */
  channel: string;
  /** Request headers — lowercased keys. */
  headers: Record<string, string>;
}

const EMPTY_ZIP = Buffer.from([
  0x50, 0x4b, 0x05, 0x06, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

function sha512Base64(buf: Buffer): string {
  return crypto.createHash('sha512').update(buf).digest('base64');
}

function sha1Hex(buf: Buffer): string {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Build a synthetic blockmap manifest for a payload.
 *
 * Format (simple JSON variant — not the gzip-LE-binary form electron-builder
 * ships, but compatible enough for harness routing/asserting):
 *   {
 *     "version": 2,
 *     "files": [{
 *       "name": "<payload filename>",
 *       "size": <total bytes>,
 *       "blockSize": <chunk bytes>,
 *       "checksums": ["<sha256-hex>", ...],
 *       "sizes": [<chunk bytes>, ...]
 *     }]
 *   }
 *
 * electron-updater's real format is documented at
 * https://github.com/electron-userland/electron-builder/tree/master/packages/app-builder-lib/electron-updater
 * (see the `block-map` package) — gzipped little-endian binary with a JSON
 * header. We emit the JSON header alone (uncompressed, application/json) so
 * tests can fetch + parse without pulling in `app-builder-lib`. Real clients
 * that strictly require the gzip wire format won't accept this; the harness's
 * value is asserting the FETCH happened, not delta-resolving real bytes.
 */
function buildBlockmap(filename: string, payload: Buffer, blockSize = 64 * 1024): Buffer {
  const checksums: string[] = [];
  const sizes: number[] = [];
  for (let off = 0; off < payload.length; off += blockSize) {
    const chunk = payload.subarray(off, Math.min(off + blockSize, payload.length));
    checksums.push(sha256Hex(chunk));
    sizes.push(chunk.length);
  }
  // Edge case: zero-byte payload still gets a single empty-chunk entry so
  // consumers don't choke on `files[0].checksums.length === 0`.
  if (checksums.length === 0) {
    checksums.push(sha256Hex(Buffer.alloc(0)));
    sizes.push(0);
  }
  return Buffer.from(
    JSON.stringify({
      version: 2,
      files: [
        {
          name: filename,
          size: payload.length,
          blockSize,
          checksums,
          sizes,
        },
      ],
    }),
  );
}

/**
 * Fake update server. Use `start()` then point `autoUpdater.setFeedURL` at
 * `url`. Call `setScenario()` to flip behavior at runtime; call `stop()` to
 * tear down.
 */
export class FakeUpdateServer {
  private server: http.Server | null = null;
  private opts: StartOptions | null = null;
  private files: InternalFile[] = [];
  private scenario: UpdateScenario = 'normal';
  private requestLog: RequestLogEntry[] = [];

  /** Currently active scenario. */
  getScenario(): UpdateScenario {
    return this.scenario;
  }

  /** Snapshot of advertised files (filename / size / sha512 / sha1). */
  getFiles(): ReadonlyArray<Omit<InternalFile, 'payload' | 'blockmap'>> {
    return this.files.map(({ payload: _payload, blockmap: _blockmap, ...rest }) => rest);
  }

  /** Snapshot of the current request log — most-recent at the end. */
  getRequestLog(): ReadonlyArray<RequestLogEntry> {
    return [...this.requestLog];
  }

  /** Reset the request log without restarting the server. */
  clearRequestLog(): void {
    this.requestLog = [];
  }

  /**
   * Start listening. Idempotent in the sense that calling start() twice is an
   * error — call stop() first.
   */
  async start(options: StartOptions): Promise<StartedServer> {
    if (this.server) {
      throw new Error('FakeUpdateServer already started — call stop() first');
    }
    this.opts = options;
    this.scenario = options.scenario ?? 'normal';
    this.files = (options.files ?? [{ filename: `update-${options.version}.zip` }]).map((f) => {
      const payload = f.payload ?? EMPTY_ZIP;
      const blockmap = buildBlockmap(f.filename, payload);
      return {
        filename: f.filename,
        payload,
        sha512: sha512Base64(payload),
        sha1: sha1Hex(payload),
        size: payload.length,
        blockmap,
        blockmapSha256: sha256Hex(blockmap),
      };
    });
    this.requestLog = [];

    const server = http.createServer((req, res) => {
      this.handleRequest(req, res).catch((err) => {
        res.statusCode = 500;
        res.end(`harness error: ${err instanceof Error ? err.message : String(err)}`);
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(options.port ?? 0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    this.server = server;
    const addr = server.address() as AddressInfo;
    const port = addr.port;
    return { port, url: `http://127.0.0.1:${port}` };
  }

  /** Stop the server. Safe to call multiple times. */
  async stop(): Promise<void> {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  /** Flip the scenario without restarting. */
  setScenario(scenario: UpdateScenario): void {
    this.scenario = scenario;
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const fullUrl = req.url ?? '/';
    const [urlPath, queryStr] = fullUrl.split('?');
    const query = new URLSearchParams(queryStr ?? '');

    // Determine the requested channel. Two routing conventions are honored:
    //   1. electron-updater appends `?channel=<name>` to the manifest URL.
    //   2. Path-based: `/latest-beta.yml`, `/latest-mac-beta.yml`, etc.
    // We resolve both → `requestedChannel` and use it for routing decisions.
    const queryChannel = query.get('channel');
    // Path channel matches `/latest-<channel>.yml` or `/latest-<platform>-<channel>.yml`.
    // We must NOT treat `latest-mac.yml` / `latest-linux.yml` themselves as channel
    // requests — those are platform manifests on the default channel.
    const pathChannelMatch = urlPath.match(
      /^\/latest(?:-(?:mac|linux))?-([a-z0-9]+)\.ya?ml$/i,
    );
    const pathChannelRaw = pathChannelMatch ? pathChannelMatch[1].toLowerCase() : null;
    const pathChannel =
      pathChannelRaw && pathChannelRaw !== 'mac' && pathChannelRaw !== 'linux'
        ? pathChannelRaw
        : null;
    const requestedChannel = (queryChannel || pathChannel || 'latest').toLowerCase();

    // Headers — copy + lowercase keys for stable assertion matching.
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers[k.toLowerCase()] = v;
      else if (Array.isArray(v)) headers[k.toLowerCase()] = v.join(', ');
    }

    this.requestLog.push({
      at: Date.now(),
      url: fullUrl,
      path: urlPath,
      method: req.method ?? 'GET',
      channel: requestedChannel,
      headers,
    });

    if (this.scenario === 'unavailable' && /\.(yml|yaml)$/.test(urlPath)) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }

    // ---- latest.yml family (channel-aware) ----
    // We accept the canonical names (latest.yml, latest-mac.yml, latest-linux.yml)
    // AND the channel-suffixed variants (latest-beta.yml, latest-mac-beta.yml, ...).
    // The channel-aware payload differs in advertised version + filename suffix.
    const ymlMatch = urlPath.match(/^\/latest(?:-(mac|linux))?(?:-[a-z0-9]+)?\.ya?ml$/i);
    if (ymlMatch) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/x-yaml');
      res.end(this.renderLatestYml(requestedChannel));
      return;
    }

    if (urlPath === '/RELEASES') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain');
      res.end(this.renderReleases());
      return;
    }

    // Payload — match any /<filename> served from our list. Also match
    // `<filename>.blockmap` for delta-update support.
    const requested = urlPath.replace(/^\//, '');

    // Blockmap (e.g. `update-1.0.0.zip.blockmap`).
    if (requested.endsWith('.blockmap')) {
      const baseName = requested.slice(0, -'.blockmap'.length);
      const file = this.files.find((f) => f.filename === baseName);
      if (file) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Length', String(file.blockmap.length));
        res.end(file.blockmap);
        return;
      }
    }

    const file = this.files.find((f) => f.filename === requested);
    if (file) {
      if (this.scenario === 'partial_download') {
        // Send Content-Length but only half the bytes, then forcibly
        // destroy the socket so the consumer sees a truncated stream.
        res.statusCode = 200;
        res.setHeader('Content-Length', String(file.size));
        res.setHeader('Content-Type', 'application/octet-stream');
        const half = file.payload.subarray(0, Math.max(1, Math.floor(file.size / 2)));
        res.write(half);
        // Destroy after a microtask so the half-write is flushed.
        setImmediate(() => req.socket.destroy());
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Length', String(file.size));
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(file.payload);
      return;
    }

    res.statusCode = 404;
    res.end('not found');
  }

  /**
   * Render an electron-updater-shaped latest.yml.
   *
   * @param requestedChannel — channel inferred from URL path / query.
   *   When the server's configured channel matches, we serve the configured
   *   version. When they differ (e.g. server configured as 'latest' but a
   *   `?channel=beta` request comes in), we serve a channel-suffixed pre-
   *   release version + filename so consumers can verify routing was honored.
   *
   * Channel-aware filename convention follows electron-updater:
   *   `${baseName}-${channel}.${ext}` (e.g. `update-1.0.0-beta.zip`).
   * The corresponding payload is also registered on the server so the URL is
   * resolvable end-to-end.
   */
  renderLatestYml(requestedChannel: string = 'latest'): string {
    if (!this.opts) throw new Error('not started');
    const configuredChannel = (this.opts.channel ?? 'latest').toLowerCase();
    const channelMatch = requestedChannel === configuredChannel || requestedChannel === 'latest';

    const version = channelMatch
      ? this.opts.version
      : `${this.opts.version}-${requestedChannel}`;
    const releaseDate = this.opts.releaseDate ?? new Date().toISOString();
    const primary = this.files[0];
    if (!primary) throw new Error('no files configured');

    // Resolve which file (and blockmap) to advertise for this channel. When
    // the requested channel differs from the configured one, we synthesize
    // a sibling filename. The actual file is materialized lazily into
    // `this.files` below so the URL is fetchable.
    const filename = channelMatch
      ? primary.filename
      : this.injectChannelVariant(primary, requestedChannel);
    const advertisedFile = this.files.find((f) => f.filename === filename) ?? primary;

    // For 'corrupt' / 'signature_mismatch' scenarios, advertise a wrong sha.
    const wrongSha = sha512Base64(Buffer.from('intentionally-wrong-payload'));
    const advertisedSha =
      this.scenario === 'corrupt' || this.scenario === 'signature_mismatch'
        ? wrongSha
        : advertisedFile.sha512;

    const filesEntries = channelMatch ? this.files : [advertisedFile];
    const filesYaml = filesEntries
      .map((f) => {
        const sha =
          this.scenario === 'corrupt' || this.scenario === 'signature_mismatch'
            ? wrongSha
            : f.sha512;
        return [
          `  - url: ${f.filename}`,
          `    sha512: ${sha}`,
          `    size: ${f.size}`,
          `    blockMapSize: ${f.blockmap.length}`,
        ].join('\n');
      })
      .join('\n');

    const lines = [
      `version: ${version}`,
      `files:`,
      filesYaml,
      `path: ${advertisedFile.filename}`,
      `sha512: ${advertisedSha}`,
      `releaseDate: '${releaseDate}'`,
    ];
    if (this.opts.releaseNotes) {
      lines.push(`releaseNotes: ${JSON.stringify(this.opts.releaseNotes)}`);
    }
    return lines.join('\n') + '\n';
  }

  /**
   * Materialize a channel-suffixed sibling of an existing file (e.g.
   * `update-1.0.0.zip` → `update-1.0.0-beta.zip`) and register it on the
   * server so its URL is resolvable. Reuses the original payload bytes — the
   * harness's job is routing verification, not generating distinct artifacts.
   * Idempotent: returns the existing variant filename if already registered.
   */
  private injectChannelVariant(base: InternalFile, channel: string): string {
    // Insert "-{channel}" before the final extension. If no extension, append.
    const dot = base.filename.lastIndexOf('.');
    const variant = dot === -1
      ? `${base.filename}-${channel}`
      : `${base.filename.slice(0, dot)}-${channel}${base.filename.slice(dot)}`;
    if (!this.files.find((f) => f.filename === variant)) {
      const blockmap = buildBlockmap(variant, base.payload);
      this.files.push({
        filename: variant,
        payload: base.payload,
        sha512: base.sha512,
        sha1: base.sha1,
        size: base.size,
        blockmap,
        blockmapSha256: sha256Hex(blockmap),
      });
    }
    return variant;
  }

  /** Render a Squirrel.Windows RELEASES file. */
  renderReleases(): string {
    return (
      this.files
        .map((f) => {
          // Squirrel uses .nupkg; if the configured filename doesn't end .nupkg
          // we synthesize a sibling name ending in .nupkg for the listing.
          const nupkg = f.filename.endsWith('.nupkg') ? f.filename : `${f.filename}.nupkg`;
          return `${f.sha1.toUpperCase()} ${nupkg} ${f.size}`;
        })
        .join('\n') + '\n'
    );
  }
}

/** Module-level singleton — registered by the MCP tool layer. */
let _instance: FakeUpdateServer | null = null;

export function getServer(): FakeUpdateServer | null {
  return _instance;
}

export function setServer(s: FakeUpdateServer | null): void {
  _instance = s;
}
