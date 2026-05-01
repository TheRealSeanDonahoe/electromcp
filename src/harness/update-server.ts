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

  /** Currently active scenario. */
  getScenario(): UpdateScenario {
    return this.scenario;
  }

  /** Snapshot of advertised files (filename / size / sha512 / sha1). */
  getFiles(): ReadonlyArray<Omit<InternalFile, 'payload'>> {
    return this.files.map(({ payload: _payload, ...rest }) => rest);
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
      return {
        filename: f.filename,
        payload,
        sha512: sha512Base64(payload),
        sha1: sha1Hex(payload),
        size: payload.length,
      };
    });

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
    const urlPath = (req.url ?? '/').split('?')[0];

    if (this.scenario === 'unavailable' && /\.(yml|yaml)$/.test(urlPath)) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }

    if (urlPath === '/latest.yml' || urlPath === '/latest-mac.yml' || urlPath === '/latest-linux.yml') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/x-yaml');
      res.end(this.renderLatestYml());
      return;
    }

    if (urlPath === '/RELEASES') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain');
      res.end(this.renderReleases());
      return;
    }

    // Payload — match any /<filename> served from our list.
    const requested = urlPath.replace(/^\//, '');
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

  /** Render an electron-updater-shaped latest.yml. */
  renderLatestYml(): string {
    if (!this.opts) throw new Error('not started');
    const version = this.opts.version;
    const releaseDate = this.opts.releaseDate ?? new Date().toISOString();
    const primary = this.files[0];
    if (!primary) throw new Error('no files configured');

    // For 'corrupt' / 'signature_mismatch' scenarios, advertise a wrong sha.
    const advertisedSha =
      this.scenario === 'corrupt' || this.scenario === 'signature_mismatch'
        ? sha512Base64(Buffer.from('intentionally-wrong-payload'))
        : primary.sha512;

    const filesYaml = this.files
      .map((f) => {
        const sha =
          this.scenario === 'corrupt' || this.scenario === 'signature_mismatch'
            ? sha512Base64(Buffer.from('intentionally-wrong-payload'))
            : f.sha512;
        return [
          `  - url: ${f.filename}`,
          `    sha512: ${sha}`,
          `    size: ${f.size}`,
        ].join('\n');
      })
      .join('\n');

    const lines = [
      `version: ${version}`,
      `files:`,
      filesYaml,
      `path: ${primary.filename}`,
      `sha512: ${advertisedSha}`,
      `releaseDate: '${releaseDate}'`,
    ];
    if (this.opts.releaseNotes) {
      lines.push(`releaseNotes: ${JSON.stringify(this.opts.releaseNotes)}`);
    }
    return lines.join('\n') + '\n';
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
