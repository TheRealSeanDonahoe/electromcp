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
    Target: {
      getTargets(params?: { filter?: Array<{ type?: string; exclude?: boolean }> }): Promise<{ targetInfos: CDPTargetInfo[] }>;
      attachToTarget(params: { targetId: string; flatten?: boolean }): Promise<{ sessionId: string }>;
      detachFromTarget(params: { sessionId: string }): Promise<void>;
      sendMessageToTarget?(params: { targetId: string; message: string }): Promise<unknown>;
    };
    send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
    close(): Promise<void>;
    on(event: string, handler: (params: unknown) => void): void;
  }
  interface CDPTargetInfo {
    targetId: string;
    type: string;
    title: string;
    url: string;
    attached: boolean;
    canAccessOpener?: boolean;
    openerId?: string;
    browserContextId?: string;
  }
  function CDP(options?: CDPOptions): Promise<CDPClient>;
  namespace CDP {
    function List(options?: { host?: string; port?: number }): Promise<CDPTarget[]>;
  }
  export = CDP;
}
