// eslint-disable-next-line import/no-unresolved
import '@firebase/auth';

declare module '@firebase/auth' {
  export function getReactNativePersistence(storage: any): any;
}
