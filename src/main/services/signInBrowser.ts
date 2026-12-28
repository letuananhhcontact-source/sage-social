import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export interface InstalledBrowser {
  name: string;
  exe: string;
}

/** A cookie the way Chrome's own tools report it. */
export interface BrowserCookie {
  name: string;
  value: string;
  /** Starts with a dot when it also counts for subdomains. */
  domain: string;
  path: string;
  /** Seconds since 1970, or -1 for one that ends with the browser. */
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  session: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  partitionKey?: unknown;
}

interface Reply {
  id?: number;
  result?: unknown;
  error?: unknown;
}

const CONNECT_TIMEOUT_MS = 20_000;
const REPLY_TIMEOUT_MS = 8_000;
const EXIT_TIMEOUT_MS = 6_000;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function findSignInBrowser(): Promise<InstalledBrowser | null> {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA];
  const known: [string, string][] = [
    ['Chrome', 'Google\\Chrome\\Application\\chrome.exe'],
    ['Edge', 'Microsoft\\Edge\\Application\\msedge.exe']
  ];
  for (const [name, file] of known) {
    for (const root of roots) {
      if (!root) continue;
      const exe = path.join(root, file);
      if (await fs.stat(exe).then((s) => s.isFile(), () => false)) return { name, exe };
    }
  }
  return null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/**
 * An ordinary Chrome or Edge window with an empty profile of its own. The person signs in there by
 * hand; the only thing asked of the browser is which cookies it holds.
 */
export class SignInBrowser {
  readonly exited: Promise<void>;
  private hasExited = false;
  private socket: WebSocket | null = null;
  private nextId = 0;
  private readonly replies = new Map<number, (reply: Reply) => void>();

  private constructor(
    private readonly child: ChildProcess,
    private readonly port: number,
    private readonly home: string
  ) {
    this.exited = new Promise((resolve) => {
      const done = (): void => {
        this.hasExited = true;
        resolve();
      };
      child.once('exit', done);
      child.once('error', done);
    });
  }

  static async open(
    browser: InstalledBrowser,
    home: string,
    url: string,
    proxyRules?: string
  ): Promise<SignInBrowser> {
    const port = await freePort();
    const args = [
      `--user-data-dir=${home}`,
      `--remote-debugging-port=${port}`,
      '--no-first-run',
      '--no-default-browser-check',
      ...(proxyRules ? [`--proxy-server=${proxyRules}`] : []),
      url
    ];
    const child = spawn(browser.exe, args, { stdio: 'ignore' });
    const opened = new SignInBrowser(child, port, home);
    try {
      await opened.connect();
      return opened;
    } catch (err) {
      await opened.close();
      throw err;
    }
  }

  async cookies(): Promise<BrowserCookie[]> {
    const { cookies } = (await this.send('Storage.getCookies')) as { cookies: BrowserCookie[] };
    return cookies;
  }

  /** What the site stored in the page, for sites that keep the sign-in there and not in a cookie. */
  async localStorage(origin: string): Promise<Record<string, string>> {
    const { targetInfos } = (await this.send('Target.getTargets')) as {
      targetInfos: { targetId: string; type: string; url: string }[];
    };
    const page = targetInfos.find((t) => t.type === 'page' && t.url.startsWith(`${origin}/`));
    if (!page) return {};
    const { sessionId } = (await this.send('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true
    })) as { sessionId: string };
    const { result } = (await this.send(
      'Runtime.evaluate',
      { expression: 'JSON.stringify({ ...localStorage })', returnByValue: true },
      sessionId
    )) as { result: { value?: string } };
    return result.value ? (JSON.parse(result.value) as Record<string, string>) : {};
  }

  /** Closes the window and removes its profile, which holds whatever was signed in to there. */
  async close(): Promise<void> {
    if (!this.hasExited) {
      await this.send('Browser.close').catch(() => {});
      await Promise.race([this.exited, wait(EXIT_TIMEOUT_MS)]);
      if (!this.hasExited) this.child.kill();
      await Promise.race([this.exited, wait(EXIT_TIMEOUT_MS)]);
    }
    this.socket?.close();
    await fs.rm(this.home, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 });
  }

  private async connect(): Promise<void> {
    const deadline = Date.now() + CONNECT_TIMEOUT_MS;
    let address = '';
    while (!address && !this.hasExited && Date.now() < deadline) {
      address = await fetch(`http://127.0.0.1:${this.port}/json/version`)
        .then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>)
        .then((info) => info.webSocketDebuggerUrl)
        .catch(() => '');
      if (!address) await wait(150);
    }
    if (!address) throw new Error('The browser did not start');

    const socket = new WebSocket(address);
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error('The browser did not answer'));
    });
    socket.onmessage = (event) => {
      const reply = JSON.parse(String(event.data)) as Reply;
      if (reply.id === undefined) return;
      this.replies.get(reply.id)?.(reply);
      this.replies.delete(reply.id);
    };
    socket.onclose = () => {
      for (const answer of this.replies.values()) answer({ error: 'closed' });
      this.replies.clear();
    };
    this.socket = socket;
  }

  private send(method: string, params: object = {}, sessionId?: string): Promise<unknown> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('The browser is closed'));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.replies.delete(id);
        reject(new Error(`${method} got no answer`));
      }, REPLY_TIMEOUT_MS);
      this.replies.set(id, ({ result, error }) => {
        clearTimeout(timer);
        if (error) reject(new Error(`${method} failed`));
        else resolve(result);
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
}
