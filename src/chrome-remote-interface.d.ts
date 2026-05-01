declare module 'chrome-remote-interface' {
  interface CDPOptions {
    host?: string;
    port?: number;
    target?: string | ((targets: CDPTarget[]) => CDPTarget);
  }
  interface CDPTarget {
    id: string;
    type: string;
    title: string;
    url: string;
    webSocketDebuggerUrl?: string;
  }
  interface CDPClient {
    Runtime: {
      enable(): Promise<void>;
      evaluate(params: { expression: string; returnByValue?: boolean; awaitPromise?: boolean }): Promise<{ result: { value?: unknown; description?: string }; exceptionDetails?: unknown }>;
      on(event: string, handler: (params: unknown) => void): void;
    };
    Page: {
      enable(): Promise<void>;
      captureScreenshot(params?: { format?: string; quality?: number }): Promise<{ data: string }>;
      navigate(params: { url: string }): Promise<unknown>;
    };
    DOM: {
      enable(): Promise<void>;
      getDocument(): Promise<{ root: unknown }>;
    };
    Network: {
      enable(): Promise<void>;
      startRecording?(): Promise<void>;
    };
    close(): Promise<void>;
    on(event: string, handler: (params: unknown) => void): void;
  }
  function CDP(options?: CDPOptions): Promise<CDPClient>;
  namespace CDP {
    function List(options?: { host?: string; port?: number }): Promise<CDPTarget[]>;
  }
  export = CDP;
}
