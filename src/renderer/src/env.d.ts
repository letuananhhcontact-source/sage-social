import type { SageApi } from '../../preload';
import type { PlatformId } from '@shared/types';

declare global {
  interface Window {
    sageApi: SageApi;
    /** Asked by the main process, which draws notifications. */
    sagePlatformMark?: (platform: PlatformId) => string | null;
  }
}

export {};
