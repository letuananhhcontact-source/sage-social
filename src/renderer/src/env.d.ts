import type { SageApi } from '../../preload';

declare global {
  interface Window {
    sageApi: SageApi;
  }
}

export {};
